# Olympia Training LOC

Website luyện hai phần thi **Khởi động** và **Về đích**. Gói này được xuất từ bản công khai v22 và có cấu hình riêng để chạy trên máy. [Chơi trên website chính](https://olympia-training-loc.adventurousmeadow16.chatgpt.site/)

## Chạy thử

Cài Node.js 22.13 trở lên. Giải nén gói mã nguồn, mở terminal tại thư mục này và chạy:

```sh
npm run dev
```

Mở [http://127.0.0.1:8787](http://127.0.0.1:8787). Mỗi lần chỉnh mã, khởi động lại lệnh để nạp bản build mới. Feedback khi chạy thử được lưu vào SQLite tại `.local/feedback.sqlite`.

```sh
npm run check
npm run build
```

Lệnh kiểm tra xác nhận ID câu hỏi là duy nhất và đáp án chuẩn được bộ chấm chấp nhận. Lệnh build tạo Worker tại `dist/server/index.js`.

## Tìm phần cần sửa

| Tính năng | Tệp |
| --- | --- |
| Luật chơi, thời gian, xáo đề, chấm điểm và giao diện động | `dist/app.js` |
| Câu hỏi, đáp án chuẩn, ID và cách trả lời tương đương | `dist/questions.js` |
| Tên và công thức hóa học | `dist/chemistry.js` |
| Phát âm thanh và các tệp MP3 | `dist/sound.js`, `dist/audio/` |
| HTML, CSS, logo và ảnh trang chủ | `dist/` |
| Xử lý feedback và cấu trúc cơ sở dữ liệu | `worker/index.mjs`, `drizzle/` |
| Kết nối feedback với một Google Sheet riêng | [Hướng dẫn Google Sheets](integrations/google-sheets/README.md) |

## Chia sẻ để cùng phát triển

Gửi gói ZIP hoặc đường dẫn repository cho người hỗ trợ. Yêu cầu họ đọc [AGENTS.md](AGENTS.md), sửa trên bản sao và gửi lại bản thay đổi để bạn duyệt. Nhánh riêng hoặc pull request trên GitHub giúp người duyệt so sánh được từng thay đổi.

## Triển khai một bản sao

Build bằng `npm run build` và cấu hình Worker với binding D1 tên `DB`, dùng hai migration trong `drizzle/`. Khi dùng ChatGPT Sites, điền `project_id` của Site bản sao vào `.openai/hosting.json`. Cấu hình webhook Google Sheets và khóa bí mật của bản sao trên nền tảng hosting khi cần gửi báo cáo thật.
