import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const loadFile = name => readFileSync(new URL("../dist/" + name, import.meta.url), "utf8");
const context = {};
runInNewContext(loadFile("vcnv-engine.js"), context);
const api = context.vcnvEngine;
const { PHASES } = api;
const plain = value => structuredClone(value);

function makeMatch(id, cnv = "MẶT TRỜI", hasImage = true, season = 17) {
  return {
    id,
    matchCode: id.toUpperCase(),
    season,
    seasonLabel: "O" + season,
    sheet: season <= 21 ? "O17 - O21" : "O22 - O26",
    stt: "1",
    cnv,
    cnvCharCount: api.getDisplayChars(cnv).length,
    cnvHasDigits: /\d/.test(cnv),
    imageUrl: hasImage ? "https://static.wikia.nocookie.net/example.png" : null,
    imageFallbackUrl: null,
    hasImage,
    rows: [1, 2, 3, 4].map(order => ({
      order,
      label: String(order),
      question: "Một hai ba bốn năm sáu bảy tám chín mười mười-một mười-hai",
      charCount: 4,
      answer: order === 1 ? "SƯ TỬ" : order === 2 ? "60" : order === 3 ? "HÒA" : "COVID-19",
      displayChars: api.getDisplayChars(order === 1 ? "SƯ TỬ" : order === 2 ? "60" : order === 3 ? "HÒA" : "COVID-19"),
      audioUrl: null,
      hasAudio: false
    })),
    center: {
      order: 5,
      label: "Ô trung tâm",
      question: "Một hai ba bốn năm sáu",
      charCount: 4,
      answer: "1009",
      displayChars: ["1", "0", "0", "9"],
      audioUrl: null,
      hasAudio: false
    }
  };
}

test("constants match Về đích and VCNV rules", () => {
  assert.equal(api.READING_WORDS_PER_SECOND, 6);
  assert.equal(api.ROW_ANSWER_SEC, 15);
  assert.equal(api.CNV_BUZZ_SEC, 10);
  assert.equal(api.ROW_POINTS, 10);
  assert.deepEqual([...api.CNV_POINTS_BY_RESOLVED], [70, 60, 50, 40, 30, 20]);
  assert.equal(api.getReadingDurationMs("Một hai ba bốn năm sáu"), 1000);
  assert.equal(api.getReadingDurationMs("Một hai ba bốn năm sáu bảy"), 2000);
  assert.equal(api.getReadingDurationMs("  "), 0);
});

test("Vietnamese normalization, tone placement, digits, and display chars", () => {
  assert.equal(api.normalizeAnswer("  HOÀ \n ".normalize("NFD")), "hoà");
  assert.equal(api.normalizeAnswer("HÒA"), "hoà");
  assert.equal(api.isAnswerMatch("hoà", "HÒA"), true);
  assert.equal(api.isAnswerMatch("thuỷ", "THỦY"), true);
  assert.equal(api.isAnswerMatch("sưtử", "SƯ TỬ"), true);
  assert.equal(api.isAnswerMatch("BO", "BÒ"), false);
  assert.equal(api.isAnswerMatch("60", "60"), true);
  assert.equal(api.isAnswerMatch("1009", "1009"), true);
  assert.equal(api.isAnswerMatch("dna", ["ADN", "DNA"]), true);
  assert.equal(api.isAnswerMatch("29/2", "29/2"), true);
  assert.equal(api.isAnswerMatch("", "SƯ TỬ"), false);
  assert.deepEqual([...api.getDisplayChars("sư tử")], ["S", "Ư", "T", "Ử"]);
  assert.deepEqual([...api.getDisplayChars("114")], ["1", "1", "4"]);
  assert.deepEqual([...api.getDisplayChars("COVID-19")], ["C", "O", "V", "I", "D", "-", "1", "9"]);
});

test("filterMatches and pickRandomMatches", () => {
  const pool = [
    makeMatch("v1", "A", true, 17),
    makeMatch("v2", "B", true, 21),
    makeMatch("v3", "C", false, 22),
    makeMatch("v4", "D", false, 26)
  ];
  assert.equal(api.filterMatches(pool).length, 2);
  assert.equal(api.filterMatches(pool, { onlyWithImage: false }).length, 4);
  assert.equal(api.filterMatches(pool, { seasonFilter: "o22-o26", onlyWithImage: false }).length, 2);
  assert.throws(() => api.pickRandomMatches(pool, 0), { name: "RangeError" });
  assert.throws(() => api.pickRandomMatches(pool, 4), { name: "RangeError" });
  const picked = api.pickRandomMatches(pool, 3, { onlyWithImage: false, rng: () => 0 });
  assert.equal(new Set(picked.map(m => m.id)).size, 3);
});

test("exact CNV buzz points for resolvedRounds 0..5 (70..20)", () => {
  const expected = [70, 60, 50, 40, 30, 20];
  for (let resolved = 0; resolved <= 5; resolved++) {
    assert.equal(api.getCnvPoints(resolved), expected[resolved]);
    const s = api.createVcnvSession([makeMatch("m" + resolved, "SOS")]);
    for (let r = 1; r <= resolved; r++) {
      const sel = s.selectRow(r, 0);
      assert.equal(sel.accepted, true);
      assert.equal(s.finishReading(sel.readingDurationMs - 1), false);
      assert.equal(s.finishReading(sel.readingDurationMs), true);
      assert.equal(s.submitRowAnswer("WRONG", sel.readingDurationMs + 1000).accepted, true);
      assert.equal(s.dismissRowReveal(), true);
    }
    const buzz = s.buzzCnv(5000);
    assert.equal(buzz.accepted, true);
    assert.equal(buzz.lockedPoints, expected[resolved]);
    assert.equal(s.submitCnvAnswer("sos", 6000).correct, true);
    const snap = s.getSnapshot(6000);
    assert.equal(snap.phase, PHASES.ROUND_ENDED);
    assert.equal(snap.cnvPoints, expected[resolved]);
    assert.equal(snap.roundScore, expected[resolved]);
    assert.equal(snap.recordable, true);
    assert.deepEqual(plain(snap.imagePieces), { 1: true, 2: true, 3: true, 4: true, center: true });
  }
});

test("row input is strictly locked during READING_QUESTION and buzzing locks 70 before reveal", () => {
  const s = api.createVcnvSession([makeMatch("m1", "SOS")]);
  const sel = s.selectRow(1, 0);
  assert.equal(sel.accepted, true);
  assert.equal(sel.readingDurationMs, 2000);
  assert.deepEqual(plain(s.submitRowAnswer("SƯ TỬ", 500)), { accepted: false, reason: "reading-locked" });

  // Buzz mid-reading and fail -> preserves remaining reading time & disqualifies round
  const buzz = s.buzzCnv(700);
  assert.equal(buzz.lockedPoints, 70);
  const fail = s.submitCnvAnswer("SAI", 2700);
  assert.equal(fail.correct, false);
  assert.equal(fail.disqualified, true);
  const after = s.getSnapshot(2700);
  assert.equal(after.phase, PHASES.READING_QUESTION);
  assert.equal(after.readingRemainingMs, 1300);
  assert.equal(after.isDisqualified, true);
  assert.equal(after.canBuzz, true);
  assert.equal(after.roundScore, 0);

  // Reading auto-finishes via tick
  const ansSnap = s.tick(4000);
  assert.equal(ansSnap.phase, PHASES.ANSWERING_ROW);
  const rowRes = s.submitRowAnswer("SƯ TỬ", 5000);
  assert.equal(rowRes.accepted, true);
  assert.equal(rowRes.result.correct, true);
  assert.equal(rowRes.result.points, 0);
  assert.equal(s.getSnapshot(5000).imagePieces[1], true);
  assert.equal(s.getSnapshot(5000).roundScore, 0);
});

test("recordRowAnswer holds until 15s timeout and setReadingHold waits for audio", () => {
  const s = api.createVcnvSession([makeMatch("hold", "SOS")]);
  assert.equal(s.getNextAutoRowOrder(), 1);
  s.selectRow(1, 0);
  s.setReadingHold(true, 100);
  // Even after reading words duration (2000ms), readingHold keeps row locked until audio ends!
  assert.equal(s.tick(5000).phase, PHASES.READING_QUESTION);
  assert.equal(s.recordRowAnswer("SƯ TỬ", 5000).reason, "reading-locked");
  // Release hold -> full 15s answering window starts at 6000ms!
  s.setReadingHold(false, 6000);
  assert.equal(s.getSnapshot(6000).phase, PHASES.ANSWERING_ROW);
  assert.equal(s.getSnapshot(6000).answerRemainingMs, 15000);

  // Enter records answer WITHOUT ending timer early
  const rec1 = s.recordRowAnswer("lúa", 7000);
  assert.equal(rec1.accepted, true);
  assert.equal(rec1.answer, "LÚA");
  assert.equal(s.getSnapshot(7000).phase, PHASES.ANSWERING_ROW);
  assert.equal(s.recordRowAnswer("sư tử", 8000).answer, "SƯ TỬ");
  assert.equal(s.recordRowAnswer("", 8500, { isRepeat: true }).reason, "repeat");
  assert.equal(s.getSnapshot(8500).pendingRowAnswer, "SƯ TỬ");

  // Grades pendingRowAnswer when 15s finishes (6000 + 15000 = 21000)
  const ended = s.tick(21000);
  assert.equal(ended.phase, PHASES.REVEALING_ROW);
  assert.equal(ended.lastRowResult.correct, true);
  assert.equal(ended.lastRowResult.userAnswer, "SƯ TỬ");
  assert.equal(ended.roundScore, 10);
});

test("buzzing mid-ANSWERING_ROW pauses timer, resumes on failure, and center stays locked until 1..4 resolved", () => {
  const s = api.createVcnvSession([makeMatch("m1", "114")]);
  assert.equal(s.selectRow(5, 0).reason, "center-locked");
  s.selectRow(1, 0);
  s.finishReading(2000);
  assert.equal(s.getSnapshot(7000).answerRemainingMs, 10000);

  s.buzzCnv(7000);
  assert.equal(s.getSnapshot(11000).answerRemainingMs, 10000);
  s.submitCnvAnswer("999", 11000);
  const resumed = s.getSnapshot(11000);
  assert.equal(resumed.phase, PHASES.ANSWERING_ROW);
  assert.equal(resumed.answerRemainingMs, 10000);
  assert.equal(resumed.isDisqualified, true);
  assert.equal(resumed.canBuzz, true);

  s.submitRowAnswer("SƯ TỬ", 12000);
  s.dismissRowReveal();
  assert.equal(s.selectRow(5, 12000).reason, "center-locked");

  for (const r of [2, 3, 4]) {
    s.selectRow(r, 12000);
    s.finishReading(14000);
    s.submitRowAnswer("WRONG", 15000);
    s.dismissRowReveal();
  }
  assert.equal(s.getSnapshot(15000).canOpenCenter, true);
  assert.equal(s.selectRow(5, 15000).accepted, true);
  assert.equal(s.getSnapshot(15000).canOpenCenter, false);
  assert.equal(s.finishReading(15500), false);
  assert.equal(s.finishReading(16000), true);
  s.submitRowAnswer("1009", 17000);
  assert.equal(s.getSnapshot(17000).imagePieces.center, true);
  s.dismissRowReveal();
  const afterAllRows = s.getSnapshot(17000);
  assert.equal(afterAllRows.phase, PHASES.IDLE);
  assert.equal(afterAllRows.canBuzz, true);
  assert.equal(s.giveUpRound(), true);
  const ended = s.getSnapshot(17000);
  assert.equal(ended.phase, PHASES.ROUND_ENDED);
  assert.equal(ended.roundEndReason, "disqualified_finished");
  assert.equal(ended.roundScore, 0);
});

test("wrong CNV buzz preserves prior row points while allowing practice retry for 0đ", () => {
  const s = api.createVcnvSession([makeMatch("keep", "DIÊM")]);
  // Row 1 right (+10)
  s.selectRow(1, 0);
  s.finishReading(2000);
  s.submitRowAnswer("SƯ TỬ", 3000);
  s.dismissRowReveal();
  assert.equal(s.getSnapshot(3000).roundScore, 10);

  // Wrong CNV buzz -> keeps 10đ from row 1 and keeps CNV unlocked for practice!
  s.buzzCnv(4000);
  s.submitCnvAnswer("SAI", 5000);
  const after = s.getSnapshot(5000);
  assert.equal(after.isDisqualified, true);
  assert.equal(after.rowPointsTotal, 10);
  assert.equal(after.roundScore, 10);
  assert.equal(after.canBuzz, true);

  // Row 2 right after wrong CNV -> awards 0 additional points, stays at 10đ!
  s.selectRow(2, 6000);
  s.finishReading(8000);
  s.submitRowAnswer("60", 9000);
  assert.equal(s.getSnapshot(9000).roundScore, 10);
  assert.equal(s.getSnapshot(9000).lastRowResult.points, 0);
  s.dismissRowReveal();

  // Retry CNV buzz -> accepted, correct, cnvPoints = 0, roundScore stays 10!
  const retryBuzz = s.buzzCnv(10000);
  assert.equal(retryBuzz.accepted, true);
  assert.equal(retryBuzz.lockedPoints, 0);
  const retryRes = s.submitCnvAnswer("DIÊM", 11000);
  assert.equal(retryRes.accepted, true);
  assert.equal(retryRes.correct, true);
  const done = s.getSnapshot(11000);
  assert.equal(done.cnvSolved, true);
  assert.equal(done.cnvPoints, 0);
  assert.equal(done.roundScore, 10);
});

test("3-CNV session accumulates valid rounds and keeps prior row points on wrong CNV", () => {
  const s = api.createVcnvSession([
    makeMatch("r1", "DIÊM"),
    makeMatch("r2", "SÁCH"),
    makeMatch("r3", "114", false, 22)
  ]);

  // Round 1: row 1 right (+10) + buzz CNV (+60) = 70
  s.selectRow(1, 0);
  s.finishReading(2000);
  s.submitRowAnswer("SƯ TỬ", 3000);
  s.dismissRowReveal();
  s.buzzCnv(4000);
  s.submitCnvAnswer("diêm", 5000);
  assert.equal(s.getSnapshot(5000).roundScore, 70);
  assert.equal(s.nextRound(), true);

  // Round 2: disqualified with 0 prior rows (0 pts)
  s.buzzCnv(0);
  s.submitCnvAnswer("", 10001, { timedOut: true });
  s.giveUpRound();
  assert.equal(s.getSnapshot(10001).roundResults[1].roundScore, 0);
  assert.equal(s.nextRound(), true);

  // Round 3: immediate buzz from IDLE (+70)
  s.buzzCnv(0);
  s.submitCnvAnswer("114", 1000);
  assert.equal(s.getSnapshot(1000).roundScore, 70);
  assert.equal(s.nextRound(), true);
  assert.equal(s.getSnapshot(1000).phase, PHASES.SESSION_ENDED);
  assert.equal(s.getSnapshot(1000).sessionTotalScore, 140);
});

test("late buzz and late CNV submit enforce expired deadlines before next tick", () => {
  const s = api.createVcnvSession([makeMatch("late", "SOS")]);
  s.selectRow(1, 0);
  s.finishReading(2000);
  // Buzzing exactly at row timeout (17000ms = 2000 + 15000) resolves row 1 first -> locks 60, not 70!
  const buzz = s.buzzCnv(17000);
  assert.equal(buzz.accepted, true);
  assert.equal(buzz.lockedPoints, 60);
  // Submitting correct CNV at buzz expiry (27000ms) rejects late answer and disqualifies!
  const late = s.submitCnvAnswer("SOS", 27000);
  assert.equal(late.accepted, false);
  assert.equal(late.reason, "timeout");
  assert.equal(late.disqualified, true);
  assert.equal(s.getSnapshot(27000).isDisqualified, true);
});

test("giveUpRound works mid-ANSWERING_ROW, keeps prior row points, and reveals all pieces and rows", () => {
  const s = api.createVcnvSession([makeMatch("giveup", "DIÊM")]);
  // Solve row 1 (+10đ)
  s.selectRow(1, 0);
  s.finishReading(2000);
  s.submitRowAnswer("SƯ TỬ", 3000);
  s.dismissRowReveal();
  // Enter row 2 answering phase, then give up
  s.selectRow(2, 4000);
  s.finishReading(6000);
  assert.equal(s.getSnapshot(6000).phase, PHASES.ANSWERING_ROW);

  assert.equal(s.giveUpRound(), true);
  const snap = s.getSnapshot(7000);
  assert.equal(snap.phase, PHASES.ROUND_ENDED);
  assert.equal(snap.roundEndReason, "gave_up");
  assert.equal(snap.roundScore, 10);
  assert.equal(snap.cnvSolved, false);
  assert.deepEqual(plain(snap.imagePieces), { 1: true, 2: true, 3: true, 4: true, center: true });
  assert.equal(snap.rowStates[0].status, "correct");
  assert.equal(snap.rowStates[1].status, "revealed");
  assert.equal(snap.rowStates[2].status, "revealed");
  assert.equal(snap.rowStates[3].status, "revealed");
  assert.equal(snap.rowStates[4].status, "revealed");
  assert.equal(s.giveUpRound(), false);
});

test("generated dist/vcnv-data.js integrity (no window global required)", () => {
  const sandbox = {};
  runInNewContext(loadFile("vcnv-data.js"), sandbox);
  const { matches, stats } = sandbox.VCNV_DATA;
  assert.equal(matches.length, 520);
  assert.equal(stats.completeMatches, 520);
  assert.equal(stats.withImage + stats.withoutImage, 520);
  assert.ok(stats.withImage >= 500);
  const ids = new Set();
  for (const m of matches) {
    assert.ok(!ids.has(m.id), `duplicate id ${m.id}`);
    ids.add(m.id);
    assert.ok(!/\.0+$/.test(m.cnv), `cnv has .0: ${m.cnv}`);
    assert.equal(m.rows.length, 4);
    assert.equal(m.center.order, 5);
    if (m.imageUrl !== null) assert.ok(m.imageUrl.startsWith("https://"));
    for (const item of [...m.rows, m.center]) {
      assert.ok(item.question.length > 0);
      assert.ok(item.answer.length > 0);
      assert.ok(!/\.0+$/.test(item.answer), `answer has .0: ${item.answer}`);
      if (item.audioUrl !== null) assert.match(item.audioUrl, /^https:\/\//);
    }
  }
});
