let questionSourceRequest;

function getQuestionSource(env, url) {
  questionSourceRequest ??= env.ASSETS.fetch(new Request(new URL(questionAssetPath, url.origin)))
    .then(response => {
      if (!response.ok) throw new Error("Olympia question asset unavailable");
      return response.text();
    }).catch(error => {
      questionSourceRequest = undefined;
      throw error;
    });
  return questionSourceRequest;
}

async function getQuestionByIndex(env, url, index) {
  if (index < 0) return null;
  const source = await getQuestionSource(env, url);
  // The question asset has a header followed by one JSON object per line.
  let start = 0;
  for (let line = 0; line <= index; line++) {
    const newline = source.indexOf("\n", start);
    if (newline === -1) return null;
    start = newline + 1;
  }
  const end = source.indexOf("\n", start);
  const row = source.slice(start, end === -1 ? source.length : end).trimEnd().replace(/,$/, "");
  return row.startsWith("{") ? JSON.parse(row) : null;
}
