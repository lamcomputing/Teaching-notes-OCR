import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { normalizedLevenshteinSimilarity } from '../src/lib/nameMatcher';
import { validateDateField, validatePeriodField } from '../src/lib/pipelineLogic';
import { runUnifiedOcrAndExtract } from '../server/aiClient';
import { preprocessImageBuffers } from '../server/pipeline';

interface ExpectedSample {
  image: string;
  date: string;
  class_name: string;
  period: string;
  unit: string;
  lesson_content: string;
  class_comment: string;
  student_comments: Array<{ student_name: string; comment: string }>;
}

function normText(s: string): string {
  return (s || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

async function main() {
  const samplesDir = path.resolve(process.cwd(), 'samples');
  const files = fs
    .readdirSync(samplesDir)
    .filter((f) => f.endsWith('.expected.json'))
    .sort();

  if (files.length === 0) {
    console.log('Không tìm thấy tệp *.expected.json nào trong thư mục samples/.');
    process.exit(0);
  }

  const totals: Record<string, { sum: number; count: number }> = {
    date: { sum: 0, count: 0 },
    class_name: { sum: 0, count: 0 },
    period: { sum: 0, count: 0 },
    unit: { sum: 0, count: 0 },
    lesson_content: { sum: 0, count: 0 },
    class_comment: { sum: 0, count: 0 },
    student_names: { sum: 0, count: 0 },
    student_comments: { sum: 0, count: 0 },
  };

  const recordScore = (field: string, score: number) => {
    totals[field].sum += score;
    totals[field].count += 1;
  };

  console.log(`\nĐang đánh giá ${files.length} mẫu báo giảng trong samples/...\n`);

  for (const file of files) {
    const jsonPath = path.resolve(samplesDir, file);
    const expected = JSON.parse(fs.readFileSync(jsonPath, 'utf8')) as ExpectedSample;
    const imagePath = path.resolve(samplesDir, expected.image);

    if (!fs.existsSync(imagePath)) {
      console.error(`[BỎ QUA] ${file}: Không tìm thấy ảnh ${imagePath}`);
      continue;
    }

    const startMs = Date.now();
    console.log(`→ Xử lý ${file} (${path.basename(imagePath)})...`);
    const { ocrBase64, mimeType } = await preprocessImageBuffers(fs.readFileSync(imagePath));
    const extracted = await runUnifiedOcrAndExtract({
      imageBase64: ocrBase64,
      mimeType,
    });
    if (!extracted.is_valid_teaching_report) {
      console.error(`  [LỖI] Mô hình từ chối ảnh: ${extracted.rejection_reason}`);
      continue;
    }

    const predDate = validateDateField(extracted.date.value).normalizedDate;
    const predPeriod = validatePeriodField(extracted.period.value).normalizedPeriod;

    const sDate = normText(predDate) === normText(expected.date) ? 1 : 0;
    const sClass = normText(extracted.class_name.value) === normText(expected.class_name) ? 1 : 0;
    const sPeriod = normText(predPeriod) === normText(expected.period) ? 1 : 0;
    const sUnit = normalizedLevenshteinSimilarity(normText(extracted.unit.value), normText(expected.unit));
    const sLesson = normalizedLevenshteinSimilarity(
      normText(extracted.lesson_content.value),
      normText(expected.lesson_content)
    );
    const sClassComment = normalizedLevenshteinSimilarity(
      normText(extracted.class_comment.value),
      normText(expected.class_comment)
    );

    recordScore('date', sDate);
    recordScore('class_name', sClass);
    recordScore('period', sPeriod);
    recordScore('unit', sUnit);
    recordScore('lesson_content', sLesson);
    recordScore('class_comment', sClassComment);

    const expStudents = expected.student_comments || [];
    const predStudents = extracted.student_comments || [];
    if (expStudents.length > 0) {
      let nameSum = 0;
      let commentSum = 0;
      for (const expSc of expStudents) {
        let bestName = 0;
        let bestComment = 0;
        for (const pSc of predStudents) {
          const ns = normalizedLevenshteinSimilarity(
            normText(pSc.student_name),
            normText(expSc.student_name)
          );
          if (ns > bestName) {
            bestName = ns;
            bestComment = normalizedLevenshteinSimilarity(
              normText(pSc.comment),
              normText(expSc.comment)
            );
          }
        }
        nameSum += bestName;
        commentSum += bestComment;
      }
      recordScore('student_names', nameSum / expStudents.length);
      recordScore('student_comments', commentSum / expStudents.length);
    }

    const sec = ((Date.now() - startMs) / 1000).toFixed(1);
    console.log(
      `  [${sec}s] Ngày: ${(sDate * 100).toFixed(0)}% | Lớp: ${(sClass * 100).toFixed(0)}% | Tiết: ${(sPeriod * 100).toFixed(0)}% | Unit: ${(sUnit * 100).toFixed(1)}% | Nội dung: ${(sLesson * 100).toFixed(1)}% | Nhận xét lớp: ${(sClassComment * 100).toFixed(1)}%`
    );
  }

  console.log('\n=== TỔNG HỢP TỈ LỆ ĐÚNG THEO TỪNG TRƯỜNG ===');
  const labels: Record<string, string> = {
    date: 'Ngày (khớp chính xác)',
    class_name: 'Lớp (khớp chính xác)',
    period: 'Tiết (khớp chính xác)',
    unit: 'Tên bài / Unit (tương đồng)',
    lesson_content: 'Nội dung bài dạy (tương đồng)',
    class_comment: 'Nhận xét chung về lớp (tương đồng)',
    student_names: 'Tên học sinh viết tay (tương đồng)',
    student_comments: 'Nhận xét từng học sinh (tương đồng)',
  };

  for (const [key, stat] of Object.entries(totals)) {
    const pct = stat.count > 0 ? ((stat.sum / stat.count) * 100).toFixed(1) : 'N/A';
    console.log(`- ${labels[key].padEnd(38, ' ')} : ${pct}% (${stat.count} mẫu)`);
  }
}

main().catch((err) => {
  console.error('Lỗi khi chạy đánh giá mẫu:', err);
  process.exit(1);
});
