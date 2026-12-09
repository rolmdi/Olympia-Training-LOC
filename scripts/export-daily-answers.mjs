import { execFileSync } from "node:child_process";

const vietnamOffset = 7 * 60 * 60 * 1000;
const snapshot = new Date();
const today = new Date(snapshot.getTime() + vietnamOffset).toISOString().slice(0, 10);
const args = process.argv.slice(2);
const dates = args.filter(arg => arg !== "--local");
const day = dates[0] ?? today;
if (dates.length > 1 || !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day) {
  console.error("Dùng npm run export:daily -- [YYYY-MM-DD] [--local]");
  process.exit(1);
}

const columns = [
  ["day", "Ngày thi"],
  ["login_name", "Tên đăng nhập"],
  ["display_name", "Tên hiển thị"],
  ["question_number", "Câu số"],
  ["question_id", "ID câu hỏi"],
  ["subject", "Môn"],
  ["field", "Lĩnh vực"],
  ["question", "Nội dung câu hỏi"],
  ["submitted_answer", "Người chơi trả lời"],
  ["correct_answer", "Đáp án chuẩn"],
  ["answer_result", "Kết quả"],
  ["answer_points", "Điểm chấm câu"],
  ["counted_points", "Điểm câu tính vào lượt"],
  ["attempt_points", "Tổng điểm lượt"],
  ["attempt_status", "Trạng thái lượt"],
  ["submitted_at", "Giờ nộp (Việt Nam)"]
];
const results = { correct: "Đúng", incorrect: "Sai", skipped: "Bỏ qua" };
const states = { active: "Đang thi", finished: "Hoàn thành", void: "Đã hủy" };

function csvCell(value) {
  let cell = String(value ?? "");
  // Keep spreadsheet formula syntax in answers and questions as plain text.
  if (/^[\t\r\n]|^\s*[=+@＝＋＠－-]/u.test(cell)) cell = "'" + cell;
  return '"' + cell.replaceAll('"', '""') + '"';
}

const rows = [columns.map(([, label]) => csvCell(label)).join(",")];
const pageSize = 250;
let lastLogin = "";
let lastQuestion = 0;

try {
  for (;;) {
    const query = `SELECT ${columns.map(([key]) => key).join(", ")} FROM daily_answer_overview
      WHERE day = '${day}' AND submitted_at <= '${snapshot.toISOString()}'
      AND (login_name, question_number) > ('${lastLogin}', ${lastQuestion})
      ORDER BY login_name, question_number LIMIT ${pageSize}`;
    const output = execFileSync(process.execPath, [
      process.env.npm_execpath, "exec", "--yes", "--", "wrangler",
      "d1", "execute", "DB", args.includes("--local") ? "--local" : "--remote",
      "--json", "--command", query
    ], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 10 * 1024 * 1024 });
    const [response] = JSON.parse(output);
    if (!response?.success || !Array.isArray(response.results)) throw new Error("Không đọc được dữ liệu D1.");
    for (const row of response.results) {
      row.answer_result = results[row.answer_result] ?? row.answer_result;
      row.attempt_status = states[row.attempt_status] ?? row.attempt_status;
      row.submitted_at = new Date(Date.parse(row.submitted_at) + vietnamOffset).toISOString().slice(0, 19).replace("T", " ");
      rows.push(columns.map(([key]) => csvCell(row[key])).join(","));
    }
    if (response.results.length < pageSize) break;
    const last = response.results.at(-1);
    lastLogin = last.login_name;
    lastQuestion = last.question_number;
    if (!/^[a-z0-9_-]{3,24}$/.test(lastLogin) || !Number.isInteger(lastQuestion)) {
      throw new Error("Không đọc được vị trí tiếp theo trong dữ liệu D1.");
    }
  }
  process.stdout.write("\uFEFF" + rows.join("\r\n") + "\r\n");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
