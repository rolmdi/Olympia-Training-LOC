import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";

const probes = process.argv[2] ? JSON.parse(readFileSync(process.argv[2], "utf8")) : [];
const elements = new Map();
function element(selector) {
  if (!elements.has(selector)) {
    elements.set(selector, {
      dataset: {}, style: {}, querySelector: element,
      addEventListener() {}, focus() {}, toggleAttribute() {}
    });
  }
  return elements.get(selector);
}

const context = createContext({
  document: {
    body: element("body"), querySelector: element, querySelectorAll: () => [],
    addEventListener() {}, dispatchEvent() {}
  },
  CustomEvent, window: {}, probes
});
for (const asset of ["questions.js", "appeal-patches.js", "chemistry.js", "sound.js", "app.js"]) {
  runInContext(readFileSync(new URL(`../dist/${asset}`, import.meta.url), "utf8"), context, { filename: asset });
}

const { total, unique, canonicalErrors, results } = runInContext(`(() => {
  const bank = window.QUESTION_BANK;
  const byId = new Map(bank.map(question => [question.questionId, question]));
  return {
    total: bank.length,
    unique: byId.size,
    canonicalErrors: bank.filter(question => !matchesAnswer(question.a, question)).map(q => q.questionId),
    results: probes.map(({ questionId, answer, correct }) => {
      const question = byId.get(questionId);
      return { questionId, answer, expected: correct, actual: question && matchesAnswer(answer, question) };
    })
  };
})()`, context);

assert.equal(unique, total, "Duplicate question IDs");
assert.equal(canonicalErrors.length, 0, `Canonical answers rejected: ${canonicalErrors.join(", ")}`);
for (const { questionId, answer, expected, actual } of results) {
  assert.equal(typeof expected, "boolean", questionId);
  assert.equal(actual, expected, `${questionId} · ${JSON.stringify(answer)}`);
}
console.log(`Verified ${total} canonical answers and ${results.length} appeal checks.`);
