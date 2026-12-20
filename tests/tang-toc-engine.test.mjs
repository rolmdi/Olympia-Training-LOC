import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = name => readFileSync(new URL("../dist/" + name, import.meta.url), "utf8");
const context = {};
runInNewContext(source("tang-toc-engine.js"), context);
const api = context.tangTocEngine;
const plain = value => structuredClone(value);

test("season durations and video extension", () => {
  for (const season of [17, 21, 22, 25, 26, 27]) {
    const expected = season <= 21 ? [30,30,30,30] : season <= 25 ? [10,20,30,40] : [20,20,30,30];
    assert.deepEqual(plain(api.getSeasonDurations(season)), expected);
  }
  for (const invalid of [16, 17.5, NaN, Infinity, null, "22"]) {
    assert.throws(() => api.getSeasonDurations(invalid), { name: "RangeError" });
  }
  for (const video of [null, 8, 12, Infinity, NaN]) assert.equal(api.resolveQuestionDuration(22, 1, video), 10);
  assert.equal(api.resolveQuestionDuration(22, 1, 12.01), 13);
  assert.equal(api.resolveQuestionDuration(26, 4, 34.6), 35);
});

for (const T of [10, 20, 30, 40]) {
  test("exact scoring bands for " + T + "s", () => {
    for (const [t, points] of [[0,40],[T/4-.01,40],[T/4,30],[T/2-.01,30],[T/2,20],
      [3*T/4-.01,20],[3*T/4,10],[T,10],[T+.01,0],[null,0],[undefined,0],[-1,0],[NaN,0],[Infinity,0]]) {
      assert.equal(api.scoreAnswer(true, t, T), points);
      assert.deepEqual(plain(api.getCurrentBand(t, T)), { points, bandIndex: 4 - points / 10 });
    }
    assert.equal(api.scoreAnswer(false, 0, T), 0);
  });
}

test("NFC, accents, aliases and time formatting", () => {
  const q = { answerText: "Hà Nội", acceptedAnswers: ["HN"] };
  assert.equal(api.normalizeAnswer("  HÀ \n NỘI ".normalize("NFD")), "hà nội");
  assert.equal(api.isAnswerCorrect(" hà  NỘI ", q), true);
  assert.equal(api.isAnswerCorrect("hn", q), true);
  assert.equal(api.isAnswerCorrect("Ha Noi", q), false);
  q.acceptedAnswers.push("Ha Noi", "");
  assert.equal(api.isAnswerCorrect("ha noi", q), true);
  assert.equal(api.isAnswerCorrect(" ", q), false);
  assert.equal(api.roundCentiseconds(1.456), 1.46);
  assert.equal(api.formatTimeSec(1.45), "1.45");
  assert.equal(api.formatTimeSec(2), "2.00");
});

test("season pools, exclusions and code lookup", () => {
  const pool = [17,21,22,25,26,27].map(season => ({
    season, matchCode: "x11 - O" + season, id: "tt-x11-o" + season
  }));
  assert.deepEqual(api.filterMatches(pool, "all"), pool);
  for (const [i, filter] of ["o17-o21","o22-o25","o26"].entries()) {
    assert.deepEqual(api.filterMatches(pool, filter), pool.slice(2*i, 2*i+2));
  }
  const excludeIds = [pool[0].id];
  assert.equal(api.pickRandomMatch(pool, "o17-o21", { excludeIds, rng: () => 0 }), pool[1]);
  excludeIds.push(pool[1].id);
  assert.equal(api.pickRandomMatch(pool, "o17-o21", { excludeIds, rng: () => 0 }), pool[0]);
  assert.equal(api.pickRandomMatch(pool.slice(0,2), "o26"), null);
  assert.equal(api.findMatchByCode(pool, " X11 -- o17 "), pool[0]);
  assert.equal(api.findMatchByCode(pool, "TT - X11-O26"), pool[4]);
  assert.equal(api.findMatchByCode(pool, "x11"), null);
  assert.equal(api.compactMatchKey("TT - X11—O26"), "ttx11o26");
  assert.equal(api.compactMatchKey(pool[0].id), "ttx11o17");
});

const fixture = { season: 22, questions: [1,2,3,4].map(order => ({ id: "q" + order, order, answerText: "Ngô" })) };

test("overwrite, repeat, clear, timeout and lock", () => {
  assert.throws(() => api.createTangTocSession({ ...fixture, questions: fixture.questions.slice(1) }));
  assert.throws(() => api.createTangTocSession({ ...fixture, questions: [...fixture.questions].reverse() }));
  const s = api.createTangTocSession(fixture);
  assert.equal(s.submitInput("Ngô", 0).accepted, false);
  s.startRound();
  s.beginTimer(1000);
  assert.equal(s.getElapsedSec(0), 0);
  assert.equal(s.submitInput("Lúa", 2450).answeredAtSec, 1.45);
  assert.equal(s.submitInput("hà nội", 3000).answer, "HÀ NỘI");
  assert.deepEqual(plain(s.submitInput(" Ngô ", 7450)),
    { accepted: true, cleared: false, answer: "NGÔ", answeredAtSec: 6.45 });
  assert.equal(s.submitInput("", 7500, { isRepeat: true }).accepted, false);
  assert.equal(s.getSnapshot(7500).answer, "NGÔ");
  assert.deepEqual(plain(s.submitInput(" ", 7600)),
    { accepted: true, cleared: true, answer: null, answeredAtSec: null });
  assert.equal(s.submitInput("Ngô", 11001).reason, "timeout");
  assert.equal(s.getCurrentResult().answer, null);
  assert.equal(s.getTotalScore(), 0);
  assert.equal(s.submitInput("Ngô", 11002).accepted, false);
  s.advanceToReveal();
  s.nextQuestion();
  s.beginTimer(12000, 22.5);
  assert.equal(s.getRemainingSec(12000), 23);
  assert.equal(s.submitInput("Ngô", 35000).accepted, true);
  assert.equal(s.submitInput("Lúa", 35001).reason, "timeout");
  assert.equal(s.getTotalScore(), 10);
});

test("four automatic grades and 160 points", () => {
  const s = api.createTangTocSession(fixture);
  const phase = () => s.getSnapshot(0).phase;
  assert.equal(phase(), "intro");
  s.startRound();
  for (let i = 0; i < 4; i++) {
    assert.equal(phase(), "showing");
    assert.equal(s.getCurrentQuestion().order, i + 1);
    s.beginTimer(0);
    assert.equal(phase(), "running");
    assert.equal(s.getRemainingSec(1450), 10*(i+1)-1.45);
    s.submitInput("Ngô", 1450);
    const result = s.lockTimeout();
    assert.equal(result.correct, true);
    assert.equal(s.lockTimeout(), result);
    assert.equal(phase(), "answer-showing");
    assert.equal(s.getTotalScore(), 40*(i+1));
    s.advanceToReveal();
    assert.equal(phase(), "reveal");
    s.nextQuestion();
  }
  assert.equal(phase(), "summary");
  assert.equal(s.getTotalScore(), 160);
});

test("pause/resume and exact timeout boundary", () => {
  const s = api.createTangTocSession(fixture);
  s.startRound();
  s.beginTimer(0);
  assert.equal(s.getRemainingSec(9996), 0.01);
  assert.equal(s.isTimedOut(9996), false);
  assert.equal(s.submitInput("Ngô", 9996).accepted, true);
  assert.equal(s.pauseTimer(10000), true);
  assert.equal(s.getSnapshot(15000).paused, true);
  assert.equal(s.isTimedOut(15000), false);
  assert.equal(s.submitInput("", 15000).reason, "paused");
  assert.equal(s.resumeTimer(15000), true);
  assert.equal(s.isTimedOut(15000), false);
  assert.equal(s.getRemainingSec(15000), 0);
  assert.equal(s.isTimedOut(15001), true);
  assert.equal(s.submitInput("", 15001).reason, "timeout");
  assert.equal(s.getCurrentResult().answer, "NGÔ");
});

test("generated question bank", () => {
  const window = {};
  runInNewContext(source("tang-toc-data.js"), { window });
  const { matches, stats } = window.TANG_TOC_DATA;
  assert.ok(matches.length > 0);
  assert.equal(matches.length, stats.completeMatches);
  const ids = new Set();
  for (const match of matches) {
    assert.ok(Number.isInteger(match.season) && match.season >= 17 && match.season <= 26);
    assert.deepEqual(Array.from(match.questions, q => q.order), [1,2,3,4]);
    for (const q of match.questions) {
      assert.ok(!ids.has(q.id));
      ids.add(q.id);
      assert.match(q.mediaUrl, /^https?:\/\//);
      if (q.answerImageUrl !== null) assert.match(q.answerImageUrl, /^https?:\/\//);
      assert.ok(q.acceptedAnswers.includes(q.answerText));
    }
  }
});
