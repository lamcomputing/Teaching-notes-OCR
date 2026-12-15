import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { normalizeClassName, normalizeVietnameseName } from './lib/nameMatcher';
import type {
  AppSettings,
  CalibrationSample,
  CalibrationStudentExample,
  GlossaryTerm,
  Report,
  Student,
  StudentAlias,
  StudentComment,
  TranslationFieldType,
  TranslationMemoryEntry,
} from './lib/types';

function tsToIso(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

/**
 * Deterministic alphanumeric hash ID safe for firestore.rules isValidId (^[a-zA-Z0-9_-]+$).
 */
function makeStableId(prefix: string, ...parts: string[]): string {
  const input = parts.join('|');
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hex = ((h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0'));
  return `${prefix}_${hex}`;
}

function makeRandomId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const time = Date.now().toString(36);
  return `${prefix}_${time}_${rand}`;
}

function makeReportCode(): string {
  const suffix = Math.floor(1000 + Math.random() * 9000);
  const dayCode = new Date().toISOString().slice(5, 10).replace('-', '');
  return `BG-${dayCode}-${suffix}`;
}

// --- Settings ---

export async function loadUserSettings(
  uid: string,
  runtime: { ai_provider: 'gemini' | 'anthropic'; ai_model: string; max_concurrency: number }
): Promise<AppSettings> {
  const ref = doc(db, 'user_settings', uid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      return {
        double_pass_enabled: false,
        use_calibration_samples: true,
        default_class: '',
        max_concurrency: runtime.max_concurrency,
        ai_provider: runtime.ai_provider,
        ai_model: runtime.ai_model,
      };
    }
    const d = snap.data();
    return {
      double_pass_enabled: Boolean(d.double_pass_enabled),
      use_calibration_samples: d.use_calibration_samples !== false,
      default_class: typeof d.default_class === 'string' ? d.default_class : '',
      max_concurrency: runtime.max_concurrency,
      ai_provider: runtime.ai_provider,
      ai_model: runtime.ai_model,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `user_settings/${uid}`);
  }
}

export async function saveUserSettings(
  uid: string,
  next: Pick<AppSettings, 'double_pass_enabled' | 'use_calibration_samples' | 'default_class'>
): Promise<void> {
  const ref = doc(db, 'user_settings', uid);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        double_pass_enabled: next.double_pass_enabled,
        use_calibration_samples: next.use_calibration_samples,
        default_class: next.default_class || '',
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        double_pass_enabled: next.double_pass_enabled,
        use_calibration_samples: next.use_calibration_samples,
        default_class: next.default_class || '',
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `user_settings/${uid}`);
  }
}

// --- Students & Aliases ---

export async function listStudentsFromFirestore(uid: string): Promise<Student[]> {
  try {
    const q = query(collection(db, 'students'), where('ownerId', '==', uid), limit(1500));
    const snap = await getDocs(q);
    const list: Student[] = snap.docs.map((docSnap) => {
      const d = docSnap.data();
      return {
        id: docSnap.id,
        class_name: String(d.class_name || ''),
        full_name: String(d.full_name || ''),
        other_name: typeof d.other_name === 'string' && d.other_name.trim() ? d.other_name : null,
        normalized_name: String(d.normalized_name || ''),
        created_at: tsToIso(d.createdAt),
        updated_at: tsToIso(d.updatedAt),
      };
    });
    list.sort(
      (a, b) =>
        a.class_name.localeCompare(b.class_name, 'vi') ||
        a.full_name.localeCompare(b.full_name, 'vi')
    );
    return list;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'students');
  }
}

export async function upsertStudentsInFirestore(
  uid: string,
  items: Array<{ class_name: string; full_name: string; other_name?: string | null }>
): Promise<{ inserted: number; updated: number }> {
  let inserted = 0;
  let updated = 0;
  for (const item of items) {
    const cls = item.class_name.trim();
    const full = item.full_name.trim();
    const other = item.other_name?.trim() || '';
    if (!cls || !full) continue;
    const normName = normalizeVietnameseName(full);
    const id = makeStableId('stu', uid, normalizeClassName(cls), normName);
    const ref = doc(db, 'students', id);
    try {
      const existing = await getDoc(ref);
      if (existing.exists()) {
        await updateDoc(ref, {
          class_name: cls,
          full_name: full,
          other_name: other,
          normalized_name: normName,
          updatedAt: serverTimestamp(),
        });
        updated++;
      } else {
        await setDoc(ref, {
          ownerId: uid,
          class_name: cls,
          full_name: full,
          other_name: other,
          normalized_name: normName,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        inserted++;
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `students/${id}`);
    }
  }
  return { inserted, updated };
}

export async function deleteStudentFromFirestore(studentId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'students', studentId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `students/${studentId}`);
  }
}

export async function listAliasesFromFirestore(uid: string): Promise<StudentAlias[]> {
  try {
    const q = query(collection(db, 'student_aliases'), where('ownerId', '==', uid), limit(1500));
    const snap = await getDocs(q);
    const list: StudentAlias[] = snap.docs.map((docSnap) => {
      const d = docSnap.data();
      return {
        id: docSnap.id,
        class_name: String(d.class_name || ''),
        handwritten_name: String(d.handwritten_name || ''),
        normalized_handwritten: String(d.normalized_handwritten || ''),
        student_id: String(d.student_id || ''),
        student_full_name: String(d.student_full_name || ''),
        created_at: tsToIso(d.createdAt),
      };
    });
    list.sort(
      (a, b) =>
        a.class_name.localeCompare(b.class_name, 'vi') ||
        a.handwritten_name.localeCompare(b.handwritten_name, 'vi')
    );
    return list;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'student_aliases');
  }
}

export async function upsertAliasInFirestore(
  uid: string,
  className: string,
  handwrittenName: string,
  studentId: string,
  studentFullName: string
): Promise<void> {
  const cls = className.trim();
  const raw = handwrittenName.trim();
  if (!cls || !raw || !studentId || !studentFullName) return;
  const normRaw = normalizeVietnameseName(raw);
  if (!normRaw) return;
  const id = makeStableId('alias', uid, normalizeClassName(cls), normRaw);
  const ref = doc(db, 'student_aliases', id);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        handwritten_name: raw,
        normalized_handwritten: normRaw,
        student_id: studentId,
        student_full_name: studentFullName,
      });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        class_name: cls,
        handwritten_name: raw,
        normalized_handwritten: normRaw,
        student_id: studentId,
        student_full_name: studentFullName,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `student_aliases/${id}`);
  }
}

export async function deleteAliasFromFirestore(aliasId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'student_aliases', aliasId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `student_aliases/${aliasId}`);
  }
}

// --- Translation Memory ---

export async function listTranslationMemoryFromFirestore(
  uid: string
): Promise<TranslationMemoryEntry[]> {
  try {
    const q = query(collection(db, 'translation_memory'), where('ownerId', '==', uid), limit(1500));
    const snap = await getDocs(q);
    const list: TranslationMemoryEntry[] = snap.docs.map((docSnap) => {
      const d = docSnap.data();
      return {
        id: docSnap.id,
        source_en: String(d.source_en || ''),
        target_vi: String(d.target_vi || ''),
        field_type: (d.field_type as TranslationFieldType) || 'student_comment',
        source_origin: d.source_origin === 'approved' ? 'approved' : 'manual',
        created_at: tsToIso(d.createdAt),
      };
    });
    list.sort((a, b) => b.created_at.localeCompare(a.created_at));
    return list;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'translation_memory');
  }
}

export async function upsertTranslationMemoryInFirestore(
  uid: string,
  items: Array<{
    source_en: string;
    target_vi: string;
    field_type: TranslationFieldType;
    source_origin: 'manual' | 'approved';
  }>
): Promise<number> {
  let saved = 0;
  for (const item of items) {
    const en = item.source_en.trim();
    const vi = item.target_vi.trim();
    if (!en || !vi) continue;
    const id = makeStableId('tm', uid, item.field_type, en.toLowerCase());
    const ref = doc(db, 'translation_memory', id);
    try {
      const existing = await getDoc(ref);
      if (existing.exists()) {
        await updateDoc(ref, {
          source_en: en,
          target_vi: vi,
          field_type: item.field_type,
          source_origin: item.source_origin,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(ref, {
          ownerId: uid,
          source_en: en,
          target_vi: vi,
          field_type: item.field_type,
          source_origin: item.source_origin,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      saved++;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `translation_memory/${id}`);
    }
  }
  return saved;
}

export async function deleteTranslationMemoryFromFirestore(tmId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'translation_memory', tmId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `translation_memory/${tmId}`);
  }
}

// --- Glossary ---

export async function listGlossaryFromFirestore(uid: string): Promise<GlossaryTerm[]> {
  try {
    const q = query(collection(db, 'glossary_terms'), where('ownerId', '==', uid), limit(500));
    const snap = await getDocs(q);
    const list: GlossaryTerm[] = snap.docs.map((docSnap) => {
      const d = docSnap.data();
      return {
        id: docSnap.id,
        term_en: String(d.term_en || ''),
        translation_vi: String(d.translation_vi || ''),
        notes: String(d.notes || ''),
        created_at: tsToIso(d.createdAt),
      };
    });
    list.sort((a, b) => a.term_en.localeCompare(b.term_en, 'en'));
    return list;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'glossary_terms');
  }
}

export async function upsertGlossaryInFirestore(
  uid: string,
  items: Array<{ term_en: string; translation_vi: string; notes?: string }>
): Promise<number> {
  let saved = 0;
  for (const item of items) {
    const en = item.term_en.trim();
    const vi = item.translation_vi.trim();
    if (!en || !vi) continue;
    const lower = en.toLowerCase();
    const id = makeStableId('gl', uid, lower);
    const ref = doc(db, 'glossary_terms', id);
    try {
      const existing = await getDoc(ref);
      if (existing.exists()) {
        await updateDoc(ref, {
          term_en: en,
          term_en_lower: lower,
          translation_vi: vi,
          notes: (item.notes || '').trim(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(ref, {
          ownerId: uid,
          term_en: en,
          term_en_lower: lower,
          translation_vi: vi,
          notes: (item.notes || '').trim(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      saved++;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `glossary_terms/${id}`);
    }
  }
  return saved;
}

export async function deleteGlossaryFromFirestore(termId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'glossary_terms', termId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `glossary_terms/${termId}`);
  }
}

// --- Visual Calibration Samples (Handwritten photo + verified human translation/extraction) ---

export async function listCalibrationSamplesFromFirestore(
  uid: string
): Promise<CalibrationSample[]> {
  try {
    const q = query(collection(db, 'calibration_samples'), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    const list: CalibrationSample[] = snap.docs.map((docSnap) => {
      const d = docSnap.data();
      return {
        id: docSnap.id,
        title: String(d.title || ''),
        class_name: String(d.class_name || ''),
        image_data_url: String(d.image_data_url || ''),
        expected_date: String(d.expected_date || ''),
        expected_unit: String(d.expected_unit || ''),
        expected_lesson_en: String(d.expected_lesson_en || ''),
        expected_lesson_vi: String(d.expected_lesson_vi || ''),
        expected_class_en: String(d.expected_class_en || ''),
        expected_class_vi: String(d.expected_class_vi || ''),
        student_examples: Array.isArray(d.student_examples)
          ? (d.student_examples as CalibrationStudentExample[])
          : [],
        active: Boolean(d.active),
        created_at: tsToIso(d.createdAt),
        updated_at: tsToIso(d.updatedAt),
      };
    });
    list.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    return list;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'calibration_samples');
  }
}

export async function createCalibrationSampleInFirestore(
  uid: string,
  payload: Omit<CalibrationSample, 'id' | 'created_at' | 'updated_at'>
): Promise<CalibrationSample> {
  const id = makeRandomId('cal');
  const ref = doc(db, 'calibration_samples', id);
  try {
    await setDoc(ref, {
      ownerId: uid,
      title: payload.title.trim(),
      class_name: payload.class_name.trim(),
      image_data_url: payload.image_data_url,
      expected_date: payload.expected_date.trim(),
      expected_unit: payload.expected_unit.trim(),
      expected_lesson_en: payload.expected_lesson_en.trim(),
      expected_lesson_vi: payload.expected_lesson_vi.trim(),
      expected_class_en: payload.expected_class_en.trim(),
      expected_class_vi: payload.expected_class_vi.trim(),
      student_examples: (payload.student_examples || []).slice(0, 25),
      active: payload.active,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const nowIso = new Date().toISOString();
    return {
      ...payload,
      id,
      created_at: nowIso,
      updated_at: nowIso,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `calibration_samples/${id}`);
  }
}

export async function toggleCalibrationSampleInFirestore(
  sampleId: string,
  active: boolean
): Promise<void> {
  try {
    await updateDoc(doc(db, 'calibration_samples', sampleId), {
      active,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `calibration_samples/${sampleId}`);
  }
}

export async function deleteCalibrationSampleFromFirestore(sampleId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'calibration_samples', sampleId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `calibration_samples/${sampleId}`);
  }
}

// --- Reports ---

function docToReport(id: string, d: Record<string, unknown>): Report {
  return {
    id,
    code: String(d.code || ''),
    original_filename: String(d.original_filename || ''),
    image_url: String(d.image_url || ''),
    default_class: typeof d.default_class === 'string' && d.default_class ? d.default_class : null,
    status: (d.status as Report['status']) || 'needs_review',
    progress_stage: String(d.progress_stage || ''),
    progress_percent: typeof d.progress_percent === 'number' ? d.progress_percent : 0,
    error_message: typeof d.error_message === 'string' && d.error_message ? d.error_message : null,
    processing_ms: typeof d.processing_ms === 'number' ? d.processing_ms : undefined,
    date_raw: String(d.date_raw || ''),
    date_value: String(d.date_value || ''),
    class_raw: String(d.class_raw || ''),
    class_name: String(d.class_name || ''),
    period_raw: String(d.period_raw || ''),
    period_value: String(d.period_value || ''),
    unit_raw: String(d.unit_raw || ''),
    unit_value: String(d.unit_value || ''),
    lesson_content_en: String(d.lesson_content_en || ''),
    lesson_content_vi: String(d.lesson_content_vi || ''),
    class_comment_en: String(d.class_comment_en || ''),
    class_comment_vi: String(d.class_comment_vi || ''),
    transcription_pass1: String(d.transcription_pass1 || ''),
    transcription_pass2: String(d.transcription_pass2 || ''),
    transcription_diffs: Array.isArray(d.transcription_diffs)
      ? (d.transcription_diffs as Report['transcription_diffs'])
      : [],
    flags: Array.isArray(d.flags) ? (d.flags as Report['flags']) : [],
    confidence:
      d.confidence && typeof d.confidence === 'object'
        ? (d.confidence as Report['confidence'])
        : {},
    student_comments: Array.isArray(d.student_comments)
      ? (d.student_comments as StudentComment[])
      : [],
    created_at: tsToIso(d.createdAt),
    updated_at: tsToIso(d.updatedAt),
    approved_at: typeof d.approvedAt === 'string' && d.approvedAt ? d.approvedAt : null,
  };
}

export async function listReportsFromFirestore(uid: string): Promise<Report[]> {
  try {
    const q = query(collection(db, 'reports'), where('ownerId', '==', uid), limit(200));
    const snap = await getDocs(q);
    const list = snap.docs.map((s) => docToReport(s.id, s.data() as Record<string, unknown>));
    list.sort((a, b) => b.created_at.localeCompare(a.created_at));
    return list;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'reports');
  }
}

export async function createQueuedReportInFirestore(
  uid: string,
  originalFilename: string,
  defaultClass: string
): Promise<Report> {
  const id = makeRandomId('rpt');
  const code = makeReportCode();
  const ref = doc(db, 'reports', id);
  try {
    await setDoc(ref, {
      ownerId: uid,
      code,
      original_filename: originalFilename.slice(0, 230),
      image_url: '',
      default_class: defaultClass.trim(),
      status: 'queued',
      progress_stage: 'Đang chờ trong hàng đợi...',
      progress_percent: 5,
      error_message: '',
      processing_ms: 0,
      date_raw: '',
      date_value: '',
      class_raw: '',
      class_name: defaultClass.trim(),
      period_raw: '',
      period_value: '',
      unit_raw: '',
      unit_value: '',
      lesson_content_en: '',
      lesson_content_vi: '',
      class_comment_en: '',
      class_comment_vi: '',
      transcription_pass1: '',
      transcription_pass2: '',
      transcription_diffs: [],
      flags: [],
      confidence: {},
      student_comments: [],
      approvedAt: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const nowIso = new Date().toISOString();
    return {
      id,
      code,
      original_filename: originalFilename,
      image_url: '',
      default_class: defaultClass.trim() || null,
      status: 'queued',
      progress_stage: 'Đang chờ trong hàng đợi...',
      progress_percent: 5,
      error_message: null,
      processing_ms: 0,
      date_raw: '',
      date_value: '',
      class_raw: '',
      class_name: defaultClass.trim(),
      period_raw: '',
      period_value: '',
      unit_raw: '',
      unit_value: '',
      lesson_content_en: '',
      lesson_content_vi: '',
      class_comment_en: '',
      class_comment_vi: '',
      transcription_pass1: '',
      transcription_pass2: '',
      transcription_diffs: [],
      flags: [],
      confidence: {},
      student_comments: [],
      created_at: nowIso,
      updated_at: nowIso,
      approved_at: null,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `reports/${id}`);
  }
}

export async function updateReportProgressInFirestore(
  reportId: string,
  status: Report['status'],
  progressStage: string,
  progressPercent: number,
  errorMessage = ''
): Promise<void> {
  try {
    await updateDoc(doc(db, 'reports', reportId), {
      status,
      progress_stage: progressStage,
      progress_percent: Math.max(0, Math.min(100, Math.round(progressPercent))),
      error_message: errorMessage.slice(0, 950),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `reports/${reportId}`);
  }
}

export async function saveOcrResultToFirestore(
  reportId: string,
  result: Omit<
    Report,
    'id' | 'code' | 'original_filename' | 'default_class' | 'created_at' | 'updated_at' | 'approved_at'
  >
): Promise<void> {
  try {
    await updateDoc(doc(db, 'reports', reportId), {
      status: result.status,
      progress_stage: result.progress_stage,
      progress_percent: result.progress_percent,
      error_message: result.error_message || '',
      processing_ms: result.processing_ms ?? 0,
      image_url: result.image_url.slice(0, 540000),
      date_raw: result.date_raw.slice(0, 95),
      date_value: result.date_value.slice(0, 95),
      class_raw: result.class_raw.slice(0, 95),
      class_name: result.class_name.slice(0, 95),
      period_raw: result.period_raw.slice(0, 60),
      period_value: result.period_value.slice(0, 60),
      unit_raw: result.unit_raw.slice(0, 290),
      unit_value: result.unit_value.slice(0, 290),
      lesson_content_en: result.lesson_content_en.slice(0, 7900),
      lesson_content_vi: result.lesson_content_vi.slice(0, 7900),
      class_comment_en: result.class_comment_en.slice(0, 7900),
      class_comment_vi: result.class_comment_vi.slice(0, 7900),
      transcription_pass1: result.transcription_pass1.slice(0, 11900),
      transcription_pass2: result.transcription_pass2.slice(0, 11900),
      transcription_diffs: (result.transcription_diffs || []).slice(0, 390),
      flags: (result.flags || []).slice(0, 58),
      confidence: result.confidence || {},
      student_comments: (result.student_comments || []).slice(0, 58),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `reports/${reportId}`);
  }
}

export async function saveReportManualEditsInFirestore(
  uid: string,
  report: Report,
  aliasesToLearn: Array<{ className: string; rawName: string; studentId: string; fullName: string }>
): Promise<Report> {
  const ref = doc(db, 'reports', report.id);
  try {
    await updateDoc(ref, {
      date_value: report.date_value.slice(0, 95),
      class_name: report.class_name.slice(0, 95),
      period_value: report.period_value.slice(0, 60),
      unit_value: report.unit_value.slice(0, 290),
      lesson_content_en: report.lesson_content_en.slice(0, 7900),
      lesson_content_vi: report.lesson_content_vi.slice(0, 7900),
      class_comment_en: report.class_comment_en.slice(0, 7900),
      class_comment_vi: report.class_comment_vi.slice(0, 7900),
      flags: (report.flags || []).slice(0, 58),
      student_comments: (report.student_comments || []).slice(0, 58),
      updatedAt: serverTimestamp(),
    });

    for (const alias of aliasesToLearn) {
      await upsertAliasInFirestore(
        uid,
        alias.className,
        alias.rawName,
        alias.studentId,
        alias.fullName
      );
    }

    return { ...report, updated_at: new Date().toISOString() };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `reports/${report.id}`);
  }
}

export async function approveReportInFirestore(
  uid: string,
  report: Report,
  aliasesToLearn: Array<{ className: string; rawName: string; studentId: string; fullName: string }>
): Promise<Report> {
  const ref = doc(db, 'reports', report.id);
  const approvedAt = new Date().toISOString();
  try {
    await updateDoc(ref, {
      status: 'approved',
      progress_stage: 'Đã duyệt',
      approvedAt,
      date_value: report.date_value.slice(0, 95),
      class_name: report.class_name.slice(0, 95),
      period_value: report.period_value.slice(0, 60),
      unit_value: report.unit_value.slice(0, 290),
      lesson_content_en: report.lesson_content_en.slice(0, 7900),
      lesson_content_vi: report.lesson_content_vi.slice(0, 7900),
      class_comment_en: report.class_comment_en.slice(0, 7900),
      class_comment_vi: report.class_comment_vi.slice(0, 7900),
      flags: (report.flags || []).slice(0, 58),
      student_comments: (report.student_comments || []).slice(0, 58),
      updatedAt: serverTimestamp(),
    });

    for (const alias of aliasesToLearn) {
      await upsertAliasInFirestore(
        uid,
        alias.className,
        alias.rawName,
        alias.studentId,
        alias.fullName
      );
    }

    // Automatically learn approved human-verified translations into Translation Memory
    const tmItems: Array<{
      source_en: string;
      target_vi: string;
      field_type: TranslationFieldType;
      source_origin: 'approved';
    }> = [];

    if (report.lesson_content_en.trim() && report.lesson_content_vi.trim()) {
      tmItems.push({
        source_en: report.lesson_content_en.trim(),
        target_vi: report.lesson_content_vi.trim(),
        field_type: 'lesson_content',
        source_origin: 'approved',
      });
    }
    if (report.class_comment_en.trim() && report.class_comment_vi.trim()) {
      tmItems.push({
        source_en: report.class_comment_en.trim(),
        target_vi: report.class_comment_vi.trim(),
        field_type: 'class_comment',
        source_origin: 'approved',
      });
    }
    for (const sc of report.student_comments) {
      if (sc.comment_en.trim() && sc.comment_vi.trim()) {
        tmItems.push({
          source_en: sc.comment_en.trim(),
          target_vi: sc.comment_vi.trim(),
          field_type: 'student_comment',
          source_origin: 'approved',
        });
      }
    }
    if (tmItems.length > 0) {
      await upsertTranslationMemoryInFirestore(uid, tmItems);
    }

    return {
      ...report,
      status: 'approved',
      progress_stage: 'Đã duyệt',
      approved_at: approvedAt,
      updated_at: approvedAt,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `reports/${report.id}`);
  }
}

export async function unapproveReportInFirestore(report: Report): Promise<Report> {
  const ref = doc(db, 'reports', report.id);
  try {
    // Matches Action 2 in firestore.rules: only status, approvedAt, updatedAt touched!
    await updateDoc(ref, {
      status: 'needs_review',
      approvedAt: '',
      updatedAt: serverTimestamp(),
    });
    return {
      ...report,
      status: 'needs_review',
      approved_at: null,
      updated_at: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `reports/${report.id}`);
  }
}

export async function deleteReportFromFirestore(reportId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'reports', reportId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `reports/${reportId}`);
  }
}

/**
 * Explicitly user-triggered starter roster & glossary loader (NEVER called automatically on mount).
 * Contains ONLY class rosters and glossary terms — ZERO fake pre-typed OCR reports!
 */
export async function loadStarterRosterAndGlossary(uid: string): Promise<void> {
  await upsertStudentsInFirestore(uid, [
    { class_name: '3A', full_name: 'Nguyễn Minh Anh', other_name: 'Mina' },
    { class_name: '3A', full_name: 'Trần Phương Anh', other_name: 'Anna' },
    { class_name: '3A', full_name: 'Lê Hoàng Nam', other_name: 'Leo' },
    { class_name: '3A', full_name: 'Phạm Gia Bảo', other_name: 'Ben' },
    { class_name: '3A', full_name: 'Đỗ Khánh Linh', other_name: 'Lily' },
    { class_name: '3A', full_name: 'Vũ Minh Khang', other_name: 'Kevin' },
    { class_name: '4B', full_name: 'Nguyễn Gia Huy', other_name: 'Harry' },
    { class_name: '4B', full_name: 'Trần Ngọc Bảo Châu', other_name: 'Chloe' },
    { class_name: '4B', full_name: 'Lê Đức Minh', other_name: 'Max' },
    { class_name: '4B', full_name: 'Phạm Thảo Vy', other_name: 'Vivi' },
    { class_name: '4B', full_name: 'Hoàng Nhật Minh', other_name: 'Nathan' },
  ]);

  await upsertGlossaryInFirestore(uid, [
    { term_en: 'phonics', translation_vi: 'ngữ âm', notes: 'Chuyên môn tiếng Anh tiểu học' },
    { term_en: 'workbook', translation_vi: 'sách bài tập', notes: '' },
    { term_en: 'role play', translation_vi: 'hoạt động đóng vai', notes: '' },
    { term_en: 'flashcards', translation_vi: 'thẻ học từ vựng', notes: '' },
    { term_en: 'sight words', translation_vi: 'từ nhận diện nhanh', notes: '' },
    { term_en: 'warm-up', translation_vi: 'hoạt động khởi động', notes: '' },
  ]);
}
