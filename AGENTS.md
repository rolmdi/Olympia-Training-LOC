# Hướng dẫn làm việc với mã nguồn Olympia

Đọc [README.md](README.md) và chạy `npm run dev` để thử luồng chơi trước khi sửa. `dist/` chứa các tệp HTML, CSS, JS và tài nguyên được chỉnh trực tiếp. Worker và metadata sinh ra trong quá trình build nằm ở `dist/server/` và `dist/.openai/`.

- **Khởi động** kéo dài 90 giây. 12 câu đầu gồm 8 môn và 4 lĩnh vực kiến thức chung. Enter gửi đáp án có nội dung. Enter với ô trống bỏ qua.
- **Về đích** có 3 câu theo gói 20 hoặc 30 điểm. Mỗi gói có cả KHTN và KHXH, tối đa một câu tính toán. Câu đầu hiện sau nhạc mở đầu. Sau thời gian đọc, đồng hồ trả lời chạy đủ 20 giây trước khi chốt đáp án.
- **Câu hỏi đã lưu** dùng ID ổn định và localStorage. Ôn câu sai có chế độ tự do hoặc 60 giây cho cả lượt.
- Giữ ID ổn định khi sửa câu hỏi. Giao diện và Worker dùng cùng vị trí trong ngân hàng để đối chiếu báo cáo. Dùng `alias` theo câu cho cách viết hoặc giá trị tương đương phụ thuộc ngữ cảnh. Xem thêm [quy trình rà soát](integrations/google-sheets/REVIEW.md).
- Nếu sửa chấm đáp án, tạo tệp JSON chứa mảng các ca thử có `questionId`, `answer` và `correct`. Chạy `npm run check -- đường-dẫn-tệp.json`. Bao gồm cả cách trả lời hợp lệ lẫn câu gần giống nhưng sai.
- Chạy `npm run check` và `npm run build` trước khi bàn giao. Kiểm tra luồng bị tác động từ giao diện thật. Ghi rõ tệp đã sửa và kết quả thử khi gửi bản thay đổi.
- Dùng cơ sở dữ liệu và Google Sheet thử nghiệm riêng. Lưu khóa vào phần bí mật trên hosting của bản sao.
