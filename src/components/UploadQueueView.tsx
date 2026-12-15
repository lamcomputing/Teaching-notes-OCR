import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  FlaskConical,
  Sparkles,
  Trash2,
  UploadCloud,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import {
  createQueuedReportInFirestore,
  deleteReportFromFirestore,
  saveOcrResultToFirestore,
  saveUserSettings,
  updateReportProgressInFirestore,
} from '../firestoreStore';
import { countUnresolvedFlags } from '../lib/pipelineLogic';
import type {
  AppSettings,
  CalibrationSample,
  GlossaryTerm,
  Report,
  Student,
  StudentAlias,
  TranslationMemoryEntry,
} from '../lib/types';

interface UploadQueueViewProps {
  uid: string;
  reports: Report[];
  classes: string[];
  students: Student[];
  aliases: StudentAlias[];
  glossary: GlossaryTerm[];
  translationMemory: TranslationMemoryEntry[];
  calibrationSamples: CalibrationSample[];
  settings: AppSettings | null;
  onReportsChanged: () => Promise<void>;
  onSettingsChanged: (settings: AppSettings) => void;
  onOpenReview: (reportId: string) => void;
  onNavigateCalibration: () => void;
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

const SAMPLE_REPORT_ASSETS = [
  {
    url: '/src/assets/images/sample_report_3a_1797261146678.jpg',
    filename: 'bao-giang-lop-3A-mau-that.jpg',
  },
  {
    url: '/src/assets/images/sample_report_4b_1797261148694.jpg',
    filename: 'bao-giang-lop-4B-mau-that.jpg',
  },
];

export function UploadQueueView({
  uid,
  reports,
  classes,
  students,
  aliases,
  glossary,
  translationMemory,
  calibrationSamples,
  settings,
  onReportsChanged,
  onSettingsChanged,
  onOpenReview,
  onNavigateCalibration,
  onNotify,
}: UploadQueueViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [defaultClass, setDefaultClass] = useState(settings?.default_class ?? '');
  const [dragActive, setDragActive] = useState(false);
  const [runningBatch, setRunningBatch] = useState(false);

  const activeCalibrationCount = calibrationSamples.filter((s) => s.active).length;

  const updateSettingFlag = async (
    patch: Partial<Pick<AppSettings, 'double_pass_enabled' | 'use_calibration_samples' | 'default_class'>>
  ) => {
    if (!settings) return;
    const next: AppSettings = { ...settings, ...patch };
    onSettingsChanged(next);
    try {
      await saveUserSettings(uid, {
        double_pass_enabled: next.double_pass_enabled,
        use_calibration_samples: next.use_calibration_samples,
        default_class: next.default_class,
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể lưu cấu hình.', 'error');
    }
  };

  /**
   * Bounded concurrency runner (max 3 images in parallel) calling stateless POST /api/ocr/process
   * and persisting every live stage + final output directly in Cloud Firestore.
   */
  const runBatchFiles = async (files: Array<{ blob: Blob; filename: string }>) => {
    if (files.length === 0) return;
    setRunningBatch(true);

    try {
      // 1. Create queued records in Firestore first so progress appears immediately
      const jobs: Array<{ reportId: string; blob: Blob; filename: string }> = [];
      for (const item of files) {
        const queued = await createQueuedReportInFirestore(uid, item.filename, defaultClass);
        jobs.push({ reportId: queued.id, blob: item.blob, filename: item.filename });
      }
      await onReportsChanged();
      onNotify(
        `Đã thêm ${jobs.length} ảnh vào hàng đợi OCR (tối đa 3 ảnh chạy song song).`,
        'info'
      );

      const doublePass = Boolean(settings?.double_pass_enabled);
      const useCalibration = settings?.use_calibration_samples !== false;

      // 2. Process with concurrency limit = 3
      const concurrency = Math.min(settings?.max_concurrency || 3, 3);
      let cursor = 0;

      const worker = async () => {
        while (cursor < jobs.length) {
          const job = jobs[cursor++];
          try {
            const stageLabel = doublePass
              ? 'Đang đọc 2 lần song song (3072px) & dịch...'
              : useCalibration && activeCalibrationCount > 0
                ? 'Đang OCR 1 lượt kèm mẫu chữ chuẩn & dịch...'
                : 'Đang OCR độ nét cao (3072px) & dịch...';

            await updateReportProgressInFirestore(job.reportId, 'processing', stageLabel, 38);
            await onReportsChanged();

            const { result } = await api.processOcrImage(job.blob, job.filename, {
              students,
              aliases,
              glossary,
              translationMemory,
              calibrationSamples,
              defaultClass: defaultClass || null,
              doublePassEnabled: doublePass,
              useCalibrationSamples: useCalibration,
            });

            await saveOcrResultToFirestore(job.reportId, result);
            await onReportsChanged();
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Lỗi không xác định khi xử lý ảnh.';
            await updateReportProgressInFirestore(job.reportId, 'error', 'Lỗi xử lý', 0, msg);
            await onReportsChanged();
          }
        }
      };

      await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, () => worker()));
      onNotify(`Đã hoàn tất xử lý lô ${jobs.length} ảnh báo giảng.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể khởi chạy hàng đợi OCR.', 'error');
    } finally {
      setRunningBatch(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleFiles = async (fileList: FileList | File[]) => {
    const valid = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
    if (valid.length === 0) {
      onNotify('Vui lòng chọn tệp ảnh hợp lệ (JPG, PNG, WebP).', 'error');
      return;
    }
    await runBatchFiles(valid.map((f) => ({ blob: f, filename: f.name })));
  };

  const handleRunLiveDemoSamples = async () => {
    try {
      const loaded: Array<{ blob: Blob; filename: string }> = [];
      for (const sample of SAMPLE_REPORT_ASSETS) {
        const res = await fetch(sample.url);
        if (!res.ok) throw new Error(`Không tải được ảnh mẫu ${sample.filename}`);
        const blob = await res.blob();
        loaded.push({ blob, filename: sample.filename });
      }
      await runBatchFiles(loaded);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Không thể tải ảnh báo giảng mẫu để chạy OCR thật.',
        'error'
      );
    }
  };

  const handleDelete = async (report: Report) => {
    try {
      await deleteReportFromFirestore(report.id);
      await onReportsChanged();
      onNotify(`Đã xóa báo giảng ${report.code}.`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa báo giảng.', 'error');
    }
  };

  const approvedCount = reports.filter((r) => r.status === 'approved').length;
  const needsReviewCount = reports.filter((r) => r.status === 'needs_review').length;
  const processingCount = reports.filter(
    (r) => r.status === 'queued' || r.status === 'processing'
  ).length;
  const errorCount = reports.filter((r) => r.status === 'error').length;

  return (
    <div className="space-y-6 max-w-6xl">
      {/* Batch Configuration & Dropzone */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <h2 className="text-base font-semibold text-slate-900">
              Tải ảnh báo giảng hàng loạt (OCR nhanh 3072px)
            </h2>
            <p className="text-sm text-slate-600">
              Gộp chép nguyên văn + trích xuất trong 1 lượt Vision tốc độ cao, xếp hạng hàng loạt học sinh mơ hồ trong 1 lần gọi duy nhất và giữ tối đa 3 ảnh chạy song song.
            </p>
          </div>

          <button
            type="button"
            disabled={runningBatch}
            onClick={() => void handleRunLiveDemoSamples()}
            className="px-3.5 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-800 rounded-md hover:bg-slate-50 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <FlaskConical className="w-3.5 h-3.5 text-blue-700" />
            Chạy OCR thật trên 2 ảnh mẫu
          </button>
        </div>

        {/* Speed, Double-Pass, Calibration & Default Class Controls */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 pt-2 border-t border-slate-100 items-end">
          <div className="md:col-span-3">
            <label
              htmlFor="batch-default-class"
              className="block text-xs font-medium text-slate-600 mb-1"
            >
              Lớp mặc định cho lô ảnh
            </label>
            <select
              id="batch-default-class"
              value={defaultClass}
              onChange={(e) => {
                setDefaultClass(e.target.value);
                void updateSettingFlag({ default_class: e.target.value });
              }}
              className="w-full px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="">Không chọn (tự đọc từ ảnh)</option>
              {classes.map((cls) => (
                <option key={cls} value={cls}>
                  Lớp {cls}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-5 space-y-1">
            <span className="block text-xs font-medium text-slate-600">Chế độ đọc chữ viết tay</span>
            <div className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-md w-full sm:w-auto">
              <button
                type="button"
                onClick={() => void updateSettingFlag({ double_pass_enabled: false })}
                className={`flex-1 sm:flex-initial px-3 py-1.5 text-xs font-medium rounded inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                  !settings?.double_pass_enabled
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Zap className="w-3.5 h-3.5 text-blue-700" />
                Nhanh (1 lượt chuẩn)
              </button>
              <button
                type="button"
                onClick={() => void updateSettingFlag({ double_pass_enabled: true })}
                className={`flex-1 sm:flex-initial px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  settings?.double_pass_enabled
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Kiểm tra chéo 2 lần song song
              </button>
            </div>
          </div>

          <div className="md:col-span-4 flex items-center justify-between gap-2 pb-1">
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 select-none cursor-pointer">
              <input
                type="checkbox"
                checked={settings?.use_calibration_samples !== false}
                onChange={(e) =>
                  void updateSettingFlag({ use_calibration_samples: e.target.checked })
                }
                className="w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
              />
              <span>
                Dùng mẫu chữ viết tay chuẩn (<strong>{activeCalibrationCount}</strong> đang bật)
              </span>
            </label>
            <button
              type="button"
              onClick={onNavigateCalibration}
              className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap inline-flex items-center gap-1"
            >
              <Sparkles className="w-3 h-3" />
              Nạp mẫu
            </button>
          </div>
        </div>

        {/* Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            if (e.dataTransfer.files?.length) {
              void handleFiles(e.dataTransfer.files);
            }
          }}
          className={`border-2 border-dashed rounded-lg p-8 text-center transition-colors ${
            dragActive
              ? 'border-blue-600 bg-blue-50/50'
              : 'border-slate-300 bg-slate-50/60 hover:border-slate-400'
          }`}
        >
          <UploadCloud className="w-9 h-9 text-slate-400 mx-auto mb-3" />
          <p className="text-sm font-medium text-slate-800">
            Kéo thả nhiều ảnh báo giảng vào đây, hoặc chọn tệp từ máy tính
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Hỗ trợ JPG, PNG, WebP (tối đa 15 MB/ảnh). Đọc ở độ phân giải tới 3072px và lưu bền vững trên Cloud Firestore.
          </p>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) {
                void handleFiles(e.target.files);
              }
            }}
          />
          <button
            type="button"
            disabled={runningBatch}
            onClick={() => fileInputRef.current?.click()}
            className="mt-4 px-4 py-2 text-sm font-medium bg-blue-700 text-white rounded-md hover:bg-blue-800 disabled:opacity-50 transition-colors"
          >
            {runningBatch ? 'Đang xử lý lô ảnh...' : 'Chọn ảnh từ máy'}
          </button>
        </div>
      </section>

      {/* Queue Table */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">
            Danh sách báo giảng & tiến độ xử lý
          </h3>
          <div className="flex items-center gap-2 text-xs text-slate-600 font-mono tabular-nums">
            <span>Tổng: {reports.length}</span>
            <span aria-hidden="true">·</span>
            <span>Chờ duyệt: {needsReviewCount}</span>
            <span aria-hidden="true">·</span>
            <span className="text-emerald-700">Đã duyệt: {approvedCount}</span>
            {processingCount > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-blue-700">Đang xử lý: {processingCount}</span>
              </>
            )}
            {errorCount > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-red-700">Lỗi: {errorCount}</span>
              </>
            )}
          </div>
        </div>

        {reports.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 space-y-2">
            <p>Chưa có báo giảng nào trong tài khoản của bạn.</p>
            <p className="text-xs text-slate-400">
              Tải ảnh viết tay thật lên ở trên hoặc bấm &ldquo;Chạy OCR thật trên 2 ảnh mẫu&rdquo; để kiểm chứng độ chính xác và tốc độ thực tế.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-4">Mã</th>
                  <th className="py-2.5 px-4">Ảnh / Tệp gốc</th>
                  <th className="py-2.5 px-4">Lớp · Ngày</th>
                  <th className="py-2.5 px-4">Tiến độ & Trạng thái</th>
                  <th className="py-2.5 px-4 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {reports.map((report) => {
                  const flagCount = countUnresolvedFlags(report.flags, report.student_comments);
                  return (
                    <tr key={report.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4 font-mono tabular-nums text-xs font-medium text-slate-700 whitespace-nowrap">
                        {report.code}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          {report.image_url ? (
                            <img
                              src={report.image_url}
                              alt={`Ảnh thu nhỏ ${report.original_filename}`}
                              className="w-9 h-11 object-cover rounded border border-slate-200 bg-slate-100 shrink-0"
                            />
                          ) : (
                            <div className="w-9 h-11 rounded border border-slate-200 bg-slate-100 shrink-0" />
                          )}
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-slate-900 truncate max-w-[220px]">
                              {report.original_filename}
                            </p>
                            <p className="text-xs text-slate-500 truncate max-w-[220px]">
                              {report.unit_value || 'Chưa trích xuất bài học'}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-xs text-slate-700">
                        <span className="font-medium">{report.class_name || 'Chưa rõ lớp'}</span>
                        <span className="mx-1.5 text-slate-400">·</span>
                        <span className="font-mono tabular-nums">{report.date_value || '—'}</span>
                      </td>
                      <td className="py-3 px-4">
                        {report.status === 'processing' || report.status === 'queued' ? (
                          <div className="space-y-1 max-w-xs">
                            <div className="flex items-center justify-between text-xs text-blue-700 font-medium">
                              <span className="truncate">{report.progress_stage}</span>
                              <span className="font-mono tabular-nums ml-2">
                                {report.progress_percent}%
                              </span>
                            </div>
                            <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                              <div
                                className="h-full bg-blue-700 transition-all duration-300"
                                style={{ width: `${Math.max(8, report.progress_percent)}%` }}
                              />
                            </div>
                          </div>
                        ) : report.status === 'error' ? (
                          <div className="text-xs text-red-700 max-w-xs">
                            <span className="font-medium inline-flex items-center gap-1">
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                              Lỗi xử lý
                            </span>
                            <p className="text-slate-600 mt-0.5 line-clamp-2">
                              {report.error_message}
                            </p>
                          </div>
                        ) : report.status === 'approved' ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                            <CheckCircle2 className="w-4 h-4" />
                            Đã duyệt
                            {report.processing_ms ? (
                              <span className="text-slate-400 font-mono tabular-nums">
                                · {(report.processing_ms / 1000).toFixed(1)}s
                              </span>
                            ) : null}
                          </span>
                        ) : (
                          <span
                            className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                              flagCount > 0 ? 'text-amber-700' : 'text-slate-700'
                            }`}
                          >
                            {flagCount > 0 && <AlertTriangle className="w-3.5 h-3.5" />}
                            Chờ duyệt ·{' '}
                            {flagCount > 0 ? `${flagCount} cờ cảnh báo` : 'Không có cờ'}
                            {report.processing_ms ? (
                              <span className="text-slate-400 font-mono tabular-nums">
                                · {(report.processing_ms / 1000).toFixed(1)}s
                              </span>
                            ) : null}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenReview(report.id)}
                            className="px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50 border border-blue-200 rounded-md inline-flex items-center gap-1 transition-colors"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Mở duyệt
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(report)}
                            aria-label={`Xóa ${report.code}`}
                            title="Xóa báo giảng"
                            className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
