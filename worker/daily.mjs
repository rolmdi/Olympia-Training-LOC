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

function dailyValidDay(day) {
  return typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day;
}

async function dailyResults(env, url, player, day, now, allowVoidReview) {
  const db = env.DB;
  const [rank, attempt] = await Promise.all([
    db.prepare("SELECT account.login_name AS username, a.points, a.player = ? AS self FROM daily_attempts a " +
      "JOIN daily_accounts account ON account.player = a.player WHERE a.day = ? " +
      "AND (a.status = 'finished' OR (a.status = 'active' AND a.deadline <= ?)) ORDER BY a.points DESC, account.login_name LIMIT 20")
      .bind(player, day, now).all(),
    db.prepare("SELECT status, position, points FROM daily_attempts WHERE day = ? AND player = ?")
      .bind(day, player).first()
  ]);
  const result = {day, leaderboard: rank.results, ownState:attempt?.status ?? null,
    ownPoints:attempt?.status === "finished" ? attempt.points : null};
  if (attempt?.status !== "finished" && !(allowVoidReview && attempt?.status === "void")) return result;
  const [questions, answers] = await Promise.all([
    dailyCloudflareQuestions(env, url, day, false),
    db.prepare("SELECT position, submitted_answer, answer_result, answer_points FROM daily_attempt_answers WHERE day = ? AND player = ?")
      .bind(day, player).all()
  ]);
  if (!questions) return result;
  const byPosition = new Map(answers.results.map(row => [row.position, row]));
  result.review = questions.map((question, position) => {
    const row = byPosition.get(position);
    return {
      question: question.q, correctAnswer: question.answers[0], answer: row?.submitted_answer ?? null,
      result: row?.answer_result ?? (position < attempt.position ? "unrecorded" : "unanswered"),
      points: row ? (attempt.status === "void" ? 0 : row.answer_points) : null
    };
  });
  return result;
}

async function dailyQuiz(request, env, url) {
  if (request.method !== "POST") return new Response(null, {status:405, headers:{Allow:"POST"}});
  if (request.headers.get("Origin") !== url.origin) return json({error:"forbidden"},403);
  if (request.headers.get("Content-Type")?.split(";")[0] !== "application/json") return json({error:"invalid"},415);
  const userId = cloudflareBuild ? null : request.headers.get("oai-authenticated-user-id");
  if (!cloudflareBuild && !userId) return json({error:"sign_in"},401);
  if (!cloudflareBuild && !privateDailySets.length) return json({error:"no_questions"},503);

  const body = await parseReport(request);
  if (!body || !["status","start","answer","incident","history"].includes(body.action) ||
      !idPattern.test(body.browserId ?? "") ||
      (body.action === "history" && (!cloudflareBuild || !dailyValidDay(body.day))) ||
      (body.action === "answer" && (!Number.isInteger(body.position) || body.position < 0 ||
        body.position >= dailyQuestionCount || typeof body.answer !== "string" || body.answer.length > 300)) ||
      (["answer","incident"].includes(body.action) && (!Number.isInteger(body.incidents) ||
        body.incidents < 0 || body.incidents > dailyMaxIncidents))) return json({error:"invalid"},400);

  let now = Date.now();
  const day = new Date(now + olympiaOffset).toISOString().slice(0,10);
  const endOfDay = Date.parse(day) + 86400000 - olympiaOffset;
  try {
    const db = env.DB;
    const session = cloudflareBuild ? await dailySessionPlayer(request, db) : null;
    if (cloudflareBuild && !session) return json({error:"sign_in", localAuth:true},401);
    const player = session?.player ?? await dailyPlayer(userId);
    await db.prepare("UPDATE daily_attempts SET status = 'finished' WHERE player = ? AND status = 'active' AND deadline <= ?")
      .bind(player, now).run();
    if (body.action === "history") {
      if (body.day > day) return json({error:"invalid"},400);
      return json(await dailyResults(env, url, player, body.day, now, body.day < day));
    }
    const find = () => db.prepare("SELECT browser_id, deadline, position, points, incidents, status FROM daily_attempts WHERE day = ? AND player = ?")
      .bind(day, player).first();
    if (body.action === "start") {
      if (now + dailyDuration > endOfDay && !await find()) return json({error:"day_ending"},409);
      if (cloudflareBuild) {
        await dailyCloudflareQuestions(env, url, day, true);
        now = Date.now();
        if (now + dailyDuration > endOfDay && !await find()) return json({error:"day_ending"},409);
      }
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
    const getQuestions = () => cloudflareBuild
      ? dailyCloudflareQuestions(env, url, day, false)
      : dailyQuestionsFor(day);
    let questions;
    if (attempt?.status === "active" && body.action === "answer") {
      questions = await getQuestions();
      if (!questions) return json({error:"no_questions"},503);
      const question = questions[body.position];
      const answer = dailyAnswerText(body.answer);
      const correct = Boolean(answer) && question.answers.some(expected => dailyAnswerText(expected) === answer);
      const points = correct ? 10 : 0;
      // The same guard protects the answer history and the score during concurrent retries.
      const currentTurn = "WHERE day = ? AND player = ? AND browser_id = ? AND status = 'active' AND deadline > ? AND position = ?";
      const turn = [day, player, body.browserId, now, body.position];
      const update = db.prepare("UPDATE daily_attempts SET position = position + 1, points = points + ?, " +
        "status = CASE WHEN position + 1 = ? THEN 'finished' ELSE status END " + currentTurn)
        .bind(points, dailyQuestionCount, ...turn);
      if (cloudflareBuild) {
        const answerResult = correct ? "correct" : body.answer.trim() ? "incorrect" : "skipped";
        const record = db.prepare("INSERT INTO daily_attempt_answers (day, player, position, question_id, subject, field, " +
          "question, submitted_answer, correct_answer, answer_result, answer_points, submitted_at) " +
          "SELECT day, player, position, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM daily_attempts " + currentTurn)
          .bind(question.questionId ?? null, question.s ?? null, question.field ?? null, question.q, body.answer,
            question.answers[0], answerResult, points, new Date(now).toISOString(), ...turn);
        await db.batch([record, update]);
      } else {
        await update.run();
      }
    }
    attempt = await find();

    const result = { day, serverNow:Date.now(), count:dailyQuestionCount, state:attempt?.status ?? "ready" };
    if (attempt?.status === "active") {
      if (attempt.browser_id !== body.browserId) return json({error:"other_tab"},409);
      questions ??= await getQuestions();
      if (!questions) return json({error:"no_questions"},503);
      result.round = { position:attempt.position, deadline:attempt.deadline, incidents:attempt.incidents, question:questions[attempt.position].q };
    } else {
      result.points = attempt?.status === "finished" ? attempt.points : null;
      const total = await db.prepare("SELECT coalesce(sum(points), 0) AS total FROM daily_attempts WHERE player = ? AND status = 'finished'")
        .bind(player).first();
      result.total = total.total;
      result.code = player.slice(0,8);
      if (cloudflareBuild) {
        result.localAuth = true;
        Object.assign(result, await dailyResults(env, url, player, day, now, false));
      } else {
        const leaderboard = await db.prepare(
          "SELECT substr(player,1,8) AS code, points FROM daily_attempts " +
          "WHERE day = ? AND (status = 'finished' OR (status = 'active' AND deadline <= ?)) ORDER BY points DESC, player LIMIT 20")
          .bind(day, now).all();
        result.leaderboard = leaderboard.results;
      }
    }
    return json(result);
  } catch (error) {
    console.error("Daily Quiz storage error", error?.name);
    return json({error:"unavailable"},503);
  }
}
