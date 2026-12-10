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
    const {results} = await env.DB.prepare(
      "SELECT result.day, result.login_name, result.question_number, result.question_id, result.subject, result.field, " +
      "result.question, result.submitted_answer, result.correct_answer, result.answer_result, result.answer_points, " +
      "result.counted_points, result.attempt_points, result.attempt_status, result.submitted_at, attempt.incidents " +
      "FROM daily_answer_overview result " +
      "JOIN daily_accounts account ON account.login_name = result.login_name " +
      "JOIN daily_attempts attempt ON attempt.day = result.day AND attempt.player = account.player " +
      "WHERE result.day = ? AND result.attempt_status IN ('finished', 'void') " +
      "AND (result.login_name, result.question_number) > (?, ?) ORDER BY result.login_name, result.question_number LIMIT ?")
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
