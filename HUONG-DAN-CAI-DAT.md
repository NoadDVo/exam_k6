# Cài máy chủ cho phòng thi

Cần làm một lần, khoảng 15 phút. Trước khi cài xong, trang vẫn chạy như cũ (chỉ trong một trình duyệt) và tab Đề Thi hiện khung báo đỏ.

## 1. Tạo cơ sở dữ liệu trên Supabase

1. Vào https://supabase.com, tạo tài khoản và một project mới. Chọn khu vực **Singapore**.
2. Mở **SQL Editor**, dán toàn bộ file `supabase/schema.sql`, bấm **Run**.

## 2. Tạo tài khoản giáo viên

1. Mở **Authentication > Users > Add user**. Nhập email và mật khẩu mới (từ 12 ký tự, không dùng lại mật khẩu cũ), chọn tự xác nhận email (Auto Confirm).
2. Trong phần cài đặt đăng nhập của Authentication, tắt cho phép người lạ tự đăng ký (Allow new users to sign up).
3. Quay lại **SQL Editor**, chạy lệnh sau với đúng email vừa tạo, viết thường:

```sql
insert into public.teachers (email, name) values
  ('email-cua-thay@gmail.com', 'Thầy NoadDVo'),
  ('email-cua-co@gmail.com', 'Cô Phương');
```

Ai không có trong bảng này thì không vào được Studio, dù có tài khoản.

### Đổi mật khẩu, quên mật khẩu

- Đang đăng nhập: bấm nút chìa khóa cạnh nút Đăng xuất trong Studio.
- Quên mật khẩu: ở trang đăng nhập, nhập email vào ô Tài khoản rồi bấm **Quên mật khẩu?**. Email đến có đường dẫn mở lại trang web để đặt mật khẩu mới.
- Để email gửi được, trong Supabase cần:
  1. **Authentication > URL Configuration**: Site URL là địa chỉ trang web (ví dụ `https://examnoaddvo.vercel.app`), và thêm `https://examnoaddvo.vercel.app/**` vào Redirect URLs.
  2. **Authentication > Emails > SMTP Settings**: bật Custom SMTP. Máy gửi thư có sẵn của Supabase chỉ gửi cho thành viên của project và rất ít thư mỗi giờ. Có thể dùng Gmail: host `smtp.gmail.com`, port `465`, tên đăng nhập là địa chỉ Gmail, mật khẩu là **mật khẩu ứng dụng** (App Password) tạo trong tài khoản Google, không phải mật khẩu Gmail.

## 3. Khai báo khóa trên Vercel

Trong project của trang thi trên Vercel, mở **Settings > Environment Variables**, thêm hai biến cho môi trường Production:

| Tên | Giá trị lấy ở Supabase |
|---|---|
| `SUPABASE_URL` | Project URL, dạng `https://xxxx.supabase.co` |
| `SUPABASE_SECRET_KEY` | Secret key, bắt đầu bằng `sb_secret_` (trong Settings > API Keys) |

**Secret key mở được toàn bộ dữ liệu.** Chỉ dán vào Vercel. Không đưa vào file nào trong thư mục dự án, không gửi qua tin nhắn.

## 4. Đưa lên mạng

Commit và đẩy lên GitHub để Vercel triển khai lại. Nếu đã đẩy trước khi thêm hai biến ở bước 3 thì bấm **Redeploy**.

Mở `https://<ten-trang>/api/status`. Thấy `{"configured":true}` là Vercel đã nhận đủ hai biến.

## 5. Thử trước khi cho học sinh thi

1. Đăng nhập bằng email và mật khẩu mới. Nếu tab **Đề Thi** báo có đề cũ, bấm **Đưa lên máy chủ**.
2. Tạo một đề thử, vào thi bằng điện thoại, làm vài câu.
3. Trên Studio, mở **Thống Kê**: phải thấy tên trong mục **Đang làm bài**.
4. Nộp bài trên điện thoại, kiểm tra điểm trên Studio.

## Danh sách lớp

1. Tab **Lớp** > **Thêm lớp**: nhập tên lớp, dán danh sách họ tên (dán thẳng từ Excel được).
2. Khi tạo đề, tích lớp được làm. Với đề đã tạo, bấm **Gắn lớp** ở tab Đề Thi.
3. Học sinh chọn tên có sẵn. Tab Thống Kê hiện các em chưa làm.

Ai có mã đề đều xem được họ tên trong các lớp đã gắn. Đóng phòng thi khi không dùng nữa.

## Ôn luyện

Chọn **Chế độ ôn tập** khi tạo đề. Không giới hạn giờ. Học sinh làm như bài thi, nộp xong mới thấy điểm và đáp án, rồi làm lại được riêng các câu sai.

## LaTeX

- **Tải LaTeX** trong Studio cho tài liệu đầy đủ, biên dịch được bằng pdfLaTeX hoặc XeLaTeX. Có hình thì là file .zip: giải nén rồi biên dịch, hoặc tải thẳng lên Overleaf.
- Nút **Hiện đáp án / Ẩn đáp án** quyết định bản tải về có lời giải hay không.
- **Tải cả thư mục** trong Studio: chọn hoặc kéo thả thư mục có file `.tex` và hình PNG, JPG. Hình được ghép theo tên trong `\includegraphics`. Hình PDF, EPS cần xuất sang PNG trước.
- Hình TikZ được vẽ ngay trong Studio. Chưa hỗ trợ `tkz-euclide` và `tkz-tab`: hãy xuất thành ảnh rồi chèn.

## Khi tổ chức thi

- **Học sinh hỏng máy hoặc đổi máy:** Thống Kê > **Cho vào lại**. Học sinh nhập lại đúng họ tên và lớp trên máy mới; bài đã lưu còn nguyên, giờ vẫn tính tiếp.
- **Cho thi lại:** bấm **Xóa** ở bài của học sinh đó.
- **Ngừng nhận học sinh mới:** tab Đề Thi, bấm nhãn **Đang mở** để chuyển thành **Đã đóng**.
- **Hết giờ:** máy chủ nhận bài thêm tối đa 60 giây cho mạng chậm. Sau đó chỉ tính phần đã lưu trước đó.
- **Học sinh tắt máy bỏ về:** bài được tự thu khi bạn mở Thống Kê sau khi hết giờ.

## Lưu ý

- Gói miễn phí của Supabase tạm dừng project nếu cả tuần hầu như không có ai dùng. Trước ngày thi một hôm, hãy đăng nhập Studio kiểm tra. Nếu bị dừng thì vào Supabase bấm khôi phục; dữ liệu vẫn còn.
- Học sinh không có mật khẩu nên có thể gõ tên bạn khác. Hãy đối chiếu danh sách **Đang làm bài** với lớp.
- Không để file `.tex` của đề sắp thi trong thư mục này: file nằm trong trang web thì ai cũng tải được. `de1.tex` đã được loại khỏi Vercel qua `.vercelignore`.
- File `.github/workflows/deploy.yml` còn đưa trang lên GitHub Pages. Nếu chỉ dùng Vercel, hãy tắt GitHub Pages, vì bản đó không có máy chủ và không áp dụng `.vercelignore`.
