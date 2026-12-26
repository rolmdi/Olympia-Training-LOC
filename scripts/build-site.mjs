import { createHash } from "node:crypto";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { dirname } from "node:path";

const cloudflare = process.argv.includes("--cloudflare");

const assets = Object.fromEntries(await Promise.all([
  ["index.html", "text/html; charset=utf-8"],
  ["style.css", "text/css; charset=utf-8"],
  ["app.js", "text/javascript; charset=utf-8"],
  ["questions.js", "text/javascript; charset=utf-8"],
  ["appeal-patches.js", "text/javascript; charset=utf-8"],
  ["chemistry.js", "text/javascript; charset=utf-8"],
  ["daily.js", "text/javascript; charset=utf-8"],
  ["sound.js", "text/javascript; charset=utf-8"],
  ["tang-toc-data.js", "text/javascript; charset=utf-8"],
  ["tang-toc-engine.js", "text/javascript; charset=utf-8"],
  ["tang-toc-ui.js", "text/javascript; charset=utf-8"],
  ["vcnv-data.js", "text/javascript; charset=utf-8"],
  ["vcnv-engine.js", "text/javascript; charset=utf-8"],
  ["vcnv-ui.js", "text/javascript; charset=utf-8"],
  ...["20Seconds", "CorrectAnswer", "CorrectFinish", "FinishTurn", "MainTime", "StartTurn", "WrongAnswer", "WrongFinish",
    "TangTocStartRound", "TangTocQuestionShowing", "TangToc20Seconds", "TangToc30Seconds", "TangTocAnswerShowing", "TangTocCorrect", "TangTocWrong", "TangTocFinishRound",
    "VcnvStartRound", "VcnvRowChoose", "VcnvRowQuestionShow", "VcnvRowsShow", "VcnvWrongRow", "VcnvCorrectRow", "VcnvAnswerShowing", "Vcnv15Seconds", "VcnvPictureReveal", "VcnvObstacleGrant", "VcnvCorrectObstacle"]
    .map(name => [`audio/${name}.mp3`, "audio/mpeg"]),
  ["lhp-logo.png", "image/png"],
  ["sac-diep.webp", "image/webp"]
].map(async ([file, type]) => ["/" + file, {
  type, base64: (await readFile("dist/" + file)).toString("base64")
}])));
const assetAliases = {};
const clientPaths = new Map();
for (const [path, asset] of Object.entries(assets)) {
  if (!/\.(?:css|js)$/.test(path)) continue;
  const hash = createHash("sha256").update(asset.base64).digest("hex").slice(0, 12);
  const publishedPath = `/assets/${hash}${path}`;
  assetAliases[publishedPath] = path;
  clientPaths.set(path.slice(1), publishedPath);
}

const html = Buffer.from(assets["/index.html"].base64, "base64").toString("utf8");
const siteHtml = cloudflare ? html.replace('id="daily-account-button" hidden', 'id="daily-account-button"') : html;
const publishedHtml = siteHtml.replace(/(\b(?:href|src)=")\.\/([^"?]+)(?:\?[^"]*)?"/g, (match, prefix, file) =>
  clientPaths.has(file) ? `${prefix}${clientPaths.get(file)}"` : match
);
assets["/index.html"].base64 = Buffer.from(publishedHtml).toString("base64");

const handler = await readFile("worker/index.mjs", "utf8");
const tutor = await readFile("worker/tutor.mjs", "utf8");
const daily = await readFile("worker/daily.mjs", "utf8");
const sandbox = { window: {} };
runInNewContext(await readFile("dist/questions.js", "utf8"), sandbox);
const patches = await readFile("dist/appeal-patches.js", "utf8");
const bank = sandbox.window.QUESTION_BANK;
if (cloudflare) {
  const target = "dist/cloudflare";
  await rm(target, { recursive: true, force: true });
  // Keep the original full asset for Worker lookups and as a browser fallback.
  const parts = [];
  const folder = dirname(clientPaths.get("questions.js"));
  await mkdir(target + "/assets" + folder, { recursive: true });
  for (let offset = 0; offset < bank.length; offset += 1600) {
    const rows = bank.slice(offset, offset + 1600);
    const path = folder + "/bank-" + parts.length + ".json";
    await writeFile(target + "/assets" + path, JSON.stringify(rows));
    parts.push({ path, size: rows.length });
  }
  runInNewContext(patches, sandbox);
  const scripts = [];
  const withoutScripts = publishedHtml.replace(/<script src="([^"]+)" defer><\/script>/g, (_, src) => {
    if (src !== clientPaths.get("questions.js")) scripts.push(src);
    return "";
  });
  const manifest = { parts, count: bank.length, fallback: clientPaths.get("questions.js"), scripts };
  const loader = (await readFile("scripts/load-questions.js", "utf8")).replace("QUESTION_MANIFEST", JSON.stringify(manifest));
  const page = withoutScripts.replace("</body>", () => `<script>
${loader}</script>
</body>`);
  assets["/index.html"].base64 = Buffer.from(page).toString("base64");
  for (const [publicPath, sourcePath] of Object.entries({
    ...Object.fromEntries(Object.keys(assets).map(path => [path, path])),
    ...assetAliases
  })) {
    const file = target + "/assets" + publicPath;
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, Buffer.from(assets[sourcePath].base64, "base64"));
  }

  const runtime = await readFile("worker/cloudflare-assets.mjs", "utf8");
  const auth = await readFile("worker/daily-auth.mjs", "utf8");
  const draw = await readFile("worker/daily-draw.mjs", "utf8");
  const dailySheet = await readFile("worker/daily-sheet.mjs", "utf8");
  const categories = new Map([
    "TOÁN HỌC", "VẬT LÝ", "HOÁ HỌC", "SINH HỌC", "NGỮ VĂN", "LỊCH SỬ", "ĐỊA LÝ", "ANH VĂN", "Thể thao", "KHÁC"
  ].map(category => [category, []]));
  for (const [index, row] of bank.entries()) {
    if (row.p !== 10 || row.disabled || !row.q?.trim() || !row.a?.trim()) continue;
    const category = row.s === "KHÁC" && row.field === "Thể thao" ? row.field : row.s;
    categories.get(category)?.push(index);
  }
  if ([...categories.values()].some(pool => !pool.length)) throw new Error("Daily Quiz needs candidates for all ten categories");
  await writeFile(target + "/worker.mjs", [
    "const cloudflareBuild = true;",
    "const questionAssetPath = " + JSON.stringify(clientPaths.get("questions.js")) + ";",
    "const dailyPools = " + JSON.stringify([...categories.values()]) + ";",
    runtime,
    tutor,
    auth,
    draw,
    dailySheet,
    daily,
    handler
  ].join("\n"));
  process.exit(0);
}

runInNewContext(patches, sandbox);
const questionInfo = bank.map(({ q, a, p, e, questionId }) => ({ q, a, p, e, questionId }));
const dailyBank = JSON.parse(await readFile("worker/daily-bank.json", "utf8").catch(error => {
  if (error.code !== "ENOENT") throw error;
  return "[]";
}));
if (!Array.isArray(dailyBank) || dailyBank.some(set => !Array.isArray(set) || set.length !== 10 ||
    set.some(row => typeof row.q !== "string" || !row.q.trim() || !Array.isArray(row.answers) ||
      !row.answers.length || row.answers.some(answer => typeof answer !== "string" || !answer.trim())))) {
  throw new Error("Each private Daily Quiz set must contain 10 questions with answers.");
}

await mkdir("dist/server", { recursive: true });
await mkdir("dist/.openai", { recursive: true });
await writeFile("dist/server/index.js", [
  "const assets = new Map(Object.entries(" + JSON.stringify(assets) + "));",
  "const assetAliases = new Map(Object.entries(" + JSON.stringify(assetAliases) + "));",
  "const cloudflareBuild = false;",
  "const questionInfo = " + JSON.stringify(questionInfo) + ";",
  "const getQuestionByIndex = (_env, _url, index) => questionInfo[index];",
  "const privateDailySets = " + JSON.stringify(dailyBank) + ";",
  tutor,
  daily,
  handler
].join("\n"));
await cp(".openai/hosting.json", "dist/.openai/hosting.json");
await cp("drizzle", "dist/.openai/drizzle", { recursive: true });
