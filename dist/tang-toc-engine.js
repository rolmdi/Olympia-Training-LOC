(function (root, factory) {
  const api = factory();
  root.tangTocEngine = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function getSeasonDurations(season) {
    if (!Number.isInteger(season) || season < 17) throw new RangeError("Invalid season");
    if (season <= 21) return [30, 30, 30, 30];
    return season <= 25 ? [10, 20, 30, 40] : [20, 20, 30, 30];
  }

  function resolveQuestionDuration(season, order, videoDurationSec) {
    const seconds = getSeasonDurations(season)[order - 1];
    if (!seconds) throw new RangeError("Invalid question order");
    return Number.isFinite(videoDurationSec) && videoDurationSec > seconds + 2
      ? Math.ceil(videoDurationSec) : seconds;
  }

  function filterMatches(matches, seasonFilter = "all") {
    return matches.filter(({ season }) => {
      switch (seasonFilter) {
        case "all": return true;
        case "o17-o21": return season >= 17 && season <= 21;
        case "o22-o25": return season >= 22 && season <= 25;
        case "o26": return season >= 26;
        default: return false;
      }
    });
  }

  function pickRandomMatch(matches, seasonFilter, { excludeIds = [], rng = Math.random } = {}) {
    const all = filterMatches(matches, seasonFilter);
    if (!all.length) return null;
    const excluded = new Set(excludeIds);
    const fresh = all.filter(match => !excluded.has(match.id));
    const pool = fresh.length ? fresh : all;
    return pool[Math.floor(rng() * pool.length)];
  }

  function normalizeAnswer(value) {
    return String(value ?? "").normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
  }

  function compactMatchKey(value) {
    return normalizeAnswer(value).replace(/[\s‑–—-]+/g, "");
  }

  function findMatchByCode(matches, query) {
    const target = compactMatchKey(query);
    return target && matches.find(m => compactMatchKey(m.matchCode) === target || compactMatchKey(m.id) === target) || null;
  }

  function isAnswerCorrect(input, question) {
    const value = normalizeAnswer(input);
    return value !== "" && [question.answerText, ...(question.acceptedAnswers ?? [])]
      .some(answer => normalizeAnswer(answer) === value);
  }

  function scoreAnswer(correct, t, total) {
    if (!correct || !Number.isFinite(t) || t < 0 || t > total) return 0;
    if (t < 0.25 * total) return 40;
    if (t < 0.5 * total) return 30;
    if (t < 0.75 * total) return 20;
    return t <= total ? 10 : 0;
  }

  function getCurrentBand(elapsedSec, totalSec) {
    const points = scoreAnswer(true, elapsedSec, totalSec);
    return { points, bandIndex: 4 - points / 10 };
  }

  const roundCentiseconds = sec => Math.round(sec * 100) / 100;
  const formatTimeSec = sec => roundCentiseconds(sec).toFixed(2);

  function createTangTocSession(match) {
    const questions = match?.questions;
    if (!Array.isArray(questions) || questions.length !== 4 ||
        ![1, 2, 3, 4].every(order => questions[order - 1]?.order === order)) {
      throw new TypeError("Expected four questions in order");
    }
    const durations = getSeasonDurations(match.season);
    const results = [];
    let phase = "intro", currentIndex = 0, totalSec = durations[0];
    let startedAtMs = null, pausedAtMs = null, pausedTotalMs = 0, answer = null, answeredAtSec = null;

    const getCurrentQuestion = () => questions[currentIndex] ?? null;
    const getCurrentResult = () => results[currentIndex] ?? null;
    const getTotalScore = () => results.reduce((sum, result) => sum + result.points, 0);

    function rawElapsedMs(nowMs) {
      if (startedAtMs === null) return 0;
      const effectiveNow = pausedAtMs !== null ? pausedAtMs : nowMs;
      return Math.max(0, effectiveNow - startedAtMs - pausedTotalMs);
    }

    function isTimedOut(nowMs) {
      if (phase !== "running" || startedAtMs === null || pausedAtMs !== null) return false;
      return rawElapsedMs(nowMs) > totalSec * 1000;
    }

    function startRound() {
      if (phase === "intro") phase = "showing";
    }

    function beginTimer(nowMs, videoDurationSec = null) {
      if (phase !== "showing") return;
      totalSec = resolveQuestionDuration(match.season, currentIndex + 1, videoDurationSec);
      startedAtMs = nowMs;
      pausedAtMs = null;
      pausedTotalMs = 0;
      answer = answeredAtSec = null;
      phase = "running";
    }

    function pauseTimer(nowMs) {
      if (phase !== "running" || pausedAtMs !== null) return false;
      pausedAtMs = nowMs;
      return true;
    }

    function resumeTimer(nowMs) {
      if (phase !== "running" || pausedAtMs === null) return false;
      pausedTotalMs += Math.max(0, nowMs - pausedAtMs);
      pausedAtMs = null;
      return true;
    }

    function getElapsedSec(nowMs) {
      if (startedAtMs === null) return 0;
      if (phase !== "running") return totalSec;
      const rawSec = rawElapsedMs(nowMs) / 1000;
      if (rawSec > totalSec) return totalSec;
      return Math.min(totalSec, Math.floor(rawSec * 100 + 1e-9) / 100);
    }

    function getRemainingSec(nowMs) {
      return roundCentiseconds(Math.max(0, totalSec - getElapsedSec(nowMs)));
    }

    function submitInput(rawValue, nowMs, options = {}) {
      if (phase !== "running") return { accepted: false, reason: "not-running" };
      if (options.isRepeat) return { accepted: false, reason: "repeat" };
      if (pausedAtMs !== null) return { accepted: false, reason: "paused" };
      const elapsed = rawElapsedMs(nowMs) / 1000;
      if (elapsed > totalSec) {
        lockTimeout();
        return { accepted: false, reason: "timeout" };
      }
      const cleaned = String(rawValue ?? "").normalize("NFC").trim().replace(/\s+/g, " ");
      answer = cleaned ? cleaned.toLocaleUpperCase("vi-VN") : null;
      answeredAtSec = answer === null ? null : roundCentiseconds(Math.max(0, elapsed));
      return { accepted: true, cleared: answer === null, answer, answeredAtSec };
    }

    function lockTimeout() {
      if (phase !== "running") return getCurrentResult();
      pausedAtMs = null;
      const question = getCurrentQuestion();
      const correct = isAnswerCorrect(answer, question);
      const points = scoreAnswer(correct, answeredAtSec, totalSec);
      results[currentIndex] = Object.freeze({
        questionId: question.id, order: question.order, answer, answeredAtSec, totalSec, correct, points
      });
      phase = "answer-showing";
      return getCurrentResult();
    }

    function advanceToReveal() {
      if (phase === "answer-showing") phase = "reveal";
    }

    function nextQuestion() {
      if (phase !== "reveal") return;
      currentIndex++;
      phase = currentIndex === questions.length ? "summary" : "showing";
      totalSec = durations[currentIndex] ?? 0;
      startedAtMs = pausedAtMs = answer = answeredAtSec = null;
      pausedTotalMs = 0;
    }

    function getSnapshot(nowMs) {
      const timedOut = isTimedOut(nowMs);
      return { phase, currentIndex, totalSec, startedAtMs, paused: pausedAtMs !== null, timedOut,
        pausedTotalMs, answer, answeredAtSec,
        elapsedSec: getElapsedSec(nowMs), remainingSec: getRemainingSec(nowMs),
        currentQuestion: getCurrentQuestion(), currentResult: getCurrentResult(),
        results: results.slice(), totalScore: getTotalScore() };
    }

    return { startRound, beginTimer, pauseTimer, resumeTimer, getElapsedSec, getRemainingSec, isTimedOut,
      submitInput, lockTimeout, advanceToReveal, nextQuestion, getCurrentQuestion, getCurrentResult,
      getSnapshot, getTotalScore };
  }

  return { getSeasonDurations, resolveQuestionDuration, filterMatches, pickRandomMatch,
    compactMatchKey, findMatchByCode, normalizeAnswer, isAnswerCorrect, scoreAnswer, getCurrentBand,
    roundCentiseconds, formatTimeSec, createTangTocSession };
});
