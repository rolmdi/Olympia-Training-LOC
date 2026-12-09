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

Build bằng `npm run build` và cấu hình Worker với binding D1 tên `DB`, dùng các migration trong `drizzle/`. Khi dùng ChatGPT Sites, điền `project_id` của Site bản sao vào `.openai/hosting.json`. Cấu hình webhook Google Sheets và khóa bí mật của bản sao trên nền tảng hosting khi cần gửi báo cáo thật.

## Kết nối Worker Cloudflare với GitHub

Mở Worker `olympia-training-loc`, vào **Settings → Builds** và chọn repository này cùng nhánh production `main`.

| Mục | Giá trị để kiểm tra lần đầu |
| --- | --- |
| Build command | `npm run build:cloudflare` |
| Deploy command | `npx wrangler versions upload` |
| Preview builds | Tắt khi chưa có bản thử với D1 riêng |

Lệnh upload tạo một phiên bản để kiểm tra. Sau khi xác nhận giao diện và các kết nối, đổi Deploy command thành `npx wrangler deploy` để các lần cập nhật nhánh `main` được đưa lên web chính.

Bản build Cloudflare dùng binding `ASSETS` cho tệp tĩnh và binding `DB` cho D1 hiện có. Các biến và khóa đang lưu trên Worker được giữ qua các lần triển khai. Quy trình build không chạy migration. [Cloudflare Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/)

## Giải thích câu sai bằng AI

Thiết lập khóa Gemini trong biến môi trường bí mật của Worker hoặc dùng tệp `.env` cục bộ theo [.env.example](.env.example). Để chạy với tệp cục bộ, dùng `node --env-file=.env scripts/dev.mjs`. Áp dụng migration trong `drizzle/` trước khi chạy Worker trên hosting riêng.

Chỉ gọi Gemini khi người chơi mở lời giải hoặc gửi câu hỏi thêm. Lời giải chung được lưu trong SQLite/D1 theo nội dung đề, đáp án và mô hình. Các câu hỏi thêm được gửi đến Gemini và không được lưu trong cơ sở dữ liệu của web. Toàn website thực hiện tối đa 6 lượt gọi/phút và 60 lượt gọi/ngày UTC. Đáp án và lời giải nguồn vẫn hiện khi chưa có khóa hoặc API tạm thời không hoạt động.

## Daily Quest trên Cloudflare

Mỗi ngày theo giờ Việt Nam, máy chủ lấy từ ngân hàng Khởi động một câu cho mỗi môn trong 8 môn, một câu Thể thao và một câu Kiến thức chung thuộc lĩnh vực khác. Máy chủ lưu đề ngày để tất cả người chơi gặp cùng câu và giữ nguyên đề nếu có bản cập nhật giữa ngày. Mỗi tài khoản có một lượt 90 giây, tối đa 100 điểm. Lần cảnh báo thứ ba hủy điểm. Bảng thành tích yêu cầu đăng nhập, hiển thị tên người chơi và điểm. Người chơi có thể đổi tên hiển thị sau khi đăng nhập.

### Bật đăng nhập

1. Trong Supabase, tạo dự án hoặc chọn một dự án của bạn. Bật **Authentication → Sign In / Providers → Email**. Trong mẫu email **Magic Link**, dùng `{{ .Token }}` để gửi mã 6 chữ số. Cấu hình SMTP riêng để gửi mã cho người chơi bên ngoài nhóm dự án. [Email OTP](https://supabase.com/docs/guides/auth/auth-email-passwordless) · [SMTP](https://supabase.com/docs/guides/auth/auth-smtp)
2. Trong **Authentication → URL Configuration** đặt **Site URL** là địa chỉ web Olympia và thêm redirect URL chính xác `https://olympia-training-loc.olympia-loc.workers.dev/api/daily/auth/callback`.
3. Nếu muốn bật Facebook, cấu hình nhà cung cấp Facebook trong Supabase và điền App ID cùng App Secret của ứng dụng Meta tại đó. Trong Meta, thêm `https://<project-ref>.supabase.co/auth/v1/callback` vào **Valid OAuth Redirect URIs** và hoàn tất các yêu cầu của Meta trước khi mở cho người chơi. [Đăng nhập Facebook](https://supabase.com/docs/guides/auth/social-login/auth-facebook)
4. Trong **Cloudflare → Worker → Settings → Variables and Secrets**, thêm `SUPABASE_URL` (ví dụ `https://<project-ref>.supabase.co`) và `SUPABASE_PUBLISHABLE_KEY` (khóa **publishable** hoặc **anon** của dự án). Nếu đã bật Facebook trong Supabase thì thêm `DAILY_FACEBOOK_ENABLED` với giá trị `true`. Để khóa Meta trong Supabase.
5. Áp dụng `drizzle/0003_daily_quiz.sql` và `drizzle/0004_daily_cloudflare.sql` vào D1 của Worker nếu chưa áp dụng. Cả hai chỉ tạo bảng và chỉ mục nếu chưa có. Có thể chạy từng tệp bằng `npx wrangler d1 execute DB --remote --file drizzle/0003_daily_quiz.sql` và lệnh tương tự với tệp `0004_daily_cloudflare.sql` sau khi xác nhận đúng tài khoản và database.

Bản ChatGPT Sites dùng danh tính do nền tảng cấp và bộ đề riêng ở `worker/daily-bank.json`. Tệp này là mảng các bộ gồm 10 mục có `q` và `answers`.

Vì Daily Quest dùng chung ngân hàng câu hỏi luyện tập công khai, người chơi có thể tra đáp án từ thiết bị khác. Giám sát tab và toàn màn hình chỉ ghi nhận sự kiện trên trình duyệt đang thi.
