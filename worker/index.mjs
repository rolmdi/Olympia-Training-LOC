const maxReportBytes = 12000;
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function json(data, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

async function parseReport(request) {
  if (!request.body || Number(request.headers.get("Content-Length")) > maxReportBytes) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(text + decoder.decode());
      size += value.byteLength;
      if (size > maxReportBytes) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function sheetDeliveryFailed(reason, status) {
  console.error("Google Sheets report delivery:", reason, status ?? "");
  return false;
}

function sheetsWebhook(value) {
  try {
    const url = new URL(value.trim());
    const pathname = url.pathname.replace(/\/$/, "");
    if (url.origin !== "https://script.google.com" || url.username || url.password
        || !/^\/(?:macros\/|a\/macros\/[\w.-]+\/|a\/[\w.-]+\/macros\/)s\/[\w-]+\/exec$/.test(pathname)) return null;
    return new URL(pathname, url.origin);
  } catch {
    return null;
  }
}

async function sendReportToSheet(env, id) {
  if (!env.REPORT_SHEETS_URL && !env.REPORT_SHEETS_TOKEN) return false;
  const url = sheetsWebhook(env.REPORT_SHEETS_URL);
  if (!url) return sheetDeliveryFailed("invalid_web_app_url");
  const token = env.REPORT_SHEETS_TOKEN;
  if (typeof token !== "string" || token.length < 32) return sheetDeliveryFailed("invalid_token_configuration");
  try {
    const report = await env.DB.prepare("SELECT * FROM question_reports WHERE id = ?").bind(id).first();
    if (!report) return sheetDeliveryFailed("missing_report");
    const signal = AbortSignal.timeout(8000);
    let response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, report }),
      redirect: "manual",
      signal
    });
    if ([301, 302, 303].includes(response.status)) {
      const redirect = new URL(response.headers.get("Location"), url);
      if (redirect.origin === "https://accounts.google.com") return sheetDeliveryFailed("web_app_requires_sign_in");
      if (redirect.origin !== "https://script.googleusercontent.com") return sheetDeliveryFailed("unexpected_google_redirect", response.status);
      response = await fetch(redirect, { redirect: "manual", signal });
    }
    if (!response.ok) return sheetDeliveryFailed("google_http_error", response.status);
    let receipt;
    try {
      receipt = await response.json();
    } catch {
      return sheetDeliveryFailed("web_app_did_not_return_report_receipt", response.status);
    }
    return receipt?.saved === true || sheetDeliveryFailed("web_app_declined_report");
  } catch (error) {
    return sheetDeliveryFailed(error?.name === "TimeoutError" ? "google_request_timed_out" : "google_request_failed");
  }
}

async function saveReport(request, env, url) {
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { Allow: "POST" } });
  }
  if (request.headers.get("Origin") !== url.origin) return json({ saved: false }, 403);
  if (request.headers.get("Content-Type")?.split(";")[0] !== "application/json") return json({ saved: false }, 415);

  const body = await parseReport(request);
  if (!body || typeof body.id !== "string" || !idPattern.test(body.id)
      || !Number.isInteger(body.questionIndex) || typeof body.reason !== "string"
      || typeof body.suggestion !== "string" || typeof body.playerAnswer !== "string") {
    return json({ saved: false }, 400);
  }
  const { id, questionIndex, playerAnswer, awardedPoints } = body;
  const reason = body.reason.trim();
  const suggestion = body.suggestion.trim();
  let question;
  try {
    question = await getQuestionByIndex(env, url, questionIndex);
  } catch (error) {
    console.error("Unable to load question bank", error?.name);
    return json({ saved: false }, 503);
  }
  if (!question || question.q !== body.question) return json({ saved: false }, 409);
  if (!reason || reason.length > 350 || suggestion.length > 600 || playerAnswer.length > 1000
      || (awardedPoints !== 0 && awardedPoints !== question.p)) {
    return json({ saved: false }, 400);
  }

  try {
    await env.DB.prepare(`
      INSERT INTO question_reports
        (id, submitted_at, game_mode, question, player_answer, correct_answer, awarded_points, reason, suggestion, question_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET question_id = excluded.question_id
      WHERE question_reports.question_id IS NULL AND question_reports.question = excluded.question
    `).bind(
      id, new Date().toISOString(), question.p === 10 ? "Khởi động" : "Về đích",
      question.q, playerAnswer, question.a, awardedPoints, reason, suggestion, question.questionId ?? null
    ).run();
  } catch (error) {
    console.error("Unable to save question report", error?.name);
    return json({ saved: false }, 503);
  }
  const sheetSynced = await sendReportToSheet(env, id);
  return json(sheetSynced ? { saved: true, sheetSynced: true } : { saved: true }, 201);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/reports") return saveReport(request, env, url);
    if (url.pathname === "/api/daily") return dailyQuiz(request, env, url);
    if (cloudflareBuild && url.pathname === "/api/daily/sheet") return dailySheetResults(request, env, url);
    if (cloudflareBuild && url.pathname.startsWith("/api/daily/auth/")) return dailyAuth(request, env, url);
    if (url.pathname === "/api/tutor") return answerWithTutor(request, env, url);
    if (!["GET", "HEAD"].includes(request.method)) {
      return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
    }
    if (cloudflareBuild) return env.ASSETS.fetch(request);
    const contentPath = assetAliases.get(url.pathname);
    const asset = assets.get(contentPath ?? (url.pathname === "/" ? "/index.html" : url.pathname));
    if (!asset) return new Response("Không tìm thấy trang.", { status: 404 });
    return new Response(request.method === "HEAD" ? null : Uint8Array.from(atob(asset.base64), char => char.charCodeAt(0)), {
      headers: {
        "Content-Type": asset.type,
        "Cache-Control": contentPath ? "public, max-age=31536000, immutable" : "no-cache",
        "X-Content-Type-Options": "nosniff"
      }
    });
  }
};
