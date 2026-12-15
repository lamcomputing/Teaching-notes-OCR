import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Lock,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react';
import {
  approveReportInFirestore,
  createCalibrationSampleInFirestore,
  saveReportManualEditsInFirestore,
  unapproveReportInFirestore,
} from '../firestoreStore';
import { countUnresolvedFlags } from '../lib/pipelineLogic';
import type { FieldFlag, Report, Student, StudentComment } from '../lib/types';
import { ImageViewer } from './ImageViewer';

interface ReviewWorkspaceProps {
  uid: string;
  reports: Report[];
  selectedReportId: string | null;
  onSelectReport: (id: string) => void;
  classes: string[];
  students: Student[];
  onReportUpdated: (report: Report) => void;
  onDataRefreshed: () => Promise<void>;
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
  onNavigateUpload: () => void;
}

type FilterMode = 'all' | 'needs_review' | 'flagged' | 'approved';

export function ReviewWorkspace({
  uid,
  reports,
  selectedReportId,
  onSelectReport,
  classes,
  students,
  onReportUpdated,
  onDataRefreshed,
  onNotify,
  onNavigateUpload,
}: ReviewWorkspaceProps) {
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [draft, setDraft] = useState<Report | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [approving, setApproving] = useState(false);
  const [savingCalibration, setSavingCalibration] = useState(false);
  const [confirmApproveOpen, setConfirmApproveOpen] = useState(false);
  const [pendingAliases, setPendingAliases] = useState<Record<number, boolean>>({});

  const reviewableReports = useMemo(() => {
    return reports.filter((r) => {
      if (filterMode === 'needs_review') return r.status === 'needs_review';
      if (filterMode === 'approved') return r.status === 'approved';
      if (filterMode === 'flagged') {
        return countUnresolvedFlags(r.flags, r.student_comments) > 0;
      }
      return true;
    });
  }, [reports, filterMode]);

  const activeReport = useMemo(() => {
    if (selectedReportId != null) {
      const found = reports.find((r) => r.id === selectedReportId);
      if (found) return found;
    }
    return reviewableReports[0] ?? reports[0] ?? null;
  }, [reports, reviewableReports, selectedReportId]);

  useEffect(() => {
    if (activeReport) {
      setDraft(structuredClone(activeReport));
      setDirty(false);
      setPendingAliases({});
    } else {
      setDraft(null);
      setDirty(false);
    }
  }, [activeReport?.id, activeReport?.updated_at]);

  const activeIndexInFiltered = useMemo(() => {
    if (!activeReport) return -1;
    return reviewableReports.findIndex((r) => r.id === activeReport.id);
  }, [reviewableReports, activeReport]);

  const classStudents = useMemo(() => {
    if (!draft?.class_name) return students;
    return students.filter((s) => s.class_name === draft.class_name);
  }, [students, draft?.class_name]);

  if (!activeReport || !draft) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-12 text-center max-w-xl mx-auto mt-10">
        <h2 className="text-lg font-semibold text-slate-900">Chưa có báo giảng nào để duyệt</h2>
        <p className="text-sm text-slate-600 mt-2">
          Tải ảnh chụp báo giảng viết tay tiếng Anh (hoặc chạy thử OCR thật trên 2 ảnh mẫu có sẵn) để hệ thống trích xuất, khớp tên học sinh và dịch sang tiếng Việt.
        </p>
        <button
          type="button"
          onClick={onNavigateUpload}
          className="mt-5 px-4 py-2 text-sm font-medium bg-blue-700 text-white rounded-md hover:bg-blue-800 transition-colors inline-flex items-center gap-2"
        >
          <Upload className="w-4 h-4" />
          Tải ảnh báo giảng
        </button>
      </div>
    );
  }

  const isLockedApproved = draft.status === 'approved';
  const unresolvedTotal = countUnresolvedFlags(draft.flags, draft.student_comments);

  const getFieldFlags = (fieldKey: string): FieldFlag[] =>
    draft.flags.filter((f) => f.field === fieldKey && !f.resolved);

  const resolveFieldFlags = (fieldKey: string) => {
    if (isLockedApproved) return;
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        flags: prev.flags.map((f) => (f.field === fieldKey ? { ...f, resolved: true } : f)),
      };
    });
    setDirty(true);
  };

  const updateField = <K extends keyof Report>(
    key: K,
    value: Report[K],
    clearFlagField?: string
  ) => {
    if (isLockedApproved) return;
    setDraft((prev) => {
      if (!prev) return prev;
      const nextFlags = clearFlagField
        ? prev.flags.map((f) => (f.field === clearFlagField ? { ...f, resolved: true } : f))
        : prev.flags;
      return { ...prev, [key]: value, flags: nextFlags };
    });
    setDirty(true);
  };

  const updateStudentComment = (
    idx: number,
    updater: (sc: StudentComment) => StudentComment,
    markAlias = false
  ) => {
    if (isLockedApproved) return;
    setDraft((prev) => {
      if (!prev) return prev;
      const next = [...prev.student_comments];
      next[idx] = updater(next[idx]);
      return { ...prev, student_comments: next };
    });
    if (markAlias) {
      setPendingAliases((prev) => ({ ...prev, [idx]: true }));
    }
    setDirty(true);
  };

  const handleSelectStudentForComment = (idx: number, studentIdStr: string) => {
    if (isLockedApproved) return;
    if (!studentIdStr) {
      updateStudentComment(idx, (sc) => ({
        ...sc,
        matched_student_id: null,
        matched_student_name: sc.raw_student_name,
        match_status: 'not_found',
      }));
      return;
    }

    const student = students.find((s) => s.id === studentIdStr);
    if (!student) return;

    updateStudentComment(
      idx,
      (sc) => ({
        ...sc,
        matched_student_id: student.id,
        matched_student_name: student.full_name,
        match_status: 'confirmed',
        flags: sc.flags.map((f) =>
          f.field === 'student_name' ? { ...f, resolved: true } : f
        ),
      }),
      true
    );
  };

  const handleAddStudentComment = () => {
    if (isLockedApproved) return;
    setDraft((prev) => {
      if (!prev) return prev;
      const newComment: StudentComment = {
        id: `sc_manual_${Date.now().toString(36)}`,
        sort_order: prev.student_comments.length,
        raw_student_name: '',
        matched_student_id: null,
        matched_student_name: '',
        match_status: 'confirmed',
        candidates: [],
        comment_en: '',
        comment_vi: '',
        flags: [],
        confidence: 'high',
      };
      return {
        ...prev,
        student_comments: [...prev.student_comments, newComment],
      };
    });
    setDirty(true);
  };

  const handleRemoveStudentComment = (idx: number) => {
    if (isLockedApproved) return;
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        student_comments: prev.student_comments.filter((_, i) => i !== idx),
      };
    });
    setDirty(true);
  };

  const collectAliasesToLearn = () => {
    if (!draft.class_name.trim()) return [];
    const list: Array<{ className: string; rawName: string; studentId: string; fullName: string }> =
      [];
    draft.student_comments.forEach((sc, idx) => {
      if (pendingAliases[idx] && sc.raw_student_name.trim() && sc.matched_student_id) {
        list.push({
          className: draft.class_name,
          rawName: sc.raw_student_name.trim(),
          studentId: sc.matched_student_id,
          fullName: sc.matched_student_name,
        });
      }
    });
    return list;
  };

  const handleSave = async () => {
    if (isLockedApproved) return;
    setSaving(true);
    try {
      const updated = await saveReportManualEditsInFirestore(
        uid,
        draft,
        collectAliasesToLearn()
      );
      onReportUpdated(updated);
      await onDataRefreshed();
      setDirty(false);
      setPendingAliases({});
      onNotify('Đã lưu thay đổi báo giảng lên Cloud Firestore.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể lưu báo giảng.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const executeApprove = async () => {
    setApproving(true);
    setConfirmApproveOpen(false);
    try {
      const approved = await approveReportInFirestore(uid, draft, collectAliasesToLearn());
      onReportUpdated(approved);
      await onDataRefreshed();
      setDirty(false);
      setPendingAliases({});
      onNotify(
        `Đã duyệt ${approved.code} và tự động học các bản dịch tiếng Việt vào bộ nhớ dịch.`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể duyệt báo giảng.', 'error');
    } finally {
      setApproving(false);
    }
  };

  const handleApproveClick = () => {
    if (unresolvedTotal > 0) {
      setConfirmApproveOpen(true);
    } else {
      void executeApprove();
    }
  };

  const handleUnapprove = async () => {
    setApproving(true);
    try {
      const updated = await unapproveReportInFirestore(draft);
      onReportUpdated(updated);
      onNotify(`Đã mở khóa ${updated.code} về trạng thái Chờ duyệt để chỉnh sửa.`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể bỏ duyệt.', 'error');
    } finally {
      setApproving(false);
    }
  };

  const handleSaveAsCalibrationSample = async () => {
    if (!draft.image_url || !draft.image_url.startsWith('data:image/')) {
      onNotify('Báo giảng này không có ảnh nén để lưu làm mẫu chữ viết tay chuẩn.', 'error');
      return;
    }
    setSavingCalibration(true);
    try {
      await createCalibrationSampleInFirestore(uid, {
        title: `Mẫu ${draft.code} (${draft.class_name || 'Chung'})`,
        class_name: draft.class_name || '',
        image_data_url: draft.image_url.slice(0, 445000),
        expected_date: draft.date_value || draft.date_raw || '',
        expected_unit: draft.unit_value || '',
        expected_lesson_en: draft.lesson_content_en || '',
        expected_lesson_vi: draft.lesson_content_vi || '',
        expected_class_en: draft.class_comment_en || '',
        expected_class_vi: draft.class_comment_vi || '',
        student_examples: draft.student_comments.slice(0, 10).map((sc) => ({
          student_name: sc.raw_student_name || sc.matched_student_name,
          comment_en: sc.comment_en,
          comment_vi: sc.comment_vi,
        })),
        active: true,
      });
      await onDataRefreshed();
      onNotify(
        `Đã lưu ${draft.code} thành Mẫu chữ viết tay chuẩn để hiệu chuẩn các lần OCR sau.`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể lưu thành mẫu chuẩn.', 'error');
    } finally {
      setSavingCalibration(false);
    }
  };

  const handleGoPrev = () => {
    if (activeIndexInFiltered > 0) {
      onSelectReport(reviewableReports[activeIndexInFiltered - 1].id);
    }
  };

  const handleGoNext = () => {
    if (activeIndexInFiltered >= 0 && activeIndexInFiltered < reviewableReports.length - 1) {
      onSelectReport(reviewableReports[activeIndexInFiltered + 1].id);
    }
  };

  const isProcessingOrError =
    draft.status === 'queued' || draft.status === 'processing' || draft.status === 'error';

  return (
    <div className="flex flex-col lg:h-[calc(100vh-4.5rem)] lg:min-h-[620px]">
      {/* Report Switcher & Filter Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 mb-3 border-b border-slate-200 shrink-0">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0 w-full sm:w-auto">
          <div className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-md max-w-full overflow-x-auto">
            {(
              [
                ['all', 'Tất cả'],
                ['needs_review', 'Chờ duyệt'],
                ['flagged', 'Có cờ'],
                ['approved', 'Đã duyệt'],
              ] as Array<[FilterMode, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilterMode(key)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  filterMode === key
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <label className="sr-only" htmlFor="report-switcher-select">
            Chọn báo giảng để duyệt
          </label>
          <select
            id="report-switcher-select"
            value={activeReport.id}
            onChange={(e) => onSelectReport(e.target.value)}
            className="text-sm bg-white border border-slate-200 rounded-md px-3 py-1.5 text-slate-900 font-medium w-full sm:w-auto sm:max-w-[280px] truncate focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            {(reviewableReports.length > 0 ? reviewableReports : reports).map((r) => {
              const fCount = countUnresolvedFlags(r.flags, r.student_comments);
              return (
                <option key={r.id} value={r.id}>
                  {r.code} · {r.class_name || 'Chưa rõ lớp'} · {r.date_value || r.original_filename}
                  {fCount > 0 ? ` (${fCount} cờ)` : r.status === 'approved' ? ' ✓' : ''}
                </option>
              );
            })}
          </select>
        </div>

        <div className="flex items-center gap-3 text-xs text-slate-600 shrink-0">
          <span className="font-mono tabular-nums">{activeReport.code}</span>
          {draft.processing_ms ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-slate-500">
                {(draft.processing_ms / 1000).toFixed(1)}s
              </span>
            </>
          ) : null}
          <span aria-hidden="true">·</span>
          {draft.status === 'approved' ? (
            <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Đã duyệt
            </span>
          ) : draft.status === 'error' ? (
            <span className="inline-flex items-center gap-1 font-medium text-red-700">
              <AlertTriangle className="w-3.5 h-3.5" />
              Lỗi xử lý
            </span>
          ) : (
            <span
              className={`inline-flex items-center gap-1 font-medium ${
                unresolvedTotal > 0 ? 'text-amber-700' : 'text-slate-700'
              }`}
            >
              {unresolvedTotal > 0 && <AlertTriangle className="w-3.5 h-3.5" />}
              {unresolvedTotal > 0
                ? `${unresolvedTotal} cờ cần kiểm tra`
                : 'Không có cờ cảnh báo'}
            </span>
          )}

          <div className="flex items-center gap-1 ml-1">
            <button
              type="button"
              onClick={handleGoPrev}
              disabled={activeIndexInFiltered <= 0}
              aria-label="Báo giảng trước"
              className="p-1.5 rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleGoNext}
              disabled={
                activeIndexInFiltered < 0 || activeIndexInFiltered >= reviewableReports.length - 1
              }
              aria-label="Báo giảng tiếp theo"
              className="p-1.5 rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Main Split-Pane Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 flex-1 min-h-0">
        {/* Left Pane: Original Photo Viewer */}
        <div className="lg:col-span-5 xl:col-span-5 h-[420px] lg:h-full min-h-0">
          <ImageViewer
            imageUrl={draft.image_url}
            filename={draft.original_filename}
            pass1Text={draft.transcription_pass1}
            pass2Text={draft.transcription_pass2}
            diffs={draft.transcription_diffs}
          />
        </div>

        {/* Right Pane: Structured Fields Editor */}
        <div className="lg:col-span-7 xl:col-span-7 flex flex-col min-h-0 bg-white border border-slate-200 rounded-lg overflow-hidden">
          {isProcessingOrError ? (
            <div className="p-8 flex-1 flex flex-col items-center justify-center text-center">
              {draft.status === 'error' ? (
                <>
                  <AlertTriangle className="w-10 h-10 text-red-600 mb-3" />
                  <h3 className="text-base font-semibold text-slate-900">
                    Không thể trích xuất dữ liệu từ ảnh này
                  </h3>
                  <p className="text-sm text-red-700 mt-2 max-w-md">
                    {draft.error_message || 'Ảnh quá mờ hoặc xảy ra lỗi khi gọi API.'}
                  </p>
                  <button
                    type="button"
                    onClick={onNavigateUpload}
                    className="mt-5 px-4 py-2 text-sm font-medium bg-blue-700 text-white rounded-md hover:bg-blue-800 inline-flex items-center gap-2"
                  >
                    <Upload className="w-4 h-4" />
                    Tải lại ảnh mới
                  </button>
                </>
              ) : (
                <>
                  <RefreshCw className="w-8 h-8 text-blue-700 animate-spin mb-3" />
                  <h3 className="text-base font-semibold text-slate-900">
                    {draft.progress_stage || 'Đang xử lý báo giảng...'}
                  </h3>
                  <div className="w-64 h-2 bg-slate-100 rounded-full overflow-hidden mt-4">
                    <div
                      className="h-full bg-blue-700 transition-all duration-300"
                      style={{ width: `${Math.max(8, draft.progress_percent)}%` }}
                    />
                  </div>
                  <p className="text-xs font-mono tabular-nums text-slate-500 mt-2">
                    {draft.progress_percent}%
                  </p>
                </>
              )}
            </div>
          ) : (
            <>
              <div className="flex-1 overflow-y-auto p-5 space-y-5">
                {isLockedApproved && (
                  <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-md bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
                    <span className="inline-flex items-center gap-2 font-medium">
                      <Lock className="w-3.5 h-3.5 shrink-0" />
                      Báo giảng đã duyệt và được khóa bảo vệ. Bấm &ldquo;Bỏ trạng thái đã duyệt&rdquo; ở thanh dưới để mở khóa chỉnh sửa.
                    </span>
                  </div>
                )}

                {/* Metadata Grid: Date, Class, Period, Unit */}
                <section aria-label="Thông tin chung buổi học" className="space-y-4">
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      {/* Ngày */}
                      <div className="min-w-0 space-y-1.5">
                        <label htmlFor="field-date" className="block text-xs font-semibold text-slate-700">
                          Ngày (DD/MM/YYYY)
                        </label>
                        <input
                          id="field-date"
                          type="text"
                          disabled={isLockedApproved}
                          value={draft.date_value}
                          placeholder="DD/MM/YYYY"
                          onChange={(e) => updateField('date_value', e.target.value, 'date')}
                          className={`w-full px-3 py-2 text-sm font-mono tabular-nums rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:bg-slate-50 disabled:text-slate-600 ${
                            getFieldFlags('date').length > 0
                              ? 'bg-amber-50/60 border border-amber-400 text-slate-900'
                              : 'bg-white border border-slate-300'
                          }`}
                        />
                        {draft.date_raw && draft.date_raw !== draft.date_value && (
                          <p className="text-[11px] text-slate-500 font-mono">
                            Gốc trên ảnh: {draft.date_raw}
                          </p>
                        )}
                      </div>

                      {/* Lớp */}
                      <div className="min-w-0 space-y-1.5">
                        <label htmlFor="field-class" className="block text-xs font-semibold text-slate-700">
                          Lớp
                        </label>
                        <select
                          id="field-class"
                          disabled={isLockedApproved}
                          value={draft.class_name}
                          onChange={(e) => updateField('class_name', e.target.value, 'class_name')}
                          className={`w-full px-3 py-2 text-sm rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:bg-slate-50 disabled:text-slate-600 ${
                            getFieldFlags('class_name').length > 0
                              ? 'bg-amber-50/60 border border-amber-400 text-slate-900'
                              : 'bg-white border border-slate-300'
                          }`}
                        >
                          <option value="">-- Chọn lớp --</option>
                          {classes.map((cls) => (
                            <option key={cls} value={cls}>
                              {cls}
                            </option>
                          ))}
                          {draft.class_name && !classes.includes(draft.class_name) && (
                            <option value={draft.class_name}>
                              {draft.class_name} (chưa có trong danh sách)
                            </option>
                          )}
                        </select>
                      </div>

                      {/* Tiết */}
                      <div className="min-w-0 space-y-1.5">
                        <label htmlFor="field-period" className="block text-xs font-semibold text-slate-700">
                          Tiết
                        </label>
                        <input
                          id="field-period"
                          type="text"
                          disabled={isLockedApproved}
                          inputMode="numeric"
                          value={draft.period_value}
                          placeholder="Số nguyên"
                          onChange={(e) => updateField('period_value', e.target.value, 'period')}
                          className={`w-full px-3 py-2 text-sm font-mono tabular-nums rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:bg-slate-50 disabled:text-slate-600 ${
                            getFieldFlags('period').length > 0
                              ? 'bg-amber-50/60 border border-amber-400 text-slate-900'
                              : 'bg-white border border-slate-300'
                          }`}
                        />
                      </div>
                    </div>

                    {getFieldFlags('date').length > 0 && (
                      <FlagBanner
                        flags={getFieldFlags('date')}
                        disabled={isLockedApproved}
                        onConfirm={() => resolveFieldFlags('date')}
                      />
                    )}
                    {getFieldFlags('class_name').length > 0 && (
                      <FlagBanner
                        flags={getFieldFlags('class_name')}
                        disabled={isLockedApproved}
                        onConfirm={() => resolveFieldFlags('class_name')}
                      />
                    )}
                    {getFieldFlags('period').length > 0 && (
                      <FlagBanner
                        flags={getFieldFlags('period')}
                        disabled={isLockedApproved}
                        onConfirm={() => resolveFieldFlags('period')}
                      />
                    )}
                  </div>

                  {/* Tên bài / Unit */}
                  <FieldWrapper
                    label="Tên bài / Unit (giữ nguyên tiếng Anh)"
                    htmlFor="field-unit"
                    flags={getFieldFlags('unit')}
                    disabled={isLockedApproved}
                    onConfirmFlag={() => resolveFieldFlags('unit')}
                  >
                    <input
                      id="field-unit"
                      type="text"
                      disabled={isLockedApproved}
                      value={draft.unit_value}
                      placeholder="VD: Unit 5 - At the Zoo"
                      onChange={(e) => updateField('unit_value', e.target.value, 'unit')}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:bg-slate-50 disabled:text-slate-600"
                    />
                  </FieldWrapper>
                </section>

                <hr className="border-slate-200" />

                {/* Nội dung bài dạy */}
                <FieldWrapper
                  label="Nội dung bài dạy"
                  htmlFor="field-lesson-vi"
                  flags={getFieldFlags('lesson_content')}
                  disabled={isLockedApproved}
                  onConfirmFlag={() => resolveFieldFlags('lesson_content')}
                >
                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="field-lesson-en"
                        className="block text-xs font-medium text-slate-500 mb-1"
                      >
                        Nguyên văn tiếng Anh
                      </label>
                      <textarea
                        id="field-lesson-en"
                        rows={4}
                        disabled={isLockedApproved}
                        value={draft.lesson_content_en}
                        onChange={(e) =>
                          updateField('lesson_content_en', e.target.value, 'lesson_content')
                        }
                        className="w-full px-3 py-2 text-sm leading-relaxed bg-slate-50 border border-slate-200 rounded-md text-slate-800 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:opacity-80"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="field-lesson-vi"
                        className="block text-xs font-medium text-slate-500 mb-1"
                      >
                        Bản dịch tiếng Việt
                      </label>
                      <textarea
                        id="field-lesson-vi"
                        rows={4}
                        disabled={isLockedApproved}
                        value={draft.lesson_content_vi}
                        onChange={(e) =>
                          updateField('lesson_content_vi', e.target.value, 'lesson_content')
                        }
                        className="w-full px-3 py-2 text-sm leading-relaxed bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:bg-slate-50 disabled:text-slate-600"
                      />
                    </div>
                  </div>
                </FieldWrapper>

                {/* Nhận xét chung về lớp */}
                <FieldWrapper
                  label="Nhận xét chung về lớp"
                  htmlFor="field-class-comment-vi"
                  flags={getFieldFlags('class_comment')}
                  disabled={isLockedApproved}
                  onConfirmFlag={() => resolveFieldFlags('class_comment')}
                >
                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="field-class-comment-en"
                        className="block text-xs font-medium text-slate-500 mb-1"
                      >
                        Nguyên văn tiếng Anh
                      </label>
                      <textarea
                        id="field-class-comment-en"
                        rows={3}
                        disabled={isLockedApproved}
                        value={draft.class_comment_en}
                        onChange={(e) =>
                          updateField('class_comment_en', e.target.value, 'class_comment')
                        }
                        className="w-full px-3 py-2 text-sm leading-relaxed bg-slate-50 border border-slate-200 rounded-md text-slate-800 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:opacity-80"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="field-class-comment-vi"
                        className="block text-xs font-medium text-slate-500 mb-1"
                      >
                        Bản dịch tiếng Việt
                      </label>
                      <textarea
                        id="field-class-comment-vi"
                        rows={3}
                        disabled={isLockedApproved}
                        value={draft.class_comment_vi}
                        onChange={(e) =>
                          updateField('class_comment_vi', e.target.value, 'class_comment')
                        }
                        className="w-full px-3 py-2 text-sm leading-relaxed bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:bg-slate-50 disabled:text-slate-600"
                      />
                    </div>
                  </div>
                </FieldWrapper>

                <hr className="border-slate-200" />

                {/* Nhận xét từng học sinh */}
                <section aria-label="Nhận xét từng học sinh" className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-slate-900">
                      Nhận xét từng học sinh ({draft.student_comments.length})
                    </h3>
                    {!isLockedApproved && (
                      <button
                        type="button"
                        onClick={handleAddStudentComment}
                        className="px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded-md border border-blue-200 inline-flex items-center gap-1 transition-colors"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Thêm nhận xét
                      </button>
                    )}
                  </div>

                  {draft.student_comments.length === 0 ? (
                    <p className="text-sm text-slate-500 py-4 text-center border border-dashed border-slate-200 rounded-md">
                      Không có nhận xét riêng cho từng học sinh trong ảnh báo giảng này.
                    </p>
                  ) : (
                    <div className="space-y-4">
                      {draft.student_comments.map((sc, idx) => {
                        const unresolvedScFlags = sc.flags.filter((f) => !f.resolved);
                        const hasError = unresolvedScFlags.some((f) => f.severity === 'error');
                        const hasWarn = unresolvedScFlags.length > 0;
                        const candidateIds = new Set(sc.candidates.map((c) => c.studentId));
                        const otherStudents = classStudents.filter((s) => !candidateIds.has(s.id));

                        return (
                          <div
                            key={`${sc.id}-${idx}`}
                            className={`rounded-md border p-4 space-y-3 ${
                              hasError
                                ? 'border-red-300 bg-red-50/40'
                                : hasWarn
                                  ? 'border-amber-300 bg-amber-50/40'
                                  : 'border-slate-200 bg-white'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
                                <label
                                  htmlFor={`sc-student-${idx}`}
                                  className="text-xs font-medium text-slate-600 shrink-0"
                                >
                                  Học sinh:
                                </label>
                                <select
                                  id={`sc-student-${idx}`}
                                  disabled={isLockedApproved}
                                  value={sc.matched_student_id ?? ''}
                                  onChange={(e) =>
                                    handleSelectStudentForComment(idx, e.target.value)
                                  }
                                  className="text-sm font-medium bg-white border border-slate-300 rounded-md px-2.5 py-1.5 text-slate-900 min-w-[200px] focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:bg-slate-50"
                                >
                                  <option value="">
                                    {sc.raw_student_name
                                      ? `-- Chọn học sinh khớp "${sc.raw_student_name}" --`
                                      : '-- Chọn học sinh --'}
                                  </option>
                                  {sc.candidates.length > 0 && (
                                    <optgroup label="Gợi ý xếp theo điểm khớp">
                                      {sc.candidates.map((c) => (
                                        <option key={`cand-${c.studentId}`} value={c.studentId}>
                                          {c.fullName}
                                          {c.otherName ? ` (${c.otherName})` : ''} —{' '}
                                          {Math.round(c.score * 100)}%
                                        </option>
                                      ))}
                                    </optgroup>
                                  )}
                                  {otherStudents.length > 0 && (
                                    <optgroup
                                      label={
                                        draft.class_name
                                          ? `Học sinh khác lớp ${draft.class_name}`
                                          : 'Tất cả học sinh'
                                      }
                                    >
                                      {otherStudents.map((s) => (
                                        <option key={`stu-${s.id}`} value={s.id}>
                                          {s.full_name}
                                          {s.other_name ? ` (${s.other_name})` : ''}
                                        </option>
                                      ))}
                                    </optgroup>
                                  )}
                                </select>

                                <span className="text-xs text-slate-500">
                                  Viết tay:{' '}
                                  <span className="font-mono text-slate-800">
                                    {sc.raw_student_name || '(trống)'}
                                  </span>
                                </span>
                                {pendingAliases[idx] && sc.matched_student_id && (
                                  <span className="text-xs text-blue-700 font-medium">
                                    · Sẽ lưu bí danh cho lớp {draft.class_name}
                                  </span>
                                )}
                              </div>

                              {!isLockedApproved && (
                                <button
                                  type="button"
                                  onClick={() => handleRemoveStudentComment(idx)}
                                  aria-label={`Xóa nhận xét học sinh ${sc.matched_student_name || sc.raw_student_name || idx + 1}`}
                                  className="p-1.5 text-slate-400 hover:text-red-600 rounded transition-colors"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </div>

                            {unresolvedScFlags.length > 0 && (
                              <FlagBanner
                                flags={unresolvedScFlags}
                                disabled={isLockedApproved}
                                onConfirm={() =>
                                  updateStudentComment(idx, (item) => ({
                                    ...item,
                                    flags: item.flags.map((f) => ({ ...f, resolved: true })),
                                  }))
                                }
                              />
                            )}

                            <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                              <div>
                                <label
                                  htmlFor={`sc-en-${idx}`}
                                  className="block text-xs font-medium text-slate-500 mb-1"
                                >
                                  Nguyên văn tiếng Anh
                                </label>
                                <textarea
                                  id={`sc-en-${idx}`}
                                  rows={2}
                                  disabled={isLockedApproved}
                                  value={sc.comment_en}
                                  onChange={(e) =>
                                    updateStudentComment(idx, (item) => ({
                                      ...item,
                                      comment_en: e.target.value,
                                      flags: item.flags.map((f) =>
                                        f.field === 'comment' ? { ...f, resolved: true } : f
                                      ),
                                    }))
                                  }
                                  className="w-full px-3 py-1.5 text-sm leading-relaxed bg-slate-50 border border-slate-200 rounded-md text-slate-800 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:opacity-80"
                                />
                              </div>
                              <div>
                                <label
                                  htmlFor={`sc-vi-${idx}`}
                                  className="block text-xs font-medium text-slate-500 mb-1"
                                >
                                  Bản dịch tiếng Việt
                                </label>
                                <textarea
                                  id={`sc-vi-${idx}`}
                                  rows={2}
                                  disabled={isLockedApproved}
                                  value={sc.comment_vi}
                                  onChange={(e) =>
                                    updateStudentComment(idx, (item) => ({
                                      ...item,
                                      comment_vi: e.target.value,
                                      flags: item.flags.map((f) =>
                                        f.field === 'comment' ? { ...f, resolved: true } : f
                                      ),
                                    }))
                                  }
                                  className="w-full px-3 py-1.5 text-sm leading-relaxed bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:bg-slate-50 disabled:text-slate-600"
                                />
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>

              {/* Sticky Bottom Action Bar */}
              <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div className="flex flex-wrap items-center gap-2">
                  {!isLockedApproved && (
                    <button
                      type="button"
                      onClick={() => void handleSave()}
                      disabled={saving || !dirty}
                      className="px-3.5 py-2 text-sm font-medium bg-white border border-slate-300 text-slate-800 rounded-md hover:bg-slate-100 disabled:opacity-50 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                    >
                      <Save className="w-4 h-4" />
                      {saving ? 'Đang lưu...' : 'Lưu chỉnh sửa'}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={savingCalibration}
                    onClick={() => void handleSaveAsCalibrationSample()}
                    className="px-3 py-2 text-xs font-medium text-blue-700 hover:bg-blue-50 border border-blue-200 bg-white rounded-md inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {savingCalibration ? 'Đang lưu mẫu...' : 'Lưu làm mẫu chữ chuẩn'}
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  {isLockedApproved ? (
                    <button
                      type="button"
                      onClick={() => void handleUnapprove()}
                      disabled={approving}
                      className="px-4 py-2 text-sm font-medium bg-white border border-slate-300 text-slate-700 rounded-md hover:bg-slate-100 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                    >
                      <Undo2 className="w-4 h-4" />
                      Bỏ trạng thái đã duyệt
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleApproveClick}
                      disabled={approving}
                      className="px-4 py-2 text-sm font-medium bg-blue-700 text-white rounded-md hover:bg-blue-800 disabled:opacity-50 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                    >
                      <Check className="w-4 h-4" />
                      {approving ? 'Đang duyệt...' : 'Đánh dấu đã duyệt'}
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Confirmation Modal when Approving a Report that still has Flags */}
      {confirmApproveOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-approve-title"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-lg border border-slate-200 max-w-md w-full p-6 space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <h3 id="confirm-approve-title" className="text-base font-semibold text-slate-900">
                  Báo giảng vẫn còn {unresolvedTotal} cờ chưa xử lý
                </h3>
                <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">
                  Bạn có chắc chắn muốn đánh dấu <strong>{draft.code}</strong> là &ldquo;Đã duyệt&rdquo; không?
                  Các cặp câu tiếng Anh – tiếng Việt hiện tại sẽ được lưu vào bộ nhớ dịch.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmApproveOpen(false)}
                className="px-4 py-2 text-sm font-medium bg-white border border-slate-300 text-slate-700 rounded-md hover:bg-slate-50"
              >
                Quay lại kiểm tra
              </button>
              <button
                type="button"
                onClick={() => void executeApprove()}
                className="px-4 py-2 text-sm font-medium bg-amber-600 text-white rounded-md hover:bg-amber-700"
              >
                Vẫn đánh dấu đã duyệt
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function FieldWrapper({
  label,
  htmlFor,
  flags,
  disabled,
  onConfirmFlag,
  children,
}: {
  label: string;
  htmlFor: string;
  flags: FieldFlag[];
  disabled?: boolean;
  onConfirmFlag: () => void;
  children: React.ReactNode;
}) {
  const hasError = flags.some((f) => f.severity === 'error');
  const hasFlag = flags.length > 0;

  return (
    <div
      className={
        hasFlag
          ? `min-w-0 p-3 rounded-md border space-y-2 ${
              hasError ? 'border-red-300 bg-red-50/40' : 'border-amber-300 bg-amber-50/40'
            }`
          : 'min-w-0 space-y-1.5'
      }
    >
      <label htmlFor={htmlFor} className="block text-xs font-semibold text-slate-700">
        {label}
      </label>
      {children}
      {hasFlag && <FlagBanner flags={flags} disabled={disabled} onConfirm={onConfirmFlag} />}
    </div>
  );
}

function FlagBanner({
  flags,
  disabled,
  onConfirm,
}: {
  flags: FieldFlag[];
  disabled?: boolean;
  onConfirm: () => void;
}) {
  const hasError = flags.some((f) => f.severity === 'error');
  return (
    <div
      className={`flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 text-xs rounded-md p-3 border ${
        hasError
          ? 'bg-red-50 border-red-200 text-red-800'
          : 'bg-amber-50 border-amber-200 text-amber-900'
      }`}
    >
      <div className="space-y-1 flex-1 min-w-0">
        {flags.map((f) => (
          <div key={f.id} className="flex items-start gap-2 leading-relaxed">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>{f.reason}</span>
          </div>
        ))}
      </div>
      {!disabled && (
        <button
          type="button"
          onClick={onConfirm}
          className="self-start sm:self-center px-2.5 py-1 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded hover:bg-slate-50 whitespace-nowrap shrink-0 transition-colors"
        >
          Xác nhận đã kiểm tra
        </button>
      )}
    </div>
  );
}
