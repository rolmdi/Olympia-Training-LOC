const dailySessionCookie = "__Host-olympia-daily";
const dailySessionAge = 7 * 86400;
const dailyPasswordIterations = 100000;
const dailyAuthEncoder = new TextEncoder();

function dailyHex(bytes) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

function dailyFromHex(value) {
  return Uint8Array.from(value.match(/.{2}/g), byte => Number.parseInt(byte, 16));
}

function dailyCookieValue(request) {
  return request.headers.get("Cookie")?.match(/(?:^|;\s*)__Host-olympia-daily=([a-f0-9]{64})(?:;|$)/)?.[1];
}

function dailyCookie(value, age) {
  return dailySessionCookie + "=" + value + "; Path=/; Max-Age=" + age + "; HttpOnly; Secure; SameSite=Lax";
}

async function dailySessionPlayer(request, db) {
  const token = dailyCookieValue(request);
  if (!token) return null;
  return db.prepare("SELECT s.player FROM daily_sessions s JOIN daily_accounts a ON a.player = s.player " +
    "WHERE s.token_hash = ? AND s.expires_at > ?").bind(await dailyPlayer("session:" + token), Date.now()).first();
}

async function dailyCreateSession(request, db, player, login) {
  const token = dailyHex(crypto.getRandomValues(new Uint8Array(32)));
  const previousToken = dailyCookieValue(request);
  const now = Date.now();
  const profile = await db.prepare("INSERT INTO daily_profiles (player, username, username_key) VALUES (?, ?, ?) " +
    "ON CONFLICT DO NOTHING RETURNING player").bind(player, login, login.toLowerCase()).first();
  if (!profile) await db.prepare("INSERT INTO daily_profiles (player) VALUES (?) ON CONFLICT DO NOTHING").bind(player).run();
  await db.prepare("DELETE FROM daily_sessions WHERE expires_at <= ? OR token_hash = ?")
    .bind(now, previousToken ? await dailyPlayer("session:" + previousToken) : "").run();
  await db.prepare("INSERT INTO daily_sessions (token_hash, player, expires_at) VALUES (?, ?, ?)")
    .bind(await dailyPlayer("session:" + token), player, now + dailySessionAge * 1000).run();
  const result = json({ok: true});
  result.headers.set("Set-Cookie", dailyCookie(token, dailySessionAge));
  return result;
}

async function dailyPasswordHash(password, salt, iterations) {
  const key = await crypto.subtle.importKey("raw", dailyAuthEncoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits(
    {name: "PBKDF2", hash: "SHA-256", salt, iterations}, key, 256
  ));
}

async function dailyChangeProfile(request, db, body) {
  const session = await dailySessionPlayer(request, db);
  if (!session) return json({error: "sign_in", localAuth: true}, 401);
  const name = typeof body.username === "string" ? body.username.normalize("NFKC").trim().replace(/ +/g, " ") : "";
  if ([...name].length > 24 || [...name].length < 2 ||
      !/^[\p{L}\p{N}][\p{L}\p{N}\p{M} _-]*$/u.test(name)) return json({error: "invalid_username"}, 400);
  const key = name.toLocaleLowerCase("vi");
  const result = await db.prepare("UPDATE daily_profiles SET username = ?, username_key = ? WHERE player = ? " +
    "AND NOT EXISTS (SELECT 1 FROM daily_profiles WHERE username_key = ? AND player <> ?) RETURNING username")
    .bind(name, key, session.player, key, session.player).first();
  return result ? json(result) : json({error: "display_name_taken"}, 409);
}

async function dailyAuth(request, env, url) {
  if (request.method !== "POST") return new Response(null, {status: 405, headers: {Allow: "POST"}});
  if (request.headers.get("Origin") !== url.origin) return json({error: "forbidden"}, 403);
  if (request.headers.get("Content-Type")?.split(";")[0] !== "application/json") return json({error: "invalid"}, 415);
  const body = await parseReport(request);
  if (!body) return json({error: "invalid"}, 400);

  const action = url.pathname.split("/").at(-1);
  const db = env.DB;
  try {
    if (action === "logout") {
      const token = dailyCookieValue(request);
      if (token) await db.prepare("DELETE FROM daily_sessions WHERE token_hash = ?")
        .bind(await dailyPlayer("session:" + token)).run();
      const result = json({ok: true});
      result.headers.set("Set-Cookie", dailyCookie("", 0));
      return result;
    }
    if (action === "profile") return await dailyChangeProfile(request, db, body);
    if (!["register", "login"].includes(action)) return json({error: "invalid"}, 404);

    const name = typeof body.username === "string" ? body.username.trim() : "";
    if (!/^[a-z0-9_-]{3,24}$/i.test(name)) return json({error: "invalid_login"}, 400);
    const password = body.password;
    if (typeof password !== "string" || password.length < 12 || password.length > 128) {
      return json({error: action === "register" ? "invalid_password" : "invalid_credentials"}, 400);
    }
    if (!env.DAILY_AUTH_LIMITER) return json({error: "auth_unavailable"}, 503);
    const address = request.headers.get("CF-Connecting-IP") ?? "unknown";
    const login = name.toLowerCase();
    const checks = await Promise.all([
      env.DAILY_AUTH_LIMITER.limit({key: await dailyPlayer("auth-address:" + address)}),
      env.DAILY_AUTH_LIMITER.limit({key: await dailyPlayer("auth-login:" + login)})
    ]);
    if (checks.some(check => !check.success)) return json({error: "auth_rate"}, 429);

    if (action === "register") {
      const player = await dailyPlayer("account:" + crypto.randomUUID());
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const hash = await dailyPasswordHash(password, salt, dailyPasswordIterations);
      const account = await db.prepare(
        "INSERT INTO daily_accounts (login_name, player, password_salt, password_hash, password_iterations) " +
        "VALUES (?, ?, ?, ?, ?) ON CONFLICT(login_name) DO NOTHING RETURNING player"
      ).bind(login, player, dailyHex(salt), dailyHex(hash), dailyPasswordIterations).first();
      if (!account) return json({error: "username_taken"}, 409);
      return await dailyCreateSession(request, db, player, name);
    }

    const account = await db.prepare("SELECT player, password_salt, password_hash, password_iterations " +
      "FROM daily_accounts WHERE login_name = ?").bind(login).first();
    const salt = account ? dailyFromHex(account.password_salt) : new Uint8Array(16);
    const hash = await dailyPasswordHash(password, salt, account?.password_iterations ?? dailyPasswordIterations);
    const expected = account ? dailyFromHex(account.password_hash) : new Uint8Array(32);
    if (!crypto.subtle.timingSafeEqual(hash, expected) || !account) return json({error: "invalid_credentials"}, 401);
    return await dailyCreateSession(request, db, account.player, name);
  } catch (error) {
    console.error("Daily Quest sign-in unavailable", error?.name);
    return json({error: "auth_unavailable"}, 503);
  }
}
