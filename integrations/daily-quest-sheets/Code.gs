const DAILY_QUEST_TZ = "Asia/Ho_Chi_Minh";
const DAILY_QUEST_COLUMNS = [
  ["day", "Ngày thi"], ["login_name", "Tên đăng nhập"], ["question_number", "Câu số"],
  ["question_id", "ID câu hỏi"], ["subject", "Môn"], ["field", "Lĩnh vực"],
  ["question", "Nội dung câu hỏi"], ["submitted_answer", "Người chơi trả lời"],
  ["correct_answer", "Đáp án chuẩn"], ["answer_result", "Kết quả"], ["answer_points", "Điểm chấm câu"],
  ["counted_points", "Điểm câu tính vào lượt"], ["attempt_points", "Tổng điểm lượt"],
  ["attempt_status", "Trạng thái lượt"], ["submitted_at", "Giờ nộp (Việt Nam)"],
  ["incidents", "Số lần cảnh báo"]
];

function caiDatDongBoDailyQuest() {
  const properties = PropertiesService.getScriptProperties();
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  if (!spreadsheet) throw new Error("Hãy mở Apps Script từ Google Sheet nhận kết quả.");
  properties.setProperty("DAILY_SHEET_ID", spreadsheet.getId());
  dongBoDailyQuest();
  if (!ScriptApp.getProjectTriggers().some(trigger => trigger.getHandlerFunction() === "dongBoDailyQuest")) {
    ScriptApp.newTrigger("dongBoDailyQuest").timeBased().everyMinutes(5).create();
  }
}

function dongBoDailyQuest() {
  const properties = PropertiesService.getScriptProperties();
  const endpoint = properties.getProperty("DAILY_RESULTS_URL");
  const token = properties.getProperty("DAILY_SHEETS_TOKEN");
  const id = properties.getProperty("DAILY_SHEET_ID");
  if (!endpoint || !/^https:\/\/[a-z0-9.-]+\/api\/daily\/sheet$/.test(endpoint) || !token || token.length < 32 || !id) {
    throw new Error("Kiểm tra DAILY_RESULTS_URL, DAILY_SHEETS_TOKEN và chạy hàm cài đặt từ Sheet.");
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(3000)) return;
  try {
    const spreadsheet = SpreadsheetApp.openById(id);
    const now = Date.now();
    const days = [now - 86400000, now].map(time => Utilities.formatDate(new Date(time), DAILY_QUEST_TZ, "yyyy-MM-dd"));
    for (const day of days) {
      const rows = dailyQuestFetchRows(endpoint, token, day);
      if (rows.length) dailyQuestWriteDay(spreadsheet, day, rows);
    }
  } finally {
    lock.releaseLock();
  }
}

function dailyQuestFetchRows(endpoint, token, day) {
  const rows = [];
  let next;
  do {
    const cursor = next ? "&after=" + encodeURIComponent(next.login) + "&position=" + next.position : "";
    const response = UrlFetchApp.fetch(endpoint + "?day=" + encodeURIComponent(day) + cursor, {
      headers: { Authorization: "Bearer " + token },
      followRedirects: false,
      muteHttpExceptions: true
    });
    if (response.getResponseCode() !== 200) throw new Error("Không đồng bộ được " + day + ". HTTP " + response.getResponseCode());
    const page = JSON.parse(response.getContentText());
    if (!Array.isArray(page.rows) || (next && page.next && next.login === page.next.login && next.position === page.next.position)) {
      throw new Error("Dữ liệu trả về không hợp lệ.");
    }
    rows.push(...page.rows);
    next = page.next;
  } while (next);
  return rows;
}

function dailyQuestWriteDay(spreadsheet, day, rows) {
  if (rows.some(row => !Number.isInteger(row.incidents))) {
    throw new Error("Bản Worker đang chạy chưa trả số lần cảnh báo.");
  }
  const title = "Daily " + day;
  const sheet = spreadsheet.getSheetByName(title) || spreadsheet.insertSheet(title);
  const headers = DAILY_QUEST_COLUMNS.map(([, header]) => header);
  const width = headers.length;
  const previousRows = sheet.getLastRow();
  if (sheet.getMaxColumns() < width) sheet.insertColumnsAfter(sheet.getMaxColumns(), width - sheet.getMaxColumns());
  if (previousRows) {
    const existing = sheet.getRange(1, 1, 1, width).getDisplayValues()[0];
    const hasPreviousHeaders = headers.slice(0, -1).every((header, i) => existing[i] === header);
    const canAddWarnings = existing[width - 1] === "" && sheet.getRange(1, width, previousRows, 1).isBlank();
    if (!hasPreviousHeaders || (existing[width - 1] !== headers[width - 1] && !canAddWarnings)) {
      throw new Error("Tab " + title + " có tiêu đề khác định dạng Daily Quest.");
    }
  }
  const statuses = {active: "Đang thi", finished: "Hoàn thành", void: "Đã hủy"};
  const grades = {correct: "Đúng", incorrect: "Sai", skipped: "Bỏ qua"};
  const values = [headers, ...rows.map(row => DAILY_QUEST_COLUMNS.map(([key]) => {
    let value = row[key] ?? "";
    if (key === "answer_result") value = grades[value] ?? value;
    if (key === "attempt_status") value = statuses[value] ?? value;
    if (key === "submitted_at" && value) value = Utilities.formatDate(new Date(value), DAILY_QUEST_TZ, "yyyy-MM-dd HH:mm:ss");
    return typeof value === "number" || value === "" ? value : "'" + value;
  }))];
  while (values.length < previousRows) values.push(Array(width).fill(""));
  if (sheet.getMaxRows() < values.length) sheet.insertRowsAfter(sheet.getMaxRows(), values.length - sheet.getMaxRows());
  sheet.getRange(1, 1, values.length, width).setValues(values);
  sheet.setFrozenRows(1);
}
