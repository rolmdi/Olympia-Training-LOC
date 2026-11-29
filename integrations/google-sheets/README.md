# Kết nối Google Sheets

Dùng bảng Google Sheets riêng cho bản sao. Trong tab báo cáo, đặt các tiêu đề sau ở hàng 2, từ A2 đến M2.

| Cột | Tiêu đề |
| --- | --- |
| A | STT |
| B | Tên người dùng |
| C | ID Câu hỏi bị báo cáo |
| D | Câu trả lời của người chơi |
| E | Lí do báo cáo |
| F | Góp ý |
| G | Thời gian |
| H | Câu hỏi |
| I | Đáp án người chơi |
| J | Đáp án hệ thống |
| K | Phần thi |
| L | Điểm đã chấm |
| M | Mã báo cáo |

1. Trong bảng, vào **Tiện ích mở rộng → Apps Script**. Dán nội dung [Code.gs](Code.gs).
2. Thay `REPLACE_WITH_YOUR_SPREADSHEET_ID` bằng ID của bảng riêng và đặt `OLYMPIA_TAB_ID` theo `gid` của tab đích.
3. Trong **Cài đặt dự án → Thuộc tính tập lệnh**, đặt `OLYMPIA_REPORT_TOKEN` bằng chuỗi ngẫu nhiên ít nhất 32 ký tự. Chạy hàm `kiemTraCaiDatOlympia` để xác nhận kiểm tra dạng bảng và quyền truy cập.
4. Triển khai Apps Script dưới dạng **Ứng dụng web**, thực thi với tài khoản của bạn và cho phép **Bất kỳ ai** gọi. Điều kiện ghi là yêu cầu có đúng khóa bí mật.
5. Đặt URL triển khai `/exec` vào `REPORT_SHEETS_URL` và cùng khóa vào `REPORT_SHEETS_TOKEN` trong phần cấu hình bí mật của Worker. Xuất bản lại bản sao và gửi một báo cáo thử. Worker lưu vào binding D1 `DB` trước khi gửi sang Sheet.

Khi dùng `npm run dev`, báo cáo được lưu vào SQLite cục bộ. Xem [quy trình rà soát](REVIEW.md) nếu muốn thiết lập lịch rà soát riêng cho bản sao.
