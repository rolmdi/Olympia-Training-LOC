import { readFile, writeFile } from "node:fs/promises";

const file = path => new URL("../" + path, import.meta.url);
async function load(name) {
  const text = await readFile(file("data/tang-toc-raw/" + name + ".json"), "utf8");
  return JSON.parse(text.replace(/^\uFEFF/, ""));
}

function urls(value) {
  const original = value?.trim();
  if (!/^https?:\/\//i.test(original) || !URL.canParse(original)) return [null, null];
  const full = original.replace(/\/scale-to-width-down\/\d+(?=\/|[?#]|$)/i, "");
  return [full, full === original ? null : original];
}

function question(row, links, order) {
  const [mediaUrl, mediaFallbackUrl] = urls(links[1]);
  const [answerImageUrl, answerImageFallbackUrl] = urls(links[2]);
  const path = mediaUrl && new URL(mediaUrl).pathname.replace(/\/revision\/latest\/?$/i, "");
  const mediaType = !path ? "none" : /\.(mp4|webm|mov)$/i.test(path) ? "video" : "image";
  const answerText = (row[2] ?? "").trim();
  const variants = new Map();
  for (const answer of [answerText, ...(row[5] ?? "").split("|")]) {
    const value = answer.trim();
    const key = value.normalize("NFC").toLowerCase();
    if (value && !variants.has(key)) variants.set(key, value);
  }
  const explanation = (row[3] ?? "").trim();
  return { order, mediaUrl, mediaFallbackUrl, mediaType, answerText,
    acceptedAnswers: [...variants.values()], answerImageUrl, answerImageFallbackUrl,
    explanation: explanation === "-" ? "" : explanation };
}

const matches = [], skippedMatches = [], warnings = [], seasons = {};
for (const first of [17, 22]) {
  const sheet = "O" + first + " - O" + (first + 4);
  const prefix = sheet.toLowerCase().replaceAll(" ", "");
  const values = await load(prefix + "-values");
  const links = await load(prefix + "-links");
  const groups = [];
  let current, season = first;
  for (const [i, row] of values.entries()) {
    const order = Number(row[1]?.trim().match(/^Tăng tốc\s*([1-4])$/i)?.[1]);
    const code = row[4]?.match(/[\dx]+\s*-\s*O\d{2}\b/i)?.[0].replace(/\s*-\s*/, " - ");
    const stt = row[0]?.trim();
    const numbered = /^\d+$/.test(stt);
    if (!order && !numbered && !code) continue;
    if (!current || numbered || order === 1 || (code && code !== current.matchCode)) {
      const parsed = Number(code?.match(/O(\d{2})/i)?.[1]);
      if (parsed >= first && parsed <= first + 4) season = parsed;
      const matchCode = code || prefix + "-" + (stt || "row" + (i + 1));
      const id = "tt-" + matchCode.toLowerCase().replaceAll(" ", "");
      current = { id, matchCode, season, seasonLabel: "O" + season, sheet, questions: [] };
      groups.push(current);
    }
    if (!order) continue;
    const q = question(row, links[i] ?? [], order);
    for (const field of ["mediaUrl", "answerText"]) {
      if (!q[field]) warnings.push({ sheet, row: i + 1, matchCode: current.matchCode, order, missing: field });
    }
    current.questions.push({ id: current.id + "-q" + order, ...q });
  }
  for (const match of groups) {
    const { matchCode, season, questions } = match;
    const orders = questions.map(q => q.order);
    const missingMedia = questions.filter(q => !q.mediaUrl).map(q => q.order);
    if (orders.join() !== "1,2,3,4" || missingMedia.length) {
      skippedMatches.push({ sheet, matchCode, orders, missingMedia });
      continue;
    }
    matches.push(match);
    seasons[season] = (seasons[season] ?? 0) + 1;
  }
}

const stats = { totalMatches: matches.length + skippedMatches.length,
  completeMatches: matches.length, skippedMatches: skippedMatches.length, seasons };
const generatedAt = new Date().toISOString();
const data = { version: 1, generatedAt, stats, matches };
await writeFile(file("dist/tang-toc-data.js"), "window.TANG_TOC_DATA = " + JSON.stringify(data) + ";\n");
await writeFile(file("data/tang-toc-report.json"), JSON.stringify({ generatedAt, stats, skippedMatches, warnings }));
console.log(stats);
console.warn("Skipped incomplete matches:", skippedMatches.length);
for (const warning of warnings) console.warn(warning);
