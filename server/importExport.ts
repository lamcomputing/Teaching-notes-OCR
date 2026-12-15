import ExcelJS from 'exceljs';
import { toUtf8BomCsv } from '../src/lib/pipelineLogic';
import type { Report, TranslationFieldType } from '../src/lib/types';

/**
 * Parse CSV (supports UTF-8 BOM, quoted fields with commas/newlines, comma or semicolon delimiter).
 */
export function parseCsvText(rawText: string): string[][] {
  const text = rawText.replace(/^\uFEFF/, '');
  if (!text.trim()) return [];

  // Detect delimiter from first non-empty line
  const firstLine = text.split(/\r?\n/).find((l) => l.trim().length > 0) ?? '';
  const semicolonCount = (firstLine.match(/;/g) || []).length;
  const commaCount = (firstLine.match(/,/g) || []).length;
  const delimiter = semicolonCount > commaCount ? ';' : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
      i++;
    } else if (ch === '\n') {
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

/**
 * Parse either CSV or Excel (.xlsx) uploaded buffer into a 2D array of string cells.
 */
export async function parseSpreadsheetBuffer(
  buffer: Buffer,
  filename: string
): Promise<string[][]> {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.xlsx')) {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    const sheet = workbook.worksheets[0];
    if (!sheet) return [];

    const rows: string[][] = [];
    sheet.eachRow({ includeEmpty: false }, (row) => {
      const values: string[] = [];
      row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        while (values.length < colNumber - 1) values.push('');
        const v = cell.value;
        if (v === null || v === undefined) {
          values.push('');
        } else if (typeof v === 'object' && 'richText' in v && Array.isArray(v.richText)) {
          values.push(v.richText.map((r) => r.text).join('').trim());
        } else if (typeof v === 'object' && 'text' in v) {
          values.push(String((v as { text: string }).text).trim());
        } else {
          values.push(String(v).trim());
        }
      });
      if (values.some((c) => c.length > 0)) {
        rows.push(values);
      }
    });
    return rows;
  }

  return parseCsvText(buffer.toString('utf8'));
}

function isHeaderRow(cells: string[], keywords: string[]): boolean {
  const joined = cells.join(' ').toLowerCase();
  return keywords.some((k) => joined.includes(k));
}

export function extractRosterRows(rows: string[][]): Array<{
  class_name: string;
  full_name: string;
  other_name: string | null;
}> {
  if (rows.length === 0) return [];
  const start = isHeaderRow(rows[0], ['lớp', 'lop', 'class', 'họ tên', 'ho ten', 'name']) ? 1 : 0;
  const items: Array<{ class_name: string; full_name: string; other_name: string | null }> = [];
  for (let i = start; i < rows.length; i++) {
    const [cls = '', name = '', other = ''] = rows[i];
    if (cls.trim() && name.trim()) {
      items.push({
        class_name: cls.trim(),
        full_name: name.trim(),
        other_name: other.trim() || null,
      });
    }
  }
  return items;
}

export function extractTranslationMemoryRows(rows: string[][]): Array<{
  source_en: string;
  target_vi: string;
  field_type: TranslationFieldType;
  source_origin: 'manual';
}> {
  if (rows.length === 0) return [];
  const start = isHeaderRow(rows[0], ['tiếng anh', 'tieng anh', 'english', 'source', 'en']) ? 1 : 0;
  const items: Array<{
    source_en: string;
    target_vi: string;
    field_type: TranslationFieldType;
    source_origin: 'manual';
  }> = [];

  for (let i = start; i < rows.length; i++) {
    const [en = '', vi = '', rawType = ''] = rows[i];
    if (!en.trim() || !vi.trim()) continue;

    let fieldType: TranslationFieldType = 'student_comment';
    const t = rawType.toLowerCase();
    if (t.includes('lesson') || t.includes('nội dung') || t.includes('noi dung') || t.includes('bài')) {
      fieldType = 'lesson_content';
    } else if (t.includes('class') || t.includes('lớp') || t.includes('lop') || t.includes('chung')) {
      fieldType = 'class_comment';
    }

    items.push({
      source_en: en.trim(),
      target_vi: vi.trim(),
      field_type: fieldType,
      source_origin: 'manual',
    });
  }
  return items;
}

export function extractGlossaryRows(rows: string[][]): Array<{
  term_en: string;
  translation_vi: string;
  notes: string;
}> {
  if (rows.length === 0) return [];
  const start = isHeaderRow(rows[0], ['thuật ngữ', 'thuat ngu', 'tiếng anh', 'term', 'english']) ? 1 : 0;
  const items: Array<{ term_en: string; translation_vi: string; notes: string }> = [];
  for (let i = start; i < rows.length; i++) {
    const [en = '', vi = '', notes = ''] = rows[i];
    if (en.trim() && vi.trim()) {
      items.push({
        term_en: en.trim(),
        translation_vi: vi.trim(),
        notes: notes.trim(),
      });
    }
  }
  return items;
}

// --- Exports: Excel (2 sheets) & CSV (UTF-8 BOM) ---

function statusLabelVi(status: Report['status']): string {
  switch (status) {
    case 'approved':
      return 'Đã duyệt';
    case 'needs_review':
      return 'Chờ duyệt';
    case 'processing':
      return 'Đang xử lý';
    case 'queued':
      return 'Chờ xử lý';
    case 'error':
      return 'Lỗi';
  }
}

export function buildReportsCsv(reports: Report[], includeStatusColumn: boolean): string {
  const headers = [
    'Mã báo giảng',
    'Ngày',
    'Lớp',
    'Tiết',
    'Tên bài / Unit',
    'Nội dung bài dạy (Nguyên văn EN)',
    'Nội dung bài dạy (Tiếng Việt)',
    'Nhận xét chung về lớp (Nguyên văn EN)',
    'Nhận xét chung về lớp (Tiếng Việt)',
    ...(includeStatusColumn ? ['Trạng thái'] : []),
  ];

  const rows = reports.map((r) => [
    r.code,
    r.date_value,
    r.class_name,
    r.period_value,
    r.unit_value,
    r.lesson_content_en,
    r.lesson_content_vi,
    r.class_comment_en,
    r.class_comment_vi,
    ...(includeStatusColumn ? [statusLabelVi(r.status)] : []),
  ]);

  return toUtf8BomCsv(headers, rows);
}

export function buildStudentCommentsCsv(reports: Report[], includeStatusColumn: boolean): string {
  const headers = [
    'Mã báo giảng',
    'Ngày',
    'Lớp',
    'Họ tên học sinh',
    'Tên viết tay gốc',
    'Nhận xét (Nguyên văn EN)',
    'Nhận xét (Tiếng Việt)',
    ...(includeStatusColumn ? ['Trạng thái báo giảng'] : []),
  ];

  const rows: Array<Array<string>> = [];
  for (const r of reports) {
    for (const sc of r.student_comments) {
      rows.push([
        r.code,
        r.date_value,
        r.class_name,
        sc.matched_student_name || sc.raw_student_name,
        sc.raw_student_name,
        sc.comment_en,
        sc.comment_vi,
        ...(includeStatusColumn ? [statusLabelVi(r.status)] : []),
      ]);
    }
  }

  return toUtf8BomCsv(headers, rows);
}

export async function buildExcelWorkbookBuffer(
  reports: Report[],
  includeStatusColumn: boolean
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Báo giảng OCR';
  workbook.created = new Date();

  // Sheet 1: Báo giảng
  const sheetReports = workbook.addWorksheet('Báo giảng');
  sheetReports.columns = [
    { header: 'Mã báo giảng', key: 'code', width: 15 },
    { header: 'Ngày', key: 'date', width: 14 },
    { header: 'Lớp', key: 'class_name', width: 10 },
    { header: 'Tiết', key: 'period', width: 8 },
    { header: 'Tên bài / Unit', key: 'unit', width: 26 },
    { header: 'Nội dung bài dạy (Nguyên văn EN)', key: 'lesson_en', width: 42 },
    { header: 'Nội dung bài dạy (Tiếng Việt)', key: 'lesson_vi', width: 42 },
    { header: 'Nhận xét chung (Nguyên văn EN)', key: 'class_en', width: 38 },
    { header: 'Nhận xét chung (Tiếng Việt)', key: 'class_vi', width: 38 },
    ...(includeStatusColumn ? [{ header: 'Trạng thái', key: 'status', width: 16 }] : []),
  ];

  sheetReports.getRow(1).font = { bold: true, color: { argb: 'FF0F172A' } };
  sheetReports.getRow(1).fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFF1F5F9' },
  };

  for (const r of reports) {
    sheetReports.addRow({
      code: r.code,
      date: r.date_value,
      class_name: r.class_name,
      period: r.period_value ? Number(r.period_value) || r.period_value : '',
      unit: r.unit_value,
      lesson_en: r.lesson_content_en,
      lesson_vi: r.lesson_content_vi,
      class_en: r.class_comment_en,
      class_vi: r.class_comment_vi,
      ...(includeStatusColumn ? { status: statusLabelVi(r.status) } : {}),
    });
  }

  sheetReports.eachRow((row, rowNum) => {
    if (rowNum > 1) {
      row.alignment = { vertical: 'top', wrapText: true };
    }
  });

  // Sheet 2: Nhận xét học sinh
  const sheetStudents = workbook.addWorksheet('Nhận xét học sinh');
  sheetStudents.columns = [
    { header: 'Mã báo giảng', key: 'code', width: 15 },
    { header: 'Ngày', key: 'date', width: 14 },
    { header: 'Lớp', key: 'class_name', width: 10 },
    { header: 'Họ tên học sinh', key: 'student_name', width: 24 },
    { header: 'Tên viết tay gốc', key: 'raw_name', width: 18 },
    { header: 'Nhận xét (Nguyên văn EN)', key: 'comment_en', width: 40 },
    { header: 'Nhận xét (Tiếng Việt)', key: 'comment_vi', width: 40 },
    ...(includeStatusColumn ? [{ header: 'Trạng thái báo giảng', key: 'status', width: 18 }] : []),
  ];

  sheetStudents.getRow(1).font = { bold: true, color: { argb: 'FF0F172A' } };
  sheetStudents.getRow(1).fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFF1F5F9' },
  };

  for (const r of reports) {
    for (const sc of r.student_comments) {
      sheetStudents.addRow({
        code: r.code,
        date: r.date_value,
        class_name: r.class_name,
        student_name: sc.matched_student_name || sc.raw_student_name,
        raw_name: sc.raw_student_name,
        comment_en: sc.comment_en,
        comment_vi: sc.comment_vi,
        ...(includeStatusColumn ? { status: statusLabelVi(r.status) } : {}),
      });
    }
  }

  sheetStudents.eachRow((row, rowNum) => {
    if (rowNum > 1) {
      row.alignment = { vertical: 'top', wrapText: true };
    }
  });

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
