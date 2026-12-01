import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
	EG2_DIAGNOSTIC_REPRESENTATION_ID_V1,
	prepareEg2DiagnosticDocumentV1,
	prepareEg2DiagnosticDocumentFromLspV1,
} from './eg2-diagnostic-preparation-v1.js';

const workspaceRevision = `sha256:${'a'.repeat(64)}`;
const sourceBytes = new TextEncoder().encode('export function resolveLease() { return true; }\n');
const sourceRevision = `sha256:${createHash('sha256').update(sourceBytes).digest('hex')}`;

function input(overrides: Record<string, unknown> = {}) {
	return {
		runId: 'run-fixture-1',
		taskId: 'parent-atlas-retrieval-fusion-reachability#eg2-semantic768-indexing-v1',
		sourceRef: 'src/gpu/lease.ts',
		sourceRevision,
		workspaceRevision,
		sourceBytes,
		byteStart: 0,
		byteEnd: sourceBytes.byteLength,
		errorCode: 'TS2345',
		severity: 'error' as const,
		language: 'typescript',
		message: 'Argument type is not assignable to the expected parameter type.',
		symbol: 'resolveLease',
		...overrides,
	};
}

describe('prepareEg2DiagnosticDocumentV1', () => {
	it('prepares deterministic, source-bound EG2 document inputs without granting index authority', () => {
		const first = prepareEg2DiagnosticDocumentV1(input());
		const replay = prepareEg2DiagnosticDocumentV1(input());
		expect(first).toEqual(replay);
		expect(first.representationId).toBe(EG2_DIAGNOSTIC_REPRESENTATION_ID_V1);
		expect(first.status).toBe('PREPARED_NOT_ADMITTED');
		expect(first.canonicalAuthority).toBe(false);
		expect(first.writesPerformed).toBe(false);
		expect(first.indexEligible).toBe(false);
		expect(first.sourceBytesMatchDeclaredRevision).toBe(true);
		expect(first.sourceBindingVerified).toBe(false);
		expect(first.taskAuthorityVerified).toBe(false);
		expect(first.modelArtifactVerified).toBe(false);
		expect(first.sourceRevision).toBe(sourceRevision);
		expect(first.tokenCount).toBeGreaterThan(0);
	});

	it('keeps diagnostic family identity separate from occurrence identity', () => {
		const first = prepareEg2DiagnosticDocumentV1(input());
		const second = prepareEg2DiagnosticDocumentV1(input({ runId: 'run-fixture-2', byteStart: 1 }));
		expect(second.diagnosticSignature).toBe(first.diagnosticSignature);
		expect(second.occurrenceId).not.toBe(first.occurrenceId);
	});

	it('converts UTF-16 LSP ranges through the shared codec before EG2 preparation', () => {
		const bytes = new TextEncoder().encode('😀😀\nconst target = true;\n');
		const revision = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
		const prepared = prepareEg2DiagnosticDocumentFromLspV1(input({
			sourceBytes: bytes,
			sourceRevision: revision,
			lspRange: { start: { line: 0, character: 2 }, end: { line: 0, character: 4 } },
			positionEncoding: 'utf-16',
		}));
		expect(prepared.byteStart).toBe(4);
		expect(prepared.byteEnd).toBe(8);
		expect(prepared.text).toContain('😀');
	});

	it('rejects LSP positions inside a surrogate pair and stale source bytes', () => {
		const bytes = new TextEncoder().encode('a😀b');
		const revision = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
		expect(() => prepareEg2DiagnosticDocumentFromLspV1(input({
			sourceBytes: bytes,
			sourceRevision: revision,
			lspRange: { start: { line: 0, character: 2 }, end: { line: 0, character: 3 } },
			positionEncoding: 'utf-16',
		}))).toThrow('LSP_POSITION_SPLITS_CODE_POINT');
		expect(() => prepareEg2DiagnosticDocumentFromLspV1(input({
			sourceBytes: bytes,
			sourceRevision: `sha256:${'0'.repeat(64)}`,
			lspRange: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
			positionEncoding: 'utf-16',
		}))).toThrow('EG2_DIAGNOSTIC_SOURCE_REVISION_MISMATCH');
	});

	it.each([
		[{ sourceRevision: `sha256:${'b'.repeat(64)}` }, 'EG2_DIAGNOSTIC_SOURCE_REVISION_MISMATCH'],
		[{ workspaceRevision: 'incident' }, 'EG2_DIAGNOSTIC_REVISION_INVALID'],
		[{ sourceRef: '../outside.ts' }, 'EG2_DIAGNOSTIC_SOURCE_REF_INVALID'],
		[{ taskId: ' ' }, 'EG2_DIAGNOSTIC_TASK_ID_REQUIRED'],
	])('refuses unqualified lineage inputs', (overrides, code) => {
		expect(() => prepareEg2DiagnosticDocumentV1(input(overrides))).toThrow(code);
	});

	it('rejects a byte span that splits a UTF-8 character', () => {
		const bytes = new TextEncoder().encode('a😀b');
		const revision = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
		expect(() => prepareEg2DiagnosticDocumentV1(input({
			sourceBytes: bytes,
			sourceRevision: revision,
			byteStart: 2,
			byteEnd: 5,
		}))).toThrow('EG2_DIAGNOSTIC_SOURCE_SPAN_SPLITS_CODEPOINT');
	});

	it('refuses inputs beyond the pinned 512-token diagnostic recipe', () => {
		expect(() => prepareEg2DiagnosticDocumentV1(input({ message: 'uniqueSymbol123 '.repeat(110) })))
			.toThrow('EG2_DIAGNOSTIC_INPUT_EXCEEDS_512_TOKENS');
	});
});
