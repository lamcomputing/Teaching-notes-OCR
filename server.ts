import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import express from 'express';
import multer from 'multer';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { createServer as createViteServer } from 'vite';
import { getAiRuntimeConfig } from './server/aiClient';
import {
  buildExcelWorkbookBuffer,
  buildReportsCsv,
  buildStudentCommentsCsv,
  extractGlossaryRows,
  extractRosterRows,
  extractTranslationMemoryRows,
  parseSpreadsheetBuffer,
} from './server/importExport';
import {
  prepareCalibrationImageDataUrl,
  processUploadedImageStateless,
  type StatelessOcrContext,
} from './server/pipeline';
import { toUtf8BomCsv } from './src/lib/pipelineLogic';
import type { Report } from './src/lib/types';

const PORT = 3000;
const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

// Initialize Firebase Admin Auth ONLY for verifying ID tokens (no IAM / no Admin Firestore access needed)
const firebaseConfigPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8')) as {
  projectId: string;
};

const adminApp =
  getApps().length > 0
    ? getApps()[0]
    : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);

interface AuthenticatedRequest extends express.Request {
  authUser?: DecodedIdToken;
}

async function requireFirebaseAuth(
  req: AuthenticatedRequest,
  res: express.Response,
  next: express.NextFunction
): Promise<void> {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Vui lòng đăng nhập tài khoản Google để sử dụng hệ thống.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Thiếu mã xác thực phiên đăng nhập.' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    if (!decoded.email_verified) {
      res.status(403).json({ error: 'Email tài khoản chưa được xác minh.' });
      return;
    }
    req.authUser = decoded;
    next();
  } catch {
    res.status(401).json({ error: 'Phiên đăng nhập hết hạn hoặc không hợp lệ. Vui lòng đăng nhập lại.' });
  }
}

const imageMemoryUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_IMAGE_MIMES.has(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Chỉ hỗ trợ định dạng ảnh JPG, PNG hoặc WebP.'));
    }
  },
});

const sheetMemoryUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
});

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  // Protect ALL /api/* endpoints with Firebase ID token verification
  app.use('/api', requireFirebaseAuth);

  // Runtime AI provider/model info
  app.get('/api/config', (req: AuthenticatedRequest, res) => {
    const runtime = getAiRuntimeConfig();
    res.json({
      ...runtime,
      max_concurrency: 3,
      user: {
        uid: req.authUser?.uid,
        email: req.authUser?.email,
      },
    });
  });

  // Stateless high-speed OCR + Translation endpoint (client persists output in Cloud Firestore)
  app.post('/api/ocr/process', imageMemoryUpload.single('image'), async (req, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: 'Vui lòng gửi tệp ảnh báo giảng hợp lệ.' });
        return;
      }

      let rawContext: Partial<StatelessOcrContext> = {};
      if (typeof req.body?.context === 'string' && req.body.context.trim()) {
        try {
          rawContext = JSON.parse(req.body.context) as Partial<StatelessOcrContext>;
        } catch {
          res.status(400).json({ error: 'Dữ liệu ngữ cảnh OCR (context JSON) không hợp lệ.' });
          return;
        }
      }

      const context: StatelessOcrContext = {
        students: Array.isArray(rawContext.students) ? rawContext.students.slice(0, 1500) : [],
        aliases: Array.isArray(rawContext.aliases) ? rawContext.aliases.slice(0, 1500) : [],
        glossary: Array.isArray(rawContext.glossary) ? rawContext.glossary.slice(0, 500) : [],
        translationMemory: Array.isArray(rawContext.translationMemory)
          ? rawContext.translationMemory.slice(0, 1500)
          : [],
        calibrationSamples: Array.isArray(rawContext.calibrationSamples)
          ? rawContext.calibrationSamples.slice(0, 6)
          : [],
        defaultClass: typeof rawContext.defaultClass === 'string' ? rawContext.defaultClass.trim() : null,
        doublePassEnabled: Boolean(rawContext.doublePassEnabled),
        useCalibrationSamples: rawContext.useCalibrationSamples !== false,
      };

      const result = await processUploadedImageStateless(req.file.buffer, context);
      res.json({ result });
    } catch (err) {
      console.error('[API /api/ocr/process] Error:', err);
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi không xác định khi xử lý OCR báo giảng.',
      });
    }
  });

  // Compress & EXIF-rotate a user-uploaded handwriting calibration photo for Firestore storage
  app.post(
    '/api/calibration/prepare-image',
    imageMemoryUpload.single('image'),
    async (req, res) => {
      try {
        if (!req.file) {
          res.status(400).json({ error: 'Vui lòng chọn ảnh chữ viết tay mẫu.' });
          return;
        }
        const image_data_url = await prepareCalibrationImageDataUrl(req.file.buffer);
        res.json({ image_data_url });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Không thể xử lý ảnh mẫu.',
        });
      }
    }
  );

  // Parse CSV or Excel (.xlsx) spreadsheets for Roster, Translation Memory, or Glossary
  app.post('/api/parse-sheet', sheetMemoryUpload.single('file'), async (req, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: 'Vui lòng chọn tệp CSV hoặc Excel (.xlsx).' });
        return;
      }
      const kind = String(req.body?.kind || '');
      const rows = await parseSpreadsheetBuffer(req.file.buffer, req.file.originalname);

      if (kind === 'roster') {
        const items = extractRosterRows(rows);
        if (items.length === 0) {
          res.status(400).json({
            error: 'Không tìm thấy dữ liệu hợp lệ. Cần các cột: Lớp | Họ tên | Tên gọi khác (tùy chọn).',
          });
          return;
        }
        res.json({ items });
        return;
      }

      if (kind === 'translation_memory') {
        const items = extractTranslationMemoryRows(rows);
        if (items.length === 0) {
          res.status(400).json({
            error: 'Không tìm thấy cặp dịch hợp lệ. Cần các cột: Tiếng Anh | Tiếng Việt | Loại trường (tùy chọn).',
          });
          return;
        }
        res.json({ items });
        return;
      }

      if (kind === 'glossary') {
        const items = extractGlossaryRows(rows);
        if (items.length === 0) {
          res.status(400).json({
            error: 'Không tìm thấy thuật ngữ hợp lệ. Cần các cột: Tiếng Anh | Cách dịch cố định | Ghi chú (tùy chọn).',
          });
          return;
        }
        res.json({ items });
        return;
      }

      res.status(400).json({ error: 'Loại bảng tính không hợp lệ.' });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Không thể đọc tệp bảng tính.',
      });
    }
  });

  // Download UTF-8 BOM CSV roster template
  app.get('/api/students/template', (_req, res) => {
    const csv = toUtf8BomCsv(
      ['Lớp', 'Họ tên', 'Tên gọi khác'],
      [
        ['3A', 'Nguyễn Minh Anh', 'Mina'],
        ['3A', 'Trần Phương Anh', 'Anna'],
        ['3A', 'Lê Hoàng Nam', 'Leo'],
      ]
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="mau-danh-sach-lop.csv"');
    res.send(csv);
  });

  // Export Excel (2 sheets: Báo giảng + Nhận xét học sinh) from client Firestore data
  app.post('/api/export/excel', async (req, res) => {
    try {
      const scope = req.body?.scope === 'all' ? 'all' : 'approved';
      const reports = Array.isArray(req.body?.reports) ? (req.body.reports as Report[]) : [];
      const eligible = reports.filter(
        (r) => r.status !== 'error' && r.status !== 'queued' && r.status !== 'processing'
      );
      const selected =
        scope === 'approved' ? eligible.filter((r) => r.status === 'approved') : eligible;

      const buffer = await buildExcelWorkbookBuffer(selected, scope === 'all');
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader('Content-Disposition', `attachment; filename="bao-giang-${scope}.xlsx"`);
      res.send(buffer);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Không thể xuất tệp Excel.',
      });
    }
  });

  // Export UTF-8 BOM CSV (reports or students) from client Firestore data
  app.post('/api/export/csv/:kind', (req, res) => {
    const kind = req.params.kind;
    if (kind !== 'reports' && kind !== 'students') {
      res.status(400).json({ error: 'Loại CSV không hợp lệ.' });
      return;
    }
    const scope = req.body?.scope === 'all' ? 'all' : 'approved';
    const reports = Array.isArray(req.body?.reports) ? (req.body.reports as Report[]) : [];
    const eligible = reports.filter(
      (r) => r.status !== 'error' && r.status !== 'queued' && r.status !== 'processing'
    );
    const selected =
      scope === 'approved' ? eligible.filter((r) => r.status === 'approved') : eligible;

    const csv =
      kind === 'reports'
        ? buildReportsCsv(selected, scope === 'all')
        : buildStudentCommentsCsv(selected, scope === 'all');
    const filename =
      kind === 'reports' ? `bao-giang-${scope}.csv` : `nhan-xet-hoc-sinh-${scope}.csv`;

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  });

  // Error handler for multer & API routes
  app.use(
    (err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
      if (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Yêu cầu không hợp lệ.' });
        return;
      }
      next();
    }
  );

  // Mount Vite middleware in dev or serve built dist/ in production
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Báo giảng OCR đang chạy tại http://localhost:${PORT}`);
  });
}

startServer();
