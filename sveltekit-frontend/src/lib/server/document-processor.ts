/**
 * Document Processor — unified entry point for the evidence extraction pipeline.
 *
 * Caller-facing facade over the existing extractors in `evidence/upload/+server.ts`.
 * Routes each file type to the right extraction stack:
 *
 *   PDF        → pdfParse → Granite-Docling (if Docling available) → OCR fallback
 *   Image      → Granite-Docling image → Gemma4 VLM fallback → OCR
 *   Audio      → Whisper / Docling ASR
 *   Text/HTML  → passthrough
 *   PNG        → PNG metadata recovery (extractLegalMetadata) → then image path
 *
 * After extraction:  legal chunking → section detection → embeddings
 *
 * Depends on: vlm-document-analyzer.ts (Layer 2.2), model-router.ts (Layer 1.2)
 */

import { createHash } from 'node:crypto';
import { analyzeWithVlm } from './ai/vlm-document-analyzer.js';
import { analyzeTextHeuristics, planDocumentRoute, type DocumentRoutingPlan } from './document-routing-policy-v1.js';
import { countEg2DocumentTokens, countEg2Tokens } from './eg2-token-counter.js';

// ─── Types ────────────────────────────────────────────────────────────────────

/**
 * Typed rejection for input that cannot produce trustworthy text.
 * - EMPTY_INPUT: zero-byte buffer, any file type.
 * - PDF_PARSE_FAILED: pdf-parse threw (damaged, truncated, not a PDF, password).
 *   Never sent to the VLM. `parserCode` and `cause` keep the parser reason.
 * - BINARY_CONTENT: a text-typed file contains NUL bytes (UTF-16 with a BOM is exempt).
 */
export type DocumentProcessingErrorCode = 'EMPTY_INPUT' | 'PDF_PARSE_FAILED' | 'BINARY_CONTENT';

export class DocumentProcessingError extends Error {
  readonly code: DocumentProcessingErrorCode;
  /** Parser-specific code when available (e.g. pdf-parse `INVALID_PDF`). */
  readonly parserCode?: string;
  readonly cause?: unknown;

  constructor(code: DocumentProcessingErrorCode, message: string, options: { parserCode?: string; cause?: unknown } = {}) {
    super(message);
    this.name = 'DocumentProcessingError';
    this.code = code;
    this.parserCode = options.parserCode;
    this.cause = options.cause;
  }
}

export interface ProcessDocumentInput {
  buffer: Buffer;
  fileName: string;
  mimeType: string;
  /** Optional evidence ID — used for embedding cache key namespacing */
  evidenceId?: string;
  /** Skip embedding step (useful for dry-run / metadata-only extraction) */
  skipEmbedding?: boolean;
}

export interface ExtractedChunk {
  text: string;
  index: number;
  tokenCount: number;
  sectionPath?: string;
  citations?: string[];
  pageNumber?: number;
}

/** Where one PDF page's text sits inside `rawText` (UTF-16 offsets, end exclusive). */
export interface PageSpan {
  pageNumber: number;
  start: number;
  end: number;
}

/** Pages appear in order in the extracted text. Returns nothing if any page cannot be found. */
function locatePageSpans(text: string, pages: Array<{ pageNumber: number; text: string }>): PageSpan[] {
  const spans: PageSpan[] = [];
  let from = 0;
  for (const page of pages) {
    if (!page.text.trim()) continue;
    const start = text.indexOf(page.text, from);
    if (start < 0) return [];
    from = start + page.text.length;
    spans.push({ pageNumber: page.pageNumber, start, end: from });
  }
  return spans;
}

export interface ProcessDocumentResult {
  /** PDF text-layer extraction only; absent for every other method. */
  pageSpans?: PageSpan[];
  /** SHA-256 of the exact input bytes, `sha256:<64 lowercase hex>` (additive). */
  source_revision: string;
  /** Full extracted plain text (joined from all chunks) */
  rawText: string;
  chunks: ExtractedChunk[];
  /** Granite-Docling structured blocks if available */
  doclingBlocks?: Record<string, unknown>[];
  /** Embedding vectors per chunk (same order as chunks[]) */
  embeddings?: number[][];
  /** Which extraction method succeeded */
  extractionMethod: string;
  /** Whether VLM was used */
  usedVlm: boolean;
  /** PNG embedded legal metadata (if .png file with embedded YorHA data) */
  pngLegalMetadata?: Record<string, unknown>;
  /** Observe-only routing plan (exact EG2 tokens). Does not change chunking or embedding. */
  routingPlan?: DocumentRoutingPlan;
}

// ─── MIME helpers ─────────────────────────────────────────────────────────────

function isPdf(mimeType: string, fileName: string): boolean {
  return mimeType === 'application/pdf' || fileName.toLowerCase().endsWith('.pdf');
}

function isImage(mimeType: string): boolean {
  return mimeType.startsWith('image/');
}

function isPng(mimeType: string, fileName: string): boolean {
  return mimeType === 'image/png' || fileName.toLowerCase().endsWith('.png');
}

function isAudio(mimeType: string): boolean {
  return mimeType.startsWith('audio/');
}

function isVideo(mimeType: string, fileName?: string): boolean {
  if (mimeType.startsWith('video/')) return true;
  if (fileName && /\.(mp4|mkv|webm|avi|mov)$/i.test(fileName)) return true;
  return false;
}

// ─── Extraction steps ─────────────────────────────────────────────────────────

function isDocx(mimeType: string, fileName: string): boolean {
  return mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' || fileName.toLowerCase().endsWith('.docx');
}

/** A DOCX is a ZIP: decoding its bytes as text gives noise, so a parse failure throws. */
async function extractDocx(buffer: Buffer) {
  const { default: mammoth } = await import('mammoth');
  const result = await mammoth.extractRawText({ buffer });
  return { text: result.value, method: 'mammoth' };
}

async function extractPdf(buffer: Buffer, fileName: string, mimeType: string) {
  // pdf-parse first (fast, text-only). A thrown parser error means the file is
  // damaged or not a PDF: fail typed and never send it to the VLM.
  const { parsePdfBuffer, PdfParseError } = await import('$lib/server/pdf/pdf-parser.js');
  let result: Awaited<ReturnType<typeof parsePdfBuffer>>;
  try {
    result = await parsePdfBuffer(buffer);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    const parserCode = err instanceof PdfParseError ? err.code : undefined;
    throw new DocumentProcessingError(
      'PDF_PARSE_FAILED',
      `PDF could not be parsed (${parserCode ?? 'UNKNOWN'}): ${reason}`,
      { parserCode, cause: err }
    );
  }
  if (result.text?.trim().length > 50) {
    return {
      text: result.text,
      method: 'pdf-parse',
      doclingBlocks: undefined,
      pageSpans: locatePageSpans(result.text, result.pages ?? []),
    };
  }

  // Parsed with little or no text layer → scanned PDF → VLM path
  const vlm = await analyzeWithVlm(buffer, fileName, mimeType);
  return {
    text: vlm.text,
    method: `vlm:${vlm.method}`,
    doclingBlocks: vlm.doclingBlocks,
    usedVlm: true,
  };
}

async function extractImage(buffer: Buffer, fileName: string, mimeType: string) {
  // Try PNG metadata recovery first (may contain embedded prior analysis)
  let pngLegalMetadata: Record<string, unknown> | undefined;
  if (isPng(mimeType, fileName)) {
    try {
      const { extractLegalMetadata } = await import(
        '$lib/server/png-embed-extractor.js'
      );
      const meta = await extractLegalMetadata(buffer);
      if (meta) pngLegalMetadata = meta as Record<string, unknown>;
    } catch { /* no embedded metadata */ }
  }

  // VLM extraction
  const vlm = await analyzeWithVlm(buffer, fileName, mimeType);

  // OCR fallback if VLM failed
  let text = vlm.text;
  let method = `vlm:${vlm.method}`;
  if (!text) {
    try {
      const { extractTextHybrid } = await import(
        '$lib/server/ocr/hybrid.js'
      );
      const ocrResult = await extractTextHybrid(buffer, fileName);
      text = ocrResult.text;
      method = 'ocr:hybrid';
    } catch { /* best-effort */ }
  }

  return {
    text,
    method,
    doclingBlocks: vlm.doclingBlocks,
    pngLegalMetadata,
    usedVlm: vlm.method !== 'none',
  };
}

async function extractAudio(buffer: Buffer): Promise<{ text: string; method: string }> {
  try {
    const { transcribeAudio } = await import('$lib/server/docling.js');
    const docResult = await transcribeAudio(buffer, 'audio/wav');
    return { text: docResult.fullText ?? '', method: 'docling-asr' };
  } catch { /* fall through */ }

  try {
    const whisper = await import('nodejs-whisper');
    const fn = (whisper as unknown as { default: (b: Buffer) => Promise<unknown> }).default ?? whisper;
    const result = await (fn as (b: Buffer) => Promise<unknown>)(buffer);
    return { text: typeof result === 'string' ? result : '', method: 'whisper' };
  } catch {
    return { text: '', method: 'none' };
  }
}

async function extractVideo(buffer: Buffer, fileName: string): Promise<{ text: string; method: string }> {
  const { writeFile, rm } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { randomUUID } = await import('node:crypto');
  const tmpVideoPath = join(tmpdir(), `doc-proc-video-${randomUUID()}-${fileName || 'video.mp4'}`);
  await writeFile(tmpVideoPath, buffer);

  try {
    const { detectVideoAndAudioStreamsV1 } = await import(
      '$lib/server/features/evidence/video/storyboard-manifest-contract-v1.js'
    );
    const probe = await detectVideoAndAudioStreamsV1(tmpVideoPath);

    if (probe.hasAudioStream) {
      try {
        const { extractAudioTrack, transcribeVideoAudio } = await import(
          '$lib/server/features/evidence/video/transcript-service.js'
        );
        const audioPath = await extractAudioTrack(tmpVideoPath);
        const transcript = await transcribeVideoAudio(audioPath, randomUUID());
        if (transcript.text && transcript.text.trim().length > 0) {
          return { text: transcript.text.trim(), method: 'video:whisper' };
        }
      } catch {
        // Fallback to visual description if audio transcription fails
      }
    }

    return {
      text: `Visual-only recording: silent video evidence (${fileName || 'video.mp4'}). No spoken audio detected.`,
      method: 'video:silent-keyframe'
    };
  } catch {
    return {
      text: `Video evidence recording (${fileName || 'video.mp4'}). Video stream processed.`,
      method: 'video:stream-fallback'
    };
  } finally {
    await rm(tmpVideoPath, { force: true }).catch(() => {});
  }
}

/**
 * Decode a text-typed buffer. A UTF-16 BOM (LE or BE) decodes as UTF-16.
 * Any other NUL byte means binary content (PNG, ZIP, executable, ...) and is rejected.
 */
function decodeTextBuffer(buffer: Buffer, fileName: string): string {
  const name = fileName || 'document';
  const hasUtf16LeBom = buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe;
  const hasUtf16BeBom = buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff;
  if (hasUtf16LeBom || hasUtf16BeBom) {
    const body = buffer.subarray(2);
    if (body.length % 2 !== 0) {
      throw new DocumentProcessingError('BINARY_CONTENT', `${name} has a UTF-16 BOM but an odd byte count; not valid UTF-16 text`);
    }
    if (hasUtf16LeBom) return body.toString('utf16le');
    return Buffer.from(body).swap16().toString('utf16le');
  }
  if (buffer.includes(0x00)) {
    throw new DocumentProcessingError('BINARY_CONTENT', `${name} contains NUL bytes and is binary, not text`);
  }
  return buffer.toString('utf-8');
}

async function extractText(buffer: Buffer, fileName: string): Promise<{ text: string; method: string }> {
  return { text: decodeTextBuffer(buffer, fileName), method: 'passthrough' };
}

// ─── Chunking ─────────────────────────────────────────────────────────────────

async function chunkText(
  text: string,
  doclingBlocks?: Record<string, unknown>[]
): Promise<ExtractedChunk[]> {
  const { chunkLegalDocument } = await import('$lib/server/indexer/legal-chunker.js');
  // This caller sends bare chunk text through generateEmbeddings with its
  // default unprompted recipe, so count exactly that payload plus tokenizer
  // special tokens. Tokenizer failures and over-budget words propagate; an
  // estimate fallback must never make a chunk eligible for embedding.
  const chunks = chunkLegalDocument(text, {
    doclingBlocks: doclingBlocks as any,
    countTokens: countEg2Tokens,
  });
  return chunks.map((c: any, i: number) => ({
    text: c.text ?? c.content ?? '',
    index: i,
    tokenCount: c.tokenCount,
    sectionPath: c.sectionPath,
    citations: c.citations,
    pageNumber: c.pageNumber,
  }));
}

// ─── Embedding ────────────────────────────────────────────────────────────────

async function embedChunks(chunks: ExtractedChunk[]): Promise<number[][]> {
  try {
    const { embedTexts } = await import('$lib/server/batch-embedder.js');
    const vecs = await embedTexts(chunks.map(c => c.text));
    return (vecs as unknown as Array<Float32Array | number[]>).map(v => Array.from(v));
  } catch {
    return chunks.map(() => []);
  }
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Process a document through the full extraction pipeline.
 *
 * @example
 * const result = await processDocument({
 *   buffer,
 *   fileName: 'contract.pdf',
 *   mimeType: 'application/pdf',
 *   evidenceId: caseEvidenceId,
 * });
 * // result.chunks → ready for vector storage
 * // result.embeddings → parallel array of 768-dim vectors
 */
export async function processDocument(input: ProcessDocumentInput): Promise<ProcessDocumentResult> {
  const { buffer, fileName, mimeType, skipEmbedding = false } = input;

  if (buffer.length === 0) {
    throw new DocumentProcessingError('EMPTY_INPUT', `${fileName || 'document'} is empty (0 bytes)`);
  }
  const source_revision = `sha256:${createHash('sha256').update(buffer).digest('hex')}`;

  let rawText = '';
  let extractionMethod = 'unknown';
  let doclingBlocks: Record<string, unknown>[] | undefined;
  let pngLegalMetadata: Record<string, unknown> | undefined;
  let usedVlm = false;
  let pageSpans: PageSpan[] | undefined;

  // ── Step 1: Extract text ──
  if (isPdf(mimeType, fileName)) {
    const r = await extractPdf(buffer, fileName, mimeType);
    rawText = r.text;
    extractionMethod = r.method;
    doclingBlocks = r.doclingBlocks;
    usedVlm = r.usedVlm ?? false;
    pageSpans = r.pageSpans;
  } else if (isImage(mimeType)) {
    const r = await extractImage(buffer, fileName, mimeType);
    rawText = r.text;
    extractionMethod = r.method;
    doclingBlocks = r.doclingBlocks;
    pngLegalMetadata = r.pngLegalMetadata;
    usedVlm = r.usedVlm;
  } else if (isAudio(mimeType)) {
    const r = await extractAudio(buffer);
    rawText = r.text;
    extractionMethod = r.method;
  } else if (isVideo(mimeType, fileName)) {
    const r = await extractVideo(buffer, fileName);
    rawText = r.text;
    extractionMethod = r.method;
  } else if (isDocx(mimeType, fileName)) {
    const r = await extractDocx(buffer);
    rawText = r.text;
    extractionMethod = r.method;
  } else {
    const r = await extractText(buffer, fileName);
    rawText = r.text;
    extractionMethod = r.method;
  }

  // ── Step 2: Chunk ──
  const chunks = await chunkText(rawText, doclingBlocks);

  // ── Step 3: Embed (optional) ──
  const embeddings = skipEmbedding ? undefined : await embedChunks(chunks);

  // ── Observe-only routing plan (exact EG2 tokens, canonical recipe) ──
  let routingPlan: DocumentRoutingPlan | undefined;
  try {
    const heuristics = analyzeTextHeuristics(rawText);
    routingPlan = planDocumentRoute({
      mimeType,
      fileName,
      tokenCount: countEg2DocumentTokens(fileName, rawText),
      // For PDFs, the extracted text length stands in for the text-layer size.
      pdfTextCharacters: isPdf(mimeType, fileName) ? heuristics.characterCount : null,
      heuristics,
    });
  } catch (err) {
    console.warn('[DocumentProcessor] routing plan skipped:', err instanceof Error ? err.message : err);
  }

  return {
    source_revision,
    ...(pageSpans?.length ? { pageSpans } : {}),
    rawText,
    chunks,
    doclingBlocks,
    embeddings,
    extractionMethod,
    usedVlm,
    pngLegalMetadata,
    routingPlan,
  };
}
