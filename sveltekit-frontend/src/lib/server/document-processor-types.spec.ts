// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';

vi.mock('$lib/server/env.server.js', () => ({ ENV: {} }));
// The VLM must never run in these fixtures: any call throws, so a network/model path fails loudly.
vi.mock('./ai/vlm-document-analyzer.js', () => ({
	analyzeWithVlm: vi.fn(async () => {
		throw new Error('VLM called in a text-layer fixture');
	})
}));

import { createHash } from 'node:crypto';
import { DocumentProcessingError, processDocument } from './document-processor.js';

async function rejectionOf(p: Promise<unknown>): Promise<DocumentProcessingError> {
	const err = await p.then(() => null, (e: unknown) => e);
	expect(err).toBeInstanceOf(DocumentProcessingError);
	return err as DocumentProcessingError;
}
import { analyzeWithVlm } from './ai/vlm-document-analyzer.js';
import { parsePdfBuffer } from './pdf/pdf-parser.js';

const sentence = 'The witness signed the lease on May 3.';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const PDF_TEXT = 'The witness signed the lease on May 3 in the presence of two notaries and a clerk.';

/** Minimal valid one-page PDF with a Helvetica text layer and a computed xref table. */
function onePagePdf(text: string): Buffer {
	const escaped = text.replace(/[()\\]/g, (c) => `\\${c}`);
	const stream = `BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET`;
	const objects = [
		'<< /Type /Catalog /Pages 2 0 R >>',
		'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
		'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
		`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
		'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
	];
	let out = '%PDF-1.4\n';
	const offsets: number[] = [];
	objects.forEach((body, i) => {
		offsets.push(Buffer.byteLength(out, 'latin1'));
		out += `${i + 1} 0 obj\n${body}\nendobj\n`;
	});
	const xrefOffset = Buffer.byteLength(out, 'latin1');
	out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`;
	out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
	return Buffer.from(out, 'latin1');
}

async function docx(text: string): Promise<Buffer> {
	const zip = new JSZip();
	zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
	zip.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
	zip.file('word/document.xml', `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`);
	return zip.generateAsync({ type: 'nodebuffer' });
}

describe('document text extraction by type', () => {
	beforeEach(() => {
		vi.mocked(analyzeWithVlm).mockClear();
	});

	it('reads DOCX paragraphs instead of ZIP bytes', async () => {
		const result = await processDocument({ buffer: await docx(sentence), fileName: 'lease.docx', mimeType: DOCX, skipEmbedding: true });
		expect(result.extractionMethod).toBe('mammoth');
		expect(result.rawText.trim()).toBe(sentence);
	});

	it('fails on a damaged DOCX rather than returning noise', async () => {
		await expect(processDocument({ buffer: Buffer.from('PK not a zip'), fileName: 'bad.docx', mimeType: DOCX, skipEmbedding: true })).rejects.toThrow();
	});

	it.each([['notes.txt', 'text/plain'], ['notes.md', 'text/markdown'], ['page.html', 'text/html']])('keeps the text of %s', async (fileName, mimeType) => {
		const result = await processDocument({ buffer: Buffer.from(sentence), fileName, mimeType, skipEmbedding: true });
		expect(result.rawText).toContain(sentence);
	});

	it('extracts a one-page PDF text layer through pdf-parse without the VLM', async () => {
		const result = await processDocument({ buffer: onePagePdf(PDF_TEXT), fileName: 'lease.pdf', mimeType: 'application/pdf', skipEmbedding: true });
		expect(result.extractionMethod).toBe('pdf-parse');
		expect(result.usedVlm).toBe(false);
		expect(result.rawText).toContain(PDF_TEXT);
		const [span] = result.pageSpans ?? [];
		expect(span?.pageNumber).toBe(1);
		expect(result.rawText.slice(span!.start, span!.end)).toContain(PDF_TEXT);
		expect(analyzeWithVlm).not.toHaveBeenCalled();
	});

	it('falls back to the VLM when the PDF parses but its text layer is under the 50-character threshold (scanned PDF)', async () => {
		vi.mocked(analyzeWithVlm).mockResolvedValueOnce({ text: 'Scanned lease text from the VLM', method: 'test-vlm', doclingBlocks: undefined } as unknown as Awaited<ReturnType<typeof analyzeWithVlm>>);
		const result = await processDocument({ buffer: onePagePdf('Scan only.'), fileName: 'scan.pdf', mimeType: 'application/pdf', skipEmbedding: true });
		expect(analyzeWithVlm).toHaveBeenCalledTimes(1);
		expect(result.usedVlm).toBe(true);
		expect(result.extractionMethod).toBe('vlm:test-vlm');
		expect(result.rawText).toBe('Scanned lease text from the VLM');
	});

	it('keeps the page-1 span in the pdf-parser adapter', async () => {
		const parsed = await parsePdfBuffer(onePagePdf(PDF_TEXT));
		expect(parsed.pageCount).toBe(1);
		expect(parsed.pages).toHaveLength(1);
		expect(parsed.pages[0].pageNumber).toBe(1);
		expect(parsed.pages[0].text).toContain(PDF_TEXT);
	});

	it('returns chunks whose text is a verbatim slice of the extracted text (DOCX)', async () => {
		const result = await processDocument({ buffer: await docx(sentence), fileName: 'lease.docx', mimeType: DOCX, skipEmbedding: true });
		expect(result.chunks.length).toBeGreaterThan(0);
		for (const chunk of result.chunks) {
			expect(result.rawText).toContain(chunk.text);
		}
	});

	it('rejects an empty DOCX buffer with EMPTY_INPUT', async () => {
		const err = await rejectionOf(processDocument({ buffer: Buffer.alloc(0), fileName: 'empty.docx', mimeType: DOCX, skipEmbedding: true }));
		expect(err.code).toBe('EMPTY_INPUT');
	});

	it.each([['empty.txt', 'text/plain'], ['empty.md', 'text/markdown'], ['empty.html', 'text/html'], ['empty.pdf', 'application/pdf']])('rejects a zero-byte %s with EMPTY_INPUT', async (fileName, mimeType) => {
		const err = await rejectionOf(processDocument({ buffer: Buffer.alloc(0), fileName, mimeType, skipEmbedding: true }));
		expect(err.code).toBe('EMPTY_INPUT');
		expect(analyzeWithVlm).not.toHaveBeenCalled();
	});

	it.each([['binary.txt', 'text/plain'], ['binary.md', 'text/markdown'], ['binary.html', 'text/html']])('rejects 256 raw binary bytes labelled %s with BINARY_CONTENT', async (fileName, mimeType) => {
		const bytes = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
		const err = await rejectionOf(processDocument({ buffer: bytes, fileName, mimeType, skipEmbedding: true }));
		expect(err.code).toBe('BINARY_CONTENT');
	});

	it('rejects a PNG signature labelled as .txt with BINARY_CONTENT', async () => {
		const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
		const err = await rejectionOf(processDocument({ buffer: png, fileName: 'image.txt', mimeType: 'text/plain', skipEmbedding: true }));
		expect(err.code).toBe('BINARY_CONTENT');
	});

	it('keeps a UTF-16LE text file with a BOM as decoded text', async () => {
		const text = 'Lease signed on May 3.';
		const buf = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
		const result = await processDocument({ buffer: buf, fileName: 'utf16le.txt', mimeType: 'text/plain', skipEmbedding: true });
		expect(result.extractionMethod).toBe('passthrough');
		expect(result.rawText).toBe(text);
	});

	it('keeps a UTF-16BE text file with a BOM as decoded text', async () => {
		const text = 'Lease signed on May 3.';
		const le = Buffer.from(text, 'utf16le');
		const be = Buffer.from(le).swap16();
		const buf = Buffer.concat([Buffer.from([0xfe, 0xff]), be]);
		const result = await processDocument({ buffer: buf, fileName: 'utf16be.md', mimeType: 'text/markdown', skipEmbedding: true });
		expect(result.rawText).toBe(text);
	});

	it('rejects a UTF-16 BOM file with an odd byte count with BINARY_CONTENT', async () => {
		const buf = Buffer.from([0xff, 0xfe, 0x41]);
		const err = await rejectionOf(processDocument({ buffer: buf, fileName: 'odd.txt', mimeType: 'text/plain', skipEmbedding: true }));
		expect(err.code).toBe('BINARY_CONTENT');
	});

	it('returns source_revision as sha256 of the exact input bytes', async () => {
		const buf = Buffer.from(sentence, 'utf-8');
		const result = await processDocument({ buffer: buf, fileName: 'notes.txt', mimeType: 'text/plain', skipEmbedding: true });
		const expected = `sha256:${createHash('sha256').update(buf).digest('hex')}`;
		expect(result.source_revision).toBe(expected);
		expect(result.source_revision).toMatch(/^sha256:[0-9a-f]{64}$/);
	});

	it('computes source_revision over the BOM-bearing bytes, not the decoded text', async () => {
		const text = 'Lease signed on May 3.';
		const buf = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
		const result = await processDocument({ buffer: buf, fileName: 'utf16le.txt', mimeType: 'text/plain', skipEmbedding: true });
		expect(result.source_revision).toBe(`sha256:${createHash('sha256').update(buf).digest('hex')}`);
	});

	it('rejects a zero-byte PDF at the pdf-parser adapter', async () => {
		await expect(parsePdfBuffer(Buffer.alloc(0))).rejects.toThrow('not a valid PDF');
	});

	it('rejects a truncated PDF at the pdf-parser adapter', async () => {
		const full = onePagePdf(PDF_TEXT);
		await expect(parsePdfBuffer(full.subarray(0, Math.floor(full.length / 2)))).rejects.toThrow('not a valid PDF');
	});

	it('rejects a truncated PDF with PDF_PARSE_FAILED, keeps the parser code, and never calls the VLM', async () => {
		const full = onePagePdf(PDF_TEXT);
		const err = await rejectionOf(processDocument({ buffer: full.subarray(0, Math.floor(full.length / 2)), fileName: 'cut.pdf', mimeType: 'application/pdf', skipEmbedding: true }));
		expect(err.code).toBe('PDF_PARSE_FAILED');
		expect(err.parserCode).toBe('INVALID_PDF');
		expect(err.message).toContain('not a valid PDF');
		expect(analyzeWithVlm).not.toHaveBeenCalled();
	});

	it('rejects a garbage (non-PDF) file named .pdf with PDF_PARSE_FAILED and never calls the VLM', async () => {
		const err = await rejectionOf(processDocument({ buffer: Buffer.from('this is plain text, not a pdf at all'), fileName: 'fake.pdf', mimeType: 'application/pdf', skipEmbedding: true }));
		expect(err.code).toBe('PDF_PARSE_FAILED');
		expect(analyzeWithVlm).not.toHaveBeenCalled();
	});

	it('routes a PDF with only a header through the same typed PDF failure path (never the VLM)', async () => {
		const err = await rejectionOf(processDocument({ buffer: Buffer.from('%PDF-1.4\n'), fileName: 'header.pdf', mimeType: 'application/pdf', skipEmbedding: true }));
		expect(err.code).toBe('PDF_PARSE_FAILED');
		expect(analyzeWithVlm).not.toHaveBeenCalled();
	});

	it.todo('GAP document-processor.ts:98-106 extractPdf discards per-page text: processDocument returns no page locator for PDFs');
	it.todo('GAP document-processor.ts:236-243 chunkText drops startOffset/endOffset from legal-chunker: no character locators on ExtractedChunk');
	it.todo('GAP document-processor.ts:236-243 chunks never carry pageNumber for PDFs (legal-chunker sets no pageNumber)');
	it.todo('GAP document-processor.ts:218-219 HTML is passthrough: tags are kept in rawText (page.html fixture cannot detect this with toContain)');
	it.todo('GAP document-processor.ts:308-311 legacy .doc (application/msword) falls to passthrough and is decoded as plain UTF-8 text');
	it.todo('GAP document type classification: classifyDocument (nlp/analyzer.ts:73) calls llama-server via fetch (analyzer.ts:104-107); not run here, no network/model call allowed');
	it.todo('GAP PostgreSQL readback of extracted document rows: out of scope for this spec (TYPE-02 remainder)');
});
