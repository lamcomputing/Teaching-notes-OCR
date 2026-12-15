import React, { useMemo, useState } from 'react';
import { Download, FileSpreadsheet, FileText } from 'lucide-react';
import { api } from '../api';
import type { Report } from '../lib/types';

interface ExportViewProps {
  reports: Report[];
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

export function ExportView({ reports, onNotify }: ExportViewProps) {
  const [scope, setScope] = useState<'approved' | 'all'>('approved');
  const [downloading, setDownloading] = useState<string | null>(null);

  const completedReports = useMemo(
    () => reports.filter((r) => r.status === 'approved' || r.status === 'needs_review'),
    [reports]
  );

  const selectedReports = useMemo(
    () =>
      scope === 'approved'
        ? completedReports.filter((r) => r.status === 'approved')
        : completedReports,
    [completedReports, scope]
  );

  const studentCommentCount = useMemo(
    () => selectedReports.reduce((acc, r) => acc + r.student_comments.length, 0),
    [selectedReports]
  );

  const handleExport = async (type: 'excel' | 'reports' | 'students') => {
    if (selectedReports.length === 0) return;
    setDownloading(type);
    try {
      if (type === 'excel') {
        await api.exportExcel(selectedReports, scope);
      } else {
        await api.exportCsv(selectedReports, type, scope);
      }
      onNotify('Đã tải xuống tệp xuất dữ liệu.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xuất tệp.', 'error');
    } finally {
      setDownloading(null);
    }
  };

  return (
    <div className="space-y-6 max-w-6xl">
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Xuất dữ liệu báo giảng sang Excel / CSV
            </h2>
            <p className="text-sm text-slate-600 mt-1">
              Mỗi trường có dịch được tách thành hai cột song song (Nguyên văn tiếng Anh & Bản dịch tiếng Việt). Tệp CSV mã hóa UTF-8 có BOM để Excel hiển thị đúng dấu tiếng Việt.
            </p>
          </div>

          <div className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-md shrink-0">
            <button
              type="button"
              onClick={() => setScope('approved')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                scope === 'approved'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Chỉ báo giảng đã duyệt ({completedReports.filter((r) => r.status === 'approved').length})
            </button>
            <button
              type="button"
              onClick={() => setScope('all')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                scope === 'all'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Tất cả báo giảng ({completedReports.length})
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-sm text-slate-700 pt-2 border-t border-slate-100">
          <span>
            Phạm vi xuất:{' '}
            <strong className="font-mono tabular-nums">{selectedReports.length}</strong> báo giảng
          </span>
          <span className="text-slate-300" aria-hidden="true">
            ·
          </span>
          <span>
            Tổng dòng nhận xét học sinh:{' '}
            <strong className="font-mono tabular-nums">{studentCommentCount}</strong> dòng
          </span>
          {scope === 'all' && (
            <>
              <span className="text-slate-300" aria-hidden="true">
                ·
              </span>
              <span className="text-slate-500 text-xs">
                Có thêm cột &ldquo;Trạng thái&rdquo; để phân biệt đã duyệt / chờ duyệt
              </span>
            </>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-1">
          <div className="border border-slate-200 rounded-lg p-4 flex flex-col justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-slate-900 font-semibold text-sm">
                <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
                Excel tổng hợp (.xlsx)
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Gồm 2 sheet: <strong>Báo giảng</strong> (mỗi dòng 1 báo giảng) và{' '}
                <strong>Nhận xét học sinh</strong> (có mã báo giảng, lớp, họ tên có dấu).
              </p>
            </div>
            <button
              type="button"
              disabled={selectedReports.length === 0 || downloading !== null}
              onClick={() => void handleExport('excel')}
              className="px-4 py-2 text-xs font-medium rounded-md bg-blue-700 text-white hover:bg-blue-800 disabled:bg-slate-100 disabled:text-slate-400 inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              {downloading === 'excel' ? 'Đang tạo tệp...' : 'Tải tệp Excel (.xlsx)'}
            </button>
          </div>

          <div className="border border-slate-200 rounded-lg p-4 flex flex-col justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-slate-900 font-semibold text-sm">
                <FileText className="w-4 h-4 text-slate-700" />
                CSV Báo giảng
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Mỗi dòng một báo giảng, đầy đủ nguyên văn và bản dịch tiếng Việt. Mã hóa UTF-8 BOM.
              </p>
            </div>
            <button
              type="button"
              disabled={selectedReports.length === 0 || downloading !== null}
              onClick={() => void handleExport('reports')}
              className="px-4 py-2 text-xs font-medium rounded-md border bg-white border-slate-300 text-slate-800 hover:bg-slate-50 disabled:bg-slate-50 disabled:border-slate-200 disabled:text-slate-400 inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              {downloading === 'reports' ? 'Đang tạo tệp...' : 'Tải CSV Báo giảng'}
            </button>
          </div>

          <div className="border border-slate-200 rounded-lg p-4 flex flex-col justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-slate-900 font-semibold text-sm">
                <FileText className="w-4 h-4 text-slate-700" />
                CSV Nhận xét học sinh
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Mỗi dòng một nhận xét học sinh kèm mã báo giảng, lớp, họ tên có dấu và bản dịch. Mã hóa UTF-8 BOM.
              </p>
            </div>
            <button
              type="button"
              disabled={selectedReports.length === 0 || downloading !== null}
              onClick={() => void handleExport('students')}
              className="px-4 py-2 text-xs font-medium rounded-md border bg-white border-slate-300 text-slate-800 hover:bg-slate-50 disabled:bg-slate-50 disabled:border-slate-200 disabled:text-slate-400 inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              {downloading === 'students' ? 'Đang tạo tệp...' : 'Tải CSV Nhận xét học sinh'}
            </button>
          </div>
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">
            Xem trước dữ liệu sẽ xuất ({selectedReports.length} báo giảng)
          </h3>
        </div>

        {selectedReports.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            {scope === 'approved'
              ? 'Chưa có báo giảng nào ở trạng thái "Đã duyệt". Bạn có thể duyệt báo giảng trước hoặc chuyển sang chế độ "Tất cả báo giảng".'
              : 'Chưa có báo giảng hoàn tất nào để xuất.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-4">Mã</th>
                  <th className="py-2.5 px-4">Ngày</th>
                  <th className="py-2.5 px-4">Lớp · Tiết</th>
                  <th className="py-2.5 px-4">Tên bài / Unit</th>
                  <th className="py-2.5 px-4 text-right">Số nhận xét HS</th>
                  {scope === 'all' && <th className="py-2.5 px-4">Trạng thái</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {selectedReports.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-mono text-xs font-medium text-slate-700">
                      {r.code}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-xs text-slate-700">
                      {r.date_value || '—'}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-800 whitespace-nowrap">
                      <span className="font-semibold">{r.class_name || '—'}</span>
                      <span className="mx-1.5 text-slate-400">·</span>
                      <span className="font-mono tabular-nums">Tiết {r.period_value || '—'}</span>
                    </td>
                    <td className="py-2.5 px-4 text-slate-900">{r.unit_value || '—'}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs text-slate-700">
                      {r.student_comments.length}
                    </td>
                    {scope === 'all' && (
                      <td className="py-2.5 px-4 text-xs whitespace-nowrap">
                        <span
                          className={
                            r.status === 'approved'
                              ? 'text-emerald-700 font-medium'
                              : 'text-amber-700 font-medium'
                          }
                        >
                          {r.status === 'approved' ? 'Đã duyệt' : 'Chờ duyệt'}
                        </span>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
