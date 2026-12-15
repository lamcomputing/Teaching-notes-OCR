import React, { useMemo, useRef, useState } from 'react';
import { Download, Plus, Search, Sparkles, Trash2, Upload } from 'lucide-react';
import { api, type ParsedRosterRow } from '../api';
import {
  deleteAliasFromFirestore,
  deleteStudentFromFirestore,
  loadStarterRosterAndGlossary,
  upsertStudentsInFirestore,
} from '../firestoreStore';
import type { Student, StudentAlias } from '../lib/types';

interface RosterViewProps {
  uid: string;
  classes: string[];
  students: Student[];
  aliases: StudentAlias[];
  onDataRefreshed: () => Promise<void>;
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

export function RosterView({
  uid,
  classes,
  students,
  aliases,
  onDataRefreshed,
  onNotify,
}: RosterViewProps) {
  const [subTab, setSubTab] = useState<'students' | 'aliases'>('students');
  const [selectedClass, setSelectedClass] = useState<string>('');
  const [search, setSearch] = useState('');

  const [newClass, setNewClass] = useState('');
  const [newFullName, setNewFullName] = useState('');
  const [newOtherName, setNewOtherName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [loadingStarter, setLoadingStarter] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const filteredStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return students.filter((s) => {
      if (selectedClass && s.class_name !== selectedClass) return false;
      if (!q) return true;
      return (
        s.full_name.toLowerCase().includes(q) ||
        s.normalized_name.includes(q) ||
        (s.other_name ?? '').toLowerCase().includes(q) ||
        s.class_name.toLowerCase().includes(q)
      );
    });
  }, [students, selectedClass, search]);

  const filteredAliases = useMemo(() => {
    const q = search.trim().toLowerCase();
    return aliases.filter((a) => {
      if (selectedClass && a.class_name !== selectedClass) return false;
      if (!q) return true;
      return (
        a.handwritten_name.toLowerCase().includes(q) ||
        (a.student_full_name ?? '').toLowerCase().includes(q) ||
        a.class_name.toLowerCase().includes(q)
      );
    });
  }, [aliases, selectedClass, search]);

  const handleAddStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newClass.trim() || !newFullName.trim()) {
      onNotify('Vui lòng nhập đầy đủ tên lớp và họ tên tiếng Việt có dấu.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const res = await upsertStudentsInFirestore(uid, [
        {
          class_name: newClass.trim(),
          full_name: newFullName.trim(),
          other_name: newOtherName.trim() || null,
        },
      ]);
      await onDataRefreshed();
      setNewFullName('');
      setNewOtherName('');
      onNotify(
        res.updated > 0
          ? 'Đã cập nhật thông tin học sinh trên đám mây (không tạo bản trùng).'
          : 'Đã thêm học sinh vào danh sách lớp.',
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể thêm học sinh.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleImportFile = async (file: File) => {
    try {
      const { items } = await api.parseSheet<ParsedRosterRow>(file, 'roster');
      const stats = await upsertStudentsInFirestore(uid, items);
      await onDataRefreshed();
      onNotify(
        `Đã nhập danh sách lớp lên Firestore: thêm mới ${stats.inserted}, cập nhật ${stats.updated} học sinh.`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể nhập tệp danh sách lớp.', 'error');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDownloadTemplate = async () => {
    try {
      await api.downloadRosterTemplate();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể tải tệp mẫu CSV.', 'error');
    }
  };

  const handleLoadStarter = async () => {
    setLoadingStarter(true);
    try {
      await loadStarterRosterAndGlossary(uid);
      await onDataRefreshed();
      onNotify('Đã nạp danh sách lớp mẫu (3A, 4B) và bảng thuật ngữ mẫu.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể nạp dữ liệu mẫu.', 'error');
    } finally {
      setLoadingStarter(false);
    }
  };

  const handleDeleteStudent = async (student: Student) => {
    try {
      await deleteStudentFromFirestore(student.id);
      await onDataRefreshed();
      onNotify(`Đã xóa học sinh ${student.full_name} khỏi lớp ${student.class_name}.`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa học sinh.', 'error');
    }
  };

  const handleDeleteAlias = async (alias: StudentAlias) => {
    try {
      await deleteAliasFromFirestore(alias.id);
      await onDataRefreshed();
      onNotify(`Đã xóa bí danh "${alias.handwritten_name}".`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa bí danh.', 'error');
    }
  };

  return (
    <div className="space-y-6 max-w-6xl">
      {/* Top Action Strip */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Danh sách lớp & Bí danh tên học sinh
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Tải lên CSV hoặc Excel (3 cột: Lớp · Họ tên tiếng Việt có dấu · Tên gọi khác). Lưu bền vững trên Cloud Firestore; tải lại cùng lớp sẽ tự cập nhật, không tạo bản trùng.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {students.length === 0 && (
            <button
              type="button"
              disabled={loadingStarter}
              onClick={() => void handleLoadStarter()}
              className="px-3.5 py-2 text-xs font-medium bg-white border border-blue-200 text-blue-700 rounded-md hover:bg-blue-50 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {loadingStarter ? 'Đang nạp...' : 'Nạp lớp mẫu (3A, 4B)'}
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleDownloadTemplate()}
            className="px-3.5 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-md hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            Tải mẫu CSV
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.xlsx"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleImportFile(f);
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-4 py-2 text-xs font-medium bg-blue-700 text-white rounded-md hover:bg-blue-800 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <Upload className="w-3.5 h-3.5" />
            Nhập CSV / Excel
          </button>
        </div>
      </div>

      {/* Sub-tabs & Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-md">
          <button
            type="button"
            onClick={() => setSubTab('students')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              subTab === 'students'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Học sinh ({students.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('aliases')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              subTab === 'aliases'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Bí danh đã học ({aliases.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="roster-class-filter">
            Lọc theo lớp
          </label>
          <select
            id="roster-class-filter"
            value={selectedClass}
            onChange={(e) => setSelectedClass(e.target.value)}
            className="px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-md text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            <option value="">Tất cả lớp ({classes.length})</option>
            {classes.map((c) => (
              <option key={c} value={c}>
                Lớp {c}
              </option>
            ))}
          </select>

          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm tên học sinh..."
              aria-label="Tìm tên học sinh"
              className="pl-8 pr-3 py-1.5 text-sm bg-white border border-slate-300 rounded-md text-slate-900 w-56 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
        </div>
      </div>

      {subTab === 'students' ? (
        <div className="space-y-4">
          <form
            onSubmit={handleAddStudent}
            className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
          >
            <div className="sm:col-span-2">
              <label htmlFor="add-student-class" className="block text-xs font-medium text-slate-600 mb-1">
                Lớp
              </label>
              <input
                id="add-student-class"
                type="text"
                list="existing-classes-list"
                value={newClass}
                onChange={(e) => setNewClass(e.target.value)}
                placeholder="VD: 3A"
                className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <datalist id="existing-classes-list">
                {classes.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>
            <div className="sm:col-span-5">
              <label htmlFor="add-student-name" className="block text-xs font-medium text-slate-600 mb-1">
                Họ tên tiếng Việt có dấu
              </label>
              <input
                id="add-student-name"
                type="text"
                value={newFullName}
                onChange={(e) => setNewFullName(e.target.value)}
                placeholder="VD: Nguyễn Minh Khôi"
                className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div className="sm:col-span-3">
              <label htmlFor="add-student-other" className="block text-xs font-medium text-slate-600 mb-1">
                Tên gọi khác (tùy chọn)
              </label>
              <input
                id="add-student-other"
                type="text"
                value={newOtherName}
                onChange={(e) => setNewOtherName(e.target.value)}
                placeholder="VD: Kevin"
                className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div className="sm:col-span-2">
              <button
                type="submit"
                disabled={submitting}
                className="w-full px-3 py-1.5 text-sm font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-50 inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                Thêm / Cập nhật
              </button>
            </div>
          </form>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            {filteredStudents.length === 0 ? (
              <p className="p-8 text-center text-sm text-slate-500">
                Chưa có học sinh nào. Bạn có thể nhập file CSV/Excel hoặc bấm &ldquo;Nạp lớp mẫu (3A, 4B)&rdquo; để thử nghiệm.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="py-2.5 px-4 w-24">Lớp</th>
                      <th className="py-2.5 px-4">Họ tên tiếng Việt</th>
                      <th className="py-2.5 px-4">Tên gọi khác</th>
                      <th className="py-2.5 px-4 text-right w-20">Xóa</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {filteredStudents.map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 font-mono text-xs font-semibold text-slate-700">
                          {s.class_name}
                        </td>
                        <td className="py-2.5 px-4 font-medium text-slate-900">{s.full_name}</td>
                        <td className="py-2.5 px-4 text-slate-600">{s.other_name || '—'}</td>
                        <td className="py-2.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => void handleDeleteStudent(s)}
                            aria-label={`Xóa học sinh ${s.full_name}`}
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
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          {filteredAliases.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              Chưa có bí danh nào được lưu. Khi người duyệt chọn học sinh cho một tên viết tay chưa rõ, hệ thống sẽ tự động ghi nhớ tại đây để lần sau tự khớp.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-2.5 px-4 w-24">Lớp</th>
                    <th className="py-2.5 px-4">Cách viết trong báo giảng</th>
                    <th className="py-2.5 px-4">Học sinh tương ứng</th>
                    <th className="py-2.5 px-4 text-right w-20">Xóa</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredAliases.map((a) => (
                    <tr key={a.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-mono text-xs font-semibold text-slate-700">
                        {a.class_name}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-800">{a.handwritten_name}</td>
                      <td className="py-2.5 px-4 font-medium text-slate-900">
                        {a.student_full_name}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => void handleDeleteAlias(a)}
                          aria-label={`Xóa bí danh ${a.handwritten_name}`}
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
      )}
    </div>
  );
}
