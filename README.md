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

Mỗi ngày theo giờ Việt Nam, máy chủ lấy từ ngân hàng Khởi động một câu cho mỗi môn trong 8 môn, một câu Thể thao và một câu Kiến thức chung thuộc lĩnh vực khác. Máy chủ lưu đề ngày để tất cả người chơi gặp cùng câu và giữ nguyên đề nếu có bản cập nhật giữa ngày. Mỗi tài khoản có một lượt 90 giây, tối đa 100 điểm. Lần cảnh báo thứ ba hủy điểm. Bảng thành tích yêu cầu đăng nhập và xếp hạng theo tên đăng nhập. Chọn ngày để xem bảng điểm và lượt của ngày đó. Tổng điểm cá nhân cộng dồn các lượt hợp lệ qua các ngày. Sau khi hoàn thành, người chơi có thể xem lại toàn bộ đề và đáp án của lượt mình.

### Tạo tài khoản và chơi thử

Người chơi tự chọn tên đăng nhập và mật khẩu. Bảng thành tích dùng tên đăng nhập. Sau khi đăng nhập, bấm tên ở góc phải để mở trang cá nhân, xem thành tích hoặc đăng xuất ở cuối thanh bên. Mật khẩu chỉ lưu dưới dạng đã băm. Tài khoản thử nghiệm chưa có chức năng đặt lại mật khẩu.

Để thử bản Cloudflare trên máy với database riêng:

```sh
npm run build:cloudflare
npx wrangler d1 migrations apply DB --local
npx wrangler dev
```

Trên Cloudflare, áp dụng các tệp `0003_daily_quiz.sql`, `0004_daily_cloudflare.sql`, `0005_daily_passwords.sql` và `0006_daily_answers.sql` theo thứ tự vào database của Worker. Có thể mở từng tệp và chạy trong **D1 → olympia-training-loc-db → Console**. Các câu lệnh chỉ tạo bảng và chỉ mục nếu chưa có. Sau đó chọn phiên bản mới trong **Deployments** để đưa lên web chính.

Bản ChatGPT Sites dùng danh tính do nền tảng cấp và bộ đề riêng ở `worker/daily-bank.json`. Tệp này là mảng các bộ gồm 10 mục có `q` và `answers`.

Vì Daily Quest dùng chung ngân hàng câu hỏi luyện tập công khai, người chơi có thể tra đáp án từ thiết bị khác. Giám sát tab và toàn màn hình chỉ ghi nhận sự kiện trên trình duyệt đang thi.

### Xem câu trả lời và xuất CSV cho Google Sheets

Sau khi áp dụng migration `0006_daily_answers.sql`, bạn có thể xem từng câu đã nộp trong **Cloudflare → D1 → olympia-training-loc-db → Console**.

```sql
SELECT * FROM daily_answer_overview
WHERE day = '2026-12-10'
ORDER BY login_name, question_number;
```

Thay ngày trong ví dụ bằng ngày muốn xem, theo giờ Việt Nam. Câu chưa nộp không có dòng. Câu nộp trống được ghi là **Bỏ qua**. Nếu lượt thi bị hủy, cột **Điểm câu tính vào lượt** là 0, còn cột **Điểm chấm câu** vẫn cho biết kết quả chấm ban đầu. **Tổng điểm lượt** là cùng một giá trị trên các dòng của cùng lượt.

Trên máy đã đăng nhập Wrangler với quyền đọc D1, chạy lệnh sau từ thư mục dự án. Bỏ ngày để xuất hôm nay. Thêm `--local` sau ngày nếu đang thử với D1 trên máy.

```sh
npm run --silent export:daily -- 2026-12-10 > ../daily-answers.csv
```

Trong Google Sheets, chọn **Tệp → Nhập → Tải lên**, rồi chọn tệp `daily-answers.csv` vừa tạo ở thư mục ngoài mã nguồn. Khi nhập, có thể tắt tùy chọn chuyển văn bản thành số, ngày và công thức để giữ nguyên nội dung câu trả lời. Bản xuất chỉ đọc dữ liệu học tập và không chứa mật khẩu, mã băm hay phiên đăng nhập. Các lượt đã chơi trước khi bật lưu chi tiết vẫn giữ tổng điểm đã chấm.


### Đồng bộ tự động với Google Sheets

Apps Script dùng một khóa gửi trong header để đọc các lượt đã kết thúc từ Cloudflare. Sau khi cài đặt, cứ 5 phút Sheets đồng bộ hôm nay và hôm qua theo giờ Việt Nam. Mỗi ngày có tab riêng dạng `Daily YYYY-MM-DD`. Các tab cũ được giữ lại. [Cài đặt đồng bộ Daily Quest](integrations/daily-quest-sheets/README.md)
