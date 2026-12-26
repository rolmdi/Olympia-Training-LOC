import { readFile, writeFile } from "node:fs/promises";

const file = path => new URL("../" + path, import.meta.url);

async function load(name) {
  const text = await readFile(file("data/vcnv-raw/" + name + ".json"), "utf8");
  return JSON.parse(text.replace(/^\uFEFF/, ""));
}

function cleanText(value) {
  if (value === null || value === undefined) return "";
  let text = typeof value === "number"
    ? (Number.isInteger(value) ? String(value) : String(value))
    : String(value);
  text = text.normalize("NFC").replace(/[\r\n\t]+/g, " ").trim().replace(/\s+/g, " ");
  if (/^-?\d+\.0+$/.test(text)) {
    text = text.replace(/\.0+$/, "");
  }
  return text;
}

function splitAccepted(value) {
  const cleaned = cleanText(value);
  if (!cleaned) return { primary: "", accepted: [] };
  const parts = cleaned.includes(" / ")
    ? cleaned.split(/\s+\/\s+/).map(cleanText).filter(Boolean)
    : [cleaned];
  const seen = new Set();
  const accepted = [];
  for (const part of parts) {
    const key = part.normalize("NFC").toLocaleLowerCase("vi-VN");
    if (!seen.has(key)) {
      seen.add(key);
      accepted.push(part);
    }
  }
  return { primary: accepted[0] ?? "", accepted };
}

function getDisplayChars(value) {
  const compact = cleanText(value).replace(/\s+/g, "").toLocaleUpperCase("vi-VN");
  return Array.from(compact);
}

function parseUrls(value) {
  const original = cleanText(value);
  if (!original || original === "-" || !/^https?:\/\//i.test(original) || !URL.canParse(original)) {
    return [null, null];
  }
  const full = original.replace(/\/scale-to-width-down\/\d+(?=\/|[?#]|$)/i, "");
  return [full, full === original ? null : original];
}

function parseAudioUrl(value) {
  const original = cleanText(value);
  if (!original || original === "-" || !/^https?:\/\//i.test(original) || !URL.canParse(original)) {
    return null;
  }
  return original;
}

function parseSeason(matchCode, fallbackSeason) {
  const matched = matchCode.match(/O(\d{2})\b/i);
  const season = matched ? Number(matched[1]) : fallbackSeason;
  return Number.isInteger(season) ? season : fallbackSeason;
}

function parsePositiveInt(value) {
  const text = cleanText(value);
  if (!/^\d+$/.test(text)) return null;
  return Number(text);
}

const matches = [];
const skippedMatches = [];
const warnings = [];
const seasons = {};
const usedIds = new Set();
let withImage = 0;
let withoutImage = 0;
let withAudio = 0;

for (const first of [17, 22]) {
  const sheet = "O" + first + " - O" + (first + 4);
  const prefix = sheet.toLowerCase().replaceAll(" ", "");
  const values = await load(prefix + "-values");
  const links = await load(prefix + "-links");

  for (let i = 2; i < values.length; i += 5) {
    const headRow = values[i] ?? [];
    if (!headRow.some(cell => cleanText(cell) !== "")) continue;

    const headLinks = links[i] ?? [];
    const stt = cleanText(headRow[0]) || String(Math.floor((i - 2) / 5) + 1);
    const { primary: cnv, accepted: cnvAcceptedAnswers } = splitAccepted(headRow[1]);
    const sheetCnvCharCount = parsePositiveInt(headRow[2]);
    const rawCode = cleanText(headRow[8]);
    const matchCode = rawCode
      ? rawCode.replace(/\s*-\s*/, " - ")
      : `${prefix}-${stt}`;
    const season = parseSeason(matchCode, first);
    const seasonLabel = "O" + season;
    const [imageUrl, imageFallbackUrl] = parseUrls(headLinks[0]);

    const cnvChars = getDisplayChars(cnv);
    const cnvCharCount = cnvChars.length;
    const cnvHasDigits = /\d/.test(cnv);

    if (sheetCnvCharCount !== null && sheetCnvCharCount !== cnvCharCount) {
      warnings.push({
        type: "cnv_char_count_mismatch",
        sheet,
        row: i + 1,
        matchCode,
        cnv,
        sheetCount: sheetCnvCharCount,
        computedCount: cnvCharCount
      });
    }

    const baseId = "vcnv-" + matchCode.toLowerCase().replace(/\s+/g, "");
    let id = baseId;
    if (usedIds.has(id)) {
      id = `${baseId}-s${stt}`;
      let suffix = 2;
      while (usedIds.has(id)) {
        id = `${baseId}-s${stt}-${suffix++}`;
      }
      warnings.push({
        type: "duplicate_match_code",
        sheet,
        row: i + 1,
        matchCode,
        assignedId: id
      });
    }

    const rows = [];
    let center = null;
    const missing = [];

    if (!cnv) missing.push("cnv");

    for (let k = 0; k < 5; k++) {
      const r = values[i + k] ?? [];
      const l = links[i + k] ?? [];
      const rawLabel = cleanText(r[4]);
      const isCenter = k === 4 || /^ô\s*trung\s*tâm$/i.test(rawLabel);
      const order = isCenter ? 5 : Number(rawLabel) || (k + 1);
      const label = isCenter ? "Ô trung tâm" : String(order);
      const question = cleanText(r[5]);
      const sheetCharCount = parsePositiveInt(r[6]);
      const { primary: answer, accepted: acceptedAnswers } = splitAccepted(r[7]);
      const displayChars = getDisplayChars(answer);
      const charCount = displayChars.length;
      const audioUrl = parseAudioUrl(r[11] || l[8]);

      if (!question) missing.push(`row${order}_question`);
      if (!answer) missing.push(`row${order}_answer`);

      if (sheetCharCount !== null && answer && sheetCharCount !== charCount) {
        warnings.push({
          type: "row_char_count_mismatch",
          sheet,
          row: i + k + 1,
          matchCode,
          label,
          answer,
          sheetCount: sheetCharCount,
          computedCount: charCount
        });
      }

      const item = {
        order,
        label,
        question,
        charCount,
        answer,
        acceptedAnswers,
        displayChars,
        audioUrl,
        hasAudio: Boolean(audioUrl)
      };

      if (isCenter) center = item;
      else rows.push(item);
    }

    rows.sort((a, b) => a.order - b.order);
    const ordersValid = rows.length === 4 && rows.every((row, idx) => row.order === idx + 1);

    if (!ordersValid || !center || missing.length) {
      skippedMatches.push({ sheet, row: i + 1, matchCode, missing, orders: rows.map(r => r.order) });
      continue;
    }

    usedIds.add(id);
    const hasImage = Boolean(imageUrl);
    if (hasImage) withImage++;
    else withoutImage++;
    withAudio += rows.filter(r => r.hasAudio).length + (center.hasAudio ? 1 : 0);
    seasons[season] = (seasons[season] ?? 0) + 1;

    matches.push({
      id,
      matchCode,
      season,
      seasonLabel,
      sheet,
      stt,
      cnv,
      cnvAcceptedAnswers,
      cnvCharCount,
      cnvHasDigits,
      imageUrl,
      imageFallbackUrl,
      hasImage,
      rows,
      center
    });
  }
}

const stats = {
  totalMatches: matches.length + skippedMatches.length,
  completeMatches: matches.length,
  skippedMatches: skippedMatches.length,
  withImage,
  withoutImage,
  withAudio,
  seasons
};

const generatedAt = new Date().toISOString();
const data = { version: 1, generatedAt, stats, matches };

await writeFile(file("dist/vcnv-data.js"), "globalThis.VCNV_DATA = " + JSON.stringify(data) + ";\n");
await writeFile(file("data/vcnv-report.json"), JSON.stringify({ generatedAt, stats, skippedMatches, warnings }, null, 2));

console.log(stats);
console.log("Warnings:", warnings.length, "Skipped:", skippedMatches.length);
