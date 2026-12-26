"use strict";

const app = document.querySelector("#app");
const announcement = document.querySelector("#announcement");
const leaveDialog = document.querySelector("#leave-dialog");
const reportDialog = document.querySelector("#report-dialog");
const reportForm = document.querySelector("#report-form");
const byPoints = new Map([10, 20, 30].map(points => [
  points, (window.QUESTION_BANK ?? []).filter(question => question.p === points && !question.disabled)
]));
const questionKey = question => JSON.stringify([question.s, question.y, question.p, question.q]);
const keysByPoints = new Map([...byPoints].map(([points, questions]) => [
  points, new Set(questions.map(questionKey))
]));
const deckHistory = new Map();
const savedStorageKey = "olympia-saved-questions-v1";
const questionsById = new Map((window.QUESTION_BANK ?? []).filter(q => q.questionId).map(q => [q.questionId, q]));
const savedQuestions = readSavedQuestions();
const practiceTime = 60000;
const cooldownSize = 12;
let historyStorageAvailable = true;
const totals = [...byPoints.values()].reduce((sum, items) => sum + items.length, 0);
const numberFormat = new Intl.NumberFormat("vi-VN");
const warmupSeconds = 90;
const warmupTime = warmupSeconds * 1000;
const finishTime = 20000;
const firstQuestionDelay = 8390;
const revealDelay = 2000;
const feedbackTime = 5000;
const readingWordsPerSecond = 6;
const clockLabels = {
  waiting: "Hiện câu hỏi sau",
  reading: "Đọc đề",
  play: "Còn lại",
  locked: "Công bố sau",
  feedback: "Tự động chuyển sau"
};

const modes = {
  warmup: { title: "Khởi động", icon: '<path d="m13 2-8 12h6l-1 8 9-12h-6l1-8Z" />' },
  vcnv: { title: "Vượt chướng ngại vật", icon: '<rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 10h18M9 10v10M15 10v10" />' },
  tangtoc: { title: "Tăng tốc", icon: '<circle cx="12" cy="13" r="8" /><path d="M12 9v4l2.5 2.5M9 2h6M12 2v3" />' },
  finish: { title: "Về đích", icon: '<path d="M5 22V3m0 1c5-5 9 5 14 0v10c-5 5-9-5-14 0" />' }
};
const subjectNames = {
  "SINH HỌC": "Sinh học", "TOÁN HỌC": "Toán học", "NGỮ VĂN": "Ngữ văn",
  "VẬT LÝ": "Vật lý", "LỊCH SỬ": "Lịch sử", "HOÁ HỌC": "Hoá học",
  "KHÁC": "Kiến thức chung", "ANH VĂN": "Tiếng Anh", "ĐỊA LÝ": "Địa lý"
};
const subjectGroups = new Map([
  ["TOÁN HỌC", "natural"], ["VẬT LÝ", "natural"], ["HOÁ HỌC", "natural"], ["SINH HỌC", "natural"],
  ["NGỮ VĂN", "social"], ["LỊCH SỬ", "social"], ["ĐỊA LÝ", "social"], ["ANH VĂN", "social"]
]);
const generalWarmupCount = 4;
const questionSubject = question => question.field ?? subjectNames[question.s] ?? question.s;

const state = {
  view: "home",
  mode: "warmup",
  picks: [],
  questions: [],
  results: [],
  score: 0,
  index: 0,
  deadline: 0,
  draft: "",
  duration: 0,
  ticker: null,
  endReason: "",
  pendingNavigation: null,
  savedFilter: "all",
  practice: null
};

const safe = value => String(value).replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[char]);
const packageComplete = () => state.picks.length === 3 && state.picks.every(value => value === 20 || value === 30);
const packageLabel = () => packageComplete()
  ? state.picks.reduce((sum, points) => sum + points, 0) + " điểm"
  : state.picks.filter(Boolean).length + "/3 câu đã chọn";
const readingTime = question => Math.ceil(question.q.trim().split(/\s+/).length / readingWordsPerSecond) * 1000;
const icon = mode => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${modes[mode].icon}</svg>`;
const button = (label, action, style = "primary") => `<button class="button ${style}" type="button" data-action="${action}">${label}</button>`;

function shuffle(items) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index--) {
    const selected = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[selected]] = [copy[selected], copy[index]];
  }
  return copy;
}

function historyKey(points) {
  return `olympia-question-deck-v1-${points}`;
}

function loadQuestionHistory(points) {
  let history = deckHistory.get(points) ?? { used: [], recent: [] };
  if (historyStorageAvailable) {
    try {
      const saved = JSON.parse(localStorage.getItem(historyKey(points)));
      if (Array.isArray(saved?.used) && Array.isArray(saved?.recent)) history = saved;
    } catch {
      // A browser can disable storage or contain an outdated record.
    }
  }
  const known = keysByPoints.get(points);
  return {
    used: [...new Set(history.used.filter(key => known.has(key)))],
    recent: history.recent.filter(key => known.has(key)).slice(-cooldownSize)
  };
}

function questionTiers(points) {
  const history = loadQuestionHistory(points);
  const used = new Set(history.used);
  const recent = new Set(history.recent);
  const groups = [[], [], [], []];
  for (const question of byPoints.get(points)) {
    const key = questionKey(question);
    const group = (used.has(key) ? 2 : 0) + (recent.has(key) ? 1 : 0);
    groups[group].push(question);
  }
  return groups.map(shuffle);
}

function warmupQuestions() {
  const ordered = questionTiers(10).flat();
  const pools = { week: [], month: [], quarter: [] };
  for (const question of ordered) {
    const episode = question.questionId?.split(" - ")[2];
    if (/^\[\d{3}\]$/.test(episode)) pools.week.push(question);
    else if (/^\[x\d{2}\]$/i.test(episode)) pools.month.push(question);
    else if (/^\[xx\d\]$/i.test(episode)) pools.quarter.push(question);
  }

  // Shuffle the subject slots independently of the episode difficulty.
  const slots = shuffle([...subjectGroups.keys(), ...Array(generalWarmupCount).fill("KHÁC")]);
  const fields = new Set();
  const used = new Set();
  for (let position = 1; position < 20; position++) {
    const pool = position <= 7 ? pools.week : position < 15 ? pools.month : pools.quarter;
    const subject = slots[position - 1];
    const eligible = question => {
      if (used.has(question)) return false;
      if (!subject) return true;
      if (question.s !== subject) return false;
      return subject !== "KHÁC" || (question.field && !fields.has(question.field));
    };
    // Older partial banks may lack a subject at one level.
    const next = pool.find(eligible) ?? ordered.find(eligible);
    if (!next) break;
    used.add(next);
    if (next.field) fields.add(next.field);
  }
  return [...used, ...ordered.filter(question => !used.has(question))];
}

function finishCandidates(points, slots) {
  const perCategory = new Map();
  // A category needs at most one candidate per slot, in the original history order.
  return questionTiers(points).flatMap((questions, tier) => {
    const candidates = [];
    // Prefer unseen questions over any gain from avoiding the recent list.
    const cost = [0, 1, 4, 5][tier];
    for (const question of questions) {
      const group = subjectGroups.get(question.s) ?? "general";
      const calculations = Number(Boolean(question.calculation));
      const category = `${group}:${calculations}`;
      const count = perCategory.get(category) ?? 0;
      if (count >= slots) continue;
      perCategory.set(category, count + 1);
      candidates.push({ question, group, calculations, cost });
    }
    return candidates;
  });
}

function finishQuestions(picks) {
  const options = new Map([...new Set(picks)].map(points => [
    points, finishCandidates(points, picks.filter(pick => pick === points).length)
  ]));
  const [first, second, third] = picks.map(points => options.get(points));
  let best = [];
  let bestCost = Infinity;
  for (const a of first) {
    for (const b of second) {
      if (a === b || a.calculations + b.calculations > 1 || a.cost + b.cost >= bestCost) continue;
      for (const c of third) {
        if (c === a || c === b || a.calculations + b.calculations + c.calculations > 1) continue;
        const cost = a.cost + b.cost + c.cost;
        if (cost >= bestCost) continue;
        const groups = new Set([a.group, b.group, c.group]);
        if (!groups.has("natural") || !groups.has("social")) continue;
        best = [a.question, b.question, c.question];
        bestCost = cost;
        if (cost === 0) return best;
      }
    }
  }
  return best;
}

function rememberQuestion(question) {
  const key = questionKey(question);
  const points = question.p;
  const history = loadQuestionHistory(points);
  if (history.used.length === keysByPoints.get(points).size) history.used = [];
  if (!history.used.includes(key)) history.used.push(key);
  history.recent = [...history.recent.filter(previous => previous !== key), key].slice(-cooldownSize);
  deckHistory.set(points, history);
  if (historyStorageAvailable) {
    try {
      localStorage.setItem(historyKey(points), JSON.stringify(history));
    } catch {
      historyStorageAvailable = false;
    }
  }
}

const superscriptDigits = "⁰¹²³⁴⁵⁶⁷⁸⁹";

function normalizeWidth(text) {
  return text.replace(/(?<=[\p{Nd})])([⁰¹²³⁴⁵⁶⁷⁸⁹]+)/gu, (_, digits) =>
    "^" + [...digits].map(digit => superscriptDigits.indexOf(digit)).join("")
  ).normalize("NFKC");
}

function normalize(text) {
  return normalizeWidth(text).toLocaleLowerCase("vi-VN")
    .normalize("NFD")
    .replace(/o([\u0300\u0301\u0303\u0309\u0323])([ae])/g, "o$2$1")
    .replace(/u([\u0300\u0301\u0303\u0309\u0323])y/g, "uy$1")
    .normalize("NFC")
    .replace(/[’‘]/g, "'")
    .replace(/[“”«»"]/g, "")
    .replace(/[‐‑–—−]/g, "-")
    .replace(/&/g, " và ")
    .replace(/\b(ctrl|alt|shift)\s*(?:\+\s*|\s+)(?=(?:ctrl|alt|shift|[a-z0-9]))/g, "$1+")
    .replace(/π/g, "pi")
    .replace(/(\d),(?=\d)/g, "$1.")
    .replace(/\s*\^\s*(?=\d)/g, "^")
    .replace(/(?<=\p{L})\^(?=\d)/gu, "")
    .replace(/\s+/g, " ").trim()
    .replace(/[.!?;]+$/, "").trimEnd();
}
const unaccent = text => text.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d");
const removeOptionalHyphens = text =>
  /^[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)+$/u.test(text) ? text.replace(/-/g, "") : text;
const matchesText = (entered, expected) => {
  const compactEntered = removeOptionalHyphens(entered);
  const compactExpected = removeOptionalHyphens(expected);
  return compactEntered === compactExpected
    || (compactEntered === unaccent(compactEntered) && compactEntered === unaccent(compactExpected));
};
const writtenCounts = new Map([["mot", "1"], ["hai", "2"], ["ba", "3"]]);
const englishNumberValues = new Map([
  ["zero", "0"], ["one", "1"], ["two", "2"], ["three", "3"], ["four", "4"],
  ["five", "5"], ["six", "6"], ["seven", "7"], ["eight", "8"], ["nine", "9"],
  ["ten", "10"], ["eleven", "11"], ["twelve", "12"], ["thirteen", "13"],
  ["fourteen", "14"], ["fifteen", "15"], ["sixteen", "16"], ["seventeen", "17"],
  ["eighteen", "18"], ["nineteen", "19"], ["twenty", "20"]
]);
const englishOrdinalValues = new Map([
  ["first", "1"], ["second", "2"], ["third", "3"], ["fourth", "4"],
  ["fifth", "5"], ["sixth", "6"], ["seventh", "7"], ["eighth", "8"],
  ["ninth", "9"], ["tenth", "10"], ["eleventh", "11"], ["twelfth", "12"],
  ["thirteenth", "13"], ["fourteenth", "14"], ["fifteenth", "15"],
  ["sixteenth", "16"], ["seventeenth", "17"], ["eighteenth", "18"],
  ["nineteenth", "19"], ["twentieth", "20"]
]);

function answerItems(text) {
  return normalizeWidth(text).split(/[,;&\n]+|\s+v[àa]\s+/iu).map(normalize).filter(Boolean);
}

function countAndItems(text) {
  const [head = "", ...items] = answerItems(text.replace(/:|\s+(?:gồm|gom|là|la)\s+/giu, ";"));
  const label = unaccent(head).replace(/\s+(?:nuoc|quoc gia|phan|so)$/, "");
  return { count: writtenCounts.get(label) ?? label, items };
}

function matchesList(entered, expected, ordered = false) {
  if (entered.length !== expected.length || expected.length < 2) return false;
  if (ordered) return entered.every((item, index) => matchesText(item, expected[index]));
  const remaining = [...expected];
  const exactFirst = [...entered].sort((a, b) => Number(a === unaccent(a)) - Number(b === unaccent(b)));
  return exactFirst.every(item => {
    const index = remaining.findIndex(part => matchesText(item, part));
    if (index === -1) return false;
    remaining.splice(index, 1);
    return true;
  });
}

const latexSyntax = /^(?:\$\$?[^$]+\$\$?|\\\(.+\\\)|\\\[.+\\\])$|\\(?:[dt]?frac|sqrt|pi|times|cdot|div|left|right)(?![A-Za-z])|\\%|[\^_]\{/su;

function normalizeMathNotation(text) {
  let value = text.trim()
    .replace(/^\$\$([^$]+)\$\$$|^\$([^$]+)\$$|^\\\((.+)\\\)$|^\\\[(.+)\\\]$/su,
      (_, display, inline, parens, brackets) => display ?? inline ?? parens ?? brackets)
    .replace(/\\(?:left|right)(?=\s*[()])/g, "")
    .replace(/\\pi(?![A-Za-z])/g, "π")
    .replace(/\\(?:times|cdot)(?![A-Za-z])|[×·]/g, "*")
    .replace(/\\div(?![A-Za-z])|÷/g, "/")
    .replace(/\\%/g, "%")
    .replace(/−/g, "-")
    .replace(/([⁰¹²³⁴⁵⁶⁷⁸⁹]+)/g, (_, digits) =>
      "^" + [...digits].map(digit => superscriptDigits.indexOf(digit)).join(""))
    .replace(/√\s*\(/g, "sqrt(")
    .replace(/√\s*([a-zπ]|\d+(?:\.\d+)?)(?![\p{L}\p{N}.])/gu, "sqrt($1)")
    .replace(/(?<![a-z])pi(?![a-z])/gi, "π");

  const fractionTerm = term => {
    const trimmed = term.trim();
    return /^-?(?:\d+(?:\.\d+)?|[a-zπ])$/u.test(trimmed) ? trimmed : "(" + trimmed + ")";
  };
  let before;
  do {
    before = value;
    value = value.replace(/\\sqrt\s*\{([^{}]+)\}/g, (_, inner) => "sqrt(" + inner + ")")
      .replace(/\\[dt]?frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g,
        (_, numerator, denominator) => fractionTerm(numerator) + "/" + fractionTerm(denominator))
      .replace(/([\^_])\{([^{}]+)\}/g, (_, operator, script) =>
        operator + (/^(?:[a-zA-Zπ]|\d+)$/u.test(script.trim()) ? script.trim() : "(" + script.trim() + ")"));
  } while (value !== before);

  value = value.trim().replace(/\s*([()+\-*/^_=<>%])\s*/g, "$1").replace(/\bsqrt(?=\()/gi, "sqrt").replace(/\((sqrt\([^()]+\))\)/g, "$1");
  return /^[a-zA-Zπ0-9()+\-*/^_.=<>%]+$/u.test(value) ? value : null;
}

function matchesAnswer(input, question) {
  // Honor explicitly listed variants, including formula spellings, before specialized grading.
  if (question.alias?.includes(input.trim())) return true;
  if (question.chemical) return matchesChemicalAnswer(input, question.chemical, question);
  const entered = normalize(input);
  const answers = [question.a, ...(question.alias ?? [])];
  if (!latexSyntax.test(question.a.trim()) && /\s\/|\/\s|\/\p{L}{2}/u.test(question.a)) answers.push(...question.a.split("/"));
  if (/^(?:\d+(?:[.,]\d+)?)(?:\s+(?:số điện|[ckm]m(?:\^?[23]|[²³])?|kwh|km|g|kg|m|s|w|giờ|phút|giây|độ|lần|năm|đồng|quyển|chữ|lít))$/iu.test(question.a)) {
    answers.push(question.a.split(/\s/)[0]);
  }
  if (answers.some(answer => {
    if (!latexSyntax.test(answer.trim())) {
      return matchesText(entered, normalize(answer));
    }
    const expected = normalizeMathNotation(answer);
    return input.trim() === answer.trim() || (expected !== null && normalizeMathNotation(input) === expected);
  })) return true;
  if (/^\d+$/.test(entered) && answers.some(answer => englishNumberValues.get(normalize(answer)) === entered)) return true;
  if (/^\d+$/.test(entered) && answers.some(answer => englishOrdinalValues.get(normalize(answer)) === entered)) return true;
  if (unaccent(entered) === "tat ca" && answers.some(answer => /^ca \d+$/u.test(unaccent(normalize(answer))))) return true;
  if (question.countedList) {
    const actual = countAndItems(input);
    return answers.some(answer => {
      const expected = countAndItems(answer);
      return actual.count === expected.count && matchesList(actual.items, expected.items);
    });
  }
  if (!question.unordered && !question.orderedList) return false;
  const items = answerItems(input);
  return answers.some(answer => matchesList(items, answerItems(answer), question.orderedList));
}

function focusHeading() {
  app.querySelector("h1")?.focus({ preventScroll: true });
}

function readSavedQuestions() {
  try {
    const entries = JSON.parse(localStorage.getItem(savedStorageKey));
    return new Map(Array.isArray(entries)
      ? entries.filter(entry => Array.isArray(entry) && questionsById.has(entry[0]) && typeof entry[1] === "boolean")
      : []);
  } catch {
    return new Map();
  }
}

function writeSavedQuestion(id, wrong) {
  const next = new Map(savedQuestions);
  if (wrong === null) next.delete(id);
  else next.set(id, wrong);
  try {
    localStorage.setItem(savedStorageKey, JSON.stringify([...next]));
  } catch {
    announcement.textContent = "Trình duyệt chưa cho phép cập nhật danh sách câu hỏi đã lưu.";
    return false;
  }
  if (wrong === null) savedQuestions.delete(id);
  else savedQuestions.set(id, wrong);
  return true;
}

const bookmarkIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h12v16l-6-4-6 4z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>';

function savedButton(question, index) {
  const saved = savedQuestions.has(question.questionId);
  const label = saved ? "Bỏ lưu" : "Lưu câu";
  return `<button class="bookmark" type="button" data-action="save-question" data-result-index="${index}" aria-pressed="${saved}" title="${label} ${index + 1}" aria-label="Lưu câu ${index + 1}">${bookmarkIcon}</button>`;
}

function savedWrongQuestions() {
  return [...savedQuestions].filter(([id, wrong]) => wrong && !questionsById.get(id).disabled)
    .map(([id]) => questionsById.get(id));
}

function savedStatistics(entries) {
  const totals = new Map();
  for (const [id] of entries) {
    const subject = questionSubject(questionsById.get(id));
    totals.set(subject, (totals.get(subject) ?? 0) + 1);
  }
  const rows = [...totals].sort(([a, x], [b, y]) => y - x || a.localeCompare(b, "vi"));
  const max = rows[0][1];
  return `<details class="panel saved-statistics">
    <summary>Thống kê theo môn và lĩnh vực</summary>
    <ul class="statistics-bars">
      ${rows.map(([subject, count]) => {
        const quantity = `${numberFormat.format(count)} câu`;
        const label = `${safe(subject)} · ${quantity}`;
        return `<li><button class="stat-row" type="button" data-action="chart-bar" aria-expanded="false" aria-label="${label}">
          <span class="stat-subject">${safe(subject)}</span>
          <span class="stat-track" aria-hidden="true"><span class="stat-fill" style="--stat-size:${count / max * 100}%"></span></span>
          <strong class="stat-count">${quantity}</strong>
          <span class="stat-popover" aria-hidden="true">${label}</span>
        </button></li>`;
      }).join("")}
    </ul>
  </details>`;
}

function tutorButton(question) {
  if (!question.questionId || question.disabled) return "";
  return `<button class="button secondary tutor-button" type="button" data-action="tutor"
    data-question-id="${safe(question.questionId)}">Giải thích bằng AI</button>`;
}

function savedLibrary() {
  const wrongCount = [...savedQuestions.values()].filter(Boolean).length;
  const wrongView = state.savedFilter === "wrong";
  const entries = [...savedQuestions].reverse().filter(([, wrong]) => !wrongView || wrong);
  const filter = (label, value, count) => `<button class="button secondary" type="button" data-action="saved-filter"
    data-filter="${value}" aria-pressed="${state.savedFilter === value}">${label} · ${numberFormat.format(count)}</button>`;
  app.innerHTML = `<section class="stage">
    ${button("Trang chủ", "home", "quiet")}
    <div class="stage-head"><h1 tabindex="-1">Câu hỏi đã lưu</h1></div>
    <div class="saved-tools">
      <div class="result-actions" role="group" aria-label="Lọc câu hỏi đã lưu">
        ${filter("Tất cả", "all", savedQuestions.size)}
        ${filter("Đã sai", "wrong", wrongCount)}
      </div>
      ${wrongView && savedWrongQuestions().length ? `<details class="practice-options">
        <summary class="button primary">Ôn tập</summary>
        <div class="result-actions">${button("Ôn tập tự do", "practice-free", "secondary")}${button("Ôn tập 60 giây", "practice-timed", "secondary")}</div>
      </details>` : ""}
    </div>
    ${entries.length ? savedStatistics(entries) : ""}
    <div class="review saved-list">
      ${entries.length ? entries.map(([id, wrong]) => {
        const question = questionsById.get(id);
        const match = id.match(/\] - \[([^\]]+)\] - \[[^\]]+\]$/);
        return `<div class="review-item"><details>
          <summary>${safe(question.q)}</summary>
          <div class="review-details">
            <p>${safe(questionSubject(question))} · ${match ? `Trận ${safe(match[1])} · ` : ""}${safe(question.y)}${wrong ? " · Đã sai" : ""}</p>
            <p>Đáp án <strong>${safe(question.a)}</strong></p>
            <p>${question.e ? safe(question.e) : "Chưa có giải thích."}</p>
            ${wrong ? tutorButton(question) : ""}
          </div>
        </details><button class="bookmark" type="button" data-action="remove-saved" data-saved-id="${safe(id)}"
          title="Bỏ lưu" aria-label="Bỏ lưu câu hỏi" aria-pressed="true">${bookmarkIcon}</button></div>`;
      }).join("") : `<p class="panel">${wrongView ? "Bạn chưa lưu câu nào từng trả lời sai." : "Bạn có thể lưu câu hỏi khi xem lại đáp án sau mỗi lượt."}</p>`}
    </div>
  </section>`;
}

function startPractice(timed) {
  const questions = shuffle(savedWrongQuestions());
  if (!questions.length) return;
  state.practice = { questions, index: 0, correct: 0, answered: 0, result: null, mistakes: [], timed };
  gameSound.prepare("warmup");
  if (timed) {
    startPhase("practice", practiceTime);
    gameSound.startWarmup(state.deadline, practiceTime);
  } else {
    state.view = "practice";
    render();
    gameSound.startWarmup();
  }
  window.scrollTo(0, 0);
}

function practiceRound({ focus = true } = {}) {
  const practice = state.practice;
  const question = practice.questions[practice.index];
  const result = practice.result;
  app.innerHTML = `<section class="stage">
    ${button("Rời lượt ôn", "saved", "quiet")}
    <div class="stage-head"><h1 tabindex="-1">Ôn câu sai</h1></div>
    <div class="panel question-panel">
      ${practice.timed ? '<div class="timer-track" aria-hidden="true"><div class="timer-fill"></div></div>' : ""}
      <div class="question-top">
        <div class="question-markers"><span class="tag">Câu ${practice.index + 1}/${practice.questions.length}</span><span>${safe(questionSubject(question))}</span></div>
        ${practice.timed ? '<div class="clock" id="clock"><span class="clock-label">Còn lại</span><span class="clock-value" id="clock-value" role="timer"></span></div>' : ""}
      </div>
      <h2 class="question-text">${safe(question.q)}</h2>
      ${result ? `<div class="practice-feedback">
        <div class="feedback" data-result="${result.correct ? "correct" : "wrong"}">
          <h3>${resultLabel(result)}</h3>
          <p>Đáp án <strong>${safe(question.a)}</strong></p>
          ${question.e ? `<p>${safe(question.e)}</p>` : ""}
        </div>
        <div class="result-actions">
          ${button(practice.index + 1 === practice.questions.length ? "Xem kết quả" : "Câu tiếp theo", "practice-next")}
          ${!practice.timed && !result.correct && result.reason === "answer" ? tutorButton(question) : ""}
        </div>
      </div>` : `<form class="answer-form with-submit" id="practice-form" autocomplete="off">
        <label for="practice-answer">Đáp án của bạn</label>
        <input id="practice-answer" name="answer" type="text" placeholder="Nhập đáp án…" maxlength="1000" enterkeyhint="send" aria-describedby="practice-hint">
        <button class="button primary" type="submit">Nộp đáp án</button>
      </form><p class="answer-hint" id="practice-hint">Nhấn Enter để nộp, hoặc để trống để bỏ qua.</p>`}
    </div>
  </section>`;
  if (practice.timed) updateClock();
  if (focus && !leaveDialog.open) app.querySelector(result ? '[data-action="practice-next"]' : "#practice-answer").focus({ preventScroll: true });
}

function practiceSummary() {
  const { correct, answered, questions, mistakes } = state.practice;
  app.innerHTML = `<section class="stage">
    ${button("Về câu hỏi đã lưu", "saved", "quiet")}
    <div class="stage-head"><h1 tabindex="-1">${state.endReason}</h1></div>
    <div class="panel"><p>Đúng ${correct} câu · Đã trả lời ${answered}/${questions.length} câu</p></div>
    ${mistakes.length ? `<section class="review tutor-mistakes"><h2>Câu trả lời sai</h2>
      ${mistakes.map(question => `<details><summary>${safe(question.q)}</summary>
        <div class="review-details"><p>Đáp án <strong>${safe(question.a)}</strong></p>${tutorButton(question)}</div>
      </details>`).join("")}
    </section>` : ""}
  </section>`;
}

function finishPractice(reason, cue) {
  clearTimer();
  gameSound.stop();
  if (cue) gameSound.playResult("warmup", cue);
  state.endReason = reason;
  state.view = "practiceSummary";
  render();
}

function home() {
  app.innerHTML = `
    <section class="hero" aria-labelledby="hero-title">
      <div>
        <div class="eyebrow">Thời Phong · LHP Olympia Club</div>
        <h1 id="hero-title" tabindex="-1">Luyện tập<br>Olympia<span>.</span></h1>
      </div>
      <img src="./sac-diep.webp" width="1300" height="867" alt="Hoa điệp vàng bên tháp đồng hồ trường Lê Hồng Phong">
    </section>
    <div class="lobby">
      <section class="choices" aria-labelledby="choices-title">
        <h2 id="choices-title" class="eyebrow">Phần thi luyện tập</h2>
        <button class="mode-link" data-action="warmup">
          ${icon("warmup")}
          <span>Khởi động<small>${warmupSeconds} giây · 10 điểm mỗi câu đúng</small></span>
        </button>
        <button class="mode-link" data-action="vcnv">
          ${icon("vcnv")}
          <span>Vượt chướng ngại vật<small>1–3 CNV theo trận O17–O26 · Giải từ khóa</small></span>
        </button>
        <button class="mode-link" data-action="tangtoc">
          ${icon("tangtoc")}
          <span>Tăng tốc<small>4 câu theo trận O17–O26 · Tối đa 160 điểm</small></span>
        </button>
        <button class="mode-link" data-action="finish">
          ${icon("finish")}
          <span>Về đích<small>3 câu · Chọn gói sau khi vào thi</small></span>
        </button>
        <button class="saved-link" data-action="saved">
          ${bookmarkIcon} Câu hỏi đã lưu <strong>${numberFormat.format(savedQuestions.size)}</strong>
        </button>
      </section>
      ${document.querySelector("#daily-panel") ? `
        <section class="daily-entry">
          <div class="eyebrow">Thử thách hôm nay</div>
          <h2>Daily Quest</h2>
          <p>10 câu hỏi · 90 giây · 1 lượt mỗi ngày</p>
          ${button("Vào Daily Quest", "daily")}
        </section>` : ""}
    </div>`;
}

function stageHead(subtitle, showScore = false) {
  return `<div class="stage-head">
    <div>
      <div class="eyebrow">${subtitle}</div>
      <h1 tabindex="-1">${modes[state.mode].title}</h1>
    </div>
    ${showScore ? `<div class="score"><span class="score-label">Điểm</span><strong class="score-number">${state.score}</strong></div>` : ""}
  </div>`;
}

function packageControl(points, index) {
  return `<fieldset><legend>Câu ${index + 1}</legend><div class="radio-options">${[20, 30].map(value => `
    <label class="radio-option">
      <input class="sr-only" type="radio" name="pick-${index}" data-pick="${index}" value="${value}" ${value === points ? "checked" : ""} aria-label="${value} điểm">
      <span aria-hidden="true">${value}</span>
    </label>`).join("")}</div></fieldset>`;
}

// Follow the device until a player explicitly selects a warmup preference.
const hitMedia = window.matchMedia?.("(prefers-reduced-motion: reduce)");
let hitPreference;
try { hitPreference = localStorage.getItem("olympia-hit-motion"); } catch {}
function syncHitMotion() {
  document.body.dataset.hitMotion = hitPreference || (hitMedia?.matches ? "off" : "on");
  const input = app.querySelector("#hit-motion");
  if (input) input.checked = document.body.dataset.hitMotion === "on";
}
syncHitMotion();
hitMedia?.addEventListener("change", syncHitMotion);

function setup({ message = "" } = {}) {
  const warmup = state.mode === "warmup";
  const enough = warmup ? byPoints.get(10).length > 0 : [20, 30].some(points => byPoints.get(points).length);
  app.innerHTML = `<section class="stage">
    ${button("Trang chủ", "home", "quiet")}
    ${stageHead("Luyện tập")}
    <div class="panel setup-card ${warmup ? "" : "package-stage"}">
    ${warmup ? `
      <h2>${warmupSeconds} giây Khởi động</h2>
      <ul class="instructions">
        <li>Tuần (1–7), tháng (8–14), quý (15–19). Từ câu 20, đề được chọn ngẫu nhiên.</li>
        <li>12 câu đầu trải đều 8 môn học và 4 lĩnh vực kiến thức chung.</li>
        <li>Nhấn Enter để nộp. Nếu ô trả lời trống, Enter sẽ bỏ qua câu.</li>
        <li>Đúng được 10 điểm. Sai hoặc bỏ qua được 0 điểm.</li>
      </ul>
      <label class="hit-setting">
        <input id="hit-motion" type="checkbox" ${document.body.dataset.hitMotion === "on" ? "checked" : ""}>
        Hiệu ứng chuyển động khi trả lời
      </label>` : `
      <h2>Chọn gói câu hỏi</h2>
      <p>Chọn 20 hoặc 30 điểm cho từng câu. Mỗi gói có cả KHTN và KHXH, tối đa một câu tính toán.</p>
      <div class="package">${state.picks.map(packageControl).join("")}</div>
      <p>Đọc đề ${readingWordsPerSecond} từ/giây · 20 giây trả lời · 2 giây chờ công bố</p>
      <p class="package-status"><strong id="package-total" role="status">${packageLabel()}</strong></p>`}
    ${enough ? button(warmup ? "Bắt đầu" : "Xác nhận gói", "start") : '<p role="alert">Ngân hàng chưa có đủ câu cho lượt này.</p>'}
    ${message ? `<p role="alert">${safe(message)}</p>` : ""}
    </div>
  </section>`;
  if (!warmup && enough) app.querySelector('[data-action="start"]').disabled = !packageComplete();
}

function roundProgress() {
  if (state.mode !== "finish") return "";
  return `<ol class="progress" aria-label="Gói câu hỏi">${state.picks.map((points, index) => {
    const result = state.results[index];
    return `<li ${state.index === index ? 'aria-current="step"' : ""} class="${result?.correct ? "correct" : ""}">Câu ${index + 1} · ${points} điểm</li>`;
  }).join("")}</ol>`;
}

function resultLabel(result) {
  if (result.correct) return "Chính xác";
  if (result.reason === "timeout") return "Hết giờ";
  if (result.reason === "skip") return "Đã bỏ qua";
  return "Chưa đúng";
}

function responsePanel() {
  const last = state.results.at(-1);
  const warmup = state.mode === "warmup";
  if (state.view === "waiting" || state.view === "reading") return "";
  if (state.view === "locked") {
    return `<div class="locked-answer" role="status">Đã chốt đáp án<strong>${safe(state.draft.trim() || "Không trả lời")}</strong></div>`;
  }
  if (state.view === "feedback") {
    return `
      <div class="feedback" data-result="${last.correct ? "correct" : "wrong"}">
        <h3>${last.correct ? "Đúng" : "Sai"}</h3>
        <p>Đáp án <strong>${safe(last.question.a)}</strong></p>
      </div>`;
  }
  return `
    <form class="answer-form ${warmup ? "with-submit" : ""}" id="answer-form" autocomplete="off">
      <label for="answer">Đáp án của bạn</label>
      <input id="answer" name="answer" type="text" value="${warmup ? "" : safe(state.draft)}" placeholder="Nhập đáp án…" maxlength="1000" spellcheck="false" autocapitalize="off" enterkeyhint="${warmup ? "send" : "done"}" aria-describedby="answer-hint">
      ${warmup ? button("Nộp đáp án", "submit-answer") : ""}
    </form>
    <div class="round-bottom">
      <p class="answer-hint" id="answer-hint">${warmup ? "<kbd>Enter</kbd> để nộp hoặc bỏ qua nếu ô trống" : "Bạn có thể sửa đáp án đến khi hết giờ."}</p>
      ${last && warmup ? `<p class="last-result" data-result="${last.correct ? "correct" : "wrong"}"><strong>Câu trước · ${resultLabel(last)} · +${last.earned} điểm</strong>${last.correct ? "" : `<br>Đáp án ${safe(last.question.a)}`}</p>` : ""}
    </div>`;
}

function warmupStreak() {
  if (state.mode !== "warmup") return 0;
  let count = 0;
  for (let i = state.results.length - 1; i >= 0 && state.results[i].correct; i--) count++;
  return count;
}

function round({ focus = true } = {}) {
  const question = state.questions[state.index];
  const subject = questionSubject(question);
  const waiting = state.view === "waiting";
  const streak = warmupStreak();
  const fireTier = streak >= 10 ? 4 : streak >= 7 ? 3 : streak >= 5 ? 2 : streak >= 3 ? 1 : 0;
  app.innerHTML = `<section class="stage">
    ${button("Rời lượt", "home", "quiet")}
    ${stageHead("Đang luyện tập", true)}
    ${roundProgress()}
    <div class="panel question-panel" data-phase="${state.view}" data-streak="${streak}" data-fire="${fireTier}">
      <div class="timer-track" aria-hidden="true"><div class="timer-fill"></div></div>
      <div class="question-top">
        <div class="question-markers">
          <span class="tag">${state.mode === "warmup" ? `Câu ${state.index + 1}` : `${question.p} điểm`}</span>
          ${waiting ? "" : `<span>${safe(subject)}</span>`}
          ${streak >= 3 ? `<span class="streak-badge" data-fire="${fireTier}">Chuỗi ${streak}</span>` : ""}
        </div>
        <div class="clock" id="clock">
          <span class="clock-label">${clockLabels[state.view]}</span>
          <span class="clock-value" id="clock-value" role="timer"></span>
        </div>
      </div>
      <h2 class="question-text" id="current-question" tabindex="-1">${waiting ? "Chuẩn bị vào câu hỏi" : safe(question.q)}</h2>
      ${responsePanel()}
    </div>
  </section>`;
  if (focus && !leaveDialog.open) {
    const target = state.view === "play" ? "#answer" : "#current-question";
    app.querySelector(target).focus({ preventScroll: true });
  }
  updateClock();
  document.dispatchEvent(new CustomEvent("olympia:streak", { detail: { streak, fireTier } }));
}

function reviewItem(result, index) {
  const { question, input, correct, earned } = result;
  return `<div class="review-item with-report"><details>
    <summary><span class="result-pill ${correct ? "correct" : ""}">+${earned}</span> ${index + 1}. ${safe(question.q)}</summary>
    <div class="review-details">
      <p><strong>${resultLabel(result)}</strong> · ${safe(questionSubject(question))} · ${safe(question.y)}</p>
      ${input ? `<p>Bạn trả lời <strong>${safe(input)}</strong></p>` : ""}
      <p>Đáp án <strong>${safe(question.a)}</strong></p>
      ${question.e ? `<p>${safe(question.e)}</p>` : ""}
      ${!correct && result.reason === "answer" ? tutorButton(question) : ""}
    </div>
  </details>
  <div class="review-tools">
  ${question.questionId ? savedButton(question, index) : ""}
  <button class="report-flag" type="button" data-action="report" data-report-index="${index}" title="Báo cáo câu ${index + 1}" aria-label="Báo cáo câu ${index + 1}">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M5 3a1 1 0 0 1 1 1v1c4.8-3.4 7.2 3 13.2-.2V16c-6 3.2-8.4-3.2-13.2.2V21a1 1 0 1 1-2 0V4a1 1 0 0 1 1-1Z"/></svg>
  </button></div></div>`;
}

function summary() {
  const correct = state.results.filter(result => result.correct).length;
  const wrong = state.results.filter(result => result.reason === "answer" && !result.correct).length;
  const skipped = state.results.length - correct - wrong;
  app.innerHTML = `<section class="stage">
    ${button("Trang chủ", "home", "quiet")}
    ${stageHead("Kết quả luyện tập")}
    <div class="panel result-panel">
      <div class="result-score">${state.score}<small>điểm</small></div>
      <p class="result-stats">${state.endReason ? `${state.endReason} · ` : ""}${correct} đúng · ${wrong} sai · ${skipped} bỏ qua hoặc hết giờ</p>
      <div class="result-actions">
        ${button("Luyện lại", state.mode)}
        ${button(`Luyện ${state.mode === "warmup" ? "Về đích" : "Khởi động"}`, state.mode === "warmup" ? "finish" : "warmup", "secondary")}
      </div>
    </div>
    ${state.results.length ? `<section class="review"><h2>Xem lại đáp án</h2><p id="report-notice" class="report-notice" role="status" hidden></p>${state.results.map(reviewItem).join("")}</section>` : ""}
  </section>`;
}

function render({ focus = true } = {}) {
  const libraryView = ["saved", "practice", "practiceSummary"].includes(state.view);
  document.body.dataset.mode = libraryView || state.view === "home" ? "home" : state.mode;
  document.querySelectorAll("[data-nav]").forEach(nav => {
    if (!libraryView && state.view !== "home" && nav.dataset.nav === state.mode) nav.setAttribute("aria-current", "page");
    else nav.removeAttribute("aria-current");
  });
  const views = { home, setup, waiting: round, reading: round, play: round, locked: round, feedback: round, summary, saved: savedLibrary, practice: practiceRound, practiceSummary };
  views[state.view]({ focus });
  if (!["waiting", "reading", "play", "locked", "feedback"].includes(state.view)) {
    document.dispatchEvent(new CustomEvent("olympia:streak", { detail: { streak: 0, fireTier: 0 } }));
  }
  if (focus && ["home", "setup", "summary", "saved", "practiceSummary"].includes(state.view)) focusHeading();
}

function clearTimer() {
  clearInterval(state.ticker);
  state.ticker = null;
}

function finishRound(reason = "", cue) {
  clearTimer();
  if (state.mode === "warmup") {
    gameSound.stop();
    if (cue) gameSound.playResult("warmup", cue);
  }
  state.view = "summary";
  state.endReason = reason;
  render();
}

function updateClock() {
  const remaining = Math.max(0, state.deadline - performance.now());
  const clockValue = app.querySelector("#clock-value");
  const seconds = `${Math.ceil(remaining / 1000)}s`;
  if (clockValue.textContent !== seconds) clockValue.textContent = seconds;
  app.querySelector("#clock").toggleAttribute("data-urgent", ["play", "practice"].includes(state.view) && remaining <= 5000);
  app.querySelector(".timer-fill").style.transform = `scaleX(${Math.min(1, remaining / state.duration)})`;
  return remaining;
}

function startPhase(view, duration) {
  clearTimer();
  state.view = view;
  state.duration = duration;
  state.deadline = performance.now() + duration;
  render();
  state.ticker = setInterval(advanceClock, 80);
}

function revealQuestion() {
  const question = state.questions[state.index];
  rememberQuestion(question);
  gameSound.stopTrack();
  gameSound.play("reveal");
  startPhase("reading", readingTime(question));
}

function advanceClock() {
  if (updateClock() > 0) return;
  switch (state.view) {
    case "practice":
      finishPractice("Hết 60 giây ôn tập", "timeout");
      break;
    case "waiting":
      revealQuestion();
      break;
    case "reading":
      state.draft = "";
      startPhase("play", finishTime);
      gameSound.startFinishAnswer(state.deadline, finishTime, revealDelay);
      break;
    case "play":
      if (state.mode === "warmup") finishRound(`Hết ${warmupSeconds} giây`, "timeout");
      else startPhase("locked", revealDelay);
      break;
    case "locked": {
      const input = state.draft.trim();
      recordResult(input, input ? "answer" : "timeout");
      break;
    }
    case "feedback":
      state.index++;
      if (state.index === state.questions.length) finishRound();
      else revealQuestion();
      break;
  }
}

function startRound() {
  const warmup = state.mode === "warmup";
  if (!warmup && !packageComplete()) return;
  const questions = warmup ? warmupQuestions() : finishQuestions(state.picks);
  if (questions.length === 0) {
    setup({ message: "Ngân hàng chưa có đủ câu phù hợp với thể lệ của lượt này." });
    return;
  }
  state.score = 0;
  state.results = [];
  state.index = 0;
  state.questions = questions;
  if (warmup) {
    rememberQuestion(state.questions[0]);
    startPhase("play", warmupTime);
    gameSound.startWarmup(state.deadline, warmupTime);
  } else {
    startPhase("waiting", firstQuestionDelay);
    gameSound.startFinishIntro(state.deadline, firstQuestionDelay, (duration, deadline) => {
      state.duration = duration;
      state.deadline = deadline;
    });
  }
}

function submitWarmup(answer) {
  if (state.view !== "play" || state.mode !== "warmup") return;
  if (performance.now() >= state.deadline) {
    advanceClock();
    return;
  }
  const input = answer.trim();
  recordResult(input, input ? "answer" : "skip");
}

// Feedback belongs to this question's DOM and disappears on the next render.
function showWarmupFeedback({ correct, earned }) {
  const panel = app.querySelector(".question-panel");
  const tier = Number(panel.dataset.fire);
  const impact = document.createElement("div");
  impact.className = "answer-impact";
  impact.setAttribute("aria-hidden", "true"); // The live region already announces the result.
  impact.dataset.result = correct ? "correct" : "wrong";
  const band = panel.querySelector(".question-top").getBoundingClientRect();
  const viewport = window.visualViewport;
  const top = viewport?.offsetTop ?? 0;
  const height = viewport?.height ?? window.innerHeight;
  // Keep points visible even when the virtual keyboard pans the question offscreen.
  const leave = app.querySelector(".stage > .quiet").getBoundingClientRect();
  const compact = band.width < 760;
  const y = compact ? leave.top + leave.height / 2 : band.top + band.height / 2;
  if (compact) impact.classList.add("compact");
  impact.style.top = `${y < top + 42 || y > top + height - 42 ? top + 58 : y}px`;
  impact.innerHTML = correct
    ? `<svg viewBox="0 0 24 24"><path d="M4 12l5 5L20 6"/></svg><b>+${earned}</b> điểm`
    : '<svg viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18"/></svg><b>Ố ô!</b> Chưa đúng';
  panel.after(impact);
  setTimeout(() => impact.remove(), 980);
  panel.dataset.impact = impact.dataset.result;
  if (!correct || document.body.dataset.hitMotion !== "on") return;

  app.querySelector(".score-number").classList.add("score-hit");
  if (!tier) return;
  const flare = document.createElement("div");
  flare.className = "chain-flare";
  flare.setAttribute("aria-hidden", "true");
  // Paint behind the prompt, never over its letters or the input.
  const bounds = panel.getBoundingClientRect();
  const center = top + height * .5 - bounds.top;
  flare.style.top = `${Math.max(65, Math.min(bounds.height - 65, center))}px`;
  flare.style.width = `${46 + tier * 10}px`;
  flare.innerHTML = `<svg viewBox="0 0 88 108">
    <defs><linearGradient id="flare-heat" x2="0" y2="1">
      <stop stop-color="#ffb125"/><stop offset=".42" stop-color="#ff4410"/><stop offset="1" stop-color="#ff9719"/>
    </linearGradient></defs>
    <path fill="url(#flare-heat)" d="M43 104C13 104-3 72 16 49Q16 63 25 61C34 47 13 35 44 3C39 28 71 34 63 60Q75 53 73 38C93 68 79 104 43 104"/>
    <path fill="#ffde41" d="M44 102C22 103 17 78 29 65Q28 72 36 75C31 60 51 55 44 34C64 52 54 67 62 75Q66 72 67 64C76 87 60 102 44 102"/>
    <path fill="#fffce4" d="M43 101C28 98 33 84 46 66C45 80 57 80 55 92Q52 102 43 101"/>
  </svg>`;
  for (let i = 0; i < 6 + tier * 3; i++) {
    const spark = document.createElement("i");
    spark.style.setProperty("--angle", `${360 * i / (6 + tier * 3)}deg`);
    spark.style.setProperty("--travel", `${45 + tier * 8 + (i % 3) * 15}px`);
    flare.append(spark);
  }
  panel.prepend(flare);
  setTimeout(() => flare.remove(), 620);
}

function recordResult(input, reason) {
  const question = state.questions[state.index];
  const correct = reason === "answer" && matchesAnswer(input, question);
  const earned = correct ? question.p : 0;
  const result = { input, question, correct, earned, reason };
  state.results.push(result);
  if (!correct && reason === "answer" && savedQuestions.get(question.questionId) === false) {
    writeSavedQuestion(question.questionId, true);
  }
  state.score += earned;
  announcement.textContent = `${resultLabel(result)}. ${earned} điểm. Tổng ${state.score} điểm.`;
  if (state.mode === "finish") {
    gameSound.stopTrack();
    gameSound.playResult("finish", correct ? "correct" : "wrong");
    startPhase("feedback", feedbackTime);
    return;
  }
  const cue = reason === "skip" ? "skip" : correct ? "correct" : "wrong";
  state.index++;
  if (state.index === state.questions.length) finishRound("Đã hết câu hỏi", cue);
  else {
    gameSound.playResult("warmup", cue);
    rememberQuestion(state.questions[state.index]);
    render();
    if (reason === "answer") showWarmupFeedback(result);
  }
}

function navigate(destination) {
  if (!destination) return;
  clearTimer();
  gameSound.stop();
  state.practice = null;
  state.view = ["account", "tangtoc", "vcnv"].includes(destination) ? "home" : ["home", "saved"].includes(destination) ? destination : "setup";
  if (state.view === "setup") {
    state.mode = destination;
    if (destination === "finish") state.picks = [null, null, null];
    gameSound.prepare(destination);
  }
  announcement.textContent = "";
  render();
  window.scrollTo(0, 0);
  document.dispatchEvent(new CustomEvent("olympia:navigate", {detail: destination}));
}

function requestNavigation(destination) {
  const otherPlaying = window.tangTocUI?.isPlaying?.() || window.vcnvUI?.isPlaying?.();
  if (state.view in clockLabels || state.view === "practice" || otherPlaying) {
    if (state.view !== "practice" && !otherPlaying && destination === state.mode) return;
    if (window.tangTocUI?.isPlaying?.() && destination === "tangtoc") return;
    if (window.vcnvUI?.isPlaying?.() && destination === "vcnv") return;
    state.pendingNavigation = destination;
    leaveDialog.returnValue = "";
    leaveDialog.showModal();
    return;
  }
  navigate(destination);
}

leaveDialog.addEventListener("close", () => {
  if (leaveDialog.returnValue === "leave" && state.pendingNavigation) navigate(state.pendingNavigation);
  else if (state.view === "play") app.querySelector("#answer").focus({ preventScroll: true });
  else if (state.view === "practice") app.querySelector("#practice-answer, [data-action='practice-next']")?.focus({ preventScroll: true });
  state.pendingNavigation = null;
});

app.addEventListener("keydown", event => {
  if (event.target.id !== "answer" || event.key !== "Enter" || event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  if (!event.repeat) submitWarmup(event.target.value);
});

app.addEventListener("submit", event => {
  if (event.target.id === "practice-form" && state.view === "practice") {
    event.preventDefault();
    const practice = state.practice;
    if (practice.result) return;
    if (practice.timed && performance.now() >= state.deadline) {
      advanceClock();
      return;
    }
    const input = event.target.elements.answer.value.trim();
    const correct = Boolean(input) && matchesAnswer(input, practice.questions[practice.index]);
    practice.result = { correct, reason: input ? "answer" : "skip" };
    if (input) practice.answered++;
    if (correct) practice.correct++;
    else if (input) practice.mistakes.push(practice.questions[practice.index]);
    if (input) gameSound.playResult("warmup", correct ? "correct" : "wrong");
    announcement.textContent = resultLabel(practice.result);
    render();
    return;
  }
  if (event.target.id !== "answer-form") return;
  event.preventDefault();
  submitWarmup(event.target.elements.answer.value);
});

app.addEventListener("input", event => {
  if (event.target.id === "answer" && state.view === "play" && state.mode === "finish" && performance.now() < state.deadline) {
    state.draft = event.target.value;
  }
});

app.addEventListener("change", event => {
  if (event.target.id === "hit-motion") {
    hitPreference = event.target.checked ? "on" : "off";
    syncHitMotion();
    try { localStorage.setItem("olympia-hit-motion", hitPreference); } catch {}
    return;
  }
  const { pick } = event.target.dataset;
  if (pick === undefined) return;
  state.picks[Number(pick)] = Number(event.target.value);
  app.querySelector("#package-total").textContent = packageLabel();
  app.querySelector('[data-action="start"]').disabled = !packageComplete();
});

document.addEventListener("click", event => {
  const target = event.target.closest("button[data-action]");
  if (!target) return;
  const { action } = target.dataset;
  if (action === "tutor") openTutor(target.dataset.questionId);
  if (action === "report" && state.view === "summary") openReport(Number(target.dataset.reportIndex));
  if (action === "save-question" && state.view === "summary") {
    const index = Number(target.dataset.resultIndex);
    const result = state.results[index];
    const id = result?.question.questionId;
    if (!id) return;
    const saved = savedQuestions.has(id);
    if (writeSavedQuestion(id, saved ? null : result.reason === "answer" && !result.correct)) {
      target.setAttribute("aria-pressed", String(!saved));
      target.title = `${saved ? "Lưu câu" : "Bỏ lưu"} ${index + 1}`;
      announcement.textContent = saved ? "Đã bỏ lưu câu hỏi." : "Đã lưu câu hỏi.";
    }
  }
  if (state.view === "saved") {
    if (action === "chart-bar") {
      const wasExpanded = target.getAttribute("aria-expanded") === "true";
      app.querySelector('[data-action="chart-bar"][aria-expanded="true"]')?.setAttribute("aria-expanded", "false");
      target.setAttribute("aria-expanded", String(!wasExpanded));
    }
    if (action === "saved-filter") {
      state.savedFilter = target.dataset.filter;
      render({ focus: false });
      app.querySelector('[data-action="saved-filter"][aria-pressed="true"]').focus({ preventScroll: true });
    }
    if (action === "remove-saved" && writeSavedQuestion(target.dataset.savedId, null)) {
      render();
      announcement.textContent = "Đã bỏ lưu câu hỏi.";
    }
    if (action === "practice-free" || action === "practice-timed") startPractice(action === "practice-timed");
  }
  if (action === "practice-next" && state.view === "practice" && state.practice.result) {
    const practice = state.practice;
    if (practice.timed && performance.now() >= state.deadline) advanceClock();
    else if (practice.index + 1 === practice.questions.length) finishPractice("Đã hoàn thành lượt ôn");
    else {
      practice.index++;
      practice.result = null;
      render();
    }
  }
  if (["home", "warmup", "vcnv", "tangtoc", "finish", "saved", "account"].includes(action)) requestNavigation(action);
  if (action === "start" && state.view === "setup") startRound();
  if (action === "submit-answer" && state.view === "play") {
    const answer = app.querySelector("#answer");
    const input = answer.value.trim();
    if (input) submitWarmup(input);
    else answer.focus();
  }
});

const tutorDialog = document.querySelector("#tutor-dialog");
const tutorForm = document.querySelector("#tutor-form");
const tutorInput = document.querySelector("#tutor-follow-up");
const tutorStatus = document.querySelector("#tutor-status");
const tutorExplanation = document.querySelector("#tutor-explanation");
const tutorFollowUpAnswer = document.querySelector("#tutor-follow-up-answer");
const tutorErrors = {
  not_configured: "Giải thích bằng Gemini chưa được bật trên website. Bạn có thể xem đáp án và lời giải nguồn ở trên.",
  limit_reached: "Đã đạt giới hạn gọi AI. Bạn có thể thử lại sau.",
  question_changed: "Ngân hàng câu hỏi vừa được cập nhật. Hãy tải lại trang rồi thử lại.",
  no_answer: "AI chưa tạo được lời giải cho câu này."
};
let tutorQuestion = null;
let tutorRequest = null;

function openTutor(questionId) {
  const question = questionsById.get(questionId);
  if (!question || question.disabled || tutorDialog.open) return;
  tutorQuestion = question;
  document.querySelector("#tutor-question").textContent = question.q;
  document.querySelector("#tutor-answer").textContent = question.a;
  const source = document.querySelector("#tutor-source");
  source.textContent = question.e ? "Giải thích trong ngân hàng đề · " + question.e : "";
  source.hidden = !question.e;
  tutorExplanation.hidden = true;
  tutorFollowUpAnswer.hidden = true;
  tutorForm.hidden = true;
  tutorInput.value = "";
  tutorDialog.showModal();
  requestTutor("");
}

async function requestTutor(followUp) {
  if (!tutorQuestion || tutorRequest) return;
  const request = new AbortController();
  tutorRequest = request;
  tutorStatus.hidden = false;
  tutorStatus.textContent = followUp ? "AI đang trả lời…" : "AI đang soạn lời giải…";
  const submit = tutorForm.querySelector('button[type="submit"]');
  tutorInput.disabled = true;
  submit.disabled = true;
  try {
    const response = await fetch("/api/tutor", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: request.signal,
      body: JSON.stringify({
        questionIndex: window.QUESTION_BANK.indexOf(tutorQuestion),
        questionId: tutorQuestion.questionId,
        followUp
      })
    });
    const data = await response.json();
    if (tutorRequest !== request) return;
    if (!response.ok || typeof data.text !== "string") {
      tutorStatus.textContent = Object.hasOwn(tutorErrors, data.error)
        ? tutorErrors[data.error] : "Chưa kết nối được AI. Hãy thử lại sau.";
      tutorForm.hidden = data.error === "not_configured";
      return;
    }
    const target = followUp ? tutorFollowUpAnswer : tutorExplanation;
    target.textContent = data.text;
    target.hidden = false;
    tutorStatus.hidden = true;
    tutorForm.hidden = false;
    if (followUp) tutorInput.value = "";
  } catch {
    if (tutorRequest === request) {
      tutorStatus.textContent = "Chưa kết nối được AI. Hãy thử lại sau.";
      tutorForm.hidden = false;
    }
  } finally {
    if (tutorRequest === request) {
      tutorRequest = null;
      tutorInput.disabled = false;
      submit.disabled = false;
    }
  }
}

tutorDialog.addEventListener("close", () => {
  tutorRequest?.abort();
  tutorRequest = null;
  tutorQuestion = null;
});
tutorForm.addEventListener("submit", event => {
  event.preventDefault();
  const followUp = tutorInput.value.trim();
  if (followUp) requestTutor(followUp);
});

let pendingReport = null;
let savingReport = false;
const reasonInput = document.querySelector("#report-reason");
const suggestionInput = document.querySelector("#report-suggestion");
const confirmReport = document.querySelector("#report-submit");
const closeReport = document.querySelector("#report-close");
const reportError = document.querySelector("#report-error");

function openReport(index) {
  const result = state.results[index];
  if (!result) return;
  pendingReport = { result, id: crypto.randomUUID() };
  reportForm.reset();
  confirmReport.disabled = true;
  reportError.hidden = true;
  document.querySelector("#report-question").textContent = result.question.q;
  reportDialog.showModal();
}

function setReportSaving(saving) {
  savingReport = saving;
  reasonInput.disabled = saving;
  suggestionInput.disabled = saving;
  closeReport.disabled = saving;
  confirmReport.disabled = saving || !reasonInput.value.trim();
  confirmReport.textContent = saving ? "Đang gửi…" : "Xác nhận";
}

reportForm.addEventListener("input", () => {
  confirmReport.disabled = savingReport || !reasonInput.value.trim();
});
closeReport.addEventListener("click", () => reportDialog.close());
reportDialog.addEventListener("cancel", event => {
  if (savingReport) event.preventDefault();
});
reportForm.addEventListener("submit", async event => {
  event.preventDefault();
  const reason = reasonInput.value.trim();
  if (!pendingReport || savingReport || !reason) return;
  const { id, result } = pendingReport;
  setReportSaving(true);
  reportError.hidden = true;
  try {
    const response = await fetch("/api/reports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id,
        questionIndex: window.QUESTION_BANK.indexOf(result.question),
        question: result.question.q,
        playerAnswer: result.input,
        awardedPoints: result.earned,
        reason,
        suggestion: suggestionInput.value.trim()
      }),
      signal: AbortSignal.timeout(12000)
    });
    const receipt = await response.json();
    if (!response.ok || receipt.saved !== true) throw new Error("Report not saved");
    const notice = app.querySelector("#report-notice");
    notice.textContent = receipt.sheetSynced
      ? "Đã lưu báo cáo vào Google Sheets. Cảm ơn bạn đã góp ý!"
      : "Đã nhận báo cáo. Cảm ơn bạn đã góp ý!";
    notice.hidden = false;
    pendingReport = null;
    reportDialog.close();
  } catch {
    reportError.textContent = "Chưa xác nhận được báo cáo. Bạn có thể thử gửi lại.";
    reportError.hidden = false;
  } finally {
    setReportSaving(false);
  }
});

document.querySelector("#bank-count").textContent = `${numberFormat.format(totals)} câu hỏi trong ngân hàng`;
render({ focus: false });
