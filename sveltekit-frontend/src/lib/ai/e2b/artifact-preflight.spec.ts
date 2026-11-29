// @vitest-environment node
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
	E2B_REQUIRED_ARTIFACTS,
	preflightE2BArtifactsV1,
	type E2BArtifactInventoryEntry,
	type E2BArtifactManifest,
} from './artifact-preflight.js';
import { CLIENT_E2B_MODEL_REVISION } from '../model-ids.js';

const ALL_PRESENT: E2BArtifactInventoryEntry[] = E2B_REQUIRED_ARTIFACTS.map((path) => ({ path, bytes: 10 }));

function completeManifest(): E2BArtifactManifest {
	return {
		revision: CLIENT_E2B_MODEL_REVISION,
		files: Object.fromEntries(
			E2B_REQUIRED_ARTIFACTS.map((path) => [path, { sha256: 'a'.repeat(64), bytes: 10 }])
		),
	};
}

describe('E2B artifact preflight (MODEL-ALIGN-04)', () => {
	it('fails closed to ARTIFACT_UNVERIFIED when the manifest is missing', () => {
		const result = preflightE2BArtifactsV1({
			inventory: ALL_PRESENT,
			manifest: null,
			expectedRevision: CLIENT_E2B_MODEL_REVISION,
		});
		expect(result.status).toBe('ARTIFACT_UNVERIFIED');
		expect(result.reasons).toContain('MANIFEST_MISSING');
	});

	it('rejects path traversal and absolute paths', () => {
		const result = preflightE2BArtifactsV1({
			inventory: [...ALL_PRESENT, { path: '../../secrets.json', bytes: 5 }, { path: '/etc/passwd', bytes: 5 }],
			manifest: completeManifest(),
			expectedRevision: CLIENT_E2B_MODEL_REVISION,
		});
		expect(result.status).toBe('ARTIFACT_UNVERIFIED');
		expect(result.reasons).toContain('PATH_TRAVERSAL:../../secrets.json');
		expect(result.reasons).toContain('PATH_TRAVERSAL:/etc/passwd');
	});

	it('rejects a revision mismatch', () => {
		const manifest = { ...completeManifest(), revision: 'deadbeef' };
		const result = preflightE2BArtifactsV1({
			inventory: ALL_PRESENT,
			manifest,
			expectedRevision: CLIENT_E2B_MODEL_REVISION,
		});
		expect(result.status).toBe('ARTIFACT_UNVERIFIED');
		expect(result.reasons).toContain('REVISION_MISMATCH:deadbeef');
	});

	it('rejects a missing or empty external-data file', () => {
		const inventory = ALL_PRESENT.filter((e) => e.path !== 'onnx/decoder_model_merged_q4f16.onnx_data')
			.map((e) => (e.path === 'onnx/embed_tokens_q4f16.onnx_data' ? { ...e, bytes: 0 } : e));
		const result = preflightE2BArtifactsV1({
			inventory,
			manifest: completeManifest(),
			expectedRevision: CLIENT_E2B_MODEL_REVISION,
		});
		expect(result.reasons).toContain('MISSING:onnx/decoder_model_merged_q4f16.onnx_data');
		expect(result.reasons).toContain('EMPTY:onnx/embed_tokens_q4f16.onnx_data');
	});

	it('verifies only when revision, every checksum, and sizes all agree', () => {
		const result = preflightE2BArtifactsV1({
			inventory: ALL_PRESENT,
			manifest: completeManifest(),
			expectedRevision: CLIENT_E2B_MODEL_REVISION,
		});
		expect(result).toEqual({ status: 'ARTIFACT_VERIFIED', reasons: [] });
	});

	it('reports the real static/gemma4_e2b_onnx folder as unverified (no manifest, no checksums)', () => {
		const root = join(process.cwd(), 'static', 'gemma4_e2b_onnx');
		const inventory: E2BArtifactInventoryEntry[] = [];
		for (const path of E2B_REQUIRED_ARTIFACTS) {
			const full = join(root, ...path.split('/'));
			if (existsSync(full)) inventory.push({ path, bytes: statSync(full).size });
		}
		const result = preflightE2BArtifactsV1({
			inventory,
			manifest: null,
			expectedRevision: CLIENT_E2B_MODEL_REVISION,
		});
		expect(result.status).toBe('ARTIFACT_UNVERIFIED');
		expect(result.reasons).toContain('MANIFEST_MISSING');
	});
});
