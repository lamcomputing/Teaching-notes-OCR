import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  CalibrationSample,
  ConfidenceLevel,
  GlossaryTerm,
  Student,
  TranslationMemoryEntry,
} from '../src/lib/types';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableError(err: unknown): boolean {
  const status =
    (err as { status?: number; statusCode?: number })?.status ??
    (err as { statusCode?: number })?.statusCode;
  if (typeof status === 'number' && (status === 429 || (status >= 500 && status <= 599))) {
    return true;
  }
  const msg = String((err as Error)?.message ?? err ?? '');
  return /\b(429|500|502|503|504|529|overloaded|rate.?limit|temporarily unavailable|ECONNRESET|ETIMEDOUT)\b/i.test(
    msg
  );
}

/**
 * Retry với exponential backoff + jitter cho lỗi 429 và 5xx.
 */
export async function withRetry<T>(
  operation: () => Promise<T>,
  maxAttempts = 4,
  baseDelayMs = 1200
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      if (attempt >= maxAttempts || !isRetryableError(err)) {
        throw err;
      }
      const jitter = Math.floor(Math.random() * 400);
      const waitMs = baseDelayMs * Math.pow(2, attempt - 1) + jitter;
      await sleep(waitMs);
    }
  }
  throw lastError;
}

export function hasAnthropicKey(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY && process.env.ANTHROPIC_API_KEY.trim());
}

export function getGeminiModel(): string {
  return process.env.GEMINI_MODEL?.trim() || 'gemini-4-hydrogen';
}

export function getClaudeModel(): string {
  return process.env.CLAUDE_MODEL?.trim() || 'claude-opus-5-5';
}

export function getAiRuntimeConfig(): { ai_provider: 'anthropic' | 'gemini'; ai_model: string } {
  return {
    ai_provider: hasAnthropicKey() ? 'anthropic' : 'gemini',
    ai_model: hasAnthropicKey() ? getClaudeModel() : getGeminiModel(),
  };
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) {
    throw new Error(
      'Chưa cấu hình GEMINI_API_KEY (hoặc ANTHROPIC_API_KEY) trên máy chủ. Vui lòng thiết lập khóa API trong phần Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function parseDataUrl(dataUrl: string): { mimeType: string; base64: string } | null {
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) return null;
  return { mimeType: match[1], base64: match[2] };
}

type ClaudeEffort = 'high' | 'medium' | 'low';

/**
 * Anthropic Messages API caller using structured outputs (output_config.format),
 * ephemeral prompt caching on static system instructions, generous max_tokens (16384+),
 * and automatic retry with bumped max_tokens & lowered effort if stop_reason === 'max_tokens'.
 */
async function callAnthropicStructured<T>(params: {
  systemStatic: string;
  userBlocks: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } }
  >;
  jsonSchema: Record<string, unknown>;
  maxTokens?: number;
  effort?: ClaudeEffort;
}): Promise<T> {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('Thiếu ANTHROPIC_API_KEY.');
  }

  const initialEffort: ClaudeEffort = params.effort ?? 'high';
  const effortLadder: ClaudeEffort[] =
    initialEffort === 'high'
      ? ['high', 'medium', 'low']
      : initialEffort === 'medium'
        ? ['medium', 'low']
        : ['low'];

  let currentMaxTokens = params.maxTokens ?? 16384;

  for (let step = 0; step < effortLadder.length; step++) {
    const effort = effortLadder[step];
    const body = await withRetry(async () => {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: getClaudeModel(),
          max_tokens: currentMaxTokens,
          system: [
            {
              type: 'text',
              text: params.systemStatic,
              cache_control: { type: 'ephemeral' },
            },
          ],
          messages: [
            {
              role: 'user',
              content: params.userBlocks,
            },
          ],
          output_config: {
            effort,
            format: {
              type: 'json_schema',
              schema: params.jsonSchema,
            },
          },
        }),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        const error = new Error(
          `Claude API lỗi HTTP ${res.status}: ${errText.slice(0, 300)}`
        ) as Error & { status?: number };
        error.status = res.status;
        throw error;
      }

      return (await res.json()) as {
        stop_reason?: string;
        content?: Array<{ type: string; text?: string }>;
      };
    });

    if (body.stop_reason === 'refusal') {
      throw new Error('Mô hình từ chối xử lý ảnh này (stop_reason = refusal).');
    }

    if (body.stop_reason === 'max_tokens') {
      // Automatically retry with larger token budget & lower thinking effort
      if (step < effortLadder.length - 1) {
        currentMaxTokens = Math.min(32768, Math.max(currentMaxTokens + 8192, 24000));
        continue;
      }
      throw new Error(
        'Phản hồi từ Claude vẫn vượt quá giới hạn max_tokens sau khi đã thử lại. Vui lòng kiểm tra ảnh hoặc thử lại.'
      );
    }

    const textBlock = body.content?.find((b) => b.type === 'text' && b.text)?.text;
    if (!textBlock) {
      throw new Error('Mô hình không trả về nội dung JSON hợp lệ.');
    }
    return JSON.parse(textBlock) as T;
  }

  throw new Error('Không nhận được phản hồi hợp lệ từ Claude API.');
}

// --- Unified Single-Pass Verbatim OCR + Structured Extraction (with Visual Calibration Few-Shot) ---

export interface ExtractedField {
  value: string;
  confidence: ConfidenceLevel;
  reason: string;
}

export interface UnifiedOcrOutput {
  is_valid_teaching_report: boolean;
  rejection_reason: string;
  verbatim_text: string;
  date: ExtractedField;
  class_name: ExtractedField;
  period: ExtractedField;
  unit: ExtractedField;
  lesson_content: ExtractedField;
  class_comment: ExtractedField;
  student_comments: Array<{
    student_name: string;
    comment: string;
    confidence: ConfidenceLevel;
    reason: string;
  }>;
}

function buildCalibrationExampleText(sample: CalibrationSample, index: number): string {
  const expectedJson = {
    date: sample.expected_date || '',
    class_name: sample.class_name || '',
    unit: sample.expected_unit || '',
    lesson_content: sample.expected_lesson_en || '',
    class_comment: sample.expected_class_en || '',
    student_comments: (sample.student_examples || []).map((s) => ({
      student_name: s.student_name,
      comment: s.comment_en,
    })),
  };
  return `Reference Handwriting Calibration Sample #${index + 1} (${sample.title}):\nHuman-verified extraction for the reference photo above:\n${JSON.stringify(expectedJson)}`;
}

/**
 * Chép nguyên văn + trích xuất 7 trường có cấu trúc trong MỘT lượt gọi Vision duy nhất.
 * - Hỗ trợ nhúng tối đa 2 ảnh mẫu chữ viết tay chuẩn (few-shot visual calibration) để nhận dạng chữ giáo viên chính xác hơn.
 * - TUYỆT ĐỐI không truyền danh sách học sinh của lớp ở bước này để chống bịa tên.
 */
export async function runUnifiedOcrAndExtract(params: {
  imageBase64: string;
  mimeType: string;
  passNumber?: 1 | 2;
  thinkingLevel?: ThinkingLevel;
  calibrationSamples?: CalibrationSample[];
}): Promise<UnifiedOcrOutput> {
  const passLabel = params.passNumber
    ? `Independent Pass ${params.passNumber}`
    : 'Primary High-Precision Pass';

  const systemPrompt = `You are a meticulous handwritten OCR specialist for English teaching reports written by foreign teachers in Vietnam.
You perform BOTH verbatim transcription AND structured extraction in a single careful pass.

STRICT RULES:
1. NEVER guess, invent, or silently fix spelling/grammar. Accuracy is paramount.
2. If any word or character is illegible or uncertain, write [?] in its place. Do NOT guess.
3. Keep ALL extracted text in original English verbatim. Do NOT translate into Vietnamese.
4. Keep student names EXACTLY as written in the image. Do NOT add Vietnamese accents or normalize student names.
5. If a field is not present in the image, return an empty string "".
6. If the target image is NOT a teaching/lesson report, OR is completely blurry/unreadable so that almost nothing can be read, set is_valid_teaching_report = false and explain clearly in Vietnamese in rejection_reason.
7. If Reference Handwriting Calibration Sample(s) are provided before the target photo, study the handwriting style, layout, and abbreviations shown in those verified samples, then transcribe ONLY the FINAL TARGET PHOTO.
8. For every structured field, assign confidence ("high", "medium", or "low") and write a concise Vietnamese reason if confidence is not "high" (or "" if high).
9. Fields to extract from the TARGET PHOTO:
   - verbatim_text: Complete top-to-bottom verbatim transcription of the target photo (with [?] for illegible words).
   - date: Date exactly as written (e.g. "18/11/2026", "18 Nov 2026", "November 18th").
   - class_name: Class label as written (e.g. "3A", "4B").
   - period: Period number as written (e.g. "2", "4").
   - unit: Lesson title / Unit name (verbatim English).
   - lesson_content: Lesson content / objectives covered (verbatim English).
   - class_comment: General comments about the whole class (verbatim English).
   - student_comments: Array of individual student notes, each with raw student_name and comment (verbatim English).`;

  const activeCalibration = (params.calibrationSamples ?? []).slice(0, 2);

  if (hasAnthropicKey()) {
    const userBlocks: Array<
      | { type: 'text'; text: string }
      | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } }
    > = [];

    activeCalibration.forEach((sample, idx) => {
      const parsed = parseDataUrl(sample.image_data_url);
      if (parsed) {
        userBlocks.push({
          type: 'image',
          source: { type: 'base64', media_type: parsed.mimeType, data: parsed.base64 },
        });
        userBlocks.push({
          type: 'text',
          text: buildCalibrationExampleText(sample, idx),
        });
      }
    });

    userBlocks.push({
      type: 'image',
      source: { type: 'base64', media_type: params.mimeType, data: params.imageBase64 },
    });
    userBlocks.push({
      type: 'text',
      text: `${passLabel}: Inspect ONLY this final target teaching report photo carefully from top to bottom. Produce verbatim_text and all structured JSON fields with [?] for any illegible word.`,
    });

    const fieldSchema = {
      type: 'object',
      additionalProperties: false,
      properties: {
        value: { type: 'string' },
        confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
        reason: { type: 'string' },
      },
      required: ['value', 'confidence', 'reason'],
    };

    return callAnthropicStructured<UnifiedOcrOutput>({
      systemStatic: systemPrompt,
      userBlocks,
      maxTokens: 16384,
      effort: 'high',
      jsonSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          is_valid_teaching_report: { type: 'boolean' },
          rejection_reason: { type: 'string' },
          verbatim_text: { type: 'string' },
          date: fieldSchema,
          class_name: fieldSchema,
          period: fieldSchema,
          unit: fieldSchema,
          lesson_content: fieldSchema,
          class_comment: fieldSchema,
          student_comments: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                student_name: { type: 'string' },
                comment: { type: 'string' },
                confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
                reason: { type: 'string' },
              },
              required: ['student_name', 'comment', 'confidence', 'reason'],
            },
          },
        },
        required: [
          'is_valid_teaching_report',
          'rejection_reason',
          'verbatim_text',
          'date',
          'class_name',
          'period',
          'unit',
          'lesson_content',
          'class_comment',
          'student_comments',
        ],
      },
    });
  }

  return withRetry(async () => {
    const ai = getGeminiClient();
    const parts: Array<{ inlineData: { mimeType: string; data: string } } | { text: string }> = [];

    activeCalibration.forEach((sample, idx) => {
      const parsed = parseDataUrl(sample.image_data_url);
      if (parsed) {
        parts.push({ inlineData: { mimeType: parsed.mimeType, data: parsed.base64 } });
        parts.push({ text: buildCalibrationExampleText(sample, idx) });
      }
    });

    parts.push({ inlineData: { mimeType: params.mimeType, data: params.imageBase64 } });
    parts.push({
      text: `${passLabel}: Inspect ONLY this final target teaching report photo carefully from top to bottom. Produce verbatim_text and all structured JSON fields with [?] for any illegible word.`,
    });

    const fieldSchema = {
      type: Type.OBJECT,
      properties: {
        value: { type: Type.STRING },
        confidence: { type: Type.STRING, enum: ['high', 'medium', 'low'] },
        reason: { type: Type.STRING },
      },
      required: ['value', 'confidence', 'reason'],
    };

    const response = await ai.models.generateContent({
      model: getGeminiModel(),
      contents: { parts },
      config: {
        systemInstruction: systemPrompt,
        thinkingConfig: { thinkingLevel: params.thinkingLevel ?? ThinkingLevel.MEDIUM },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            is_valid_teaching_report: { type: Type.BOOLEAN },
            rejection_reason: { type: Type.STRING },
            verbatim_text: { type: Type.STRING },
            date: fieldSchema,
            class_name: fieldSchema,
            period: fieldSchema,
            unit: fieldSchema,
            lesson_content: fieldSchema,
            class_comment: fieldSchema,
            student_comments: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  student_name: { type: Type.STRING },
                  comment: { type: Type.STRING },
                  confidence: { type: Type.STRING, enum: ['high', 'medium', 'low'] },
                  reason: { type: Type.STRING },
                },
                required: ['student_name', 'comment', 'confidence', 'reason'],
              },
            },
          },
          required: [
            'is_valid_teaching_report',
            'rejection_reason',
            'verbatim_text',
            'date',
            'class_name',
            'period',
            'unit',
            'lesson_content',
            'class_comment',
            'student_comments',
          ],
        },
      },
    });

    const finishReason = response.candidates?.[0]?.finishReason;
    if (finishReason === 'MAX_TOKENS') {
      throw new Error('Phản hồi OCR vượt giới hạn độ dài (MAX_TOKENS).');
    }
    if (finishReason === 'SAFETY' || finishReason === 'RECITATION') {
      throw new Error(`Mô hình từ chối đọc ảnh (${finishReason}).`);
    }

    const raw = (response.text ?? '').trim();
    if (!raw) throw new Error('Mô hình trả về phản hồi rỗng khi đọc báo giảng.');
    return JSON.parse(raw) as UnifiedOcrOutput;
  });
}

// --- Batch Student Candidate Rerank (1 single image call for ALL ambiguous names in a report!) ---

export interface BatchRerankQuery {
  index: number;
  rawStudentName: string;
  commentContext: string;
}

export async function runBatchStudentCandidateRerank(params: {
  imageBase64: string;
  mimeType: string;
  queries: BatchRerankQuery[];
  classStudents: Student[];
}): Promise<Map<number, string[]>> {
  const resultMap = new Map<number, string[]>();
  if (params.queries.length === 0 || params.classStudents.length === 0) {
    return resultMap;
  }

  const rosterText = params.classStudents
    .map(
      (s) =>
        `ID="${s.id}" | Họ tên: ${s.full_name}${s.other_name ? ` | Tên gọi khác: ${s.other_name}` : ''}`
    )
    .join('\n');

  const queryListText = params.queries
    .map(
      (q) =>
        `- index=${q.index} | Tên viết tay: "${q.rawStudentName}" | Ngữ cảnh nhận xét: "${q.commentContext}"`
    )
    .join('\n');

  const systemPrompt = `You inspect ALL ambiguous handwritten student names in a teaching report photo in ONE single pass and rank the most likely matching student IDs from the provided class roster for each query index.
STRICT RULES:
1. You may ONLY return exact string IDs that appear in the provided roster list.
2. For each query index, order from most likely to least likely (at most 5 IDs).
3. If none of the students plausibly match a query, return an empty array [] for that index.`;

  const userText = `Ambiguous Student Name Queries:\n${queryListText}\n\nClass Roster:\n${rosterText}\n\nInspect the handwriting in the image and rank candidate string IDs for every query index.`;

  let rawResults: Array<{ index: number; ranked_student_ids: string[] }> = [];

  if (hasAnthropicKey()) {
    const res = await callAnthropicStructured<{
      results: Array<{ index: number; ranked_student_ids: string[] }>;
    }>({
      systemStatic: systemPrompt,
      userBlocks: [
        {
          type: 'image',
          source: { type: 'base64', media_type: params.mimeType, data: params.imageBase64 },
        },
        { type: 'text', text: userText },
      ],
      jsonSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          results: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                index: { type: 'integer' },
                ranked_student_ids: {
                  type: 'array',
                  items: { type: 'string' },
                },
              },
              required: ['index', 'ranked_student_ids'],
            },
          },
        },
        required: ['results'],
      },
      maxTokens: 4096,
      effort: 'medium',
    });
    rawResults = res.results ?? [];
  } else {
    rawResults = await withRetry(async () => {
      const ai = getGeminiClient();
      const response = await ai.models.generateContent({
        model: getGeminiModel(),
        contents: {
          parts: [
            { inlineData: { mimeType: params.mimeType, data: params.imageBase64 } },
            { text: userText },
          ],
        },
        config: {
          systemInstruction: systemPrompt,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              results: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    index: { type: Type.INTEGER },
                    ranked_student_ids: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                  },
                  required: ['index', 'ranked_student_ids'],
                },
              },
            },
            required: ['results'],
          },
        },
      });
      const raw = (response.text ?? '{}').trim();
      const parsed = JSON.parse(raw) as {
        results?: Array<{ index: number; ranked_student_ids: string[] }>;
      };
      return Array.isArray(parsed.results) ? parsed.results : [];
    });
  }

  for (const item of rawResults) {
    if (typeof item.index === 'number' && Array.isArray(item.ranked_student_ids)) {
      resultMap.set(item.index, item.ranked_student_ids);
    }
  }
  return resultMap;
}

// --- Fast Vietnamese Translation with Translation Memory + Fixed Glossary ---

export interface TranslationBatchInput {
  lesson_content_en: string;
  class_comment_en: string;
  student_comments: Array<{ index: number; student_name: string; comment_en: string }>;
  lessonExamples: TranslationMemoryEntry[];
  classExamples: TranslationMemoryEntry[];
  studentExamples: TranslationMemoryEntry[];
  glossary: GlossaryTerm[];
}

export interface TranslationBatchOutput {
  lesson_content_vi: string;
  class_comment_vi: string;
  student_comments_vi: Array<{ index: number; comment_vi: string }>;
}

export async function runVietnameseTranslation(
  input: TranslationBatchInput
): Promise<TranslationBatchOutput> {
  const glossarySection =
    input.glossary.length > 0
      ? input.glossary
          .map((g) => `- "${g.term_en}" => "${g.translation_vi}"${g.notes ? ` (${g.notes})` : ''}`)
          .join('\n')
      : '(Chưa có thuật ngữ cố định)';

  const systemPrompt = `Bạn là chuyên viên học vụ người Việt chuyên biên dịch báo giảng và nhận xét học sinh tiếng Anh sang tiếng Việt cho phụ huynh và hệ thống quản lý lớp học.

NGUYÊN TẮC DỊCH BẮT BUỘC:
1. Văn phong tự nhiên, ấm áp, chuẩn mực như giáo viên người Việt viết báo giảng / nhận xét gửi phụ huynh. Không dịch từng chữ (word-by-word), không thêm bớt ý.
2. GIỮ NGUYÊN tên học sinh, tên bài học (Unit), và các từ vựng tiếng Anh đang được dạy trong ngoặc đơn/ngoặc kép.
3. Nếu nguyên văn có ký hiệu [?], GIỮ NGUYÊN [?] tại đúng vị trí tương ứng trong bản dịch — tuyệt đối không tự đoán.
4. Nếu nguyên văn rỗng, trả về chuỗi rỗng "".
5. BẢNG THUẬT NGỮ CỐ ĐỊNH (bắt buộc dịch đúng theo bảng nếu xuất hiện):
${glossarySection}`;

  const formatExamples = (title: string, items: TranslationMemoryEntry[]) => {
    if (items.length === 0) return '';
    return (
      `### Ví dụ văn phong đã duyệt (${title}):\n` +
      items.map((e) => `EN: ${e.source_en}\nVI: ${e.target_vi}`).join('\n---\n')
    );
  };

  const userPrompt = [
    formatExamples('Nội dung bài dạy', input.lessonExamples),
    formatExamples('Nhận xét chung về lớp', input.classExamples),
    formatExamples('Nhận xét từng học sinh', input.studentExamples),
    `### DỮ LIỆU CẦN DỊCH:
- Nội dung bài dạy (EN): ${JSON.stringify(input.lesson_content_en)}
- Nhận xét chung về lớp (EN): ${JSON.stringify(input.class_comment_en)}
- Nhận xét từng học sinh (EN): ${JSON.stringify(input.student_comments)}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  if (hasAnthropicKey()) {
    return callAnthropicStructured<TranslationBatchOutput>({
      systemStatic: systemPrompt,
      userBlocks: [{ type: 'text', text: userPrompt }],
      maxTokens: 12288,
      effort: 'medium',
      jsonSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          lesson_content_vi: { type: 'string' },
          class_comment_vi: { type: 'string' },
          student_comments_vi: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                index: { type: 'integer' },
                comment_vi: { type: 'string' },
              },
              required: ['index', 'comment_vi'],
            },
          },
        },
        required: ['lesson_content_vi', 'class_comment_vi', 'student_comments_vi'],
      },
    });
  }

  return withRetry(async () => {
    const ai = getGeminiClient();
    const response = await ai.models.generateContent({
      model: getGeminiModel(),
      contents: userPrompt,
      config: {
        systemInstruction: systemPrompt,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            lesson_content_vi: { type: Type.STRING },
            class_comment_vi: { type: Type.STRING },
            student_comments_vi: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  index: { type: Type.INTEGER },
                  comment_vi: { type: Type.STRING },
                },
                required: ['index', 'comment_vi'],
              },
            },
          },
          required: ['lesson_content_vi', 'class_comment_vi', 'student_comments_vi'],
        },
      },
    });

    const raw = (response.text ?? '{}').trim();
    return JSON.parse(raw) as TranslationBatchOutput;
  });
}
