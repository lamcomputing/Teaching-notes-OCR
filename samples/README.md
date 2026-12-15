# Thư mục ảnh mẫu và kết quả mong đợi (`samples/`)

Đặt ảnh báo giảng viết tay (`.jpg`, `.png`, `.webp`) cùng tệp kết quả mong đợi tương ứng có đuôi `.expected.json` vào thư mục này.

Ví dụ:
- `lop_3a_01.jpg`
- `lop_3a_01.expected.json`

## Cấu trúc tệp `.expected.json`
```json
{
  "image": "lop_3a_01.jpg",
  "date": "03/04/2026",
  "class_name": "3A",
  "period": "2",
  "unit": "Unit 5 - At the Zoo",
  "lesson_content": "Nội dung nguyên văn tiếng Anh...",
  "class_comment": "Nhận xét chung nguyên văn tiếng Anh...",
  "student_comments": [
    { "student_name": "Minh Anh", "comment": "Excellent participation." }
  ]
}
```

## Chạy so sánh và in tỉ lệ đúng theo từng trường
```bash
npm run eval:samples
```
Lệnh sẽ chạy pipeline tiền xử lý + chép nguyên văn + trích cấu trúc trên từng ảnh mẫu, đối chiếu với tệp `.expected.json` và in bảng tỉ lệ chính xác cho từng trường (`Ngày`, `Lớp`, `Tiết`, `Tên bài / Unit`, `Nội dung bài dạy`, `Nhận xét chung`, `Nhận xét học sinh`).
