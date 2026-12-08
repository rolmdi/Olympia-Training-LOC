import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { Readable } from "node:stream";

const port = Number(process.env.OLYMPIA_DEV_PORT ?? 8787);
const origin = `http://127.0.0.1:${port}`;

execFileSync(process.execPath, ["scripts/build-site.mjs"], { stdio: "inherit" });
const { default: worker } = await import("../dist/server/index.js");

mkdirSync(".local", { recursive: true });
const sqlite = new DatabaseSync(".local/feedback.sqlite");
const migrations = readdirSync("drizzle").filter(name => /^\d+_.+\.sql$/.test(name)).sort();
const applied = sqlite.prepare("PRAGMA user_version").get().user_version;
for (const [index, name] of migrations.entries()) {
  if (index < applied) continue;
  const sql = readFileSync(`drizzle/${name}`, "utf8");
  sqlite.exec(`BEGIN;\n${sql}\nPRAGMA user_version = ${index + 1};\nCOMMIT;`);
}

const DB = {
  prepare(sql) {
    const statement = sqlite.prepare(sql);
    return {
      bind(...values) {
        return {
          first: async () => statement.get(...values) ?? null,
          run: async () => statement.run(...values)
        };
      }
    };
  }
};

createServer(async (incoming, outgoing) => {
  try {
    const method = incoming.method ?? "GET";
    const init = { method, headers: incoming.headers };
    if (method !== "GET" && method !== "HEAD") {
      init.body = Readable.toWeb(incoming);
      init.duplex = "half";
    }
    const request = new Request(new URL(incoming.url, origin), init);
    const response = await worker.fetch(request, { DB, GEMINI_API_KEY: process.env.GEMINI_API_KEY });
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) Readable.fromWeb(response.body).pipe(outgoing);
    else outgoing.end();
  } catch (error) {
    console.error(error);
    if (!outgoing.headersSent) outgoing.writeHead(500);
    outgoing.end();
  }
}).listen(port, "127.0.0.1", () => {
  console.log(`Olympia Training LOC · ${origin}`);
  console.log("Dữ liệu feedback thử nghiệm lưu ở .local/feedback.sqlite");
});
