import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
	emitAcePkt09CstAstTuplesV1,
	verifyUtf8SpanAgainstBufferV1,
} from '../../../../../../scripts/atlas/emit-acepkt09-cst-ast-tuples-v1.mts';

const REPO_ROOT = path.resolve(process.cwd(), '..');

describe('ACEPKT-09 Tree-sitter CST/AST PROPOSAL_ONLY tuple helper', () => {
	it('emits deterministic PROPOSAL_ONLY tuples with source_ref, source_revision, grammar_version, and verified UTF-8 byte spans', async () => {
		const fakeFetch = (async () => ({
			ok: true,
			status: 200,
			json: async () => ({
				schema: 'atlas.ast.evidence.v1',
				chunks: [
					{ start_byte: 0, end_byte: 45, node_type: 'import_statement', symbol_name: 'import_crypto' },
					// Deliberately invalid out-of-bounds span must be rejected fail-closed
					{ start_byte: 0, end_byte: 9999999, node_type: 'bad_chunk', symbol_name: 'overflow' },
				],
			}),
		})) as unknown as typeof fetch;

		const r1 = await emitAcePkt09CstAstTuplesV1(
			{ file: 'scripts/atlas/lib/kanban-params-v1.mjs', sidecarUrl: 'http://127.0.0.1:8095' },
			{ root: REPO_ROOT, fetchImpl: fakeFetch },
		);
		const r2 = await emitAcePkt09CstAstTuplesV1(
			{ file: 'scripts/atlas/lib/kanban-params-v1.mjs', sidecarUrl: 'http://127.0.0.1:8095' },
			{ root: REPO_ROOT, fetchImpl: fakeFetch },
		);

		expect(r1.schema).toBe('atlas.acepkt09-cst-ast-tuples.v1');
		expect(r1.admission).toBe('PROPOSAL_ONLY');
		expect(r1.canonicalAuthority).toBe(false);
		expect(r1.writesPerformed).toBe(false);
		expect(r1.source_ref).toBe('scripts/atlas/lib/kanban-params-v1.mjs');
		expect(r1.source_revision).toMatch(/^sha256:[0-9a-f]{64}$/);
		expect(r1.grammar_version.length).toBeGreaterThan(0);
		expect(r1.outputSha256).toBe(r2.outputSha256);

		// Reuses symbol-ace-align-v1 declarations + verified :8095 chunk, rejects overflow chunk
		const names = r1.tuples.map((t) => t.symbol_name);
		expect(names).toContain('resolveTypedKanbanParamsV1');
		expect(names).toContain('declaredParamRows');
		expect(names).toContain('import_crypto');
		expect(names).not.toContain('overflow');
		expect(r1.sidecar8095.status).toBe('READ');
		expect(r1.sidecar8095.chunksVerified).toBe(1);
		expect(r1.sidecar8095.chunksRejected).toBe(1);
		for (const t of r1.tuples) {
			expect(t.admission).toBe('PROPOSAL_ONLY');
			expect(t.utf8_byte_span.verified).toBe(true);
			expect(t.utf8_byte_span.spanSha256).toMatch(/^sha256:[0-9a-f]{64}$/);
		}
	});

	it('rejects UTF-8 multi-byte split spans fail-closed', () => {
		const buf = Buffer.from('αβγ', 'utf8');
		expect(verifyUtf8SpanAgainstBufferV1(buf, 0, 1)).toBeNull();
		expect(verifyUtf8SpanAgainstBufferV1(buf, 0, 2)?.verified).toBe(true);
	});
});
