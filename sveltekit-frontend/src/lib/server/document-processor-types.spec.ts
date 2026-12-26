// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';

vi.mock('$lib/server/env.server.js', () => ({ ENV: {} }));

import { processDocument } from './document-processor.js';

const sentence = 'The witness signed the lease on May 3.';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

async function docx(text: string): Promise<Buffer> {
	const zip = new JSZip();
	zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
	zip.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
	zip.file('word/document.xml', `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`);
	return zip.generateAsync({ type: 'nodebuffer' });
}

describe('document text extraction by type', () => {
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
});
