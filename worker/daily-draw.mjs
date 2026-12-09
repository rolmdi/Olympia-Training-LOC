function dailyPick(count) {
  const values = new Uint32Array(1);
  const limit = 2 ** 32 - (2 ** 32 % count);
  do crypto.getRandomValues(values); while (values[0] >= limit);
  return values[0] % count;
}

async function dailyCloudflareQuestions(env, url, day, create) {
  const find = () => env.DB.prepare("SELECT questions FROM daily_question_sets WHERE day = ?").bind(day).first();
  const existing = await find();
  if (existing || !create) return existing && JSON.parse(existing.questions);

  const indexes = dailyPools.map(pool => pool[dailyPick(pool.length)]);
  for (let index = indexes.length - 1; index > 0; index--) {
    const other = dailyPick(index + 1);
    [indexes[index], indexes[other]] = [indexes[other], indexes[index]];
  }
  const selected = await Promise.all(indexes.map(index => getQuestionByIndex(env, url, index)));
  const questions = selected.map(row => ({
    q: row.q, s: row.s, field: row.field, questionId: row.questionId,
    answers: [row.a, ...(row.alias ?? [])]
  }));
  await env.DB.prepare("INSERT INTO daily_question_sets (day, questions) VALUES (?, ?) ON CONFLICT DO NOTHING")
    .bind(day, JSON.stringify(questions)).run();
  return JSON.parse((await find()).questions);
}
