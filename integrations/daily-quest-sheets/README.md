# Đồng bộ Daily Quest với Google Sheets

1. Triển khai bản Worker có endpoint `/api/daily/sheet`. Áp dụng các migration Daily Quest đến `0006_daily_answers.sql` trong D1.
2. Trong **Cloudflare → Worker → Settings → Variables and Secrets**, tạo secret `DAILY_SHEETS_TOKEN` với giá trị ngẫu nhiên ít nhất 32 ký tự. Giữ giá trị trong tài khoản của bạn.
3. Mở Google Sheet nhận kết quả. Vào **Tiện ích mở rộng → Apps Script** và dán mã trong [Code.gs](Code.gs).
4. Trong **Cài đặt dự án → Thuộc tính tập lệnh**, đặt `DAILY_RESULTS_URL` là `https://olympia-training-loc.olympia-loc.workers.dev/api/daily/sheet` và `DAILY_SHEETS_TOKEN` bằng giá trị đã lưu trong Cloudflare.
5. Chạy hàm `caiDatDongBoDailyQuest` trong Apps Script và cấp quyền cho tài khoản Google của bạn. Hàm kiểm tra lần đồng bộ đầu rồi đặt lịch mỗi 5 phút. Có thể chạy `dongBoDailyQuest` để cập nhật ngay.

Apps Script đồng bộ các lượt đã kết thúc của hôm nay và hôm qua theo giờ Việt Nam. Mỗi ngày được ghi vào tab riêng `Daily YYYY-MM-DD`. Dùng bản CSV trong README chính để xuất các ngày xa hơn. Khóa chỉ được dùng giữa Worker và Apps Script. Sheet chứa dữ liệu câu trả lời, nên chỉ chia sẻ với người cần xem kết quả.

Cột **Số lần cảnh báo** hiển thị số lần đã ghi cho cả lượt, lặp lại trên mỗi dòng của lượt đó. Khi thay bằng bản Code.gs mới, có thể chạy `dongBoDailyQuest` để bổ sung cột vào tab hôm nay và hôm qua. Nếu cột mới đang có dữ liệu riêng, Apps Script sẽ báo lỗi để bạn có thể dời dữ liệu trước khi ghi.
