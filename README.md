# Báo giảng OCR

Ứng dụng web số hóa báo giảng viết tay bằng tiếng Anh (do giáo viên nước ngoài viết) thành dữ liệu có cấu trúc kèm bản dịch tiếng Việt tự nhiên, giúp nhân viên học vụ duyệt nhanh và xuất Excel / CSV.

## Tính năng chính
- **Đăng nhập Google & Lưu trữ Cloud Firestore**: Bảo vệ toàn bộ danh sách lớp, bí danh, bộ nhớ dịch, mẫu chữ viết tay và báo giảng theo từng tài khoản; không bị mất dữ liệu khi máy chủ khởi động lại.
- **OCR tốc độ cao & độ nét 3072px**:
  - Tiền xử lý EXIF auto-rotate, giữ cạnh dài tối đa **3072px** (JPEG 95, chroma 4:4:4) cho chữ viết tay nhỏ.
  - Chế độ **Nhanh (1 lượt thống nhất)** gộp chép nguyên văn + trích xuất 7 trường + độ tin cậy trong 1 lượt Vision duy nhất, kèm tối đa 2 **Mẫu chữ viết tay chuẩn (few-shot)** do người dùng nạp.
  - Chế độ **Kiểm tra chéo 2 lần song song** chạy 2 lượt độc lập bằng `Promise.all` và so sánh theo từng trường sau khi bỏ khác biệt chữ hoa/thường và dấu câu, gắn cờ đúng trường bị lệch.
- **Nhận diện ngày linh hoạt**: Hỗ trợ cả định dạng số (`DD/MM/YYYY`, `YYYY-MM-DD`, `DD/MM`) và ngày viết chữ tiếng Anh (`18 Nov 2026`, `November 18th, 2026`, `3rd April 2026`, `Mon, Nov 3, 2026`) — tự chuẩn hóa về `DD/MM/YYYY` mà không gắn cờ mơ hồ giả.
- **Khớp tên học sinh & Batch Rerank 1 lần**: Khớp không dấu, lỗi chính tả 1–2 ký tự, thứ tự phương Tây, nickname và bí danh đã học; gom toàn bộ tên mơ hồ trong báo giảng vào **1 lần gọi AI rerank duy nhất** và kiểm tra chặt ID thuộc lớp.
- **Mẫu chữ viết tay chuẩn & Bộ nhớ dịch**: Nạp ảnh chữ viết tay gốc cùng nhận xét đã dịch sẵn của người dùng để hiệu chuẩn cả nhận diện chữ lẫn văn phong dịch tiếng Việt (kết hợp bảng thuật ngữ cố định).
- **Nhánh Claude API ổn định**: Tự động dùng `max_tokens: 16384+` và tự thử lại tăng giới hạn / giảm `effort` nếu gặp `stop_reason = max_tokens`.
- **Xuất Excel (2 sheet) & CSV UTF-8 BOM**: Giữ nguyên văn tiếng Anh song song với bản dịch tiếng Việt.

## Kiểm thử đơn vị & đánh giá mẫu
```bash
# Chạy toàn bộ unit test (khớp tên, parse ngày tiếng Anh, diff từng trường, BM25, Firestore rules)
npx tsx --test src/lib/nameMatcher.test.ts src/lib/pipelineLogic.test.ts firestore.rules.test.ts

# Kiểm tra lint cho firestore.rules
npx eslint firestore.rules

# Đánh giá độ chính xác trên tập ảnh mẫu trong samples/
npx tsx scripts/evaluate-samples.ts
```
