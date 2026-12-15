export type ConfidenceLevel = 'high' | 'medium' | 'low';

export type ReportStatus = 'queued' | 'processing' | 'needs_review' | 'approved' | 'error';

export type FieldKey =
  | 'date'
  | 'class_name'
  | 'period'
  | 'unit'
  | 'lesson_content'
  | 'class_comment'
  | 'transcription';

export type TranslationFieldType = 'lesson_content' | 'class_comment' | 'student_comment';

export interface FieldFlag {
  id: string;
  field: string; // e.g. 'date', 'class_name', 'period', 'unit', 'lesson_content', 'class_comment', 'student_name', 'comment'
  code: string;
  reason: string;
  severity: 'warning' | 'error';
  resolved: boolean;
  details?: {
    pass1?: string;
    pass2?: string;
  };
}

export interface Student {
  id: string;
  class_name: string;
  full_name: string;
  other_name: string | null;
  normalized_name: string;
  created_at: string;
  updated_at: string;
}

export interface StudentAlias {
  id: string;
  class_name: string;
  handwritten_name: string;
  normalized_handwritten: string;
  student_id: string;
  student_full_name?: string;
  created_at: string;
}

export interface NameMatchCandidate {
  studentId: string;
  fullName: string;
  otherName: string | null;
  score: number;
  matchedBy:
    | 'alias'
    | 'full_name'
    | 'other_name'
    | 'middle_given'
    | 'given_name'
    | 'western_order'
    | 'fuzzy'
    | 'ai_rerank';
}

export type StudentMatchStatus = 'matched' | 'ambiguous' | 'not_found' | 'confirmed';

export interface NameMatchResult {
  status: 'matched' | 'ambiguous' | 'not_found';
  matchedStudent: Student | null;
  candidates: NameMatchCandidate[];
  reason?: string;
}

export interface StudentComment {
  id: string;
  sort_order: number;
  raw_student_name: string;
  matched_student_id: string | null;
  matched_student_name: string;
  match_status: StudentMatchStatus;
  candidates: NameMatchCandidate[];
  comment_en: string;
  comment_vi: string;
  flags: FieldFlag[];
  confidence: ConfidenceLevel;
}

export interface TranscriptionDiffSegment {
  type: 'equal' | 'mismatch';
  pass1: string;
  pass2: string;
}

export interface ReportConfidenceMap {
  date?: ConfidenceLevel;
  class_name?: ConfidenceLevel;
  period?: ConfidenceLevel;
  unit?: ConfidenceLevel;
  lesson_content?: ConfidenceLevel;
  class_comment?: ConfidenceLevel;
}

export interface Report {
  id: string;
  code: string;
  original_filename: string;
  image_url: string;
  default_class: string | null;
  status: ReportStatus;
  progress_stage: string;
  progress_percent: number;
  error_message: string | null;
  processing_ms?: number;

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

  created_at: string;
  updated_at: string;
  approved_at: string | null;
}

export interface TranslationMemoryEntry {
  id: string;
  source_en: string;
  target_vi: string;
  field_type: TranslationFieldType;
  source_origin: 'manual' | 'approved';
  created_at: string;
}

export interface GlossaryTerm {
  id: string;
  term_en: string;
  translation_vi: string;
  notes: string;
  created_at: string;
}

export interface CalibrationStudentExample {
  student_name: string;
  comment_en: string;
  comment_vi: string;
}

export interface CalibrationSample {
  id: string;
  title: string;
  class_name: string;
  image_data_url: string;
  expected_date: string;
  expected_unit: string;
  expected_lesson_en: string;
  expected_lesson_vi: string;
  expected_class_en: string;
  expected_class_vi: string;
  student_examples: CalibrationStudentExample[];
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface AppSettings {
  double_pass_enabled: boolean;
  use_calibration_samples: boolean;
  default_class: string;
  max_concurrency: number;
  ai_provider: 'gemini' | 'anthropic';
  ai_model: string;
}
