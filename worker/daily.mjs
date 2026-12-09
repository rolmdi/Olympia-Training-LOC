const dailyQuestionCount = 10;
const dailyDuration = 90000;
const dailyMaxIncidents = 3;
const olympiaOffset = 7 * 60 * 60 * 1000;

async function dailyPlayer(id) {
  const bytes = new TextEncoder().encode("olympia-daily:" + id);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join("");
}

function dailyAnswerText(value) {
  return value.normalize("NFKC").trim().toLocaleLowerCase("vi")
    .replace(/,/g, ".").replace(/\s+/g, " ").replace(/[.!?]+$/, "")
    .normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d");
}

function dailyQuestionsFor(day) {
  const dayIndex = Math.floor(Date.parse(day) / 86400000);
  return privateDailySets[dayIndex % privateDailySets.length];
}

async function dailyQuiz(request, env, url) {
  if (request.method !== "POST") return new Response(null, {status:405, headers:{Allow:"POST"}});
  if (request.headers.get("Origin") !== url.origin) return json({error:"forbidden"},403);
  if (request.headers.get("Content-Type")?.split(";")[0] !== "application/json") return json({error:"invalid"},415);
  const userId = request.headers.get("oai-authenticated-user-id");
  if (!userId) return json({error:"sign_in"},401);
  if (!privateDailySets.length) return json({error:"no_questions"},503);

  const body = await parseReport(request);
  if (!body || !["status","start","answer","incident"].includes(body.action) ||
      !idPattern.test(body.browserId ?? "") ||
      (body.action === "answer" && (!Number.isInteger(body.position) || body.position < 0 ||
        body.position >= dailyQuestionCount || typeof body.answer !== "string" || body.answer.length > 300)) ||
      (["answer","incident"].includes(body.action) && (!Number.isInteger(body.incidents) ||
        body.incidents < 0 || body.incidents > dailyMaxIncidents))) return json({error:"invalid"},400);

  const now = Date.now();
  const day = new Date(now + olympiaOffset).toISOString().slice(0,10);
  const endOfDay = Date.parse(day) + 86400000 - olympiaOffset;
  const questions = dailyQuestionsFor(day);
  try {
    const player = await dailyPlayer(userId);
    const db = env.DB;
    await db.prepare("UPDATE daily_attempts SET status = 'finished' WHERE player = ? AND status = 'active' AND deadline <= ?")
      .bind(player, now).run();
    const find = () => db.prepare("SELECT browser_id, deadline, position, points, incidents, status FROM daily_attempts WHERE day = ? AND player = ?")
      .bind(day, player).first();
    if (body.action === "start") {
      if (now + dailyDuration > endOfDay && !await find()) return json({error:"day_ending"},409);
      await db.prepare("INSERT INTO daily_attempts (day, player, browser_id, deadline) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING")
        .bind(day, player, body.browserId, now + dailyDuration).run();
    }
    let attempt = await find();
    if (attempt?.status === "active" && attempt.browser_id !== body.browserId) return json({error:"other_tab"},409);

    if (attempt?.status === "active" && ["answer","incident"].includes(body.action)) {
      // The browser retries the same cumulative count after a disconnect.
      await db.prepare("UPDATE daily_attempts SET incidents = max(incidents, ?), " +
        "status = CASE WHEN max(incidents, ?) >= ? THEN 'void' ELSE status END, " +
        "points = CASE WHEN max(incidents, ?) >= ? THEN 0 ELSE points END " +
        "WHERE day = ? AND player = ? AND browser_id = ? AND status = 'active' AND deadline > ?")
        .bind(body.incidents, body.incidents, dailyMaxIncidents, body.incidents, dailyMaxIncidents, day, player, body.browserId, now).run();
    }
    if (attempt?.status === "active" && body.action === "answer") {
      const answer = dailyAnswerText(body.answer);
      const correct = Boolean(answer) && questions[body.position].answers.some(expected => dailyAnswerText(expected) === answer);
      // Position guards against double submissions and concurrent retries.
      await db.prepare("UPDATE daily_attempts SET position = position + 1, points = points + ?, " +
        "status = CASE WHEN position + 1 = ? THEN 'finished' ELSE status END " +
        "WHERE day = ? AND player = ? AND browser_id = ? AND status = 'active' AND deadline > ? AND position = ?")
        .bind(correct ? 10 : 0, dailyQuestionCount, day, player, body.browserId, now, body.position).run();
    }
    attempt = await find();

    const result = { day, serverNow:now, count:dailyQuestionCount, state:attempt?.status ?? "ready" };
    if (attempt?.status === "active") {
      result.round = { position:attempt.position, deadline:attempt.deadline, incidents:attempt.incidents, question:questions[attempt.position].q };
    } else {
      result.points = attempt?.status === "finished" ? attempt.points : null;
      const total = await db.prepare("SELECT coalesce(sum(points), 0) AS total FROM daily_attempts WHERE player = ? AND status = 'finished'")
        .bind(player).first();
      const leaderboard = await db.prepare("SELECT substr(player,1,8) AS code, points FROM daily_attempts " +
        "WHERE day = ? AND (status = 'finished' OR (status = 'active' AND deadline <= ?)) ORDER BY points DESC, player LIMIT 20")
        .bind(day, now).all();
      result.total = total.total;
      result.code = player.slice(0,8);
      result.leaderboard = leaderboard.results;
    }
    return json(result);
  } catch (error) {
    console.error("Daily Quiz storage error", error?.name);
    return json({error:"unavailable"},503);
  }
}
