import { ThinkingLevel } from '@google/genai';
import sharp from 'sharp';
import {
  matchClassName,
  matchStudentName,
  normalizeClassName,
  validateRerankIds,
} from '../src/lib/nameMatcher';
import {
  buildConfidenceFlag,
  compareStructuredPasses,
  compareTranscriptions,
  containsUncertainMarker,
  findSimilarTranslations,
  validateDateField,
  validatePeriodField,
} from '../src/lib/pipelineLogic';
import type {
  CalibrationSample,
  FieldFlag,
  GlossaryTerm,
  ReportConfidenceMap,
  Student,
  StudentAlias,
  StudentComment,
  TranscriptionDiffSegment,
  TranslationMemoryEntry,
} from '../src/lib/types';
import {
  runBatchStudentCandidateRerank,
  runUnifiedOcrAndExtract,
  runVietnameseTranslation,
} from './aiClient';

/**
 * Tiền xử lý ảnh cho OCR độ nét cao (3072px cạnh dài, EXIF auto-rotate, JPEG 95 4:4:4)
 * đồng thời tạo bản nén lưu trữ Cloud Firestore (< 420KB data URL) để không bao giờ mất ảnh khi restart server.
 */
export async function preprocessImageBuffers(inputBuffer: Buffer): Promise<{
  ocrBase64: string;
  mimeType: string;
  previewDataUrl: string;
}> {
  const ocrBuffer = await sharp(inputBuffer)
    .rotate()
    .resize({
      width: 3072,
      height: 3072,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .jpeg({ quality: 95, chromaSubsampling: '4:4:4' })
    .toBuffer();

  // Compact archival preview for Firestore (safe under 420KB string)
  let previewBuffer = await sharp(inputBuffer)
    .rotate()
    .resize({
      width: 1400,
      height: 1400,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .jpeg({ quality: 74, mozjpeg: true })
    .toBuffer();

  if (previewBuffer.length > 290_000) {
    previewBuffer = await sharp(inputBuffer)
      .rotate()
      .resize({
        width: 1080,
        height: 1080,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .jpeg({ quality: 64, mozjpeg: true })
      .toBuffer();
  }

  return {
    ocrBase64: ocrBuffer.toString('base64'),
    mimeType: 'image/jpeg',
    previewDataUrl: `data:image/jpeg;base64,${previewBuffer.toString('base64')}`,
  };
}

/**
 * Nén ảnh mẫu chữ viết tay chuẩn để lưu bền vững trong Cloud Firestore (< 380KB data URL).
 */
export async function prepareCalibrationImageDataUrl(inputBuffer: Buffer): Promise<string> {
  let out = await sharp(inputBuffer)
    .rotate()
    .resize({
      width: 1280,
      height: 1280,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .jpeg({ quality: 76, mozjpeg: true })
    .toBuffer();

  if (out.length > 260_000) {
    out = await sharp(inputBuffer)
      .rotate()
      .resize({
        width: 960,
        height: 960,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .jpeg({ quality: 65, mozjpeg: true })
      .toBuffer();
  }

  return `data:image/jpeg;base64,${out.toString('base64')}`;
}

export interface StatelessOcrContext {
  students: Student[];
  aliases: StudentAlias[];
  glossary: GlossaryTerm[];
  translationMemory: TranslationMemoryEntry[];
  calibrationSamples: CalibrationSample[];
  defaultClass?: string | null;
  doublePassEnabled: boolean;
  useCalibrationSamples: boolean;
}

export interface StatelessOcrResult {
  status: 'needs_review' | 'error';
  progress_stage: string;
  progress_percent: number;
  error_message: string | null;
  processing_ms: number;
  image_url: string;
  date_raw: string;
  date_value: string;
  class_raw: string;
  class_name: string;
  period_raw: string;
  period_value: string;
  unit_raw: string;
  unit_value: string;
  lesson_content_en: string;
  lesson_content_vi: string;
  class_comment_en: string;
  class_comment_vi: string;
  transcription_pass1: string;
  transcription_pass2: string;
  transcription_diffs: TranscriptionDiffSegment[];
  flags: FieldFlag[];
  confidence: ReportConfidenceMap;
  student_comments: StudentComment[];
}

function selectCalibrationSamples(
  samples: CalibrationSample[],
  defaultClass?: string | null
): CalibrationSample[] {
  const active = (samples || []).filter((s) => s.active && Boolean(s.image_data_url));
  if (active.length <= 2) return active;
  if (defaultClass && defaultClass.trim()) {
    const normDefault = normalizeClassName(defaultClass);
    const sameClass = active.filter(
      (s) => s.class_name && normalizeClassName(s.class_name) === normDefault
    );
    const others = active.filter((s) => !sameClass.includes(s));
    return [...sameClass, ...others].slice(0, 2);
  }
  return active.slice(0, 2);
}

/**
 * Pipeline OCR nhanh & chính xác cao, hoàn toàn stateless (không phụ thuộc đĩa container):
 * 1. Tiền xử lý ảnh 3072px (EXIF, không nén mạnh) + tạo bản xem trước lưu Firestore.
 * 2. Chế độ nhanh (mặc định): 1 lượt Vision thống nhất (chép nguyên văn + trích xuất 7 trường + độ tin cậy)
 *    kèm tối đa 2 ảnh mẫu chữ viết tay chuẩn (few-shot visual calibration).
 *    Chế độ 2 lần đọc: chạy Pass 1 và Pass 2 SONG SONG (Promise.all) rồi đối chiếu từng trường bằng token chuẩn hóa.
 * 3. Kiểm tra Ngày (hỗ trợ cả tiếng Anh dạng chữ "18 Nov 2026", "November 18th"), Tiết, [?], độ tin cậy.
 * 4. Khớp lớp & học sinh bằng code; nếu có học sinh mơ hồ -> gom TẤT CẢ vào 1 lần gọi AI rerank duy nhất.
 * 5. Dịch tiếng Việt nhanh bằng bộ nhớ dịch (BM25) + bản dịch chuẩn từ mẫu chữ viết tay + bảng thuật ngữ cố định.
 */
export async function processUploadedImageStateless(
  imageBuffer: Buffer,
  ctx: StatelessOcrContext
): Promise<StatelessOcrResult> {
  const startMs = Date.now();
  const { ocrBase64, mimeType, previewDataUrl } = await preprocessImageBuffers(imageBuffer);

  const chosenSamples = ctx.useCalibrationSamples
    ? selectCalibrationSamples(ctx.calibrationSamples, ctx.defaultClass)
    : [];

  let pass1;
  let pass2 = null;

  if (ctx.doublePassEnabled) {
    // Run BOTH passes in parallel to halve double-pass latency!
    const [p1, p2] = await Promise.all([
      runUnifiedOcrAndExtract({
        imageBase64: ocrBase64,
        mimeType,
        passNumber: 1,
        thinkingLevel: ThinkingLevel.MEDIUM,
        calibrationSamples: chosenSamples,
      }),
      runUnifiedOcrAndExtract({
        imageBase64: ocrBase64,
        mimeType,
        passNumber: 2,
        thinkingLevel: ThinkingLevel.MEDIUM,
        calibrationSamples: chosenSamples,
      }),
    ]);
    pass1 = p1;
    pass2 = p2;
  } else {
    pass1 = await runUnifiedOcrAndExtract({
      imageBase64: ocrBase64,
      mimeType,
      thinkingLevel: ThinkingLevel.MEDIUM,
      calibrationSamples: chosenSamples,
    });
  }

  if (!pass1.is_valid_teaching_report) {
    return {
      status: 'error',
      progress_stage: 'Ảnh không hợp lệ',
      progress_percent: 100,
      error_message:
        pass1.rejection_reason ||
        'Ảnh quá mờ hoặc không phải báo giảng viết tay. Không tạo dữ liệu.',
      processing_ms: Date.now() - startMs,
      image_url: previewDataUrl,
      date_raw: '',
      date_value: '',
      class_raw: '',
      class_name: '',
      period_raw: '',
      period_value: '',
      unit_raw: '',
      unit_value: '',
      lesson_content_en: '',
      lesson_content_vi: '',
      class_comment_en: '',
      class_comment_vi: '',
      transcription_pass1: pass1.verbatim_text || '',
      transcription_pass2: '',
      transcription_diffs: [],
      flags: [],
      confidence: {},
      student_comments: [],
    };
  }

  const reportFlags: FieldFlag[] = [];
  let pass2Text = '';
  let diffs: TranscriptionDiffSegment[] = [];
  let studentDoublePassFlags = new Map<number, FieldFlag[]>();

  if (pass2) {
    pass2Text = pass2.verbatim_text || '';
    const diffRes = compareTranscriptions(pass1.verbatim_text, pass2Text);
    diffs = diffRes.segments;

    // Field-level normalized comparison: attach flags ONLY to the specific mismatched fields!
    const structuredDiff = compareStructuredPasses(
      {
        date: pass1.date.value,
        class_name: pass1.class_name.value,
        period: pass1.period.value,
        unit: pass1.unit.value,
        lesson_content: pass1.lesson_content.value,
        class_comment: pass1.class_comment.value,
        student_comments: (pass1.student_comments || []).map((s) => ({
          student_name: s.student_name,
          comment: s.comment,
        })),
      },
      {
        date: pass2.date.value,
        class_name: pass2.class_name.value,
        period: pass2.period.value,
        unit: pass2.unit.value,
        lesson_content: pass2.lesson_content.value,
        class_comment: pass2.class_comment.value,
        student_comments: (pass2.student_comments || []).map((s) => ({
          student_name: s.student_name,
          comment: s.comment,
        })),
      }
    );
    reportFlags.push(...structuredDiff.reportFlags);
    studentDoublePassFlags = structuredDiff.studentFlagsByIndex;
  }

  // Validate Date (supports numeric + English text dates!)
  const dateCheck = validateDateField(pass1.date.value);
  reportFlags.push(...dateCheck.flags);
  const dateConfFlag = buildConfidenceFlag('date', 'Ngày', pass1.date.confidence, pass1.date.reason);
  if (dateConfFlag) reportFlags.push(dateConfFlag);

  // Validate Period
  const periodCheck = validatePeriodField(pass1.period.value);
  reportFlags.push(...periodCheck.flags);
  const periodConfFlag = buildConfidenceFlag(
    'period',
    'Tiết',
    pass1.period.confidence,
    pass1.period.reason
  );
  if (periodConfFlag) reportFlags.push(periodConfFlag);

  // Validate Unit
  const unitConfFlag = buildConfidenceFlag(
    'unit',
    'Tên bài / Unit',
    pass1.unit.confidence,
    pass1.unit.reason
  );
  if (unitConfFlag) reportFlags.push(unitConfFlag);
  if (containsUncertainMarker(pass1.unit.value)) {
    reportFlags.push({
      id: 'unit_uncertain',
      field: 'unit',
      code: 'uncertain_text',
      reason: 'Tên bài / Unit có từ không đọc rõ [?].',
      severity: 'warning',
      resolved: false,
    });
  }

  // Validate Lesson Content
  const lessonConfFlag = buildConfidenceFlag(
    'lesson_content',
    'Nội dung bài dạy',
    pass1.lesson_content.confidence,
    pass1.lesson_content.reason
  );
  if (lessonConfFlag) reportFlags.push(lessonConfFlag);
  if (containsUncertainMarker(pass1.lesson_content.value)) {
    reportFlags.push({
      id: 'lesson_content_uncertain',
      field: 'lesson_content',
      code: 'uncertain_text',
      reason: 'Nội dung bài dạy có từ không đọc rõ [?]; cả nguyên văn và bản dịch cần đối chiếu.',
      severity: 'warning',
      resolved: false,
    });
  }

  // Validate Class Comment
  const classCommentConfFlag = buildConfidenceFlag(
    'class_comment',
    'Nhận xét chung về lớp',
    pass1.class_comment.confidence,
    pass1.class_comment.reason
  );
  if (classCommentConfFlag) reportFlags.push(classCommentConfFlag);
  if (containsUncertainMarker(pass1.class_comment.value)) {
    reportFlags.push({
      id: 'class_comment_uncertain',
      field: 'class_comment',
      code: 'uncertain_text',
      reason: 'Nhận xét chung về lớp có từ không đọc rõ [?]; bản dịch cũng mang cờ.',
      severity: 'warning',
      resolved: false,
    });
  }

  // Match Class Name
  const knownClasses = Array.from(new Set(ctx.students.map((s) => s.class_name).filter(Boolean)));
  const classMatch = matchClassName(
    pass1.class_name.value,
    knownClasses,
    ctx.defaultClass || null
  );
  if (classMatch.flagged && classMatch.reason) {
    reportFlags.push({
      id: 'class_name_match',
      field: 'class_name',
      code: 'class_unmatched',
      reason: classMatch.reason,
      severity: classMatch.source === 'unmatched' ? 'error' : 'warning',
      resolved: false,
    });
  }
  const classConfFlag = buildConfidenceFlag(
    'class_name',
    'Lớp',
    pass1.class_name.confidence,
    pass1.class_name.reason
  );
  if (classConfFlag) reportFlags.push(classConfFlag);

  const normMatchedClass = normalizeClassName(classMatch.matchedClass);
  const classStudents = classMatch.matchedClass
    ? ctx.students.filter((s) => normalizeClassName(s.class_name) === normMatchedClass)
    : [];
  const classAliases = classMatch.matchedClass
    ? ctx.aliases.filter((a) => normalizeClassName(a.class_name) === normMatchedClass)
    : [];

  // Deterministic student matching first; collect ambiguous/not_found for a SINGLE batch rerank call
  const extractedComments = pass1.student_comments || [];
  const initialMatches = extractedComments.map((sc) =>
    matchStudentName(sc.student_name, classStudents, classAliases)
  );

  const batchRerankQueries = extractedComments
    .map((sc, idx) => ({ sc, idx, matchRes: initialMatches[idx] }))
    .filter(
      ({ sc, matchRes }) =>
        matchRes.status !== 'matched' && classStudents.length > 0 && sc.student_name.trim().length > 0
    )
    .map(({ sc, idx }) => ({
      index: idx,
      rawStudentName: sc.student_name,
      commentContext: sc.comment,
    }));

  let batchRerankResults = new Map<number, string[]>();
  if (batchRerankQueries.length > 0) {
    try {
      batchRerankResults = await runBatchStudentCandidateRerank({
        imageBase64: ocrBase64,
        mimeType,
        queries: batchRerankQueries,
        classStudents,
      });
    } catch {
      // Keep deterministic candidates if batch rerank fails
    }
  }

  const matchedStudentComments: StudentComment[] = extractedComments.map((sc, idx) => {
    const matchRes = initialMatches[idx];
    const aiIds = batchRerankResults.get(idx);
    const candidates = aiIds
      ? validateRerankIds(aiIds, classStudents, matchRes.candidates)
      : matchRes.candidates;

    const scFlags: FieldFlag[] = [...(studentDoublePassFlags.get(idx) ?? [])];

    if (matchRes.status === 'ambiguous') {
      scFlags.push({
        id: `sc_${idx}_ambiguous`,
        field: 'student_name',
        code: 'student_ambiguous',
        reason:
          matchRes.reason ||
          `Tên "${sc.student_name}" chưa khớp duy nhất. Vui lòng chọn học sinh đúng.`,
        severity: 'warning',
        resolved: false,
      });
    } else if (matchRes.status === 'not_found') {
      scFlags.push({
        id: `sc_${idx}_not_found`,
        field: 'student_name',
        code: 'student_not_found',
        reason: matchRes.reason || `Tên "${sc.student_name}" không có trong danh sách lớp.`,
        severity: 'error',
        resolved: false,
      });
    }

    if (containsUncertainMarker(sc.student_name)) {
      scFlags.push({
        id: `sc_${idx}_name_uncertain`,
        field: 'student_name',
        code: 'uncertain_text',
        reason: 'Tên học sinh viết tay có ký tự không đọc rõ [?].',
        severity: 'warning',
        resolved: false,
      });
    }

    if (containsUncertainMarker(sc.comment)) {
      scFlags.push({
        id: `sc_${idx}_comment_uncertain`,
        field: 'comment',
        code: 'uncertain_text',
        reason: 'Nhận xét học sinh có từ không đọc rõ [?]; bản dịch cũng mang cờ.',
        severity: 'warning',
        resolved: false,
      });
    }

    const scConfFlag = buildConfidenceFlag('comment', 'Nhận xét học sinh', sc.confidence, sc.reason);
    if (scConfFlag) {
      scFlags.push({ ...scConfFlag, id: `sc_${idx}_conf` });
    }

    return {
      id: `sc_${idx}_${Date.now().toString(36)}`,
      sort_order: idx,
      raw_student_name: sc.student_name,
      matched_student_id: matchRes.matchedStudent?.id ?? null,
      matched_student_name: matchRes.matchedStudent?.full_name ?? sc.student_name,
      match_status: matchRes.status,
      candidates,
      comment_en: sc.comment,
      comment_vi: '',
      flags: scFlags,
      confidence: sc.confidence,
    };
  });

  // Augment translation memory with verified human translations from active calibration samples
  const augmentedTm: TranslationMemoryEntry[] = [...ctx.translationMemory];
  for (const sample of ctx.calibrationSamples.filter((s) => s.active)) {
    if (sample.expected_lesson_en?.trim() && sample.expected_lesson_vi?.trim()) {
      augmentedTm.push({
        id: `cal_lesson_${sample.id}`,
        source_en: sample.expected_lesson_en,
        target_vi: sample.expected_lesson_vi,
        field_type: 'lesson_content',
        source_origin: 'approved',
        created_at: sample.updated_at,
      });
    }
    if (sample.expected_class_en?.trim() && sample.expected_class_vi?.trim()) {
      augmentedTm.push({
        id: `cal_class_${sample.id}`,
        source_en: sample.expected_class_en,
        target_vi: sample.expected_class_vi,
        field_type: 'class_comment',
        source_origin: 'approved',
        created_at: sample.updated_at,
      });
    }
    (sample.student_examples || []).forEach((se, idx) => {
      if (se.comment_en?.trim() && se.comment_vi?.trim()) {
        augmentedTm.push({
          id: `cal_stu_${sample.id}_${idx}`,
          source_en: se.comment_en,
          target_vi: se.comment_vi,
          field_type: 'student_comment',
          source_origin: 'approved',
          created_at: sample.updated_at,
        });
      }
    });
  }

  const lessonExamples = pass1.lesson_content.value.trim()
    ? findSimilarTranslations(augmentedTm, pass1.lesson_content.value, 'lesson_content', 6)
    : [];
  const classExamples = pass1.class_comment.value.trim()
    ? findSimilarTranslations(augmentedTm, pass1.class_comment.value, 'class_comment', 6)
    : [];
  const combinedStudentQuery = matchedStudentComments.map((s) => s.comment_en).join(' ');
  const studentExamples = combinedStudentQuery.trim()
    ? findSimilarTranslations(augmentedTm, combinedStudentQuery, 'student_comment', 7)
    : [];

  const needsTranslation =
    Boolean(pass1.lesson_content.value.trim()) ||
    Boolean(pass1.class_comment.value.trim()) ||
    matchedStudentComments.some((s) => Boolean(s.comment_en.trim()));

  let lessonVi = '';
  let classCommentVi = '';

  if (needsTranslation) {
    const translated = await runVietnameseTranslation({
      lesson_content_en: pass1.lesson_content.value,
      class_comment_en: pass1.class_comment.value,
      student_comments: matchedStudentComments.map((sc, idx) => ({
        index: idx,
        student_name: sc.matched_student_name || sc.raw_student_name,
        comment_en: sc.comment_en,
      })),
      lessonExamples,
      classExamples,
      studentExamples,
      glossary: ctx.glossary,
    });

    lessonVi = translated.lesson_content_vi || '';
    classCommentVi = translated.class_comment_vi || '';

    const viByIndex = new Map<number, string>();
    for (const item of translated.student_comments_vi || []) {
      viByIndex.set(item.index, item.comment_vi || '');
    }
    matchedStudentComments.forEach((sc, idx) => {
      sc.comment_vi = viByIndex.get(idx) ?? '';
    });
  }

  return {
    status: 'needs_review',
    progress_stage: 'Hoàn tất — chờ duyệt',
    progress_percent: 100,
    error_message: null,
    processing_ms: Date.now() - startMs,
    image_url: previewDataUrl,
    date_raw: pass1.date.value,
    date_value: dateCheck.normalizedDate,
    class_raw: pass1.class_name.value,
    class_name: classMatch.matchedClass,
    period_raw: pass1.period.value,
    period_value: periodCheck.normalizedPeriod,
    unit_raw: pass1.unit.value,
    unit_value: pass1.unit.value,
    lesson_content_en: pass1.lesson_content.value,
    lesson_content_vi: lessonVi,
    class_comment_en: pass1.class_comment.value,
    class_comment_vi: classCommentVi,
    transcription_pass1: pass1.verbatim_text,
    transcription_pass2: pass2Text,
    transcription_diffs: diffs,
    flags: reportFlags,
    confidence: {
      date: pass1.date.confidence,
      class_name: pass1.class_name.confidence,
      period: pass1.period.confidence,
      unit: pass1.unit.confidence,
      lesson_content: pass1.lesson_content.confidence,
      class_comment: pass1.class_comment.confidence,
    },
    student_comments: matchedStudentComments,
  };
}
