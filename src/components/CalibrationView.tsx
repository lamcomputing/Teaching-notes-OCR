import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  ImagePlus,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import {
  createCalibrationSampleInFirestore,
  deleteCalibrationSampleFromFirestore,
  toggleCalibrationSampleInFirestore,
  upsertTranslationMemoryInFirestore,
} from '../firestoreStore';
import type { CalibrationSample, CalibrationStudentExample } from '../lib/types';

interface CalibrationViewProps {
  uid: string;
  samples: CalibrationSample[];
  classes: string[];
  onSamplesChanged: () => Promise<void>;
  onMemoryChanged: () => Promise<void>;
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

export function CalibrationView({
  uid,
  samples,
  classes,
  onSamplesChanged,
  onMemoryChanged,
  onNotify,
}: CalibrationViewProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [title, setTitle] = useState('');
  const [className, setClassName] = useState('');
  const [imageDataUrl, setImageDataUrl] = useState('');
  const [preparingImg, setPreparingImg] = useState(false);

  const [expectedDate, setExpectedDate] = useState('');
  const [expectedUnit, setExpectedUnit] = useState('');
  const [expectedLessonEn, setExpectedLessonEn] = useState('');
  const [expectedLessonVi, setExpectedLessonVi] = useState('');
  const [expectedClassEn, setExpectedClassEn] = useState('');
  const [expectedClassVi, setExpectedClassVi] = useState('');
  const [studentExamples, setStudentExamples] = useState<CalibrationStudentExample[]>([
    { student_name: '', comment_en: '', comment_vi: '' },
  ]);
  const [alsoSaveToTm, setAlsoSaveToTm] = useState(true);
  const [saving, setSaving] = useState(false);

  const activeCount = samples.filter((s) => s.active).length;

  const handleSelectPhoto = async (file: File) => {
    setPreparingImg(true);
    try {
      const { image_data_url } = await api.prepareCalibrationImage(file);
      setImageDataUrl(image_data_url);
      if (!title.trim()) {
        setTitle(file.name.replace(/\.[^.]+$/, ''));
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể nén ảnh mẫu.', 'error');
    } finally {
      setPreparingImg(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleAddStudentRow = () => {
    setStudentExamples((prev) => [...prev, { student_name: '', comment_en: '', comment_vi: '' }]);
  };

  const handleUpdateStudentRow = (
    idx: number,
    key: keyof CalibrationStudentExample,
    value: string
  ) => {
    setStudentExamples((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, [key]: value } : row))
    );
  };

  const handleRemoveStudentRow = (idx: number) => {
    setStudentExamples((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleCreateSample = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      onNotify('Vui lòng nhập tên gợi nhớ cho mẫu chữ viết tay.', 'error');
      return;
    }
    if (!imageDataUrl) {
      onNotify('Vui lòng tải lên ảnh gốc chữ viết tay cho mẫu chuẩn.', 'error');
      return;
    }

    const cleanedStudents = studentExamples.filter(
      (s) => s.student_name.trim() || s.comment_en.trim() || s.comment_vi.trim()
    );

    setSaving(true);
    try {
      await createCalibrationSampleInFirestore(uid, {
        title: title.trim(),
        class_name: className.trim(),
        image_data_url: imageDataUrl,
        expected_date: expectedDate.trim(),
        expected_unit: expectedUnit.trim(),
        expected_lesson_en: expectedLessonEn.trim(),
        expected_lesson_vi: expectedLessonVi.trim(),
        expected_class_en: expectedClassEn.trim(),
        expected_class_vi: expectedClassVi.trim(),
        student_examples: cleanedStudents,
        active: true,
      });

      if (alsoSaveToTm) {
        const tmPairs: Array<{
          source_en: string;
          target_vi: string;
          field_type: 'lesson_content' | 'class_comment' | 'student_comment';
          source_origin: 'manual';
        }> = [];
        if (expectedLessonEn.trim() && expectedLessonVi.trim()) {
          tmPairs.push({
            source_en: expectedLessonEn.trim(),
            target_vi: expectedLessonVi.trim(),
            field_type: 'lesson_content',
            source_origin: 'manual',
          });
        }
        if (expectedClassEn.trim() && expectedClassVi.trim()) {
          tmPairs.push({
            source_en: expectedClassEn.trim(),
            target_vi: expectedClassVi.trim(),
            field_type: 'class_comment',
            source_origin: 'manual',
          });
        }
        for (const se of cleanedStudents) {
          if (se.comment_en.trim() && se.comment_vi.trim()) {
            tmPairs.push({
              source_en: se.comment_en.trim(),
              target_vi: se.comment_vi.trim(),
              field_type: 'student_comment',
              source_origin: 'manual',
            });
          }
        }
        if (tmPairs.length > 0) {
          await upsertTranslationMemoryInFirestore(uid, tmPairs);
          await onMemoryChanged();
        }
      }

      await onSamplesChanged();
      setTitle('');
      setClassName('');
      setImageDataUrl('');
      setExpectedDate('');
      setExpectedUnit('');
      setExpectedLessonEn('');
      setExpectedLessonVi('');
      setExpectedClassEn('');
      setExpectedClassVi('');
      setStudentExamples([{ student_name: '', comment_en: '', comment_vi: '' }]);
      onNotify(
        'Đã lưu mẫu chữ viết tay chuẩn vào Cloud Firestore. Các lần OCR tới sẽ tự động học theo nét chữ và văn phong này.',
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể lưu mẫu chuẩn.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (sample: CalibrationSample) => {
    try {
      await toggleCalibrationSampleInFirestore(sample.id, !sample.active);
      await onSamplesChanged();
      onNotify(
        !sample.active
          ? `Đã bật dùng mẫu "${sample.title}" khi OCR.`
          : `Đã tắt mẫu "${sample.title}".`,
        'info'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể cập nhật trạng thái mẫu.', 'error');
    }
  };

  const handleDelete = async (sample: CalibrationSample) => {
    try {
      await deleteCalibrationSampleFromFirestore(sample.id);
      await onSamplesChanged();
      onNotify(`Đã xóa mẫu chuẩn "${sample.title}".`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa mẫu chuẩn.', 'error');
    }
  };

  return (
    <div className="space-y-6 max-w-6xl">
      {/* Intro Banner */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1 max-w-3xl">
          <h2 className="text-base font-semibold text-slate-900">
            Mẫu chữ viết tay chuẩn (Hiệu chuẩn OCR & Văn phong dịch)
          </h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            Nạp sẵn ảnh chụp chữ viết tay gốc của giáo viên cùng nội dung tiếng Anh và bản dịch tiếng Việt đã được người duyệt. Mỗi lần OCR ảnh mới, hệ thống tự động đính kèm tối đa <strong>2 mẫu đang bật</strong> (ưu tiên cùng lớp) giúp mô hình nhận diện nét chữ chính xác hơn ngay trong 1 lần đọc nhanh.
          </p>
        </div>
        <div className="text-xs font-mono tabular-nums text-slate-700 bg-slate-50 border border-slate-200 rounded-md px-3 py-2 shrink-0">
          Đang bật: <strong>{activeCount}</strong> / {samples.length} mẫu
        </div>
      </section>

      {/* Add Calibration Sample Form */}
      <form
        onSubmit={handleCreateSample}
        className="bg-white border border-slate-200 rounded-lg p-6 space-y-5"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900 inline-flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-blue-700" />
            Thêm mẫu chữ viết tay chuẩn mới
          </h3>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Photo Picker */}
          <div className="lg:col-span-4 space-y-2">
            <label className="block text-xs font-semibold text-slate-700">
              1. Ảnh gốc chữ viết tay
            </label>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleSelectPhoto(f);
              }}
            />
            {imageDataUrl ? (
              <div className="relative border border-slate-200 rounded-lg overflow-hidden bg-slate-100">
                <img
                  src={imageDataUrl}
                  alt="Xem trước ảnh mẫu chữ viết tay"
                  className="w-full h-56 object-contain bg-slate-900/5"
                />
                <button
                  type="button"
                  onClick={() => setImageDataUrl('')}
                  aria-label="Xóa ảnh mẫu đang chọn"
                  className="absolute top-2 right-2 p-1 bg-white/90 border border-slate-200 rounded text-slate-600 hover:text-red-600"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={preparingImg}
                onClick={() => fileRef.current?.click()}
                className="w-full h-56 border-2 border-dashed border-slate-300 rounded-lg bg-slate-50 hover:border-blue-600 hover:bg-blue-50/40 flex flex-col items-center justify-center gap-2 text-slate-600 transition-colors cursor-pointer"
              >
                <ImagePlus className="w-7 h-7 text-slate-400" />
                <span className="text-xs font-medium">
                  {preparingImg ? 'Đang chuẩn hóa ảnh...' : 'Chọn ảnh viết tay gốc'}
                </span>
                <span className="text-[11px] text-slate-400">JPG, PNG, WebP</span>
              </button>
            )}
          </div>

          {/* Metadata & Content Fields */}
          <div className="lg:col-span-8 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-5">
                <label htmlFor="cal-title" className="block text-xs font-medium text-slate-600 mb-1">
                  Tên mẫu (vd: Nét chữ thầy Tom - 3A)
                </label>
                <input
                  id="cal-title"
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="VD: Báo giảng mẫu lớp 3A"
                  className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div className="sm:col-span-3">
                <label htmlFor="cal-class" className="block text-xs font-medium text-slate-600 mb-1">
                  Lớp (tùy chọn)
                </label>
                <input
                  id="cal-class"
                  type="text"
                  list="cal-class-list"
                  value={className}
                  onChange={(e) => setClassName(e.target.value)}
                  placeholder="VD: 3A"
                  className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                <datalist id="cal-class-list">
                  {classes.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </div>
              <div className="sm:col-span-4">
                <label htmlFor="cal-date" className="block text-xs font-medium text-slate-600 mb-1">
                  Ngày ghi trên ảnh (tùy chọn)
                </label>
                <input
                  id="cal-date"
                  type="text"
                  value={expectedDate}
                  onChange={(e) => setExpectedDate(e.target.value)}
                  placeholder="VD: 18 Nov 2026"
                  className="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>

            <div>
              <label htmlFor="cal-unit" className="block text-xs font-medium text-slate-600 mb-1">
                Tên bài / Unit ghi trên ảnh
              </label>
              <input
                id="cal-unit"
                type="text"
                value={expectedUnit}
                onChange={(e) => setExpectedUnit(e.target.value)}
                placeholder="VD: Unit 5 - At the Zoo"
                className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label htmlFor="cal-lesson-en" className="block text-xs font-medium text-slate-600 mb-1">
                  Nội dung bài dạy (Nguyên văn EN)
                </label>
                <textarea
                  id="cal-lesson-en"
                  rows={2}
                  value={expectedLessonEn}
                  onChange={(e) => setExpectedLessonEn(e.target.value)}
                  className="w-full px-3 py-1.5 text-sm bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div>
                <label htmlFor="cal-lesson-vi" className="block text-xs font-medium text-slate-600 mb-1">
                  Nội dung bài dạy (Bản dịch VI chuẩn)
                </label>
                <textarea
                  id="cal-lesson-vi"
                  rows={2}
                  value={expectedLessonVi}
                  onChange={(e) => setExpectedLessonVi(e.target.value)}
                  className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label htmlFor="cal-class-en" className="block text-xs font-medium text-slate-600 mb-1">
                  Nhận xét chung lớp (Nguyên văn EN)
                </label>
                <textarea
                  id="cal-class-en"
                  rows={2}
                  value={expectedClassEn}
                  onChange={(e) => setExpectedClassEn(e.target.value)}
                  className="w-full px-3 py-1.5 text-sm bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div>
                <label htmlFor="cal-class-vi" className="block text-xs font-medium text-slate-600 mb-1">
                  Nhận xét chung lớp (Bản dịch VI chuẩn)
                </label>
                <textarea
                  id="cal-class-vi"
                  rows={2}
                  value={expectedClassVi}
                  onChange={(e) => setExpectedClassVi(e.target.value)}
                  className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Student Examples Table */}
        <div className="space-y-2.5 pt-2 border-t border-slate-100">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-slate-700">
              2. Các dòng nhận xét học sinh tương ứng trong ảnh (tùy chọn)
            </label>
            <button
              type="button"
              onClick={handleAddStudentRow}
              className="px-2.5 py-1 text-xs font-medium text-blue-700 border border-blue-200 rounded-md hover:bg-blue-50 inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              Thêm dòng học sinh
            </button>
          </div>

          <div className="space-y-2">
            {studentExamples.map((row, idx) => (
              <div
                key={idx}
                className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center bg-slate-50/70 p-2.5 rounded-md border border-slate-200"
              >
                <input
                  type="text"
                  value={row.student_name}
                  onChange={(e) => handleUpdateStudentRow(idx, 'student_name', e.target.value)}
                  placeholder="Tên viết tay (vd: Minh Anh)"
                  aria-label={`Tên học sinh dòng ${idx + 1}`}
                  className="md:col-span-2 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                <input
                  type="text"
                  value={row.comment_en}
                  onChange={(e) => handleUpdateStudentRow(idx, 'comment_en', e.target.value)}
                  placeholder="Nhận xét nguyên văn EN"
                  aria-label={`Nhận xét tiếng Anh dòng ${idx + 1}`}
                  className="md:col-span-4 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                <input
                  type="text"
                  value={row.comment_vi}
                  onChange={(e) => handleUpdateStudentRow(idx, 'comment_vi', e.target.value)}
                  placeholder="Bản dịch tiếng Việt người duyệt sẵn"
                  aria-label={`Bản dịch tiếng Việt dòng ${idx + 1}`}
                  className="md:col-span-5 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                <div className="md:col-span-1 flex justify-end">
                  <button
                    type="button"
                    onClick={() => handleRemoveStudentRow(idx)}
                    aria-label={`Xóa dòng ${idx + 1}`}
                    className="p-1.5 text-slate-400 hover:text-red-600 rounded"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={alsoSaveToTm}
              onChange={(e) => setAlsoSaveToTm(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
            />
            <span>Đồng thời nạp các cặp câu EN – VI này vào Bộ nhớ dịch</span>
          </label>

          <button
            type="submit"
            disabled={saving || preparingImg}
            className="px-4 py-2 text-sm font-medium bg-blue-700 text-white rounded-md hover:bg-blue-800 disabled:opacity-50 inline-flex items-center gap-1.5 transition-colors"
          >
            <Plus className="w-4 h-4" />
            {saving ? 'Đang lưu lên đám mây...' : 'Lưu mẫu chữ viết tay chuẩn'}
          </button>
        </div>
      </form>

      {/* Saved Calibration Samples List */}
      <section className="space-y-3">
        <h3 className="text-sm font-semibold text-slate-900">
          Danh sách mẫu chữ viết tay đã lưu ({samples.length})
        </h3>
        {samples.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-lg p-10 text-center text-sm text-slate-500">
            Chưa có mẫu chữ viết tay chuẩn nào. Bạn có thể tải ảnh viết tay + bản dịch sẵn ở trên, hoặc lưu trực tiếp từ bất kỳ báo giảng nào sau khi duyệt xong.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {samples.map((sample) => (
              <div
                key={sample.id}
                className={`bg-white border rounded-lg p-4 flex gap-4 ${
                  sample.active ? 'border-blue-300' : 'border-slate-200 opacity-80'
                }`}
              >
                <img
                  src={sample.image_data_url}
                  alt={sample.title}
                  className="w-24 h-32 object-cover rounded border border-slate-200 bg-slate-100 shrink-0"
                />
                <div className="flex-1 min-w-0 flex flex-col justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <h4 className="text-sm font-semibold text-slate-900 truncate">
                        {sample.title}
                      </h4>
                      <button
                        type="button"
                        onClick={() => void handleDelete(sample)}
                        aria-label={`Xóa mẫu ${sample.title}`}
                        className="p-1 text-slate-400 hover:text-red-600 rounded shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                    <p className="text-xs text-slate-500 font-mono">
                      {sample.class_name ? `Lớp ${sample.class_name}` : 'Dùng chung mọi lớp'}
                      {sample.expected_date ? ` · ${sample.expected_date}` : ''}
                      {` · ${sample.student_examples.length} nhận xét HS`}
                    </p>
                    {sample.expected_unit && (
                      <p className="text-xs text-slate-700 truncate">
                        <strong>Unit:</strong> {sample.expected_unit}
                      </p>
                    )}
                    {sample.expected_class_vi && (
                      <p className="text-xs text-slate-600 line-clamp-2">
                        {sample.expected_class_vi}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                    <span
                      className={`inline-flex items-center gap-1 text-xs font-medium ${
                        sample.active ? 'text-emerald-700' : 'text-slate-500'
                      }`}
                    >
                      {sample.active && <CheckCircle2 className="w-3.5 h-3.5" />}
                      {sample.active ? 'Đang dùng cho OCR' : 'Đang tạm tắt'}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleToggle(sample)}
                      className="px-2.5 py-1 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded hover:bg-slate-50 transition-colors"
                    >
                      {sample.active ? 'Tạm tắt' : 'Bật sử dụng'}
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
