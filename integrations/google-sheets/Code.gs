const OLYMPIA_SHEET_ID = "REPLACE_WITH_YOUR_SPREADSHEET_ID";
const OLYMPIA_TAB_ID = 0;
const OLYMPIA_HEADER_ROW = 2;
const OLYMPIA_TOKEN_PROPERTY = "OLYMPIA_REPORT_TOKEN";
const OLYMPIA_QUESTION_COLUMN = "ID Câu hỏi bị báo cáo";
const OLYMPIA_ANSWER_COLUMN = "Câu trả lời của người chơi";
const OLYMPIA_REQUIRED_COLUMNS = [
  "STT", "Tên người dùng", OLYMPIA_QUESTION_COLUMN, OLYMPIA_ANSWER_COLUMN,
  "Lí do báo cáo", "Góp ý", "Thời gian", "Mã báo cáo"
];
const OLYMPIA_REPORT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

class OlympiaReportError extends Error {}

function doGet() {
  return olympiaJson({ app: "olympia-reports", version: 3 });
}

function kiemTraCaiDatOlympia() {
  olympiaToken();
  const { sheet } = olympiaLayout();
  console.log("OK: Đã tìm thấy khóa và đủ các cột ở hàng 2 của tab " + sheet.getName());
}

function doPost(event) {
  try {
    const payload = olympiaPayload(event);
    if (!olympiaTokensMatch(olympiaToken(), payload?.token)) {
      throw new OlympiaReportError("TOKEN_MISMATCH: Khóa gửi từ Olympia không khớp.");
    }
    if (!olympiaValidReport(payload.report)) {
      throw new OlympiaReportError("INVALID_REPORT: Báo cáo thiếu trường hoặc sai định dạng.");
    }

    const lock = LockService.getScriptLock();
    if (!lock.tryLock(3000)) {
      throw new OlympiaReportError("SHEET_BUSY: Bảng đang xử lý một báo cáo khác.");
    }
    try {
      olympiaSaveReport(payload.report);
      SpreadsheetApp.flush();
    } finally {
      lock.releaseLock();
    }
    return olympiaJson({ saved: true });
  } catch (error) {
    console.warn(error instanceof OlympiaReportError ? error.message : "SHEET_WRITE_FAILED: Lỗi khi ghi vào Google Sheets.");
    return olympiaJson({ saved: false });
  }
}

function olympiaJson(value) {
  return ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}

function olympiaPayload(event) {
  const contents = event?.postData?.contents;
  if (typeof contents === "string" && contents.length <= 32000) {
    try {
      return JSON.parse(contents);
    } catch {
      // Các yêu cầu không phải JSON nhận cùng một phản hồi.
    }
  }
  throw new OlympiaReportError("INVALID_REQUEST: Nội dung gửi lên phải là JSON.");
}

function olympiaToken() {
  const token = PropertiesService.getScriptProperties().getProperty(OLYMPIA_TOKEN_PROPERTY);
  if (!token || token.length < 32) {
    throw new OlympiaReportError("TOKEN_MISSING: Hãy đặt OLYMPIA_REPORT_TOKEN dài ít nhất 32 ký tự.");
  }
  return token;
}

function olympiaTokensMatch(expected, actual) {
  if (typeof actual !== "string" || actual.length !== expected.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index++) {
    difference |= expected.charCodeAt(index) ^ actual.charCodeAt(index);
  }
  return difference === 0;
}

function olympiaValidReport(report) {
  return report && Number.isSafeInteger(report.report_number) && report.report_number > 0
    && typeof report.id === "string" && OLYMPIA_REPORT_ID.test(report.id)
    && typeof report.submitted_at === "string" && Number.isFinite(Date.parse(report.submitted_at))
    && [0, 10, 20, 30].includes(report.awarded_points)
    && ["Khởi động", "Về đích"].includes(report.game_mode)
    && (report.question_id == null || typeof report.question_id === "string")
    && [report.question, report.player_answer, report.correct_answer, report.reason, report.suggestion]
      .every(value => typeof value === "string")
    && report.reason.trim().length > 0;
}

function olympiaLayout() {
  let spreadsheet;
  try {
    spreadsheet = SpreadsheetApp.openById(OLYMPIA_SHEET_ID);
  } catch {
    throw new OlympiaReportError("SHEET_ACCESS: Tài khoản chạy Apps Script không mở được Sheet báo cáo.");
  }
  const sheet = spreadsheet.getSheets().find(tab => tab.getSheetId() === OLYMPIA_TAB_ID);
  if (!sheet) throw new OlympiaReportError("TAB_NOT_FOUND: Không tìm thấy tab báo cáo (gid=0).");

  const width = Math.max(1, sheet.getLastColumn());
  const headers = sheet.getRange(OLYMPIA_HEADER_ROW, 1, 1, width).getDisplayValues()[0].map(value => {
    const title = value.normalize("NFC").trim().replace(/\s+/g, " ");
    return title === "Lý do báo cáo" ? "Lí do báo cáo" : title;
  });
  for (const name of OLYMPIA_REQUIRED_COLUMNS) {
    if (!headers.includes(name)) throw new OlympiaReportError("MISSING_HEADER: " + name);
    if (headers.indexOf(name) !== headers.lastIndexOf(name)) {
      throw new OlympiaReportError("DUPLICATE_HEADER: " + name);
    }
  }
  return { sheet, headers };
}

function olympiaText(value) {
  // Dấu nháy đầu ô giữ nguyên câu trả lời dưới dạng văn bản.
  return value === "" ? "" : "'" + value;
}

function olympiaSaveReport(report) {
  const { sheet, headers } = olympiaLayout();
  const values = new Map([
    ["Tên người dùng", ""],
    [OLYMPIA_QUESTION_COLUMN, olympiaText(report.question_id ?? "")],
    [OLYMPIA_ANSWER_COLUMN, olympiaText(report.player_answer)],
    ["Lí do báo cáo", olympiaText(report.reason)],
    ["Góp ý", olympiaText(report.suggestion)],
    ["Thời gian", new Date(report.submitted_at)],
    ["Câu hỏi", olympiaText(report.question)],
    ["Đáp án người chơi", olympiaText(report.player_answer)],
    ["Đáp án hệ thống", olympiaText(report.correct_answer)],
    ["Phần thi", olympiaText(report.game_mode)],
    ["Điểm đã chấm", report.awarded_points],
    ["Mã báo cáo", olympiaText(report.id)]
  ]);

  const firstDataRow = OLYMPIA_HEADER_ROW + 1;
  const lastRow = sheet.getLastRow();
  const dataRows = lastRow - OLYMPIA_HEADER_ROW;
  const idColumn = headers.indexOf("Mã báo cáo") + 1;
  const existing = dataRows > 0 && sheet.getRange(firstDataRow, idColumn, dataRows, 1)
    .createTextFinder(report.id).matchEntireCell(true).findNext();

  if (existing) {
    for (const name of [OLYMPIA_QUESTION_COLUMN, OLYMPIA_ANSWER_COLUMN]) {
      const value = values.get(name);
      const cell = sheet.getRange(existing.getRow(), headers.indexOf(name) + 1);
      if (value && cell.isBlank()) cell.setValue(value);
    }
    return;
  }

  // Sites and Cloudflare generate their own report numbers. The Sheet owns its sequence.
  let sequence = 0;
  if (dataRows > 0) {
    const numberColumn = headers.indexOf("STT") + 1;
    for (const [value] of sheet.getRange(firstDataRow, numberColumn, dataRows, 1).getValues()) {
      const number = Number(value);
      if (Number.isSafeInteger(number) && number > sequence) sequence = number;
    }
  }
  values.set("STT", sequence + 1);
  const row = Math.max(firstDataRow, lastRow + 1);
  const maxRows = sheet.getMaxRows();
  if (row > maxRows) sheet.insertRowsAfter(maxRows, row - maxRows);
  const destination = sheet.getRange(row, 1, 1, headers.length);
  if (!destination.isBlank()) {
    throw new OlympiaReportError("ROW_OCCUPIED: Hàng " + row + " đã có dữ liệu khác.");
  }
  sheet.getRange(row, headers.indexOf("Thời gian") + 1).setNumberFormat("dd/MM/yyyy HH:mm:ss");
  destination.setValues([headers.map(name => values.get(name) ?? "")]);
}
