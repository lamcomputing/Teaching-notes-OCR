import type { NameMatchCandidate, NameMatchResult, Student, StudentAlias } from './types';

/**
 * Chuẩn hóa tên tiếng Việt:
 * - chuyển chữ thường
 * - thay đ/Đ thành d
 * - tách dấu Unicode (NFD) và bỏ dấu thanh/phụ
 * - bỏ dấu câu không cần thiết và khoảng trắng thừa
 */
export function normalizeVietnameseName(input: string): string {
  if (!input) return '';
  return input
    .trim()
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeClassName(input: string): string {
  if (!input) return '';
  return input
    .trim()
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/^(CLASS|LOP)\s*[:\-]?\s*/i, '')
    .replace(/\s+/g, '')
    .trim();
}

/**
 * Khoảng cách Levenshtein chuẩn hóa về độ tương đồng [0, 1].
 */
export function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);

  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

export function normalizedLevenshteinSimilarity(a: string, b: string): number {
  if (!a && !b) return 1;
  if (!a || !b) return 0;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  return 1 - levenshteinDistance(a, b) / maxLen;
}

/**
 * Jaro-Winkler similarity [0, 1] — rất nhạy với lỗi chính tả 1-2 ký tự trong tên.
 */
export function jaroWinklerSimilarity(s1: string, s2: string): number {
  if (s1 === s2) return 1;
  if (!s1.length || !s2.length) return 0;

  const matchWindow = Math.max(0, Math.floor(Math.max(s1.length, s2.length) / 2) - 1);
  const s1Matches = new Array<boolean>(s1.length).fill(false);
  const s2Matches = new Array<boolean>(s2.length).fill(false);

  let matches = 0;
  for (let i = 0; i < s1.length; i++) {
    const start = Math.max(0, i - matchWindow);
    const end = Math.min(i + matchWindow + 1, s2.length);
    for (let j = start; j < end; j++) {
      if (s2Matches[j] || s1[i] !== s2[j]) continue;
      s1Matches[i] = true;
      s2Matches[j] = true;
      matches++;
      break;
    }
  }

  if (matches === 0) return 0;

  let transpositions = 0;
  let k = 0;
  for (let i = 0; i < s1.length; i++) {
    if (!s1Matches[i]) continue;
    while (!s2Matches[k]) k++;
    if (s1[i] !== s2[k]) transpositions++;
    k++;
  }

  const jaro =
    (matches / s1.length + matches / s2.length + (matches - transpositions / 2) / matches) / 3;

  let prefix = 0;
  const maxPrefix = Math.min(4, s1.length, s2.length);
  for (let i = 0; i < maxPrefix; i++) {
    if (s1[i] === s2[i]) prefix++;
    else break;
  }

  return jaro + prefix * 0.1 * (1 - jaro);
}

function combinedSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const jw = jaroWinklerSimilarity(a, b);
  const lev = normalizedLevenshteinSimilarity(a, b);
  return 0.55 * jw + 0.45 * lev;
}

interface CandidateVariant {
  text: string;
  matchedBy: NameMatchCandidate['matchedBy'];
  weight: number;
}

/**
 * Tạo các dạng biến thể cho một học sinh:
 * - họ tên đầy đủ
 * - tên riêng (từ cuối)
 * - tên đệm + tên (2 từ cuối)
 * - thứ tự kiểu phương Tây (tên + họ, tên đệm + tên + họ, tên + đệm + họ)
 * - tên gọi khác (tùy chọn, có thể phân tách bằng dấu phẩy hoặc /)
 */
export function buildStudentVariants(student: Student): CandidateVariant[] {
  const normFull = normalizeVietnameseName(student.full_name);
  const tokens = normFull.split(' ').filter(Boolean);
  const variants: CandidateVariant[] = [];

  if (normFull) {
    variants.push({ text: normFull, matchedBy: 'full_name', weight: 1.0 });
  }

  if (tokens.length >= 2) {
    const family = tokens[0];
    const given = tokens[tokens.length - 1];
    const middleAndGiven = tokens.slice(1).join(' ');

    variants.push({ text: given, matchedBy: 'given_name', weight: 0.96 });

    if (tokens.length >= 3) {
      const lastTwo = tokens.slice(-2).join(' ');
      variants.push({ text: lastTwo, matchedBy: 'middle_given', weight: 0.99 });
      if (middleAndGiven !== lastTwo) {
        variants.push({ text: middleAndGiven, matchedBy: 'middle_given', weight: 0.99 });
      }
      variants.push({ text: `${given} ${family}`, matchedBy: 'western_order', weight: 0.98 });
      variants.push({
        text: `${middleAndGiven} ${family}`,
        matchedBy: 'western_order',
        weight: 0.99,
      });
      const middleOnly = tokens.slice(1, -1).join(' ');
      variants.push({
        text: `${given} ${middleOnly} ${family}`,
        matchedBy: 'western_order',
        weight: 0.97,
      });
    } else {
      variants.push({ text: `${given} ${family}`, matchedBy: 'western_order', weight: 0.99 });
    }
  }

  if (student.other_name) {
    const aliases = student.other_name
      .split(/[,;/|]/)
      .map((s) => normalizeVietnameseName(s))
      .filter(Boolean);
    for (const alias of aliases) {
      variants.push({ text: alias, matchedBy: 'other_name', weight: 1.0 });
    }
  }

  return variants;
}

export interface ClassMatchResult {
  matchedClass: string;
  source: 'exact' | 'normalized' | 'default_class' | 'unmatched';
  flagged: boolean;
  reason?: string;
}

/**
 * Khớp lớp đọc được với danh sách lớp hiện có.
 * Nếu không khớp -> dùng "Lớp mặc định" của lô; nếu vẫn không có -> gắn cờ.
 */
export function matchClassName(
  rawClass: string,
  knownClasses: string[],
  defaultClass?: string | null
): ClassMatchResult {
  const uniqueClasses = Array.from(new Set(knownClasses.map((c) => c.trim()).filter(Boolean)));
  const cleanedRaw = (rawClass || '').trim();
  const normRaw = normalizeClassName(cleanedRaw);

  if (cleanedRaw && uniqueClasses.length > 0) {
    const exact = uniqueClasses.find((c) => c.toLowerCase() === cleanedRaw.toLowerCase());
    if (exact) {
      return { matchedClass: exact, source: 'exact', flagged: false };
    }
    const normalized = uniqueClasses.find((c) => normalizeClassName(c) === normRaw);
    if (normalized) {
      return { matchedClass: normalized, source: 'normalized', flagged: false };
    }
  }

  if (defaultClass && defaultClass.trim()) {
    const trimmedDefault = defaultClass.trim();
    const matchedDefault =
      uniqueClasses.find((c) => normalizeClassName(c) === normalizeClassName(trimmedDefault)) ??
      trimmedDefault;
    return {
      matchedClass: matchedDefault,
      source: 'default_class',
      flagged: Boolean(cleanedRaw),
      reason: cleanedRaw
        ? `Lớp đọc được ("${cleanedRaw}") không có trong danh sách; đang tạm dùng lớp mặc định "${matchedDefault}".`
        : undefined,
    };
  }

  return {
    matchedClass: cleanedRaw,
    source: 'unmatched',
    flagged: true,
    reason: cleanedRaw
      ? `Lớp "${cleanedRaw}" không khớp với danh sách lớp hiện có. Vui lòng chọn lớp đúng.`
      : 'Không đọc được tên lớp trong ảnh. Vui lòng chọn lớp.',
  };
}

/**
 * Khớp tên học sinh viết tay với danh sách học sinh trong lớp + bảng bí danh đã lưu.
 */
export function matchStudentName(
  rawName: string,
  classStudents: Student[],
  classAliases: StudentAlias[] = []
): NameMatchResult {
  const normQuery = normalizeVietnameseName(rawName);
  if (!normQuery || classStudents.length === 0) {
    return {
      status: 'not_found',
      matchedStudent: null,
      candidates: [],
      reason:
        classStudents.length === 0
          ? 'Lớp chưa có danh sách học sinh để đối chiếu.'
          : 'Không có tên học sinh để đối chiếu.',
    };
  }

  // 1. Kiểm tra bảng bí danh đã lưu trước (exact normalized match)
  const exactAlias = classAliases.find(
    (a) => normalizeVietnameseName(a.handwritten_name) === normQuery
  );
  if (exactAlias) {
    const student = classStudents.find((s) => s.id === exactAlias.student_id);
    if (student) {
      return {
        status: 'matched',
        matchedStudent: student,
        candidates: [
          {
            studentId: student.id,
            fullName: student.full_name,
            otherName: student.other_name,
            score: 1.0,
            matchedBy: 'alias',
          },
        ],
      };
    }
  }

  const queryTokens = normQuery.split(' ').filter(Boolean);
  const scored: NameMatchCandidate[] = [];

  for (const student of classStudents) {
    const variants = buildStudentVariants(student);
    let bestScore = 0;
    let bestMatchedBy: NameMatchCandidate['matchedBy'] = 'fuzzy';

    const studentAliases = classAliases.filter((a) => a.student_id === student.id);
    for (const alias of studentAliases) {
      const normAlias = normalizeVietnameseName(alias.handwritten_name);
      const sim = combinedSimilarity(normQuery, normAlias);
      if (sim > bestScore) {
        bestScore = sim;
        bestMatchedBy = 'alias';
      }
    }

    for (const variant of variants) {
      const variantTokens = variant.text.split(' ').filter(Boolean);

      let sim = 0;
      if (normQuery === variant.text) {
        sim = 1.0 * variant.weight;
      } else if (queryTokens.length === variantTokens.length) {
        const wholeSim = combinedSimilarity(normQuery, variant.text);
        let tokenSum = 0;
        for (let i = 0; i < queryTokens.length; i++) {
          tokenSum += combinedSimilarity(queryTokens[i], variantTokens[i]);
        }
        const tokenAvg = tokenSum / queryTokens.length;
        sim = Math.max(wholeSim, tokenAvg) * variant.weight;

        if (queryTokens.length === 1) {
          const dist = levenshteinDistance(normQuery, variant.text);
          const maxLen = Math.max(normQuery.length, variant.text.length);
          if (maxLen <= 3 && dist >= 2) {
            sim *= 0.55;
          } else if (maxLen <= 5 && dist >= 3) {
            sim *= 0.6;
          }
        }
      } else if (
        queryTokens.length >= 2 &&
        variantTokens.length >= 2 &&
        Math.abs(queryTokens.length - variantTokens.length) === 1
      ) {
        sim = combinedSimilarity(normQuery, variant.text) * variant.weight * 0.92;
      }

      if (sim > bestScore) {
        bestScore = sim;
        bestMatchedBy = sim >= 0.95 ? variant.matchedBy : 'fuzzy';
      }
    }

    if (queryTokens.length >= 2 && bestScore < 0.9) {
      const studentTokens = normalizeVietnameseName(student.full_name).split(' ').filter(Boolean);
      const lastQuery = queryTokens[queryTokens.length - 1];
      const lastStudent = studentTokens[studentTokens.length - 1];
      if (lastStudent && combinedSimilarity(lastQuery, lastStudent) >= 0.85) {
        const leadingQuery = queryTokens.slice(0, -1);
        const leadingStudent = studentTokens.slice(0, -1);
        const allInitialsMatch = leadingQuery.every(
          (qt) => qt.length === 1 && leadingStudent.some((st) => st.startsWith(qt))
        );
        if (allInitialsMatch && leadingStudent.length > 0) {
          const initialScore = 0.89;
          if (initialScore > bestScore) {
            bestScore = initialScore;
            bestMatchedBy = 'middle_given';
          }
        }
      }
    }

    scored.push({
      studentId: student.id,
      fullName: student.full_name,
      otherName: student.other_name,
      score: Math.round(bestScore * 1000) / 1000,
      matchedBy: bestMatchedBy,
    });
  }

  scored.sort((a, b) => b.score - a.score || a.fullName.localeCompare(b.fullName, 'vi'));

  const viable = scored.filter((c) => c.score >= 0.62);
  if (viable.length === 0) {
    return {
      status: 'not_found',
      matchedStudent: null,
      candidates: scored.slice(0, 5),
      reason: `Tên "${rawName}" không có trong danh sách lớp.`,
    };
  }

  const top = viable[0];
  const second = viable[1];
  const gap = second ? top.score - second.score : 1.0;

  const HIGH_THRESHOLD = 0.84;
  const CLEAR_GAP = 0.08;

  if (top.score >= HIGH_THRESHOLD && gap >= CLEAR_GAP) {
    const matchedStudent = classStudents.find((s) => s.id === top.studentId) ?? null;
    return {
      status: 'matched',
      matchedStudent,
      candidates: viable.slice(0, 5),
    };
  }

  const isDuplicateClose = Boolean(second && gap < CLEAR_GAP && top.score >= 0.84);
  return {
    status: 'ambiguous',
    matchedStudent: null,
    candidates: viable.slice(0, 5),
    reason: isDuplicateClose
      ? `Có nhiều học sinh trùng hoặc gần giống tên "${rawName}" (${top.fullName}, ${second.fullName}). Vui lòng chọn đúng học sinh.`
      : `Không chắc chắn tên "${rawName}" khớp với học sinh nào. Vui lòng chọn từ danh sách gợi ý.`,
  };
}

/**
 * Xác thực danh sách ID chuỗi do mô hình AI xếp hạng lại.
 * Tuyệt đối từ chối mọi ID không nằm trong danh sách lớp thực tế!
 */
export function validateRerankIds(
  aiReturnedIds: unknown,
  classStudents: Student[],
  existingCandidates: NameMatchCandidate[]
): NameMatchCandidate[] {
  const validStudentMap = new Map<string, Student>();
  for (const s of classStudents) {
    validStudentMap.set(s.id, s);
  }

  const scoreMap = new Map<string, NameMatchCandidate>();
  for (const c of existingCandidates) {
    scoreMap.set(c.studentId, c);
  }

  const orderedIds: string[] = [];
  if (Array.isArray(aiReturnedIds)) {
    for (const item of aiReturnedIds) {
      if (typeof item !== 'string' && typeof item !== 'number') continue;
      const id = String(item).trim();
      if (id && validStudentMap.has(id) && !orderedIds.includes(id)) {
        orderedIds.push(id);
      }
    }
  }

  const reranked: NameMatchCandidate[] = [];
  for (let i = 0; i < orderedIds.length; i++) {
    const id = orderedIds[i];
    const student = validStudentMap.get(id)!;
    const prev = scoreMap.get(id);
    reranked.push({
      studentId: student.id,
      fullName: student.full_name,
      otherName: student.other_name,
      score: prev ? prev.score : Math.max(0.5, 0.8 - i * 0.05),
      matchedBy: 'ai_rerank',
    });
  }

  for (const c of existingCandidates) {
    if (!orderedIds.includes(c.studentId) && validStudentMap.has(c.studentId)) {
      reranked.push(c);
    }
  }

  return reranked.slice(0, 8);
}
