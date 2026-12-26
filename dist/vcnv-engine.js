(function (root, factory) {
  const api = factory();
  root.vcnvEngine = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const READING_WORDS_PER_SECOND = 6; // Synced with dist/app.js (Về đích)
  const ROW_ANSWER_SEC = 15;
  const CNV_BUZZ_SEC = 10;
  const ROW_POINTS = 10;
  const CNV_POINTS_BY_RESOLVED = Object.freeze([70, 60, 50, 40, 30, 20]);

  const PHASES = Object.freeze({
    IDLE: "IDLE",
    READING_QUESTION: "READING_QUESTION",
    ANSWERING_ROW: "ANSWERING_ROW",
    REVEALING_ROW: "REVEALING_ROW",
    BUZZING_CNV: "BUZZING_CNV",
    ROUND_ENDED: "ROUND_ENDED",
    SESSION_ENDED: "SESSION_ENDED"
  });

  const TONE_MAP = [
    ["òa", "oà"], ["óa", "oá"], ["ỏa", "oả"], ["õa", "oã"], ["ọa", "oạ"],
    ["òe", "oè"], ["óe", "oé"], ["ỏe", "oẻ"], ["õe", "oẽ"], ["ọe", "oẹ"],
    ["ùy", "uỳ"], ["úy", "uý"], ["ủy", "uỷ"], ["ũy", "uỹ"], ["ụy", "uỵ"]
  ];

  function cleanAnswerText(value) {
    if (value === null || value === undefined) return "";
    return String(value).normalize("NFC").trim().replace(/\s+/g, " ");
  }

  function toUpperAnswer(value) {
    return cleanAnswerText(value).toLocaleUpperCase("vi-VN");
  }

  function normalizeVietnameseTones(text) {
    let out = String(text ?? "").normalize("NFC");
    for (const [oldForm, newForm] of TONE_MAP) {
      out = out.replaceAll(oldForm, newForm);
    }
    return out;
  }

  function normalizeAnswer(value) {
    return normalizeVietnameseTones(cleanAnswerText(value).toLocaleLowerCase("vi-VN"));
  }

  function isAnswerMatch(input, expected) {
    const a = normalizeAnswer(input);
    if (!a) return false;
    const aCompact = a.replace(/\s+/g, "");
    const list = Array.isArray(expected) ? expected : [expected];
    return list.some(item => {
      const b = normalizeAnswer(item);
      if (!b) return false;
      return a === b || aCompact === b.replace(/\s+/g, "");
    });
  }

  function getDisplayChars(value) {
    return Array.from(toUpperAnswer(value).replace(/\s+/g, ""));
  }

  function getReadingDurationMs(questionText) {
    const cleaned = cleanAnswerText(questionText);
    if (!cleaned) return 0;
    const words = cleaned.split(" ").length;
    return Math.ceil(words / READING_WORDS_PER_SECOND) * 1000;
  }

  function getCnvPoints(resolvedRounds) {
    const idx = Math.min(5, Math.max(0, Math.floor(Number(resolvedRounds) || 0)));
    return CNV_POINTS_BY_RESOLVED[idx];
  }

  function compactMatchKey(value) {
    return normalizeAnswer(value).replace(/[\s‑–—-]+/g, "");
  }

  function findMatchByCode(matches, query) {
    const target = compactMatchKey(query);
    if (!target || !Array.isArray(matches)) return null;
    return matches.find(m => compactMatchKey(m.matchCode) === target || compactMatchKey(m.id) === target) || null;
  }

  function filterMatches(matches, { seasonFilter = "all", onlyWithImage = true } = {}) {
    if (!Array.isArray(matches)) return [];
    return matches.filter(match => {
      if (onlyWithImage && !match.hasImage && !match.imageUrl) return false;
      switch (seasonFilter) {
        case "all": return true;
        case "o17-o21": return match.season >= 17 && match.season <= 21;
        case "o22-o26": return match.season >= 22 && match.season <= 26;
        default: return false;
      }
    });
  }

  function pickRandomMatches(matches, count, {
    seasonFilter = "all",
    onlyWithImage = true,
    excludeIds = [],
    rng = Math.random
  } = {}) {
    if (!Number.isInteger(count) || count < 1 || count > 3) {
      throw new RangeError("Session count must be an integer between 1 and 3");
    }
    const excluded = new Set(excludeIds);
    const allFiltered = filterMatches(matches, { seasonFilter, onlyWithImage });
    const fresh = allFiltered.filter(m => !excluded.has(m.id));
    const pool = fresh.length >= count ? fresh.slice() : allFiltered.slice();
    const picked = [];
    while (picked.length < count && pool.length > 0) {
      const idx = Math.floor(rng() * pool.length);
      picked.push(pool.splice(idx, 1)[0]);
    }
    return picked;
  }

  function validateMatch(match) {
    if (!match || typeof match.cnv !== "string" || !match.cnv.trim()) {
      throw new TypeError("Each VCNV match requires a non-empty cnv keyword");
    }
    if (!Array.isArray(match.rows) || match.rows.length !== 4 ||
        ![1, 2, 3, 4].every(order => match.rows[order - 1]?.order === order)) {
      throw new TypeError("Each VCNV match requires 4 ordered rows (1..4)");
    }
    if (!match.center || match.center.order !== 5) {
      throw new TypeError("Each VCNV match requires a center question (order 5)");
    }
  }

  function createVcnvSession(selectedMatches) {
    if (!Array.isArray(selectedMatches) || selectedMatches.length < 1 || selectedMatches.length > 3) {
      throw new TypeError("Expected 1 to 3 VCNV matches");
    }
    selectedMatches.forEach(validateMatch);

    const rounds = selectedMatches.slice();
    const roundResults = [];
    let roundIndex = 0;

    let phase = PHASES.IDLE;
    let rowStates = [];
    let imagePieces = {};
    let resolvedRounds = 0;
    let activeRowOrder = null;
    let isDisqualified = false;
    let cnvSolved = false;
    let cnvPoints = 0;
    let rowPointsTotal = 0;
    let roundScore = 0;
    let readingStartedAtMs = null;
    let readingDurationMs = 0;
    let readingHold = false;
    let pendingRowAnswer = null;
    let answerStartedAtMs = null;
    let answerDurationMs = ROW_ANSWER_SEC * 1000;
    let answerPausedAtMs = null;
    let answerPausedTotalMs = 0;
    let buzzStartedAtMs = null;
    let buzzDurationMs = CNV_BUZZ_SEC * 1000;
    let buzzLockedPoints = null;
    let resumeContext = null;
    let lastRowResult = null;
    let lastBuzzResult = null;
    let roundEndReason = null;
    let roundFinalized = false;

    function currentMatch() {
      return rounds[roundIndex] ?? null;
    }

    function getRowItem(order) {
      const match = currentMatch();
      if (!match || !order) return null;
      return order === 5 ? match.center : match.rows[order - 1] ?? null;
    }

    function initRound() {
      const match = currentMatch();
      phase = PHASES.IDLE;
      rowStates = [
        ...match.rows.map(r => ({
          order: r.order,
          label: r.label,
          status: "unopened",
          userAnswer: null,
          correct: null,
          points: 0,
          resolved: false
        })),
        {
          order: 5,
          label: match.center.label,
          status: "unopened",
          userAnswer: null,
          correct: null,
          points: 0,
          resolved: false
        }
      ];
      imagePieces = { 1: false, 2: false, 3: false, 4: false, center: false };
      resolvedRounds = 0;
      activeRowOrder = null;
      isDisqualified = false;
      cnvSolved = false;
      cnvPoints = 0;
      rowPointsTotal = 0;
      roundScore = 0;
      readingStartedAtMs = null;
      readingDurationMs = 0;
      readingHold = false;
      pendingRowAnswer = null;
      answerStartedAtMs = null;
      answerDurationMs = ROW_ANSWER_SEC * 1000;
      answerPausedAtMs = null;
      answerPausedTotalMs = 0;
      buzzStartedAtMs = null;
      buzzDurationMs = CNV_BUZZ_SEC * 1000;
      buzzLockedPoints = null;
      resumeContext = null;
      lastRowResult = null;
      lastBuzzResult = null;
      roundEndReason = null;
      roundFinalized = false;
    }

    initRound();

    function allHorizontalResolved() {
      return rowStates.slice(0, 4).every(r => r.resolved);
    }

    function canOpenCenter() {
      return phase === PHASES.IDLE &&
        allHorizontalResolved() &&
        !rowStates[4].resolved &&
        rowStates[4].status === "unopened";
    }

    function canBuzz() {
      return phase === PHASES.IDLE ||
        phase === PHASES.READING_QUESTION ||
        phase === PHASES.ANSWERING_ROW ||
        phase === PHASES.REVEALING_ROW;
    }

    function revealAllPiecesAndRows() {
      imagePieces = { 1: true, 2: true, 3: true, 4: true, center: true };
      for (const state of rowStates) {
        if (state.status === "unopened" || state.status === "active") {
          state.status = "revealed";
        }
      }
    }

    function finalizeRound(reason) {
      if (roundFinalized) return;
      roundFinalized = true;
      roundEndReason = reason;
      phase = PHASES.ROUND_ENDED;
      activeRowOrder = null;
      resumeContext = null;
      buzzStartedAtMs = null;
      readingStartedAtMs = null;
      readingDurationMs = 0;
      readingHold = false;
      pendingRowAnswer = null;
      answerStartedAtMs = null;
      answerPausedAtMs = null;
      if (!isDisqualified) {
        roundScore = rowPointsTotal + cnvPoints;
      } else {
        // Keep row points earned prior to wrong CNV buzz!
        cnvPoints = 0;
        roundScore = rowPointsTotal;
      }
      revealAllPiecesAndRows();
      const match = currentMatch();
      roundResults.push(Object.freeze({
        roundIndex,
        matchId: match.id,
        matchCode: match.matchCode,
        cnv: match.cnv,
        cnvSolved,
        isDisqualified,
        recordable: true,
        resolvedRounds,
        rowPointsTotal,
        cnvPoints,
        roundScore,
        reason,
        rowStates: rowStates.map(s => Object.freeze({ ...s }))
      }));
    }

    function getNextAutoRowOrder() {
      for (let order = 1; order <= 4; order++) {
        if (!rowStates[order - 1].resolved) return order;
      }
      if (!rowStates[4].resolved) return 5;
      return null;
    }

    function setReadingHold(held, nowMs) {
      readingHold = Boolean(held);
      if (!readingHold && phase === PHASES.READING_QUESTION && getReadingRemainingMs(nowMs) <= 0) {
        finishReading(nowMs);
      }
      return readingHold;
    }

    function getReadingRemainingMs(nowMs) {
      if (phase !== PHASES.READING_QUESTION || readingStartedAtMs === null) return 0;
      return Math.max(0, readingDurationMs - Math.max(0, nowMs - readingStartedAtMs));
    }

    function getAnswerRemainingMs(nowMs) {
      if (answerStartedAtMs === null) return 0;
      if (phase !== PHASES.ANSWERING_ROW && !(phase === PHASES.BUZZING_CNV && resumeContext?.phase === PHASES.ANSWERING_ROW)) {
        return 0;
      }
      const refMs = answerPausedAtMs !== null ? answerPausedAtMs : nowMs;
      const elapsed = Math.max(0, refMs - answerStartedAtMs - answerPausedTotalMs);
      return Math.max(0, answerDurationMs - elapsed);
    }

    function getBuzzRemainingMs(nowMs) {
      if (phase !== PHASES.BUZZING_CNV || buzzStartedAtMs === null) return 0;
      return Math.max(0, buzzDurationMs - Math.max(0, nowMs - buzzStartedAtMs));
    }

    function selectRow(order, nowMs) {
      if (phase !== PHASES.IDLE) return { accepted: false, reason: "wrong-phase" };
      if (!Number.isInteger(order) || order < 1 || order > 5) {
        return { accepted: false, reason: "invalid-order" };
      }
      const state = rowStates[order - 1];
      if (!state || state.resolved || state.status !== "unopened") {
        return { accepted: false, reason: "already-opened" };
      }
      if (order === 5 && !allHorizontalResolved()) {
        return { accepted: false, reason: "center-locked" };
      }
      const row = getRowItem(order);
      activeRowOrder = order;
      state.status = "active";
      readingStartedAtMs = nowMs;
      readingDurationMs = getReadingDurationMs(row.question);
      readingHold = false;
      pendingRowAnswer = null;
      answerStartedAtMs = null;
      answerPausedAtMs = null;
      answerPausedTotalMs = 0;
      lastRowResult = null;
      phase = PHASES.READING_QUESTION;
      return { accepted: true, row, readingDurationMs };
    }

    function finishReading(nowMs, { force = false } = {}) {
      if (phase !== PHASES.READING_QUESTION) return false;
      if (!force && (readingHold || getReadingRemainingMs(nowMs) > 0)) return false;
      phase = PHASES.ANSWERING_ROW;
      readingStartedAtMs = null;
      readingDurationMs = 0;
      readingHold = false;
      pendingRowAnswer = null;
      answerStartedAtMs = nowMs;
      answerDurationMs = ROW_ANSWER_SEC * 1000;
      answerPausedAtMs = null;
      answerPausedTotalMs = 0;
      return true;
    }

    function recordRowAnswer(rawValue, nowMs, { isRepeat = false } = {}) {
      if (phase === PHASES.READING_QUESTION) {
        return { accepted: false, reason: "reading-locked" };
      }
      if (phase !== PHASES.ANSWERING_ROW) {
        return { accepted: false, reason: "not-answering-row" };
      }
      if (isRepeat) {
        return { accepted: false, reason: "repeat" };
      }
      if (getAnswerRemainingMs(nowMs) <= 0) {
        const locked = lockRowTimeout(nowMs);
        return { accepted: false, reason: "timeout", result: locked.result };
      }
      pendingRowAnswer = toUpperAnswer(rawValue) || null;
      return { accepted: true, cleared: pendingRowAnswer === null, answer: pendingRowAnswer };
    }

    function lockRowTimeout(nowMs) {
      if (phase !== PHASES.ANSWERING_ROW) {
        return { accepted: false, reason: "not-answering-row" };
      }
      const raw = pendingRowAnswer ?? "";
      return submitRowAnswer(raw, nowMs, { timedOut: true });
    }

    function pauseAnswer(nowMs) {
      if (phase !== PHASES.ANSWERING_ROW || answerPausedAtMs !== null) return false;
      answerPausedAtMs = nowMs;
      return true;
    }

    function resumeAnswer(nowMs) {
      if (phase !== PHASES.ANSWERING_ROW || answerPausedAtMs === null) return false;
      answerPausedTotalMs += Math.max(0, nowMs - answerPausedAtMs);
      answerPausedAtMs = null;
      return true;
    }

    function submitRowAnswer(rawValue, nowMs, { timedOut = false } = {}) {
      if (phase === PHASES.READING_QUESTION) {
        if (readingHold || getReadingRemainingMs(nowMs) > 0) {
          return { accepted: false, reason: "reading-locked" };
        }
        finishReading(nowMs);
      }
      if (phase !== PHASES.ANSWERING_ROW) {
        return { accepted: false, reason: "not-answering-row" };
      }
      const expired = !timedOut && getAnswerRemainingMs(nowMs) <= 0;
      const effectiveTimedOut = Boolean(timedOut || expired);
      const row = getRowItem(activeRowOrder);
      const state = rowStates[activeRowOrder - 1];
      const sourceText = timedOut ? (rawValue || pendingRowAnswer || "") : (expired ? (pendingRowAnswer || "") : rawValue);
      const userAnswer = toUpperAnswer(sourceText) || null;
      const correct = Boolean(userAnswer) && isAnswerMatch(userAnswer, row.acceptedAnswers ?? row.answer);
      const points = correct && !isDisqualified ? ROW_POINTS : 0;

      state.userAnswer = userAnswer;
      state.correct = correct;
      state.resolved = true;
      state.status = correct ? "correct" : "wrong";
      state.points = points;

      if (correct) {
        if (activeRowOrder === 5) imagePieces.center = true;
        else imagePieces[activeRowOrder] = true;
        if (!isDisqualified) {
          rowPointsTotal += ROW_POINTS;
          roundScore = rowPointsTotal + cnvPoints;
        }
      }

      resolvedRounds++;
      lastRowResult = Object.freeze({
        order: row.order,
        label: row.label,
        userAnswer,
        officialAnswer: toUpperAnswer(row.answer),
        correct,
        points,
        timedOut: effectiveTimedOut
      });

      pendingRowAnswer = null;
      answerStartedAtMs = null;
      answerPausedAtMs = null;
      answerPausedTotalMs = 0;
      phase = PHASES.REVEALING_ROW;
      if (expired) {
        return { accepted: false, reason: "timeout", result: lastRowResult };
      }
      return { accepted: true, result: lastRowResult };
    }

    function dismissRowReveal() {
      if (phase !== PHASES.REVEALING_ROW) return false;
      activeRowOrder = null;
      phase = PHASES.IDLE;
      return true;
    }

    function buzzCnv(nowMs) {
      // Enforce expired reading/answer deadlines before locking CNV points.
      if (phase === PHASES.READING_QUESTION && !readingHold && getReadingRemainingMs(nowMs) <= 0) {
        finishReading(nowMs);
      }
      if (phase === PHASES.ANSWERING_ROW && getAnswerRemainingMs(nowMs) <= 0) {
        lockRowTimeout(nowMs);
      }
      if (!canBuzz()) {
        return { accepted: false, reason: isDisqualified ? "disqualified" : "cannot-buzz" };
      }
      resumeContext = {
        phase,
        activeRowOrder,
        readingRemainingMs: phase === PHASES.READING_QUESTION ? getReadingRemainingMs(nowMs) : 0
      };
      if (phase === PHASES.ANSWERING_ROW) {
        answerPausedAtMs = nowMs;
      }
      buzzLockedPoints = isDisqualified ? 0 : getCnvPoints(resolvedRounds);
      buzzStartedAtMs = nowMs;
      buzzDurationMs = CNV_BUZZ_SEC * 1000;
      phase = PHASES.BUZZING_CNV;
      return { accepted: true, lockedPoints: buzzLockedPoints, buzzDurationMs };
    }

    function submitCnvAnswer(rawValue, nowMs, { timedOut = false } = {}) {
      if (phase !== PHASES.BUZZING_CNV) {
        return { accepted: false, reason: "not-buzzing" };
      }
      const expired = !timedOut && getBuzzRemainingMs(nowMs) <= 0;
      const effectiveTimedOut = Boolean(timedOut || expired);
      const match = currentMatch();
      const userAnswer = expired ? null : (toUpperAnswer(rawValue) || null);
      const correct = !expired && Boolean(userAnswer) && isAnswerMatch(userAnswer, match.cnvAcceptedAnswers ?? match.cnv);
      const lockedPoints = buzzLockedPoints ?? getCnvPoints(resolvedRounds);

      lastBuzzResult = Object.freeze({
        userAnswer,
        officialAnswer: toUpperAnswer(match.cnv),
        correct,
        lockedPoints,
        timedOut: effectiveTimedOut
      });

      buzzStartedAtMs = null;
      buzzLockedPoints = null;

      if (correct) {
        cnvSolved = true;
        cnvPoints = isDisqualified ? 0 : lockedPoints;
        roundScore = rowPointsTotal + cnvPoints;
        finalizeRound("cnv_solved");
        return { accepted: true, correct: true, result: lastBuzzResult };
      }

      // Wrong CNV buzz or buzz timeout keeps CNV unlocked for practice (0 additional points) while keeping prior row points!
      isDisqualified = true;
      cnvSolved = false;
      cnvPoints = 0;
      roundScore = rowPointsTotal;

      const prev = resumeContext;
      resumeContext = null;

      if (prev?.phase === PHASES.READING_QUESTION) {
        activeRowOrder = prev.activeRowOrder;
        readingStartedAtMs = nowMs;
        readingDurationMs = Math.max(0, prev.readingRemainingMs);
        phase = PHASES.READING_QUESTION;
      } else if (prev?.phase === PHASES.ANSWERING_ROW) {
        activeRowOrder = prev.activeRowOrder;
        if (answerPausedAtMs !== null) {
          answerPausedTotalMs += Math.max(0, nowMs - answerPausedAtMs);
          answerPausedAtMs = null;
        }
        phase = PHASES.ANSWERING_ROW;
      } else if (prev?.phase === PHASES.REVEALING_ROW) {
        activeRowOrder = prev.activeRowOrder;
        phase = PHASES.REVEALING_ROW;
      } else {
        activeRowOrder = null;
        phase = PHASES.IDLE;
      }

      if (expired) {
        return { accepted: false, reason: "timeout", correct: false, disqualified: true, result: lastBuzzResult };
      }
      return { accepted: true, correct: false, disqualified: true, result: lastBuzzResult };
    }

    function giveUpRound() {
      if (phase === PHASES.ROUND_ENDED || phase === PHASES.SESSION_ENDED) return false;
      finalizeRound(isDisqualified ? "disqualified_finished" : "gave_up");
      return true;
    }

    function nextRound() {
      if (phase !== PHASES.ROUND_ENDED) return false;
      if (roundIndex + 1 >= rounds.length) {
        phase = PHASES.SESSION_ENDED;
        return true;
      }
      roundIndex++;
      initRound();
      return true;
    }

    function tick(nowMs) {
      if (phase === PHASES.READING_QUESTION && !readingHold && getReadingRemainingMs(nowMs) <= 0) {
        finishReading(nowMs);
      } else if (phase === PHASES.ANSWERING_ROW && answerStartedAtMs !== null && getAnswerRemainingMs(nowMs) <= 0) {
        lockRowTimeout(nowMs);
      } else if (phase === PHASES.BUZZING_CNV && buzzStartedAtMs !== null && getBuzzRemainingMs(nowMs) <= 0) {
        submitCnvAnswer("", nowMs, { timedOut: true });
      }
      return getSnapshot(nowMs);
    }

    function getSnapshot(nowMs = 0) {
      const match = currentMatch();
      const sessionTotalScore = roundResults.reduce((sum, r) => sum + r.roundScore, 0);
      return {
        phase,
        roundIndex,
        totalRounds: rounds.length,
        match,
        rowStates: rowStates.map(s => ({ ...s })),
        imagePieces: { ...imagePieces },
        resolvedRounds,
        potentialCnvPoints: getCnvPoints(resolvedRounds),
        nextAutoRowOrder: getNextAutoRowOrder(),
        activeRowOrder,
        activeRow: getRowItem(activeRowOrder),
        pendingRowAnswer,
        readingHold,
        readingRemainingMs: getReadingRemainingMs(nowMs),
        answerRemainingMs: getAnswerRemainingMs(nowMs),
        buzzRemainingMs: getBuzzRemainingMs(nowMs),
        buzzLockedPoints,
        isDisqualified,
        cnvSolved,
        cnvPoints,
        rowPointsTotal,
        roundScore,
        recordable: true,
        canBuzz: canBuzz(),
        canOpenCenter: canOpenCenter(),
        lastRowResult,
        lastBuzzResult,
        roundEndReason,
        roundResults: roundResults.slice(),
        sessionTotalScore
      };
    }

    return {
      selectRow,
      setReadingHold,
      finishReading,
      pauseAnswer,
      resumeAnswer,
      tick,
      recordRowAnswer,
      lockRowTimeout,
      submitRowAnswer,
      dismissRowReveal,
      getNextAutoRowOrder,
      canBuzz,
      buzzCnv,
      submitCnvAnswer,
      giveUpRound,
      nextRound,
      getSnapshot
    };
  }

  return {
    READING_WORDS_PER_SECOND,
    ROW_ANSWER_SEC,
    CNV_BUZZ_SEC,
    ROW_POINTS,
    CNV_POINTS_BY_RESOLVED,
    PHASES,
    cleanAnswerText,
    toUpperAnswer,
    normalizeVietnameseTones,
    normalizeAnswer,
    isAnswerMatch,
    getDisplayChars,
    getReadingDurationMs,
    getCnvPoints,
    compactMatchKey,
    findMatchByCode,
    filterMatches,
    pickRandomMatches,
    createVcnvSession
  };
});
