# Kết nối Google Sheets

Trong tab nhận báo cáo, đặt các tiêu đề ở hàng 2. Mã báo cáo là khóa duy nhất giữa Sites và Cloudflare. Sheet tự đánh số thứ tự khi thêm hàng.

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
4. Vào **Deploy → Manage deployments**. Chỉnh sửa web app cũ và chọn **New version**, hoặc tạo web app nếu chưa có. Thực thi với tài khoản của bạn và cho phép **Bất kỳ ai** gọi. Web app chỉ ghi khi yêu cầu có đúng khóa. Mở URL `/exec` để xác nhận phản hồi JSON có `app: olympia-reports` và `version: 3`.
5. Trong **Cloudflare → Workers & Pages → olympia-training-loc → Settings → Variables and Secrets**, đặt URL `/exec` vào `REPORT_SHEETS_URL` và cùng khóa vào `REPORT_SHEETS_TOKEN`. Sau khi áp dụng cấu hình cho bản đang chạy, gửi một báo cáo thử. Worker lưu vào D1 trước khi gửi và chỉ xác nhận đã đồng bộ khi Apps Script trả về `saved: true`. Đối chiếu mã báo cáo ở cột M.

Khi dùng `npm run dev`, báo cáo được lưu vào SQLite cục bộ. Xem [quy trình rà soát](REVIEW.md) nếu muốn thiết lập lịch rà soát riêng cho bản sao.
