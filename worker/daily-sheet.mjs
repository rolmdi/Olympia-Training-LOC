async function dailySheetResults(request, env, url) {
  const secret = env.DAILY_SHEETS_TOKEN;
  if (typeof secret !== "string" || secret.length < 32) return json({error: "not_configured"}, 404);
  if (request.method !== "GET") return new Response(null, {status: 405, headers: {Allow: "GET"}});
  const received = request.headers.get("Authorization") ?? "";
  const expected = "Bearer " + secret;
  const encoder = new TextEncoder();
  const receivedBytes = encoder.encode(received);
  const expectedBytes = encoder.encode(expected);
  if (receivedBytes.length !== expectedBytes.length || !crypto.subtle.timingSafeEqual(receivedBytes, expectedBytes)) {
    return json({error: "forbidden"}, 403);
  }

  const day = url.searchParams.get("day");
  const login = url.searchParams.get("after") ?? "";
  const position = Number(url.searchParams.get("position") ?? 0);
  if (!dailyValidDay(day) || (login !== "" && !/^[a-z0-9_-]{3,24}$/.test(login)) ||
      !Number.isInteger(position) || position < 0 || position > dailyQuestionCount) return json({error: "invalid"}, 400);
  try {
    const count = 250;
    const {results} = await env.DB.prepare("SELECT day, login_name, question_number, question_id, subject, field, question, " +
      "submitted_answer, correct_answer, answer_result, answer_points, counted_points, attempt_points, attempt_status, submitted_at " +
      "FROM daily_answer_overview WHERE day = ? AND attempt_status IN ('finished', 'void') " +
      "AND (login_name, question_number) > (?, ?) ORDER BY login_name, question_number LIMIT ?")
      .bind(day, login, position, count + 1).all();
    const next = results.length > count ? results[count - 1] : null;
    return json({
      rows: results.slice(0, count),
      next: next ? {login: next.login_name, position: next.question_number} : null
    });
  } catch (error) {
    console.error("Daily Quest export unavailable", error?.name);
    return json({error: "unavailable"}, 503);
  }
}
