let questionInfoRequest;

function getQuestionInfo(env, url) {
  questionInfoRequest ??= env.ASSETS.fetch(new Request(new URL(questionAssetPath, url.origin)))
    .then(async response => {
      if (!response.ok) throw new Error("Olympia question asset unavailable");
      const source = (await response.text()).trim();
      const prefix = "window.QUESTION_BANK = ";
      if (!source.startsWith(prefix) || !source.endsWith(";")) {
        throw new Error("Invalid Olympia question asset");
      }
      const questions = JSON.parse(source.slice(prefix.length, -1));
      return questions.map(({ q, a, p, e, questionId }) => ({ q, a, p, e, questionId }));
    }).catch(() => {
      questionInfoRequest = undefined;
      return null;
    });
  return questionInfoRequest;
}
