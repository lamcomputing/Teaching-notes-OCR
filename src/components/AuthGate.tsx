import React, { useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { AlertTriangle, CheckCircle2, FileText, Lock, ShieldCheck } from 'lucide-react';
import { auth, googleProvider } from '../firebase';

export function AuthGate() {
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSignIn = async () => {
    setSigningIn(true);
    setError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/popup-closed-by-user') {
        setError('Cửa sổ đăng nhập đã bị đóng trước khi hoàn tất.');
      } else if (code === 'auth/popup-blocked') {
        setError('Trình duyệt đã chặn cửa sổ đăng nhập Google. Vui lòng cho phép popup và thử lại.');
      } else {
        setError(err instanceof Error ? err.message : 'Không thể đăng nhập tài khoản Google.');
      }
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F8FA] flex flex-col justify-center py-10 px-4">
      <div className="max-w-lg w-full mx-auto bg-white border border-slate-200 rounded-xl p-7 sm:p-8 space-y-6">
        <div className="space-y-2">
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-blue-700 tracking-wide uppercase">
            <FileText className="w-4 h-4" />
            <span>Báo giảng OCR</span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Đăng nhập để duyệt & lưu trữ báo giảng
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            Chuyển ảnh chụp báo giảng viết tay tiếng Anh thành dữ liệu có cấu trúc kèm bản dịch tiếng Việt tự nhiên, đồng bộ an toàn trên đám mây.
          </p>
        </div>

        <div className="border-t border-b border-slate-100 py-4 space-y-2.5 text-sm text-slate-700">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <span>
              <strong>Bảo vệ danh sách học sinh:</strong> Chỉ tài khoản đã đăng nhập mới có quyền xem, sửa hoặc gọi OCR.
            </span>
          </div>
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
            <span>
              <strong>Không mất dữ liệu khi triển khai:</strong> Toàn bộ lớp học, bí danh, bộ nhớ dịch, ảnh mẫu chữ viết tay và báo giảng được lưu bền vững trên Cloud Firestore.
            </span>
          </div>
          <div className="flex items-start gap-2.5">
            <Lock className="w-4 h-4 text-slate-600 shrink-0 mt-0.5" />
            <span>
              <strong>Nhanh & chính xác hơn:</strong> Hỗ trợ nạp ảnh chữ viết tay chuẩn cùng bản dịch người duyệt sẵn để hiệu chuẩn mô hình.
            </span>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 p-3 rounded-md bg-red-50 border border-red-200 text-xs text-red-800"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <button
          type="button"
          onClick={() => void handleSignIn()}
          disabled={signingIn}
          className="w-full py-2.5 px-4 text-sm font-semibold bg-blue-700 text-white rounded-md hover:bg-blue-800 disabled:opacity-60 inline-flex items-center justify-center gap-2.5 transition-colors cursor-pointer"
        >
          <svg className="w-4 h-4 bg-white rounded-full p-0.5" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="#4285F4"
              d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
            />
            <path
              fill="#34A853"
              d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
            />
            <path
              fill="#FBBC05"
              d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
            />
            <path
              fill="#EA4335"
              d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
            />
          </svg>
          {signingIn ? 'Đang kết nối Google...' : 'Đăng nhập bằng Google'}
        </button>
      </div>
    </div>
  );
}
