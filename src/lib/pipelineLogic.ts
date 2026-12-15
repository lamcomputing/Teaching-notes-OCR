import type {
  ConfidenceLevel,
  FieldFlag,
  Report,
  StudentComment,
  TranscriptionDiffSegment,
  TranslationFieldType,
  TranslationMemoryEntry,
} from './types';

export function containsUncertainMarker(text: string): boolean {
  return /\[\?\]/.test(text || '');
}

/**
 * Chuẩn hóa từng token để so sánh hai lần đọc độc lập:
 * - Bỏ khác biệt chữ hoa/thường và dấu câu ở đầu/cuối từ
 * - Vẫn giữ nguyên ký hiệu [?] để không bỏ qua chữ mờ
 */
export function normalizeComparisonToken(token: string): string {
  const trimmed = (token || '').trim();
  if (!trimmed) return '';
  if (trimmed === '[?]') return '[?]';
  const stripped = trimmed
    .replace(/^[^a-zA-Z0-9\u00C0-\u024F\u1E00-\u1EFF\[\]?]+/, '')
    .replace(/[^a-zA-Z0-9\u00C0-\u024F\u1E00-\u1EFF\[\]?]+$/, '')
    .toLowerCase();
  return stripped;
}

export function normalizeComparableText(text: string): string {
  return (text || '')
    .trim()
    .split(/\s+/)
    .map(normalizeComparisonToken)
    .filter(Boolean)
    .join(' ');
}

/**
 * So sánh 2 lần chép nguyên văn độc lập theo từng từ (LCS word diff).
 * Bỏ qua khác biệt chỉ về dấu câu, chữ hoa/thường hoặc khoảng trắng thừa.
 */
export function compareTranscriptions(
  pass1: string,
  pass2: string
): {
  hasMismatch: boolean;
  mismatchCount: number;
  segments: TranscriptionDiffSegment[];
} {
  const rawWords1 = (pass1 || '').trim().split(/\s+/).filter(Boolean);
  const rawWords2 = (pass2 || '').trim().split(/\s+/).filter(Boolean);

  const tokens1 = rawWords1
    .map((raw) => ({ raw, norm: normalizeComparisonToken(raw) }))
    .filter((t) => t.norm.length > 0);
  const tokens2 = rawWords2
    .map((raw) => ({ raw, norm: normalizeComparisonToken(raw) }))
    .filter((t) => t.norm.length > 0);

  if (tokens1.length === 0 && tokens2.length === 0) {
    return { hasMismatch: false, mismatchCount: 0, segments: [] };
  }

  const n = tokens1.length;
  const m = tokens2.length;

  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (tokens1[i].norm === tokens2[j].norm) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const rawOps: Array<{ type: 'equal' | 'mismatch'; w1: string; w2: string }> = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (tokens1[i].norm === tokens2[j].norm) {
      rawOps.push({ type: 'equal', w1: tokens1[i].raw, w2: tokens2[j].raw });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      rawOps.push({ type: 'mismatch', w1: tokens1[i].raw, w2: '' });
      i++;
    } else {
      rawOps.push({ type: 'mismatch', w1: '', w2: tokens2[j].raw });
      j++;
    }
  }
  while (i < n) {
    rawOps.push({ type: 'mismatch', w1: tokens1[i].raw, w2: '' });
    i++;
  }
  while (j < m) {
    rawOps.push({ type: 'mismatch', w1: '', w2: tokens2[j].raw });
    j++;
  }

  const segments: TranscriptionDiffSegment[] = [];
  for (const op of rawOps) {
    const last = segments[segments.length - 1];
    if (last && last.type === op.type) {
      if (op.w1) last.pass1 = last.pass1 ? `${last.pass1} ${op.w1}` : op.w1;
      if (op.w2) last.pass2 = last.pass2 ? `${last.pass2} ${op.w2}` : op.w2;
    } else {
      segments.push({
        type: op.type,
        pass1: op.w1,
        pass2: op.w2,
      });
    }
  }

  const mismatchCount = segments.filter((s) => s.type === 'mismatch').length;
  return {
    hasMismatch: mismatchCount > 0,
    mismatchCount,
    segments,
  };
}

export interface ComparableStructuredPass {
  date: string;
  class_name: string;
  period: string;
  unit: string;
  lesson_content: string;
  class_comment: string;
  student_comments: Array<{
    student_name: string;
    comment: string;
  }>;
}

/**
 * So sánh hai lần đọc có cấu trúc theo TỪNG TRƯỜNG một.
 * Chỉ gắn cờ vào đúng trường (hoặc đúng nhận xét học sinh) có nội dung khác nhau,
 * bỏ qua sai khác chỉ do chữ hoa/thường hoặc dấu câu.
 */
export function compareStructuredPasses(
  pass1: ComparableStructuredPass,
  pass2: ComparableStructuredPass
): {
  reportFlags: FieldFlag[];
  studentFlagsByIndex: Map<number, FieldFlag[]>;
} {
  const reportFlags: FieldFlag[] = [];
  const studentFlagsByIndex = new Map<number, FieldFlag[]>();

  // 1. Date: compare normalized DD/MM/YYYY when valid, else normalized text
  const d1 = validateDateField(pass1.date).normalizedDate || pass1.date;
  const d2 = validateDateField(pass2.date).normalizedDate || pass2.date;
  if (normalizeComparableText(d1) !== normalizeComparableText(d2)) {
    reportFlags.push({
      id: 'double_pass_date',
      field: 'date',
      code: 'double_pass_mismatch',
      reason: `Hai lần đọc trường Ngày không khớp (Lần 1: "${pass1.date || 'trống'}" · Lần 2: "${pass2.date || 'trống'}").`,
      severity: 'warning',
      resolved: false,
      details: { pass1: pass1.date || '', pass2: pass2.date || '' },
    });
  }

  // 2. Class name
  const c1 = (pass1.class_name || '').replace(/^(class|lop)\s*[:\-]?\s*/i, '').replace(/\s+/g, '').toUpperCase();
  const c2 = (pass2.class_name || '').replace(/^(class|lop)\s*[:\-]?\s*/i, '').replace(/\s+/g, '').toUpperCase();
  if (c1 !== c2) {
    reportFlags.push({
      id: 'double_pass_class_name',
      field: 'class_name',
      code: 'double_pass_mismatch',
      reason: `Hai lần đọc trường Lớp không khớp (Lần 1: "${pass1.class_name || 'trống'}" · Lần 2: "${pass2.class_name || 'trống'}").`,
      severity: 'warning',
      resolved: false,
      details: { pass1: pass1.class_name || '', pass2: pass2.class_name || '' },
    });
  }

  // 3. Period
  const p1 = validatePeriodField(pass1.period).normalizedPeriod;
  const p2 = validatePeriodField(pass2.period).normalizedPeriod;
  if (normalizeComparableText(p1) !== normalizeComparableText(p2)) {
    reportFlags.push({
      id: 'double_pass_period',
      field: 'period',
      code: 'double_pass_mismatch',
      reason: `Hai lần đọc trường Tiết không khớp (Lần 1: "${pass1.period || 'trống'}" · Lần 2: "${pass2.period || 'trống'}").`,
      severity: 'warning',
      resolved: false,
      details: { pass1: pass1.period || '', pass2: pass2.period || '' },
    });
  }

  // 4. Unit, Lesson Content, Class Comment
  const textFields: Array<{ key: 'unit' | 'lesson_content' | 'class_comment'; label: string }> = [
    { key: 'unit', label: 'Tên bài / Unit' },
    { key: 'lesson_content', label: 'Nội dung bài dạy' },
    { key: 'class_comment', label: 'Nhận xét chung về lớp' },
  ];

  for (const { key, label } of textFields) {
    const val1 = pass1[key] || '';
    const val2 = pass2[key] || '';
    const diff = compareTranscriptions(val1, val2);
    if (diff.hasMismatch) {
      const firstMismatch = diff.segments.find((s) => s.type === 'mismatch');
      reportFlags.push({
        id: `double_pass_${key}`,
        field: key,
        code: 'double_pass_mismatch',
        reason: `Hai lần đọc trường ${label} khác nhau tại ${diff.mismatchCount} đoạn (Lần 1: "${firstMismatch?.pass1 || '—'}" vs Lần 2: "${firstMismatch?.pass2 || '—'}").`,
        severity: 'warning',
        resolved: false,
        details: { pass1: val1, pass2: val2 },
      });
    }
  }

  // 5. Individual Student Comments (align by normalized name first, fallback by index)
  const usedPass2 = new Set<number>();
  for (let i = 0; i < pass1.student_comments.length; i++) {
    const sc1 = pass1.student_comments[i];
    const normName1 = normalizeComparableText(sc1.student_name);

    let matchIdx = pass2.student_comments.findIndex(
      (sc2, idx) => !usedPass2.has(idx) && normalizeComparableText(sc2.student_name) === normName1 && normName1 !== ''
    );
    if (matchIdx === -1 && i < pass2.student_comments.length && !usedPass2.has(i)) {
      matchIdx = i;
    }

    const flags: FieldFlag[] = [];
    if (matchIdx === -1) {
      flags.push({
        id: `sc_${i}_double_pass_missing`,
        field: 'comment',
        code: 'double_pass_mismatch',
        reason: `Nhận xét của "${sc1.student_name || `#${i + 1}`}" chỉ xuất hiện ở lần đọc 1, không thấy ở lần đọc 2.`,
        severity: 'warning',
        resolved: false,
        details: { pass1: sc1.comment, pass2: '' },
      });
    } else {
      usedPass2.add(matchIdx);
      const sc2 = pass2.student_comments[matchIdx];
      if (normalizeComparableText(sc1.student_name) !== normalizeComparableText(sc2.student_name)) {
        flags.push({
          id: `sc_${i}_double_pass_name`,
          field: 'student_name',
          code: 'double_pass_mismatch',
          reason: `Hai lần đọc tên học sinh không khớp (Lần 1: "${sc1.student_name}" vs Lần 2: "${sc2.student_name}").`,
          severity: 'warning',
          resolved: false,
          details: { pass1: sc1.student_name, pass2: sc2.student_name },
        });
      }
      const commentDiff = compareTranscriptions(sc1.comment, sc2.comment);
      if (commentDiff.hasMismatch) {
        const firstM = commentDiff.segments.find((s) => s.type === 'mismatch');
        flags.push({
          id: `sc_${i}_double_pass_comment`,
          field: 'comment',
          code: 'double_pass_mismatch',
          reason: `Hai lần đọc nhận xét khác nhau (Lần 1: "${firstM?.pass1 || '—'}" vs Lần 2: "${firstM?.pass2 || '—'}").`,
          severity: 'warning',
          resolved: false,
          details: { pass1: sc1.comment, pass2: sc2.comment },
        });
      }
    }

    if (flags.length > 0) {
      studentFlagsByIndex.set(i, flags);
    }
  }

  return { reportFlags, studentFlagsByIndex };
}

export interface DateValidationResult {
  normalizedDate: string;
  flags: FieldFlag[];
}

const ENGLISH_MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function parseYearToken(rawYear: string): number {
  const digits = rawYear.replace(/^'/, '');
  const n = parseInt(digits, 10);
  if (digits.length === 2) return 2000 + n;
  return n;
}

/**
 * Kiểm tra và chuẩn hóa trường Ngày về DD/MM/YYYY:
 * - Hỗ trợ định dạng số: DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY, DD/MM/YY, YYYY-MM-DD, DD/MM
 * - Hỗ trợ định dạng chữ tiếng Anh: "18 Nov 2026", "November 18th, 2026", "Nov 18 2026",
 *   "3rd April 2026", "Mon, 18 Nov 2026", "18 Nov", "November 18th"
 * - Ngày có tháng viết bằng chữ KHÔNG bao giờ bị gắn cờ mơ hồ DD/MM vs MM/DD!
 */
export function validateDateField(rawDate: string): DateValidationResult {
  const cleaned = (rawDate || '').trim();
  const flags: FieldFlag[] = [];

  if (!cleaned) {
    return { normalizedDate: '', flags };
  }

  if (containsUncertainMarker(cleaned)) {
    flags.push({
      id: 'date_uncertain',
      field: 'date',
      code: 'uncertain_text',
      reason: 'Ngày chứa ký tự không đọc rõ [?]. Vui lòng đối chiếu ảnh gốc.',
      severity: 'warning',
      resolved: false,
    });
    return { normalizedDate: cleaned, flags };
  }

  // Strip optional leading weekday: "Mon, ", "Monday ", "Tues. ", "Wednesday, "
  const withoutWeekday = cleaned
    .replace(
      /^(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)[.,]?\s+/i,
      ''
    )
    .trim();

  // 1. English text date: Day Month [Year] e.g. "18 Nov 2026", "3rd April, 2026", "18-Nov-26", "18th Nov"
  const dayMonthMatch = withoutWeekday.match(
    /^(\d{1,2})(?:st|nd|rd|th)?[\s\-\/.,]+([A-Za-z]{3,9})\.?(?:[\s\-\/.,]+('?\d{2,4}))?$/
  );
  if (dayMonthMatch) {
    const monthNum = ENGLISH_MONTHS[dayMonthMatch[2].toLowerCase()];
    if (monthNum) {
      const day = parseInt(dayMonthMatch[1], 10);
      const rawYear = dayMonthMatch[3];
      if (!rawYear) {
        if (day < 1 || day > 31 || !isValidCalendarDate(day, monthNum, 2024)) {
          flags.push({
            id: 'date_invalid',
            field: 'date',
            code: 'date_invalid',
            reason: `Ngày "${cleaned}" không hợp lệ theo lịch.`,
            severity: 'error',
            resolved: false,
          });
          return { normalizedDate: cleaned, flags };
        }
        flags.push({
          id: 'date_missing_year',
          field: 'date',
          code: 'date_missing_year',
          reason: `Ngày "${cleaned}" bị thiếu năm. Vui lòng bổ sung đầy đủ DD/MM/YYYY.`,
          severity: 'warning',
          resolved: false,
        });
        return { normalizedDate: `${pad2(day)}/${pad2(monthNum)}`, flags };
      }

      const year = parseYearToken(rawYear);
      if (!isValidCalendarDate(day, monthNum, year)) {
        flags.push({
          id: 'date_invalid',
          field: 'date',
          code: 'date_invalid',
          reason: `Ngày "${cleaned}" không hợp lệ theo lịch.`,
          severity: 'error',
          resolved: false,
        });
        return { normalizedDate: cleaned, flags };
      }
      return { normalizedDate: `${pad2(day)}/${pad2(monthNum)}/${year}`, flags };
    }
  }

  // 2. English text date: Month Day [Year] e.g. "November 18th, 2026", "Nov. 18 2026", "November 18th"
  const monthDayMatch = withoutWeekday.match(
    /^([A-Za-z]{3,9})\.?[\s\-\/]+(\d{1,2})(?:st|nd|rd|th)?(?:[\s\-\/.,]+('?\d{2,4}))?$/
  );
  if (monthDayMatch) {
    const monthNum = ENGLISH_MONTHS[monthDayMatch[1].toLowerCase()];
    if (monthNum) {
      const day = parseInt(monthDayMatch[2], 10);
      const rawYear = monthDayMatch[3];
      if (!rawYear) {
        if (day < 1 || day > 31 || !isValidCalendarDate(day, monthNum, 2024)) {
          flags.push({
            id: 'date_invalid',
            field: 'date',
            code: 'date_invalid',
            reason: `Ngày "${cleaned}" không hợp lệ theo lịch.`,
            severity: 'error',
            resolved: false,
          });
          return { normalizedDate: cleaned, flags };
        }
        flags.push({
          id: 'date_missing_year',
          field: 'date',
          code: 'date_missing_year',
          reason: `Ngày "${cleaned}" bị thiếu năm. Vui lòng bổ sung đầy đủ DD/MM/YYYY.`,
          severity: 'warning',
          resolved: false,
        });
        return { normalizedDate: `${pad2(day)}/${pad2(monthNum)}`, flags };
      }

      const year = parseYearToken(rawYear);
      if (!isValidCalendarDate(day, monthNum, year)) {
        flags.push({
          id: 'date_invalid',
          field: 'date',
          code: 'date_invalid',
          reason: `Ngày "${cleaned}" không hợp lệ theo lịch.`,
          severity: 'error',
          resolved: false,
        });
        return { normalizedDate: cleaned, flags };
      }
      return { normalizedDate: `${pad2(day)}/${pad2(monthNum)}/${year}`, flags };
    }
  }

  // 3. Numeric D/M/YYYY or D-M-YYYY or D.M.YYYY or D/M/YY
  const fullNumeric = withoutWeekday.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{2,4})$/);
  if (fullNumeric) {
    const first = parseInt(fullNumeric[1], 10);
    const second = parseInt(fullNumeric[2], 10);
    const year = parseYearToken(fullNumeric[3]);

    const day = first;
    const month = second;
    const validCalendar = isValidCalendarDate(day, month, year);

    if (!validCalendar) {
      if (first <= 12 && second > 12 && isValidCalendarDate(second, first, year)) {
        const formatted = `${pad2(second)}/${pad2(first)}/${year}`;
        flags.push({
          id: 'date_swapped_format',
          field: 'date',
          code: 'date_format_swapped',
          reason: `Ngày gốc "${cleaned}" có thể viết theo kiểu MM/DD/YYYY, đã chuyển tạm sang ${formatted}. Vui lòng xác nhận.`,
          severity: 'warning',
          resolved: false,
        });
        return { normalizedDate: formatted, flags };
      }

      flags.push({
        id: 'date_invalid',
        field: 'date',
        code: 'date_invalid',
        reason: `Ngày "${cleaned}" không hợp lệ theo lịch (DD/MM/YYYY).`,
        severity: 'error',
        resolved: false,
      });
      return { normalizedDate: cleaned, flags };
    }

    const formatted = `${pad2(day)}/${pad2(month)}/${year}`;

    if (day <= 12 && month <= 12 && day !== month) {
      flags.push({
        id: 'date_ambiguous',
        field: 'date',
        code: 'date_ambiguous',
        reason: `Ngày "${formatted}" có thể bị hiểu nhầm giữa DD/MM (${pad2(day)}/${pad2(month)}) và MM/DD (${pad2(month)}/${pad2(day)}). Vui lòng xác nhận.`,
        severity: 'warning',
        resolved: false,
      });
    }

    return { normalizedDate: formatted, flags };
  }

  // 4. Missing year: DD/MM
  const shortNumeric = withoutWeekday.match(/^(\d{1,2})[\/\-\.](\d{1,2})$/);
  if (shortNumeric) {
    const first = parseInt(shortNumeric[1], 10);
    const second = parseInt(shortNumeric[2], 10);
    flags.push({
      id: 'date_missing_year',
      field: 'date',
      code: 'date_missing_year',
      reason: `Ngày "${cleaned}" bị thiếu năm. Vui lòng bổ sung đầy đủ DD/MM/YYYY.`,
      severity: 'warning',
      resolved: false,
    });
    if (first <= 12 && second <= 12 && first !== second) {
      flags.push({
        id: 'date_ambiguous',
        field: 'date',
        code: 'date_ambiguous',
        reason: `Ngày "${cleaned}" vừa thiếu năm vừa mơ hồ giữa DD/MM và MM/DD.`,
        severity: 'warning',
        resolved: false,
      });
    }
    return { normalizedDate: `${pad2(first)}/${pad2(second)}`, flags };
  }

  // 5. ISO format YYYY-MM-DD
  const isoMatch = withoutWeekday.match(/^(\d{4})[\/\-\.](\d{1,2})[\/\-\.](\d{1,2})$/);
  if (isoMatch) {
    const year = parseInt(isoMatch[1], 10);
    const month = parseInt(isoMatch[2], 10);
    const day = parseInt(isoMatch[3], 10);
    if (isValidCalendarDate(day, month, year)) {
      return { normalizedDate: `${pad2(day)}/${pad2(month)}/${year}`, flags };
    }
  }

  flags.push({
    id: 'date_unrecognized',
    field: 'date',
    code: 'date_invalid',
    reason: `Không nhận diện được định dạng ngày "${cleaned}" (cần DD/MM/YYYY).`,
    severity: 'error',
    resolved: false,
  });
  return { normalizedDate: cleaned, flags };
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function isValidCalendarDate(day: number, month: number, year: number): boolean {
  if (year < 2000 || year > 2100) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

export interface PeriodValidationResult {
  normalizedPeriod: string;
  flags: FieldFlag[];
}

/**
 * Kiểm tra trường Tiết phải là số nguyên dương.
 */
export function validatePeriodField(rawPeriod: string): PeriodValidationResult {
  const cleaned = (rawPeriod || '').trim();
  const flags: FieldFlag[] = [];

  if (!cleaned) {
    return { normalizedPeriod: '', flags };
  }

  if (containsUncertainMarker(cleaned)) {
    flags.push({
      id: 'period_uncertain',
      field: 'period',
      code: 'uncertain_text',
      reason: 'Tiết học chứa ký tự không đọc rõ [?].',
      severity: 'warning',
      resolved: false,
    });
    return { normalizedPeriod: cleaned, flags };
  }

  const stripped = cleaned.replace(/^(period|tiet|p\.?)\s*/i, '').trim();
  if (/^\d+$/.test(stripped)) {
    const num = parseInt(stripped, 10);
    if (num >= 1 && num <= 20) {
      return { normalizedPeriod: String(num), flags };
    }
  }

  flags.push({
    id: 'period_not_integer',
    field: 'period',
    code: 'period_invalid',
    reason: `Tiết "${cleaned}" không phải số nguyên hợp lệ.`,
    severity: 'error',
    resolved: false,
  });
  return { normalizedPeriod: cleaned, flags };
}

export function buildConfidenceFlag(
  field: string,
  labelVi: string,
  confidence: ConfidenceLevel | undefined,
  reason?: string
): FieldFlag | null {
  if (!confidence || confidence === 'high') return null;
  const levelLabel = confidence === 'low' ? 'thấp' : 'trung bình';
  return {
    id: `${field}_confidence_${confidence}`,
    field,
    code: `confidence_${confidence}`,
    reason:
      reason && reason.trim()
        ? `Độ tin cậy ${levelLabel} (${labelVi}): ${reason.trim()}`
        : `Mô hình báo độ tin cậy ${levelLabel} cho trường ${labelVi}. Vui lòng đối chiếu ảnh gốc.`,
    severity: confidence === 'low' ? 'error' : 'warning',
    resolved: false,
  };
}

/**
 * Tìm 5–8 cặp câu trong bộ nhớ dịch gần nhất với câu tiếng Anh cần dịch
 * (BM25-lite / Jaccard + bigram overlap, tách gọn để dễ nâng cấp sang embedding sau này).
 */
const ENGLISH_STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'to', 'of', 'in', 'on', 'at', 'is', 'are', 'was', 'were', 'be',
  'for', 'with', 'this', 'that', 'it', 'by', 'from', 'as', 'very',
]);

function extractSearchTokens(text: string): string[] {
  return (text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !ENGLISH_STOPWORDS.has(w));
}

export function findSimilarTranslations(
  entries: TranslationMemoryEntry[],
  queryEn: string,
  fieldType?: TranslationFieldType,
  limit = 6
): TranslationMemoryEntry[] {
  if (!entries.length || !queryEn.trim()) return [];
  const pool = fieldType ? entries.filter((e) => e.field_type === fieldType) : entries;
  if (pool.length === 0) return [];

  const qTokens = extractSearchTokens(queryEn);
  if (qTokens.length === 0) {
    return pool.slice(0, limit);
  }
  const qSet = new Set(qTokens);
  const qBigrams = new Set<string>();
  for (let i = 0; i < qTokens.length - 1; i++) {
    qBigrams.add(`${qTokens[i]}_${qTokens[i + 1]}`);
  }

  // Document frequency for IDF weighting
  const df = new Map<string, number>();
  const docTokensList = pool.map((e) => {
    const toks = extractSearchTokens(e.source_en);
    const unique = new Set(toks);
    for (const t of unique) {
      df.set(t, (df.get(t) ?? 0) + 1);
    }
    return { entry: e, toks, unique };
  });

  const N = pool.length;
  const scored = docTokensList.map(({ entry, toks, unique }) => {
    let score = 0;
    for (const qt of qSet) {
      if (unique.has(qt)) {
        const idf = Math.log(1 + (N - (df.get(qt) ?? 0) + 0.5) / ((df.get(qt) ?? 0) + 0.5));
        score += 1 + Math.max(0, idf);
      }
    }
    for (let i = 0; i < toks.length - 1; i++) {
      if (qBigrams.has(`${toks[i]}_${toks[i + 1]}`)) {
        score += 2.2;
      }
    }
    // Slight preference for approved human translations
    if (entry.source_origin === 'approved') {
      score += 0.15;
    }
    return { entry, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const positive = scored.filter((s) => s.score > 0.2).slice(0, limit).map((s) => s.entry);
  if (positive.length >= Math.min(3, pool.length)) {
    return positive;
  }
  // Fill remaining slots with most recent entries of the same fieldType
  const seenIds = new Set(positive.map((e) => e.id));
  const fallback = pool.filter((e) => !seenIds.has(e.id)).slice(0, limit - positive.length);
  return [...positive, ...fallback];
}

/**
 * Đếm số cờ chưa được xử lý (cả cấp báo giảng và từng nhận xét học sinh).
 */
export function countUnresolvedFlags(
  reportFlags: FieldFlag[],
  studentComments: Pick<StudentComment, 'flags'>[]
): number {
  const topCount = (reportFlags || []).filter((f) => !f.resolved).length;
  const studentCount = (studentComments || []).reduce(
    (sum, sc) => sum + (sc.flags || []).filter((f) => !f.resolved).length,
    0
  );
  return topCount + studentCount;
}

export function hasUnresolvedFlags(
  report: Pick<Report, 'flags' | 'student_comments'>
): boolean {
  return countUnresolvedFlags(report.flags, report.student_comments) > 0;
}

/**
 * Tạo nội dung CSV chuẩn RFC 4180 có UTF-8 BOM để Excel hiển thị đúng tiếng Việt.
 */
export function toUtf8BomCsv(headers: string[], rows: Array<Array<string | number | null | undefined>>): string {
  const escapeCell = (val: string | number | null | undefined): string => {
    const str = val === null || val === undefined ? '' : String(val);
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const lines = [
    headers.map(escapeCell).join(','),
    ...rows.map((row) => row.map(escapeCell).join(',')),
  ];
  return '\uFEFF' + lines.join('\r\n');
}
