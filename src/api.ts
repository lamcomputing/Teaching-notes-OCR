import { auth } from './firebase';
import type {
  CalibrationSample,
  GlossaryTerm,
  Report,
  Student,
  StudentAlias,
  TranslationFieldType,
  TranslationMemoryEntry,
} from './lib/types';

async function getAuthHeaders(extra?: Record<string, string>): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Bạn chưa đăng nhập. Vui lòng đăng nhập lại bằng tài khoản Google.');
  }
  const token = await user.getIdToken();
  return {
    Authorization: `Bearer ${token}`,
    ...(extra ?? {}),
  };
}

async function handleJson<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Lỗi máy chủ (${res.status})`);
  }
  return data as T;
}

async function triggerBlobDownload(res: Response, fallbackFilename: string): Promise<void> {
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as { error?: string }).error || `Không thể tải tệp (${res.status})`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fallbackFilename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface ProcessOcrContextPayload {
  students: Student[];
  aliases: StudentAlias[];
  glossary: GlossaryTerm[];
  translationMemory: TranslationMemoryEntry[];
  calibrationSamples: CalibrationSample[];
  defaultClass?: string | null;
  doublePassEnabled: boolean;
  useCalibrationSamples: boolean;
}

export interface ProcessOcrResponse {
  result: Omit<
    Report,
    'id' | 'code' | 'original_filename' | 'default_class' | 'created_at' | 'updated_at' | 'approved_at'
  >;
}

export const api = {
  getConfig: async () => {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/config', { headers });
    return handleJson<{
      ai_provider: 'gemini' | 'anthropic';
      ai_model: string;
      max_concurrency: number;
    }>(res);
  },

  processOcrImage: async (file: File | Blob, filename: string, context: ProcessOcrContextPayload) => {
    const headers = await getAuthHeaders();
    const form = new FormData();
    form.append('image', file, filename);
    form.append('context', JSON.stringify(context));
    const res = await fetch('/api/ocr/process', {
      method: 'POST',
      headers,
      body: form,
    });
    return handleJson<ProcessOcrResponse>(res);
  },

  prepareCalibrationImage: async (file: File) => {
    const headers = await getAuthHeaders();
    const form = new FormData();
    form.append('image', file, file.name);
    const res = await fetch('/api/calibration/prepare-image', {
      method: 'POST',
      headers,
      body: form,
    });
    return handleJson<{ image_data_url: string }>(res);
  },

  parseSheet: async <T>(
    file: File,
    kind: 'roster' | 'translation_memory' | 'glossary'
  ): Promise<{ items: T[] }> => {
    const headers = await getAuthHeaders();
    const form = new FormData();
    form.append('file', file, file.name);
    form.append('kind', kind);
    const res = await fetch('/api/parse-sheet', {
      method: 'POST',
      headers,
      body: form,
    });
    return handleJson<{ items: T[] }>(res);
  },

  downloadRosterTemplate: async () => {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/students/template', { headers });
    await triggerBlobDownload(res, 'mau-danh-sach-lop.csv');
  },

  exportExcel: async (reports: Report[], scope: 'approved' | 'all') => {
    const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/export/excel', {
      method: 'POST',
      headers,
      body: JSON.stringify({ reports, scope }),
    });
    await triggerBlobDownload(res, `bao-giang-${scope}.xlsx`);
  },

  exportCsv: async (reports: Report[], kind: 'reports' | 'students', scope: 'approved' | 'all') => {
    const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch(`/api/export/csv/${kind}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ reports, scope }),
    });
    const filename =
      kind === 'reports' ? `bao-giang-${scope}.csv` : `nhan-xet-hoc-sinh-${scope}.csv`;
    await triggerBlobDownload(res, filename);
  },
};

export type ParsedRosterRow = {
  class_name: string;
  full_name: string;
  other_name: string | null;
};

export type ParsedTmRow = {
  source_en: string;
  target_vi: string;
  field_type: TranslationFieldType;
  source_origin: 'manual';
};

export type ParsedGlossaryRow = {
  term_en: string;
  translation_vi: string;
  notes: string;
};
