const dailySessionCookie = "__Host-olympia-daily";
const dailyVerifierCookie = "__Host-olympia-daily-pkce";
const dailySessionAge = 7 * 86400;

function dailyAuthSettings(env) {
  const url = env.SUPABASE_URL?.trim();
  const key = env.SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url ?? "") || !key) return null;
  return { base: url + "/auth/v1", key, facebook: env.DAILY_FACEBOOK_ENABLED === "true" };
}

function dailyRandomToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, "0")).join("");
}

function dailyCookieValue(request, name) {
  return request.headers.get("Cookie")?.match(new RegExp("(?:^|;\\s*)" + name + "=([a-f0-9]{64})(?:;|$)"))?.[1];
}

function dailyCookie(name, value, age) {
  return name + "=" + value + "; Path=/; Max-Age=" + age + "; HttpOnly; Secure; SameSite=Lax";
}

async function dailySessionPlayer(request, db) {
  const token = dailyCookieValue(request, dailySessionCookie);
  if (!token) return null;
  return db.prepare("SELECT player FROM daily_sessions WHERE token_hash = ? AND expires_at > ?")
    .bind(await dailyPlayer("session:" + token), Date.now()).first();
}

async function dailyAuthCall(settings, path, payload) {
  return fetch(settings.base + path, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
    headers: { apikey: settings.key, "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
}

async function dailyCreateSession(db, response) {
  const user = (await response.json()).user;
  if (!user || typeof user.id !== "string" || !idPattern.test(user.id)) throw new Error("Invalid auth response");
  const player = await dailyPlayer("supabase:" + user.id);
  const token = dailyRandomToken();
  const now = Date.now();
  await db.prepare("INSERT INTO daily_profiles (player) VALUES (?) ON CONFLICT DO NOTHING").bind(player).run();
  await db.prepare("DELETE FROM daily_sessions WHERE expires_at <= ?").bind(now).run();
  await db.prepare("INSERT INTO daily_sessions (token_hash, player, expires_at) VALUES (?, ?, ?)")
    .bind(await dailyPlayer("session:" + token), player, now + dailySessionAge * 1000).run();
  return dailyCookie(dailySessionCookie, token, dailySessionAge);
}

async function dailyFacebook(request, env, url, settings) {
  if (!settings.facebook) return json({ error: "auth_disabled" }, 404);
  const callback = url.pathname.endsWith("/callback");
  if (!callback) {
    const verifier = dailyRandomToken();
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
    const challenge = btoa(String.fromCharCode(...digest)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const authorize = new URL(settings.base + "/authorize");
    authorize.search = new URLSearchParams({
      provider: "facebook", redirect_to: url.origin + "/api/daily/auth/callback",
      code_challenge: challenge, code_challenge_method: "s256"
    });
    return new Response(null, {status: 303, headers: {
      Location: authorize.href, "Set-Cookie": dailyCookie(dailyVerifierCookie, verifier, 600), "Cache-Control": "no-store"
    }});
  }
  const headers = new Headers({ Location: "/?daily=1&login=failed", "Cache-Control": "no-store" });
  headers.append("Set-Cookie", dailyCookie(dailyVerifierCookie, "", 0));
  const verifier = dailyCookieValue(request, dailyVerifierCookie);
  const code = url.searchParams.get("code");
  if (verifier && code && code.length <= 512) {
    try {
      const response = await dailyAuthCall(settings, "/token?grant_type=pkce", {auth_code: code, code_verifier: verifier});
      if (response.ok) {
        headers.append("Set-Cookie", await dailyCreateSession(env.DB, response));
        headers.set("Location", "/?daily=1");
      }
    } catch {
      // The dashboard shows the login error without exposing the provider response.
    }
  }
  return new Response(null, {status: 303, headers});
}

async function dailyAuth(request, env, url) {
  const settings = dailyAuthSettings(env);
  if (!settings) return json({error: "auth_disabled"}, 503);
  const action = url.pathname.split("/").at(-1);
  if (["facebook", "callback"].includes(action)) {
    if (request.method !== "GET") return new Response(null, {status: 405, headers: {Allow: "GET"}});
    return dailyFacebook(request, env, url, settings);
  }
  if (request.method !== "POST") return new Response(null, {status: 405, headers: {Allow: "POST"}});
  if (request.headers.get("Origin") !== url.origin) return json({error: "forbidden"}, 403);
  if (request.headers.get("Content-Type")?.split(";")[0] !== "application/json") return json({error: "invalid"}, 415);
  const body = await parseReport(request);
  if (!body) return json({error: "invalid"}, 400);

  try {
    if (action === "logout") {
      const token = dailyCookieValue(request, dailySessionCookie);
      if (token) await env.DB.prepare("DELETE FROM daily_sessions WHERE token_hash = ?")
        .bind(await dailyPlayer("session:" + token)).run();
      const result = json({ok: true});
      result.headers.set("Set-Cookie", dailyCookie(dailySessionCookie, "", 0));
      return result;
    }
    if (action === "profile") {
      const session = await dailySessionPlayer(request, env.DB);
      if (!session) return json({error: "sign_in", auth: {facebook: settings.facebook}}, 401);
      const name = typeof body.username === "string" ? body.username.normalize("NFKC").trim().replace(/ +/g, " ") : "";
      if ([...name].length > 24 || [...name].length < 2 ||
          !/^[\p{L}\p{N}][\p{L}\p{N}\p{M} _-]*$/u.test(name)) return json({error: "invalid_username"}, 400);
      const key = name.toLocaleLowerCase("vi");
      const result = await env.DB.prepare("UPDATE daily_profiles SET username = ?, username_key = ? WHERE player = ? " +
        "AND NOT EXISTS (SELECT 1 FROM daily_profiles WHERE username_key = ? AND player <> ?) RETURNING username")
        .bind(name, key, session.player, key, session.player).first();
      return result ? json(result) : json({error: "username_taken"}, 409);
    }
    if (!["email", "verify"].includes(action)) return json({error: "invalid"}, 404);
    const email = typeof body.email === "string" ? body.email.trim() : "";
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({error: "invalid_email"}, 400);
    if (action === "email") {
      const response = await dailyAuthCall(settings, "/otp", {email, create_user: true});
      if (response.status === 429) return json({error: "auth_rate"}, 429);
      return response.ok ? json({ok: true}) : json({error: "auth_unavailable"}, 503);
    }
    if (typeof body.code !== "string" || !/^\d{6}$/.test(body.code)) return json({error: "invalid_code"}, 400);
    const response = await dailyAuthCall(settings, "/verify", {email, token: body.code, type: "email"});
    if (response.status === 429) return json({error: "auth_rate"}, 429);
    if (!response.ok) return response.status >= 500 ? json({error: "auth_unavailable"}, 503) : json({error: "invalid_code"}, 400);
    const result = json({ok: true});
    result.headers.set("Set-Cookie", await dailyCreateSession(env.DB, response));
    return result;
  } catch (error) {
    console.error("Daily Quiz sign-in unavailable", error?.name);
    return json({error: "auth_unavailable"}, 503);
  }
}
