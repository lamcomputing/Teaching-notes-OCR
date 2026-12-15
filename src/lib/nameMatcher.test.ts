import test from 'node:test';
import assert from 'node:assert/strict';
import {
  matchClassName,
  matchStudentName,
  normalizeVietnameseName,
  validateRerankIds,
} from './nameMatcher';
import type { Student, StudentAlias } from './types';

function makeStudent(id: string, class_name: string, full_name: string, other_name: string | null = null): Student {
  return {
    id,
    class_name,
    full_name,
    other_name,
    normalized_name: normalizeVietnameseName(full_name),
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
}

const class3A: Student[] = [
  makeStudent('stu_1', '3A', 'Nguyễn Minh Anh', 'Mina'),
  makeStudent('stu_2', '3A', 'Trần Phương Anh'),
  makeStudent('stu_3', '3A', 'Lê Hoàng Nam', 'Leo'),
  makeStudent('stu_4', '3A', 'Phạm Gia Bảo'),
  makeStudent('stu_5', '3A', 'Đỗ Khánh Linh'),
  makeStudent('stu_6', '3A', 'Vũ Minh Khang'),
];

test('normalizeVietnameseName strips diacritics and converts đ/Đ to d', () => {
  assert.equal(normalizeVietnameseName('Đỗ Khánh Linh'), 'do khanh linh');
  assert.equal(normalizeVietnameseName('  Nguyễn   Minh   Anh  '), 'nguyen minh anh');
});

test('khớp tên không dấu', () => {
  const res = matchStudentName('Do Khanh Linh', class3A);
  assert.equal(res.status, 'matched');
  assert.equal(res.matchedStudent?.full_name, 'Đỗ Khánh Linh');
});

test('khớp tên sai một hai chữ cái', () => {
  const res1 = matchStudentName('Pham Gia Baoo', class3A);
  assert.equal(res1.status, 'matched');
  assert.equal(res1.matchedStudent?.full_name, 'Phạm Gia Bảo');

  const res2 = matchStudentName('Vu Minh Kanhg', class3A);
  assert.equal(res2.status, 'matched');
  assert.equal(res2.matchedStudent?.full_name, 'Vũ Minh Khang');
});

test('chỉ viết tên riêng duy nhất trong lớp', () => {
  const res = matchStudentName('Khang', class3A);
  assert.equal(res.status, 'matched');
  assert.equal(res.matchedStudent?.full_name, 'Vũ Minh Khang');

  const res2 = matchStudentName('Linh', class3A);
  assert.equal(res2.status, 'matched');
  assert.equal(res2.matchedStudent?.full_name, 'Đỗ Khánh Linh');
});

test('khớp tên đệm + tên phân biệt được hai bạn trùng tên riêng', () => {
  const res = matchStudentName('Minh Anh', class3A);
  assert.equal(res.status, 'matched');
  assert.equal(res.matchedStudent?.full_name, 'Nguyễn Minh Anh');

  const res2 = matchStudentName('Phuong Anh', class3A);
  assert.equal(res2.status, 'matched');
  assert.equal(res2.matchedStudent?.full_name, 'Trần Phương Anh');
});

test('thứ tự kiểu phương Tây (tên trước họ sau)', () => {
  const res1 = matchStudentName('Nam Le', class3A);
  assert.equal(res1.status, 'matched');
  assert.equal(res1.matchedStudent?.full_name, 'Lê Hoàng Nam');

  const res2 = matchStudentName('Gia Bao Pham', class3A);
  assert.equal(res2.status, 'matched');
  assert.equal(res2.matchedStudent?.full_name, 'Phạm Gia Bảo');

  const res3 = matchStudentName('Linh Do', class3A);
  assert.equal(res3.status, 'matched');
  assert.equal(res3.matchedStudent?.full_name, 'Đỗ Khánh Linh');
});

test('khớp tên gọi khác (nickname) và bí danh đã lưu', () => {
  const resNick = matchStudentName('Leo', class3A);
  assert.equal(resNick.status, 'matched');
  assert.equal(resNick.matchedStudent?.full_name, 'Lê Hoàng Nam');

  const aliases: StudentAlias[] = [
    {
      id: 'alias_10',
      class_name: '3A',
      handwritten_name: 'P. Anh',
      normalized_handwritten: 'p anh',
      student_id: 'stu_2',
      created_at: '2026-01-01T00:00:00Z',
    },
  ];
  const resAlias = matchStudentName('P. Anh', class3A, aliases);
  assert.equal(resAlias.status, 'matched');
  assert.equal(resAlias.matchedStudent?.full_name, 'Trần Phương Anh');
  assert.equal(resAlias.candidates[0]?.matchedBy, 'alias');
});

test('hai học sinh trùng tên riêng -> gắn cờ ambiguous kèm danh sách gợi ý', () => {
  const res = matchStudentName('Anh', class3A);
  assert.equal(res.status, 'ambiguous');
  assert.equal(res.matchedStudent, null);
  assert.ok(res.candidates.length >= 2);
  const topNames = res.candidates.slice(0, 2).map((c) => c.fullName);
  assert.ok(topNames.includes('Nguyễn Minh Anh'));
  assert.ok(topNames.includes('Trần Phương Anh'));
});

test('tên không có trong lớp -> gắn cờ not_found', () => {
  const res = matchStudentName('David Smith', class3A);
  assert.equal(res.status, 'not_found');
  assert.equal(res.matchedStudent, null);
  assert.ok(res.reason?.includes('không có trong danh sách lớp'));
});

test('matchClassName khớp trực tiếp, fallback về lớp mặc định, hoặc gắn cờ', () => {
  const known = ['3A', '4B', '5C'];
  assert.equal(matchClassName('Class 3A', known).matchedClass, '3A');
  assert.equal(matchClassName('Class 3A', known).flagged, false);

  const fallback = matchClassName('3X', known, '3A');
  assert.equal(fallback.matchedClass, '3A');
  assert.equal(fallback.source, 'default_class');
  assert.equal(fallback.flagged, true);

  const missing = matchClassName('9Z', known, null);
  assert.equal(missing.source, 'unmatched');
  assert.equal(missing.flagged, true);
});

test('validateRerankIds từ chối mọi ID chuỗi không thuộc danh sách lớp', () => {
  const initial = matchStudentName('Anh', class3A).candidates;
  const reranked = validateRerankIds(['stu_9999', 'hack', 'stu_2', 'stu_1', ''], class3A, initial);
  assert.equal(reranked[0]?.studentId, 'stu_2');
  assert.equal(reranked[1]?.studentId, 'stu_1');
  assert.equal(
    reranked.some((c) => c.studentId === 'stu_9999' || c.studentId === 'hack'),
    false
  );
});
