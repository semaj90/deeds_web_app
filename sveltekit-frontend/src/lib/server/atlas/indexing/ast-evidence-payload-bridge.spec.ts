import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseNdjsonTypedEvidence } from './simdjson-typed-evidence-bridge.js';
import { AST_EVIDENCE_PAYLOAD_SCHEMA_ID, astEvidencePayloadSchemaV1 } from './ast-evidence-payload-schema-v1.js';

// Same bytes the Python emitter used to produce the fixture.
const SRC = '// é \u{1F600}\r\nexport async function f() { return 1; }\r\nexport interface Shape { a: number }\r\nconst U = z.object({});\r\n';
const fixture = readFileSync(resolve(process.cwd(), 'src/lib/server/atlas/indexing/ast-evidence-payload-fixture-v1.ndjson'), 'utf8');
const run = (ndjson: string) =>
	parseNdjsonTypedEvidence({
		artifactRef: 'artifact:ast-evidence:fixture',
		artifactRevision: 'sha256:' + 'b'.repeat(64),
		ndjson,
		payloadSchema: astEvidencePayloadSchemaV1,
		payloadSchemaId: AST_EVIDENCE_PAYLOAD_SCHEMA_ID,
	});

describe('AST evidence payloads through the simdjson typed-evidence bridge', () => {
	it('accepts every Python-emitted record and reads each span back from the source bytes', () => {
		const report = run(fixture);
		expect(report.totalLines).toBeGreaterThan(0);
		expect(report.rejected).toEqual([]);
		const raw = Buffer.from(SRC, 'utf8');
		const sha = createHash('sha256').update(raw).digest('hex');
		for (const { payload, envelope } of report.accepted) {
			expect(payload.source_sha256).toBe(sha);
			const body = raw.subarray(payload.byte_start, payload.byte_end).toString('utf8');
			expect(body).toContain(payload.symbol_name);
			expect(envelope.canonicalAuthority).toBe(false);
		}
	});

	it('rejects a record with inconsistent revision status, extra keys, or authority true', () => {
		const first = JSON.parse(fixture.split('\n')[0]!);
		const bad = [
			{ ...first, ontology_revision: 'sha256:' + 'c'.repeat(64) }, // status still NOT_PROVIDED
			{ ...first, extra: 1 },
			{ ...first, canonical_authority: true },
			{ ...first, byte_end: first.byte_start - 1 },
		].map((o) => JSON.stringify(o)).join('\n');
		const report = run(bad);
		expect(report.accepted).toHaveLength(0);
		expect(report.rejected).toHaveLength(4);
	});
});
