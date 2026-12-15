import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  BookMarked,
  CheckSquare,
  Download,
  LogOut,
  Menu,
  Sparkles,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { api } from './api';
import { AuthGate } from './components/AuthGate';
import { CalibrationView } from './components/CalibrationView';
import { ExportView } from './components/ExportView';
import { ReviewWorkspace } from './components/ReviewWorkspace';
import { RosterView } from './components/RosterView';
import { TranslationMemoryView } from './components/TranslationMemoryView';
import { UploadQueueView } from './components/UploadQueueView';
import { auth } from './firebase';
import {
  listAliasesFromFirestore,
  listCalibrationSamplesFromFirestore,
  listGlossaryFromFirestore,
  listReportsFromFirestore,
  listStudentsFromFirestore,
  listTranslationMemoryFromFirestore,
  loadUserSettings,
} from './firestoreStore';
import { countUnresolvedFlags } from './lib/pipelineLogic';
import type {
  AppSettings,
  CalibrationSample,
  GlossaryTerm,
  Report,
  Student,
  StudentAlias,
  TranslationMemoryEntry,
} from './lib/types';

type NavSection = 'review' | 'upload' | 'calibration' | 'roster' | 'memory' | 'export';

interface ToastState {
  id: number;
  message: string;
  tone: 'info' | 'success' | 'error';
}

const SECTION_META: Record<NavSection, { label: string; breadcrumb: string }> = {
  review: { label: 'Duyệt báo giảng', breadcrumb: 'Báo giảng OCR / Duyệt & đối chiếu' },
  upload: { label: 'Tải ảnh & Hàng đợi', breadcrumb: 'Báo giảng OCR / Tải ảnh hàng loạt' },
  calibration: {
    label: 'Mẫu chữ viết tay',
    breadcrumb: 'Báo giảng OCR / Mẫu chữ viết tay chuẩn',
  },
  roster: { label: 'Danh sách lớp', breadcrumb: 'Báo giảng OCR / Học sinh & Bí danh' },
  memory: { label: 'Bộ nhớ dịch', breadcrumb: 'Báo giảng OCR / Bộ nhớ dịch & Thuật ngữ' },
  export: { label: 'Xuất file', breadcrumb: 'Báo giảng OCR / Xuất Excel & CSV' },
};

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [section, setSection] = useState<NavSection>('upload');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [reports, setReports] = useState<Report[]>([]);
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const [students, setStudents] = useState<Student[]>([]);
  const [aliases, setAliases] = useState<StudentAlias[]>([]);
  const [translationMemory, setTranslationMemory] = useState<TranslationMemoryEntry[]>([]);
  const [glossary, setGlossary] = useState<GlossaryTerm[]>([]);
  const [calibrationSamples, setCalibrationSamples] = useState<CalibrationSample[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [loadingData, setLoadingData] = useState(true);
  const [toast, setToast] = useState<ToastState | null>(null);

  const classes = useMemo(
    () => Array.from(new Set(students.map((s) => s.class_name).filter(Boolean))).sort(),
    [students]
  );

  const notify = useCallback((message: string, tone: 'info' | 'success' | 'error' = 'info') => {
    const id = Date.now();
    setToast({ id, message, tone });
    window.setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev));
    }, 4500);
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (!firebaseUser) {
        setReports([]);
        setStudents([]);
        setAliases([]);
        setTranslationMemory([]);
        setGlossary([]);
        setCalibrationSamples([]);
        setSettings(null);
        setSelectedReportId(null);
        setLoadingData(false);
      }
    });
    return () => unsub();
  }, []);

  const refreshReports = useCallback(async () => {
    if (!user) return;
    const list = await listReportsFromFirestore(user.uid);
    setReports(list);
    setSelectedReportId((prev) => {
      if (prev && list.some((r) => r.id === prev)) return prev;
      return list[0]?.id ?? null;
    });
  }, [user]);

  const refreshAllData = useCallback(async () => {
    if (!user) return;
    const [rList, sList, aList, tmList, gList, calList] = await Promise.all([
      listReportsFromFirestore(user.uid),
      listStudentsFromFirestore(user.uid),
      listAliasesFromFirestore(user.uid),
      listTranslationMemoryFromFirestore(user.uid),
      listGlossaryFromFirestore(user.uid),
      listCalibrationSamplesFromFirestore(user.uid),
    ]);
    setReports(rList);
    setSelectedReportId((prev) => {
      if (prev && rList.some((r) => r.id === prev)) return prev;
      return rList[0]?.id ?? null;
    });
    setStudents(sList);
    setAliases(aList);
    setTranslationMemory(tmList);
    setGlossary(gList);
    setCalibrationSamples(calList);
  }, [user]);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    setLoadingData(true);

    const boot = async () => {
      try {
        const [runtime, rList, sList, aList, tmList, gList, calList] = await Promise.all([
          api.getConfig().catch(() => ({
            ai_provider: 'gemini' as const,
            ai_model: 'gemini-4-hydrogen',
            max_concurrency: 3,
          })),
          listReportsFromFirestore(user.uid),
          listStudentsFromFirestore(user.uid),
          listAliasesFromFirestore(user.uid),
          listTranslationMemoryFromFirestore(user.uid),
          listGlossaryFromFirestore(user.uid),
          listCalibrationSamplesFromFirestore(user.uid),
        ]);

        const userSettings = await loadUserSettings(user.uid, runtime);

        if (cancelled) return;
        setReports(rList);
        setSelectedReportId(rList[0]?.id ?? null);
        setStudents(sList);
        setAliases(aList);
        setTranslationMemory(tmList);
        setGlossary(gList);
        setCalibrationSamples(calList);
        setSettings(userSettings);
        // Land on Review when reports exist, otherwise Upload
        setSection(rList.length > 0 ? 'review' : 'upload');
      } catch (err) {
        if (!cancelled) {
          notify(
            err instanceof Error ? err.message : 'Không thể tải dữ liệu từ Cloud Firestore.',
            'error'
          );
        }
      } finally {
        if (!cancelled) setLoadingData(false);
      }
    };

    void boot();
    return () => {
      cancelled = true;
    };
  }, [user, notify]);

  const handleSignOut = async () => {
    try {
      await signOut(auth);
      notify('Đã đăng xuất khỏi tài khoản.', 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Không thể đăng xuất.', 'error');
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F7F8FA] flex items-center justify-center p-6">
        <div className="text-sm text-slate-600 font-medium">Đang kiểm tra phiên đăng nhập...</div>
      </div>
    );
  }

  if (!user) {
    return <AuthGate />;
  }

  const handleReportUpdated = (updated: Report) => {
    setReports((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
  };

  const handleOpenReview = (reportId: string) => {
    setSelectedReportId(reportId);
    setSection('review');
    setMobileMenuOpen(false);
  };

  const flaggedReportsCount = reports.filter(
    (r) => r.status === 'needs_review' && countUnresolvedFlags(r.flags, r.student_comments) > 0
  ).length;
  const approvedCount = reports.filter((r) => r.status === 'approved').length;
  const activeCalCount = calibrationSamples.filter((c) => c.active).length;

  const navItems: Array<{
    key: NavSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    meta?: string;
  }> = [
    {
      key: 'review',
      label: 'Duyệt báo giảng',
      icon: CheckSquare,
      meta: flaggedReportsCount > 0 ? `${flaggedReportsCount} cờ` : undefined,
    },
    {
      key: 'upload',
      label: 'Tải ảnh & Hàng đợi',
      icon: Upload,
      meta: `${reports.length}`,
    },
    {
      key: 'calibration',
      label: 'Mẫu chữ viết tay',
      icon: Sparkles,
      meta: activeCalCount > 0 ? `${activeCalCount} bật` : undefined,
    },
    {
      key: 'roster',
      label: 'Danh sách lớp',
      icon: Users,
      meta: `${classes.length} lớp`,
    },
    {
      key: 'memory',
      label: 'Bộ nhớ dịch',
      icon: BookMarked,
      meta: translationMemory.length > 0 ? `${translationMemory.length}` : undefined,
    },
    {
      key: 'export',
      label: 'Xuất file',
      icon: Download,
      meta: approvedCount > 0 ? `${approvedCount} duyệt` : undefined,
    },
  ];

  const renderSidebarNav = () => (
    <div className="flex flex-col h-full">
      <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200 shrink-0">
        <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
          Báo giảng OCR
        </span>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="Đóng thanh điều hướng"
          className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900 rounded"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav aria-label="Điều hướng chính" className="flex-1 p-3 space-y-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = section === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => {
                setSection(item.key);
                setMobileMenuOpen(false);
              }}
              aria-current={active ? 'page' : undefined}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-md text-sm font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <span className="inline-flex items-center gap-2.5 min-w-0">
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </span>
              {item.meta && (
                <span
                  className={`text-xs font-mono tabular-nums shrink-0 ${
                    active ? 'text-slate-300' : 'text-slate-500'
                  }`}
                >
                  {item.meta}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-slate-200 space-y-3 shrink-0">
        <div className="text-xs text-slate-500 space-y-0.5">
          <p className="font-medium text-slate-700">Cloud Firestore · Đồng bộ bảo mật</p>
          <p className="truncate text-slate-600" title={user.email || ''}>
            {user.email}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleSignOut()}
          className="w-full px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md inline-flex items-center justify-center gap-1.5 transition-colors"
        >
          <LogOut className="w-3.5 h-3.5" />
          Đăng xuất
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F7F8FA] text-slate-900">
      <aside className="hidden lg:block w-[256px] bg-white border-r border-slate-200 shrink-0 sticky top-0 h-screen">
        {renderSidebarNav()}
      </aside>

      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-64 max-w-[80vw] bg-white h-full border-r border-slate-200 z-10">
            {renderSidebarNav()}
          </aside>
        </div>
      )}

      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-4 sticky top-0 z-30 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Mở thanh điều hướng"
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900 rounded"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-sm font-medium text-slate-600 truncate">
              {SECTION_META[section].breadcrumb}
            </h1>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {section !== 'upload' ? (
              <button
                type="button"
                onClick={() => setSection('upload')}
                className="px-3.5 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-md hover:bg-blue-800 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <Upload className="w-3.5 h-3.5" />
                Tải ảnh báo giảng
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setSection('export')}
                className="px-3.5 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                Xuất Excel / CSV
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6 min-w-0">
          {loadingData ? (
            <div className="max-w-4xl space-y-4">
              <div className="h-10 bg-slate-200/70 rounded animate-pulse w-1/3" />
              <div className="h-64 bg-slate-200/60 rounded animate-pulse" />
            </div>
          ) : section === 'review' ? (
            <ReviewWorkspace
              uid={user.uid}
              reports={reports}
              selectedReportId={selectedReportId}
              onSelectReport={setSelectedReportId}
              classes={classes}
              students={students}
              onReportUpdated={handleReportUpdated}
              onDataRefreshed={refreshAllData}
              onNotify={notify}
              onNavigateUpload={() => setSection('upload')}
            />
          ) : section === 'upload' ? (
            <UploadQueueView
              uid={user.uid}
              reports={reports}
              classes={classes}
              students={students}
              aliases={aliases}
              glossary={glossary}
              translationMemory={translationMemory}
              calibrationSamples={calibrationSamples}
              settings={settings}
              onReportsChanged={refreshReports}
              onSettingsChanged={setSettings}
              onOpenReview={handleOpenReview}
              onNavigateCalibration={() => setSection('calibration')}
              onNotify={notify}
            />
          ) : section === 'calibration' ? (
            <CalibrationView
              uid={user.uid}
              samples={calibrationSamples}
              classes={classes}
              onSamplesChanged={refreshAllData}
              onMemoryChanged={refreshAllData}
              onNotify={notify}
            />
          ) : section === 'roster' ? (
            <RosterView
              uid={user.uid}
              classes={classes}
              students={students}
              aliases={aliases}
              onDataRefreshed={refreshAllData}
              onNotify={notify}
            />
          ) : section === 'memory' ? (
            <TranslationMemoryView
              uid={user.uid}
              entries={translationMemory}
              terms={glossary}
              onDataRefreshed={refreshAllData}
              onNotify={notify}
            />
          ) : (
            <ExportView reports={reports} onNotify={notify} />
          )}
        </main>
      </div>

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 right-5 z-50 max-w-md px-4 py-3 rounded-lg border text-sm font-medium shadow-md flex items-center justify-between gap-3 ${
            toast.tone === 'error'
              ? 'bg-red-50 border-red-200 text-red-900'
              : toast.tone === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-slate-900 border-slate-800 text-white'
          }`}
        >
          <span>{toast.message}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Đóng thông báo"
            className="opacity-70 hover:opacity-100 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}
