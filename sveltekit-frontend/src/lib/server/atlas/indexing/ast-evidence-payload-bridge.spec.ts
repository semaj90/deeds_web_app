import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { parseNdjsonTypedEvidence } from './simdjson-typed-evidence-bridge.js';
import { AST_EVIDENCE_PAYLOAD_SCHEMA_ID, astEvidencePayloadSchemaV1 } from './ast-evidence-payload-schema-v1.js';

// Same bytes the Python emitter used to produce the fixture.
const SRC = '// é \u{1F600}\r\nexport async function f() { return 1; }\r\nexport interface Shape { a: number }\r\nconst U = z.object({});\r\n';
const PY_DIR = resolve(process.cwd(), '..', 'python');
const PY_SNIPPET = [
	'import sys, miniforge_nlp_sidecar as s',
	'from atlas_ast_evidence_emitter_v1 import emit_ast_evidence, to_ndjson',
	'src = sys.stdin.buffer.read().decode("utf-8")',
	'f = s._code_features_ast_grep(src, "typescript")',
	'ok, _ = emit_ast_evidence(source_ref="a.ts", source_bytes=src.encode("utf-8"), features=f, parser_revision="ast-grep-py", domain_label="graph")',
	'sys.stdout.buffer.write(to_ndjson(ok).encode("utf-8"))',
].join('\n');
// Generated live from the Python emitter; falls back to the committed fixture only if Python or its deps are unavailable.
function generate(): { ndjson: string; live: boolean } {
	for (const cmd of [['py', '-3.13'], ['python3'], ['python']]) {
		const r = spawnSync(cmd[0]!, [...cmd.slice(1), '-c', PY_SNIPPET], { cwd: PY_DIR, input: Buffer.from(SRC, 'utf8'), timeout: 60_000 });
		if (r.status === 0 && r.stdout.length > 0) return { ndjson: r.stdout.toString('utf8'), live: true };
	}
	return { ndjson: readFileSync(resolve(process.cwd(), 'src/lib/server/atlas/indexing/ast-evidence-payload-fixture-v1.ndjson'), 'utf8'), live: false };
}
const generated = generate();
const fixture = generated.ndjson;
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
		console.info('ast-evidence source:', generated.live ? 'live Python emitter' : 'committed fixture');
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
