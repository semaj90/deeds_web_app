/**
 * MODEL-ALIGN-04: offline artifact preflight for the local Gemma 4 E2B ONNX folder.
 *
 * Pure function: takes an inventory (paths + byte sizes) and an optional manifest, never
 * opens an ONNX session and never reads file contents. Fails closed to ARTIFACT_UNVERIFIED.
 */

export const E2B_REQUIRED_ARTIFACTS = [
	'config.json',
	'generation_config.json',
	'tokenizer.json',
	'tokenizer_config.json',
	'onnx/decoder_model_merged_q4f16.onnx',
	'onnx/decoder_model_merged_q4f16.onnx_data',
	'onnx/embed_tokens_q4f16.onnx',
	'onnx/embed_tokens_q4f16.onnx_data',
] as const;

export interface E2BArtifactInventoryEntry {
	path: string;
	bytes: number;
}

export interface E2BArtifactManifest {
	revision?: string;
	files?: Record<string, { sha256?: string; bytes?: number }>;
}

export interface E2BArtifactPreflightInput {
	inventory: readonly E2BArtifactInventoryEntry[];
	manifest: E2BArtifactManifest | null;
	expectedRevision: string;
}

export type E2BArtifactPreflightStatus = 'ARTIFACT_VERIFIED' | 'ARTIFACT_UNVERIFIED';

export interface E2BArtifactPreflightResult {
	status: E2BArtifactPreflightStatus;
	reasons: string[];
}

function isUnsafePath(path: string): boolean {
	if (path.startsWith('/') || path.startsWith('\\') || /^[A-Za-z]:/.test(path)) return true;
	return path.split(/[\\/]/).some((segment) => segment === '..');
}

export function preflightE2BArtifactsV1(input: E2BArtifactPreflightInput): E2BArtifactPreflightResult {
	const reasons: string[] = [];

	for (const entry of input.inventory) {
		if (isUnsafePath(entry.path)) reasons.push(`PATH_TRAVERSAL:${entry.path}`);
	}

	if (!input.manifest) {
		reasons.push('MANIFEST_MISSING');
	} else {
		if (input.manifest.revision !== input.expectedRevision) {
			reasons.push(`REVISION_MISMATCH:${input.manifest.revision ?? 'absent'}`);
		}
		for (const required of E2B_REQUIRED_ARTIFACTS) {
			const declared = input.manifest.files?.[required];
			if (!declared || typeof declared.sha256 !== 'string' || declared.sha256.length === 0) {
				reasons.push(`MANIFEST_CHECKSUM_MISSING:${required}`);
			}
		}
	}

	for (const required of E2B_REQUIRED_ARTIFACTS) {
		const entry = input.inventory.find((item) => item.path === required);
		if (!entry) {
			reasons.push(`MISSING:${required}`);
		} else if (!(entry.bytes > 0)) {
			reasons.push(`EMPTY:${required}`);
		} else if (input.manifest?.files?.[required]?.bytes !== undefined
			&& input.manifest.files[required].bytes !== entry.bytes) {
			reasons.push(`SIZE_MISMATCH:${required}`);
		}
	}

	return {
		status: reasons.length === 0 ? 'ARTIFACT_VERIFIED' : 'ARTIFACT_UNVERIFIED',
		reasons,
	};
}
