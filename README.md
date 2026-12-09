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

## Kết nối Worker Cloudflare với GitHub

Mở Worker `olympia-training-loc`, vào **Settings → Builds** và chọn repository này cùng nhánh production `main`.

| Mục | Giá trị để kiểm tra lần đầu |
| --- | --- |
| Build command | `npm run build:cloudflare` |
| Deploy command | `npx wrangler versions upload` |
| Preview builds | Tắt khi chưa có bản thử với D1 riêng |

Lệnh upload tạo một phiên bản để kiểm tra. Sau khi xác nhận giao diện và các kết nối, đổi Deploy command thành `npx wrangler deploy` để các lần cập nhật nhánh `main` được đưa lên web chính.

Bản build Cloudflare dùng binding `ASSETS` cho tệp tĩnh và binding `DB` cho D1 hiện có. Các biến và khóa đang lưu trên Worker được giữ qua các lần triển khai. Quy trình build không chạy migration. Daily Quiz dành cho bản ChatGPT Sites cho tới khi có xác thực và bộ đề riêng trên Cloudflare. [Cloudflare Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/)

## Giải thích câu sai bằng AI

Thiết lập khóa Gemini trong biến môi trường bí mật của Worker hoặc dùng tệp `.env` cục bộ theo [.env.example](.env.example). Để chạy với tệp cục bộ, dùng `node --env-file=.env scripts/dev.mjs`. Áp dụng migration trong `drizzle/` trước khi chạy Worker trên hosting riêng.

Chỉ gọi Gemini khi người chơi mở lời giải hoặc gửi câu hỏi thêm. Lời giải chung được lưu trong SQLite/D1 theo nội dung đề, đáp án và mô hình. Các câu hỏi thêm được gửi đến Gemini và không được lưu trong cơ sở dữ liệu của web. Toàn website thực hiện tối đa 6 lượt gọi/phút và 60 lượt gọi/ngày UTC. Đáp án và lời giải nguồn vẫn hiện khi chưa có khóa hoặc API tạm thời không hoạt động.

## Daily Quiz

Daily Quiz cần danh tính đã xác thực do ChatGPT Sites cấp, cùng bộ đề riêng ở `worker/daily-bank.json`. Tệp này là mảng các bộ đề, mỗi bộ gồm 10 mục có `q` (câu hỏi) và `answers` (mảng đáp án được chấp nhận). Tệp bộ đề thật được giữ ở kho nguồn riêng của Site. Trên hosting khác, hãy thay lớp nhận danh tính Sites bằng cơ chế đăng nhập được xác thực tại máy chủ trước khi bật tính năng.

Áp dụng migration Daily Quiz trong `drizzle/`. Máy chủ chấm điểm và lưu tối đa một lượt/tài khoản/ngày theo giờ Việt Nam. Trình duyệt báo rời tab hoặc thoát toàn màn hình. Lần ghi nhận thứ ba hủy điểm của lượt trong ngày. Bảng thành tích hằng ngày hiển thị mã pseudonym và điểm thi.
