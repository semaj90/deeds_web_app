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

import { processDocument } from './document-processor.js';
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
		expect(analyzeWithVlm).not.toHaveBeenCalled();
	});

	it('falls back to the VLM when the PDF text layer is under the 50-character threshold', async () => {
		await expect(processDocument({ buffer: onePagePdf('Scan only.'), fileName: 'scan.pdf', mimeType: 'application/pdf', skipEmbedding: true })).rejects.toThrow('VLM called');
		expect(analyzeWithVlm).toHaveBeenCalledTimes(1);
	});

	it('keeps the page-1 span in the pdf-parser adapter (processDocument drops it)', async () => {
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

	it.todo('GAP document-processor.ts:98-106 extractPdf discards per-page text: processDocument returns no page locator for PDFs');
	it.todo('GAP document-processor.ts:236-243 chunkText drops startOffset/endOffset from legal-chunker: no character locators on ExtractedChunk');
	it.todo('GAP document-processor.ts:236-243 chunks never carry pageNumber for PDFs (legal-chunker sets no pageNumber)');
	it.todo('GAP document-processor.ts:336-345 ProcessDocumentResult has no source_revision (SHA-256 of exact source bytes) field');
	it.todo('GAP document-processor.ts:218-219 HTML is passthrough: tags are kept in rawText (page.html fixture cannot detect this with toContain)');
	it.todo('GAP document-processor.ts:308-311 legacy .doc (application/msword) falls to passthrough and is decoded as plain UTF-8 text');
	it.todo('GAP document type classification: classifyDocument (nlp/analyzer.ts:73) calls llama-server via fetch (analyzer.ts:104-107); not run here, no network/model call allowed');
	it.todo('GAP PostgreSQL readback of extracted document rows: out of scope for this spec (TYPE-02 remainder)');
});
