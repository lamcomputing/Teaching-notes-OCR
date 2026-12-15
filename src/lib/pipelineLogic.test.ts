import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compareStructuredPasses,
  compareTranscriptions,
  containsUncertainMarker,
  countUnresolvedFlags,
  findSimilarTranslations,
  toUtf8BomCsv,
  validateDateField,
  validatePeriodField,
} from './pipelineLogic';
import type { TranslationMemoryEntry } from './types';

test('compareTranscriptions ignores capitalization/punctuation differences and flags real word mismatches', () => {
  const samePunct = compareTranscriptions(
    'Unit 5: At the Zoo. Students practiced well!',
    'unit 5 at the zoo students practiced well'
  );
  assert.equal(samePunct.hasMismatch, false);
  assert.equal(samePunct.mismatchCount, 0);

  const diff = compareTranscriptions(
    'Minh Anh spoke clearly during workbook time.',
    'Minh Anh spoke quietly during workbook time!'
  );
  assert.equal(diff.hasMismatch, true);
  assert.equal(diff.mismatchCount, 1);
  const mismatch = diff.segments.find((s) => s.type === 'mismatch');
  assert.equal(mismatch?.pass1, 'clearly');
  assert.equal(mismatch?.pass2, 'quietly');
});

test('compareStructuredPasses attaches flags ONLY to exact mismatched fields', () => {
  const pass1 = {
    date: '18 Nov 2026',
    class_name: '3A',
    period: '2',
    unit: 'Unit 5: At the Zoo.',
    lesson_content: 'Practiced animal vocabulary.',
    class_comment: 'Active and engaged class.',
    student_comments: [
      { student_name: 'Minh Anh', comment: 'Spoke clearly during role play.' },
      { student_name: 'Nam', comment: 'Needs more practice with phonics.' },
    ],
  };
  const pass2 = {
    date: '18/11/2026', // equivalent date -> NO flag
    class_name: 'Class 3A', // equivalent class -> NO flag
    period: 'Period 2', // equivalent period -> NO flag
    unit: 'unit 5 at the zoo', // only case/punct diff -> NO flag
    lesson_content: 'Practiced weather vocabulary.', // REAL mismatch -> flag on lesson_content ONLY
    class_comment: 'Active and engaged class!', // punct diff -> NO flag
    student_comments: [
      { student_name: 'Minh Anh', comment: 'Spoke clearly during role play!' }, // equal
      { student_name: 'Nam', comment: 'Needs more practice with writing.' }, // REAL mismatch on student #2
    ],
  };

  const res = compareStructuredPasses(pass1, pass2);
  assert.equal(res.reportFlags.length, 1);
  assert.equal(res.reportFlags[0]?.field, 'lesson_content');
  assert.equal(res.reportFlags[0]?.code, 'double_pass_mismatch');
  assert.equal(res.studentFlagsByIndex.has(0), false);
  assert.equal(res.studentFlagsByIndex.has(1), true);
  assert.equal(res.studentFlagsByIndex.get(1)?.[0]?.field, 'comment');
});

test('validateDateField converts English text dates cleanly without DD/MM ambiguity', () => {
  const d1 = validateDateField('18 Nov 2026');
  assert.equal(d1.normalizedDate, '18/11/2026');
  assert.equal(d1.flags.length, 0);

  const d2 = validateDateField('November 18th, 2026');
  assert.equal(d2.normalizedDate, '18/11/2026');
  assert.equal(d2.flags.length, 0);

  const d3 = validateDateField('3rd April 2026');
  assert.equal(d3.normalizedDate, '03/04/2026');
  assert.equal(d3.flags.length, 0); // Month is in letters -> ZERO ambiguity!

  const d4 = validateDateField('Mon, Nov 3, 2026');
  assert.equal(d4.normalizedDate, '03/11/2026');
  assert.equal(d4.flags.length, 0);

  const d5 = validateDateField('November 18th');
  assert.equal(d5.normalizedDate, '18/11');
  assert.equal(d5.flags.some((f) => f.code === 'date_missing_year'), true);
  assert.equal(d5.flags.some((f) => f.code === 'date_ambiguous'), false);

  const dInvalidText = validateDateField('31 Feb 2026');
  assert.equal(dInvalidText.flags.some((f) => f.code === 'date_invalid'), true);
});

test('validateDateField flags ambiguous numeric DD/MM vs MM/DD, missing year, and invalid dates', () => {
  const ambiguous = validateDateField('03/04/2026');
  assert.equal(ambiguous.normalizedDate, '03/04/2026');
  assert.equal(ambiguous.flags.some((f) => f.code === 'date_ambiguous'), true);

  const clear = validateDateField('18/11/2026');
  assert.equal(clear.normalizedDate, '18/11/2026');
  assert.equal(clear.flags.length, 0);

  const missingYear = validateDateField('15/05');
  assert.equal(missingYear.flags.some((f) => f.code === 'date_missing_year'), true);

  const invalid = validateDateField('31/02/2026');
  assert.equal(invalid.flags.some((f) => f.code === 'date_invalid'), true);
});

test('validatePeriodField accepts positive integers and flags non-numeric values', () => {
  assert.equal(validatePeriodField('2').normalizedPeriod, '2');
  assert.equal(validatePeriodField('2').flags.length, 0);
  assert.equal(validatePeriodField('Period 4').normalizedPeriod, '4');
  assert.equal(validatePeriodField('Period 4').flags.length, 0);

  const bad = validatePeriodField('2-3');
  assert.equal(bad.flags.some((f) => f.code === 'period_invalid'), true);
});

test('findSimilarTranslations ranks closest human-translated pairs by token and bigram relevance', () => {
  const entries: TranslationMemoryEntry[] = [
    {
      id: 'tm1',
      source_en: 'Good pronunciation and confident speaking during role play',
      target_vi: 'Phát âm tốt và tự tin nói trong hoạt động đóng vai',
      field_type: 'student_comment',
      source_origin: 'approved',
      created_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'tm2',
      source_en: 'Needs to focus more on workbook grammar exercises',
      target_vi: 'Cần tập trung hơn vào bài tập ngữ pháp trong sách bài tập',
      field_type: 'student_comment',
      source_origin: 'manual',
      created_at: '2026-01-01T00:00:00Z',
    },
  ];
  const top = findSimilarTranslations(entries, 'Confident speaking and clear pronunciation in role play', 'student_comment', 2);
  assert.equal(top[0]?.id, 'tm1');
});

test('containsUncertainMarker detects [?] and countUnresolvedFlags sums unresolved flags', () => {
  assert.equal(containsUncertainMarker('Completed page [?]'), true);
  assert.equal(containsUncertainMarker('Completed page 42'), false);

  const count = countUnresolvedFlags(
    [
      { id: '1', field: 'date', code: 'date_ambiguous', reason: 'test', severity: 'warning', resolved: false },
      { id: '2', field: 'unit', code: 'x', reason: 'test', severity: 'warning', resolved: true },
    ],
    [
      {
        flags: [
          { id: '3', field: 'student_name', code: 'ambiguous', reason: 'test', severity: 'warning', resolved: false },
        ],
      },
    ]
  );
  assert.equal(count, 2);
});

test('toUtf8BomCsv prepends UTF-8 BOM and escapes commas and quotes properly', () => {
  const csv = toUtf8BomCsv(['Họ tên', 'Nhận xét'], [['Nguyễn Minh Anh', 'Học tốt, phát âm "rõ"']]);
  assert.equal(csv.startsWith('\uFEFF'), true);
  assert.ok(csv.includes('"Học tốt, phát âm ""rõ"""'));
});
