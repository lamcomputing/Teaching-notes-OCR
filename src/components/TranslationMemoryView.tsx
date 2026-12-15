import React, { useMemo, useRef, useState } from 'react';
import { Plus, Search, Trash2, Upload } from 'lucide-react';
import { api, type ParsedGlossaryRow, type ParsedTmRow } from '../api';
import {
  deleteGlossaryFromFirestore,
  deleteTranslationMemoryFromFirestore,
  upsertGlossaryInFirestore,
  upsertTranslationMemoryInFirestore,
} from '../firestoreStore';
import type { GlossaryTerm, TranslationFieldType, TranslationMemoryEntry } from '../lib/types';

interface TranslationMemoryViewProps {
  uid: string;
  entries: TranslationMemoryEntry[];
  terms: GlossaryTerm[];
  onDataRefreshed: () => Promise<void>;
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

const FIELD_TYPE_LABELS: Record<TranslationFieldType, string> = {
  lesson_content: 'Nội dung bài dạy',
  class_comment: 'Nhận xét chung lớp',
  student_comment: 'Nhận xét học sinh',
};

export function TranslationMemoryView({
  uid,
  entries,
  terms,
  onDataRefreshed,
  onNotify,
}: TranslationMemoryViewProps) {
  const [subTab, setSubTab] = useState<'memory' | 'glossary'>('memory');

  const [search, setSearch] = useState('');
  const [fieldFilter, setFieldFilter] = useState('');
  const [originFilter, setOriginFilter] = useState('');
  const [newEn, setNewEn] = useState('');
  const [newVi, setNewVi] = useState('');
  const [newFieldType, setNewFieldType] = useState<TranslationFieldType>('student_comment');

  const [termEn, setTermEn] = useState('');
  const [termVi, setTermVi] = useState('');
  const [termNotes, setTermNotes] = useState('');

  const tmFileRef = useRef<HTMLInputElement | null>(null);
  const glossaryFileRef = useRef<HTMLInputElement | null>(null);

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((e) => {
      if (fieldFilter && e.field_type !== fieldFilter) return false;
      if (originFilter && e.source_origin !== originFilter) return false;
      if (!q) return true;
      return (
        e.source_en.toLowerCase().includes(q) ||
        e.target_vi.toLowerCase().includes(q)
      );
    });
  }, [entries, search, fieldFilter, originFilter]);

  const handleAddMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEn.trim() || !newVi.trim()) {
      onNotify('Vui lòng nhập đầy đủ câu tiếng Anh và bản dịch tiếng Việt.', 'error');
      return;
    }
    try {
      await upsertTranslationMemoryInFirestore(uid, [
        {
          source_en: newEn.trim(),
          target_vi: newVi.trim(),
          field_type: newFieldType,
          source_origin: 'manual',
        },
      ]);
      await onDataRefreshed();
      setNewEn('');
      setNewVi('');
      onNotify('Đã thêm cặp dịch vào bộ nhớ dịch trên Cloud Firestore.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể thêm cặp dịch.', 'error');
    }
  };

  const handleImportMemory = async (file: File) => {
    try {
      const { items } = await api.parseSheet<ParsedTmRow>(file, 'translation_memory');
      const saved = await upsertTranslationMemoryInFirestore(uid, items);
      await onDataRefreshed();
      onNotify(`Đã nhập ${saved} cặp dịch vào bộ nhớ dịch.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể nhập tệp bộ nhớ dịch.', 'error');
    } finally {
      if (tmFileRef.current) tmFileRef.current.value = '';
    }
  };

  const handleDeleteMemory = async (id: string) => {
    try {
      await deleteTranslationMemoryFromFirestore(id);
      await onDataRefreshed();
      onNotify('Đã xóa mục khỏi bộ nhớ dịch.', 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa mục.', 'error');
    }
  };

  const handleAddGlossary = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!termEn.trim() || !termVi.trim()) {
      onNotify('Vui lòng nhập thuật ngữ tiếng Anh và cách dịch cố định.', 'error');
      return;
    }
    try {
      await upsertGlossaryInFirestore(uid, [
        { term_en: termEn.trim(), translation_vi: termVi.trim(), notes: termNotes.trim() },
      ]);
      await onDataRefreshed();
      setTermEn('');
      setTermVi('');
      setTermNotes('');
      onNotify('Đã lưu thuật ngữ cố định.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể lưu thuật ngữ.', 'error');
    }
  };

  const handleImportGlossary = async (file: File) => {
    try {
      const { items } = await api.parseSheet<ParsedGlossaryRow>(file, 'glossary');
      const saved = await upsertGlossaryInFirestore(uid, items);
      await onDataRefreshed();
      onNotify(`Đã nhập ${saved} thuật ngữ cố định.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể nhập bảng thuật ngữ.', 'error');
    } finally {
      if (glossaryFileRef.current) glossaryFileRef.current.value = '';
    }
  };

  const handleDeleteGlossary = async (term: GlossaryTerm) => {
    try {
      await deleteGlossaryFromFirestore(term.id);
      await onDataRefreshed();
      onNotify(`Đã xóa thuật ngữ "${term.term_en}".`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa thuật ngữ.', 'error');
    }
  };

  return (
    <div className="space-y-6 max-w-6xl">
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Bộ nhớ dịch & Bảng thuật ngữ cố định
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Khi dịch báo giảng mới, hệ thống tự động chọn 5–8 cặp câu giống nhất cùng loại trường (xếp hạng BM25) kết hợp bản dịch từ Mẫu chữ viết tay chuẩn và toàn bộ bảng thuật ngữ cố định.
          </p>
        </div>

        <div className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-md shrink-0">
          <button
            type="button"
            onClick={() => setSubTab('memory')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              subTab === 'memory'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Bộ nhớ dịch ({entries.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('glossary')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              subTab === 'glossary'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Thuật ngữ cố định ({terms.length})
          </button>
        </div>
      </div>

      {subTab === 'memory' ? (
        <div className="space-y-4">
          <form
            onSubmit={handleAddMemory}
            className="bg-white border border-slate-200 rounded-lg p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-700">
                Thêm câu mẫu vào bộ nhớ dịch
              </h3>
              <div>
                <input
                  ref={tmFileRef}
                  type="file"
                  accept=".csv,.xlsx"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleImportMemory(f);
                  }}
                />
                <button
                  type="button"
                  onClick={() => tmFileRef.current?.click()}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-md hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Nhập CSV / Excel (Tiếng Anh | Tiếng Việt)
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-4">
                <label htmlFor="tm-en" className="block text-xs font-medium text-slate-600 mb-1">
                  Câu tiếng Anh
                </label>
                <input
                  id="tm-en"
                  type="text"
                  value={newEn}
                  onChange={(e) => setNewEn(e.target.value)}
                  placeholder="VD: Good participation in speaking games."
                  className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div className="md:col-span-4">
                <label htmlFor="tm-vi" className="block text-xs font-medium text-slate-600 mb-1">
                  Bản dịch tiếng Việt chuẩn
                </label>
                <input
                  id="tm-vi"
                  type="text"
                  value={newVi}
                  onChange={(e) => setNewVi(e.target.value)}
                  placeholder="VD: Con tham gia tích cực vào các trò chơi luyện nói."
                  className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div className="md:col-span-2">
                <label htmlFor="tm-type" className="block text-xs font-medium text-slate-600 mb-1">
                  Loại trường
                </label>
                <select
                  id="tm-type"
                  value={newFieldType}
                  onChange={(e) => setNewFieldType(e.target.value as TranslationFieldType)}
                  className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  <option value="student_comment">Nhận xét học sinh</option>
                  <option value="class_comment">Nhận xét chung lớp</option>
                  <option value="lesson_content">Nội dung bài dạy</option>
                </select>
              </div>
              <div className="md:col-span-2">
                <button
                  type="submit"
                  className="w-full px-3 py-1.5 text-sm font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  Lưu cặp dịch
                </button>
              </div>
            </div>
          </form>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm kiếm trong bộ nhớ dịch..."
                aria-label="Tìm kiếm trong bộ nhớ dịch"
                className="w-full pl-8 pr-3 py-1.5 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <select
              aria-label="Lọc theo loại trường"
              value={fieldFilter}
              onChange={(e) => setFieldFilter(e.target.value)}
              className="px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-md text-slate-700"
            >
              <option value="">Tất cả loại trường</option>
              <option value="lesson_content">Nội dung bài dạy</option>
              <option value="class_comment">Nhận xét chung lớp</option>
              <option value="student_comment">Nhận xét học sinh</option>
            </select>

            <select
              aria-label="Lọc theo nguồn"
              value={originFilter}
              onChange={(e) => setOriginFilter(e.target.value)}
              className="px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-md text-slate-700"
            >
              <option value="">Tất cả nguồn</option>
              <option value="approved">Đã duyệt từ báo giảng</option>
              <option value="manual">Nhập tay</option>
            </select>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            {filteredEntries.length === 0 ? (
              <p className="p-8 text-center text-sm text-slate-500">
                Chưa có dữ liệu bộ nhớ dịch phù hợp.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="py-2.5 px-4">Tiếng Anh</th>
                      <th className="py-2.5 px-4">Tiếng Việt</th>
                      <th className="py-2.5 px-4 whitespace-nowrap">Loại · Nguồn</th>
                      <th className="py-2.5 px-4 text-right w-16">Xóa</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {filteredEntries.map((entry) => (
                      <tr key={entry.id} className="hover:bg-slate-50/70 align-top">
                        <td className="py-3 px-4 text-slate-700 max-w-sm">{entry.source_en}</td>
                        <td className="py-3 px-4 text-slate-900 font-medium max-w-sm">
                          {entry.target_vi}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                          <span>{FIELD_TYPE_LABELS[entry.field_type]}</span>
                          <span className="mx-1.5 text-slate-400">·</span>
                          <span
                            className={
                              entry.source_origin === 'approved'
                                ? 'text-emerald-700 font-medium'
                                : 'text-slate-600'
                            }
                          >
                            {entry.source_origin === 'approved' ? 'Đã duyệt' : 'Nhập tay'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => void handleDeleteMemory(entry.id)}
                            aria-label={`Xóa cặp dịch ${entry.id}`}
                            className="p-1.5 text-slate-400 hover:text-red-600 rounded transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <form
            onSubmit={handleAddGlossary}
            className="bg-white border border-slate-200 rounded-lg p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-700">
                Thêm thuật ngữ dịch cố định
              </h3>
              <div>
                <input
                  ref={glossaryFileRef}
                  type="file"
                  accept=".csv,.xlsx"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleImportGlossary(f);
                  }}
                />
                <button
                  type="button"
                  onClick={() => glossaryFileRef.current?.click()}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-md hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Nhập CSV / Excel thuật ngữ
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-3">
                <label htmlFor="gl-en" className="block text-xs font-medium text-slate-600 mb-1">
                  Từ tiếng Anh
                </label>
                <input
                  id="gl-en"
                  type="text"
                  value={termEn}
                  onChange={(e) => setTermEn(e.target.value)}
                  placeholder="VD: phonics"
                  className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div className="md:col-span-4">
                <label htmlFor="gl-vi" className="block text-xs font-medium text-slate-600 mb-1">
                  Cách dịch cố định
                </label>
                <input
                  id="gl-vi"
                  type="text"
                  value={termVi}
                  onChange={(e) => setTermVi(e.target.value)}
                  placeholder="VD: ngữ âm"
                  className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div className="md:col-span-3">
                <label htmlFor="gl-notes" className="block text-xs font-medium text-slate-600 mb-1">
                  Ghi chú (tùy chọn)
                </label>
                <input
                  id="gl-notes"
                  type="text"
                  value={termNotes}
                  onChange={(e) => setTermNotes(e.target.value)}
                  placeholder="Ngữ cảnh sử dụng"
                  className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div className="md:col-span-2">
                <button
                  type="submit"
                  className="w-full px-3 py-1.5 text-sm font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  Lưu thuật ngữ
                </button>
              </div>
            </div>
          </form>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            {terms.length === 0 ? (
              <p className="p-8 text-center text-sm text-slate-500">
                Chưa có thuật ngữ nào trong bảng.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="py-2.5 px-4">Từ / Cụm từ tiếng Anh</th>
                      <th className="py-2.5 px-4">Cách dịch cố định</th>
                      <th className="py-2.5 px-4">Ghi chú</th>
                      <th className="py-2.5 px-4 text-right w-16">Xóa</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {terms.map((t) => (
                      <tr key={t.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 font-mono text-slate-900">{t.term_en}</td>
                        <td className="py-2.5 px-4 font-medium text-blue-800">{t.translation_vi}</td>
                        <td className="py-2.5 px-4 text-slate-600">{t.notes || '—'}</td>
                        <td className="py-2.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => void handleDeleteGlossary(t)}
                            aria-label={`Xóa thuật ngữ ${t.term_en}`}
                            className="p-1.5 text-slate-400 hover:text-red-600 rounded transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
