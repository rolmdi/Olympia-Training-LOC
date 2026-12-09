import { createHash } from "node:crypto";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";

const assets = Object.fromEntries(await Promise.all([
  ["index.html", "text/html; charset=utf-8"],
  ["style.css", "text/css; charset=utf-8"],
  ["app.js", "text/javascript; charset=utf-8"],
  ["questions.js", "text/javascript; charset=utf-8"],
  ["chemistry.js", "text/javascript; charset=utf-8"],
  ["daily.js", "text/javascript; charset=utf-8"],
  ["sound.js", "text/javascript; charset=utf-8"],
  ...["20Seconds", "CorrectAnswer", "CorrectFinish", "FinishTurn", "MainTime", "StartTurn", "WrongAnswer", "WrongFinish"]
    .map(name => [`audio/${name}.mp3`, "audio/mpeg"]),
  ["lhp-logo.png", "image/png"],
  ["vong-nguyet-que-vtv.webp", "image/webp"]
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
const publishedHtml = html.replace(/(\b(?:href|src)=")\.\/([^"?]+)(?:\?[^"]*)?"/g, (match, prefix, file) =>
  clientPaths.has(file) ? `${prefix}${clientPaths.get(file)}"` : match
);
assets["/index.html"].base64 = Buffer.from(publishedHtml).toString("base64");

const sandbox = { window: {} };
runInNewContext(await readFile("dist/questions.js", "utf8"), sandbox);
const questionInfo = sandbox.window.QUESTION_BANK.map(({ q, a, p, e, questionId }) => ({ q, a, p, e, questionId }));
const handler = await readFile("worker/index.mjs", "utf8");
const tutor = await readFile("worker/tutor.mjs", "utf8");
const daily = await readFile("worker/daily.mjs", "utf8");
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
  "const questionInfo = " + JSON.stringify(questionInfo) + ";",
  "const privateDailySets = " + JSON.stringify(dailyBank) + ";",
  tutor,
  daily,
  handler
].join("\n"));
await cp(".openai/hosting.json", "dist/.openai/hosting.json");
await cp("drizzle", "dist/.openai/drizzle", { recursive: true });
