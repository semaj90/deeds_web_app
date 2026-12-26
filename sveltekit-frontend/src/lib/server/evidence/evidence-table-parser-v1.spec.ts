import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { readFile, rm, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseEvidenceTableBoundedV1, __loadDuckDbForTests } from './evidence-table-parser-v1.js';

const REV = 'sha256:' + 'a'.repeat(64);

async function makeParquetBytes(): Promise<Uint8Array> {
	const dir = await mkdtemp(join(tmpdir(), 'atlas-pq-fixture-'));
	const out = join(dir, 'fixture.parquet');
	const duckdb = __loadDuckDbForTests();
	const db = new duckdb.Database(':memory:');
	const conn = db.connect();
	try {
		await new Promise<void>((res, rej) =>
			conn.run(
				`COPY (SELECT 1 AS id, 'alpha' AS label UNION ALL SELECT 2, 'beta' UNION ALL SELECT 3, 'gamma') TO '${out.replace(/'/g, "''")}' (FORMAT PARQUET);`,
				(err: Error | null) => (err ? rej(err) : res()),
			),
		);
		return await readFile(out);
	} finally {
		await new Promise<void>((res) => conn.close(() => db.close(() => res())));
		await rm(dir, { recursive: true, force: true }).catch(() => {});
	}
}

describe('parseEvidenceTableBoundedV1 (TYPE-01)', () => {
	it('parses CSV into schema, rowCount, and bounded chunks with row locators', async () => {
		const bytes = Buffer.from('id,exhibit,amount\n1,A,10.5\n2,B,20.0\n3,C,30.25\n', 'utf8');
		const res = await parseEvidenceTableBoundedV1({
			bytes,
			filename: 'ledger.csv',
			sourceRevision: REV,
			limits: { chunkRows: 2 },
		});
		expect(res.ok).toBe(true);
		if (!res.ok) return;
		expect(res.format).toBe('csv');
		expect(res.rowCount).toBe(3);
		expect(res.schema.map((c) => c.name)).toEqual(['id', 'exhibit', 'amount']);
		expect(res.chunks).toHaveLength(2);
		expect(res.chunks[0]).toMatchObject({ chunkIndex: 0, rowStart: 0, rowEnd: 2 });
		expect(res.chunks[1]).toMatchObject({ chunkIndex: 1, rowStart: 2, rowEnd: 3 });
		expect(res.externalAccessLocked).toBe(true);
		expect(res.autoInstallDisabled).toBe(true);
	});

	it('parses TSV', async () => {
		const bytes = Buffer.from('case_no\tstatus\n101\topen\n102\tclosed\n', 'utf8');
		const res = await parseEvidenceTableBoundedV1({ bytes, filename: 'cases.tsv', sourceRevision: REV });
		expect(res.ok).toBe(true);
		if (!res.ok) return;
		expect(res.format).toBe('tsv');
		expect(res.rowCount).toBe(2);
	});

	it('parses JSON array and JSONL', async () => {
		const jsonRes = await parseEvidenceTableBoundedV1({
			bytes: Buffer.from(JSON.stringify([{ id: 1, tag: 'x' }, { id: 2, tag: 'y' }]), 'utf8'),
			filename: 'items.json',
			sourceRevision: REV,
		});
		expect(jsonRes.ok).toBe(true);
		if (jsonRes.ok) expect(jsonRes.rowCount).toBe(2);

		const jsonlRes = await parseEvidenceTableBoundedV1({
			bytes: Buffer.from('{"id":1,"note":"one"}\n{"id":2,"note":"two"}\n', 'utf8'),
			filename: 'events.jsonl',
			sourceRevision: REV,
		});
		expect(jsonlRes.ok).toBe(true);
		if (jsonlRes.ok) expect(jsonlRes.rowCount).toBe(2);
	});

	it('parses Parquet fixture', async () => {
		const bytes = await makeParquetBytes();
		const res = await parseEvidenceTableBoundedV1({ bytes, filename: 'sample.parquet', sourceRevision: REV });
		expect(res.ok).toBe(true);
		if (!res.ok) return;
		expect(res.format).toBe('parquet');
		expect(res.rowCount).toBe(3);
		expect(res.schema.map((c) => c.name)).toEqual(['id', 'label']);
	});

	it('fails closed for xlsx without auto-installing extensions', async () => {
		const res = await parseEvidenceTableBoundedV1({
			bytes: Buffer.from('PK\x03\x04fake', 'binary'),
			filename: 'book.xlsx',
			sourceRevision: REV,
		});
		expect(res.ok).toBe(false);
		if (!res.ok) expect(res.errorCode).toBe('EXTENSION_UNAVAILABLE');
	});

	it('rejects external URLs, bad revision, empty input, over-limit bytes/rows/cols, and malformed JSON', async () => {
		const urlRes = await parseEvidenceTableBoundedV1({
			bytes: Buffer.from('a,b\n1,2\n', 'utf8'),
			filename: 'https://evil.example/data.csv',
			sourceRevision: REV,
		});
		expect(urlRes.ok).toBe(false);
		if (!urlRes.ok) expect(urlRes.errorCode).toBe('EXTERNAL_PATH_BLOCKED');

		const revRes = await parseEvidenceTableBoundedV1({
			bytes: Buffer.from('a,b\n1,2\n', 'utf8'),
			filename: 'a.csv',
			sourceRevision: 'bad-rev',
		});
		expect(revRes.ok).toBe(false);
		if (!revRes.ok) expect(revRes.errorCode).toBe('INVALID_SOURCE_REVISION');

		const emptyRes = await parseEvidenceTableBoundedV1({
			bytes: new Uint8Array(),
			filename: 'empty.csv',
			sourceRevision: REV,
		});
		expect(emptyRes.ok).toBe(false);
		if (!emptyRes.ok) expect(emptyRes.errorCode).toBe('EMPTY_INPUT');

		const sizeRes = await parseEvidenceTableBoundedV1({
			bytes: Buffer.from('a,b\n1,2\n3,4\n', 'utf8'),
			filename: 'big.csv',
			sourceRevision: REV,
			limits: { maxBytes: 4 },
		});
		expect(sizeRes.ok).toBe(false);
		if (!sizeRes.ok) expect(sizeRes.errorCode).toBe('FILE_TOO_LARGE');

		const rowRes = await parseEvidenceTableBoundedV1({
			bytes: Buffer.from('a\n1\n2\n3\n', 'utf8'),
			filename: 'rows.csv',
			sourceRevision: REV,
			limits: { maxRows: 2 },
		});
		expect(rowRes.ok).toBe(false);
		if (!rowRes.ok) expect(rowRes.errorCode).toBe('TOO_MANY_ROWS');

		const colRes = await parseEvidenceTableBoundedV1({
			bytes: Buffer.from('a,b,c\n1,2,3\n', 'utf8'),
			filename: 'cols.csv',
			sourceRevision: REV,
			limits: { maxColumns: 2 },
		});
		expect(colRes.ok).toBe(false);
		if (!colRes.ok) expect(colRes.errorCode).toBe('TOO_MANY_COLUMNS');

		const badJson = await parseEvidenceTableBoundedV1({
			bytes: Buffer.from('{not valid json', 'utf8'),
			filename: 'bad.json',
			sourceRevision: REV,
		});
		expect(badJson.ok).toBe(false);
		if (!badJson.ok) expect(badJson.errorCode).toBe('PARSE_FAILED');
	});
});
