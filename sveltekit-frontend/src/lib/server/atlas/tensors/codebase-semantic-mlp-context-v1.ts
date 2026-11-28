/**
 * Codebase semantic vector + MLP indexing contextual helpers for agentic dense search (v1).
 *
 * Combines canonical 768D vectors with 24D structural, AST/CST, 6-class domain,
 * 4D topology, and MRL-128 energy features (`768 + 24 = 792`) while keeping
 * EG1 (`semantic_768`) and EG2 (`eg2_768`) representations strictly isolated.
 *
 * Strictly `canonicalAuthority: false`, `derivedOnly: true`.
 */
import { createHash } from 'node:crypto';
import {
	encodeRetrievalDocument,
} from '../embedding/embeddinggemma-task-representation-v1';

export const CODEBASE_MLP_CONTEXT_REVISION_V1 = 'atlas.codebase-mlp-context.768+24.v1' as const;
export const CONTEXT_FEATURE_DIM_V1 = 24 as const;
export const CONTEXTUAL_VECTOR_DIM_V1 = 768 + CONTEXT_FEATURE_DIM_V1;

export const DOMAIN_CLASSES_V1 = [
	'retrieval',
	'graph',
	'database',
	'gpu_compute',
	'frontend',
	'governance',
] as const;

export type DomainClassV1 = (typeof DOMAIN_CLASSES_V1)[number];
export type IsolatedRepresentationFamilyV1 = 'semantic_768' | 'eg2_768';

export interface CodebaseChunkContextInputV1 {
	id: string;
	relativePath: string;
	content: string;
	symbol?: string | null;
	domain?: DomainClassV1 | string | null;
	domainProbs?: Partial<Record<DomainClassV1, number>>;
	topology4d?: readonly [number, number, number, number] | number[] | null;
	cstSpan?: readonly [number, number] | null;
	graphDegree?: number | null;
	pagerank?: number | null;
}

export interface AgenticDenseMlpIndexPacketV1 {
	schema: 'atlas.codebase-semantic-mlp-index-packet.v1';
	featureRevision: typeof CODEBASE_MLP_CONTEXT_REVISION_V1;
	representationId: IsolatedRepresentationFamilyV1;
	id: string;
	relativePath: string;
	eg2DocumentPrompt: string | null;
	semantic768: number[];
	mrl256: number[];
	mrl128: number[];
	context24: number[];
	contextual792: number[];
	packetSha256: string;
	canonicalAuthority: false;
	derivedOnly: true;
}

function finiteOr(value: unknown, fallback = 0): number {
	return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function l2NormalizeVectorV1(values: readonly number[]): number[] {
	if (!values.length) throw new Error('VECTOR_EMPTY');
	let sumSq = 0;
	for (const v of values) {
		if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error('VECTOR_NON_FINITE');
		sumSq += v * v;
	}
	const norm = Math.sqrt(sumSq) || 1;
	return values.map((v) => v / norm);
}

export function sliceMrlL2V1(vector768: readonly number[], dim: 768 | 512 | 256 | 128 | 64): number[] {
	if (vector768.length !== 768) throw new Error(`EXPECTED_768D_VECTOR got=${vector768.length}`);
	return l2NormalizeVectorV1(vector768.slice(0, dim));
}

export function buildContextualFeatureVectorV1(
	input: CodebaseChunkContextInputV1,
	vector768?: readonly number[],
): number[] {
	const vec = new Array<number>(CONTEXT_FEATURE_DIM_V1).fill(0);

	if (input.domainProbs) {
		DOMAIN_CLASSES_V1.forEach((cls, idx) => {
			vec[idx] = Math.max(0, Math.min(1, finiteOr(input.domainProbs?.[cls], 0)));
		});
	} else {
		const d = String(input.domain ?? '').trim().toLowerCase();
		const idx = DOMAIN_CLASSES_V1.indexOf(d as DomainClassV1);
		if (idx >= 0) vec[idx] = 1;
	}

	if (Array.isArray(input.topology4d) && input.topology4d.length >= 4) {
		for (let i = 0; i < 4; i++) {
			vec[6 + i] = Math.max(-10, Math.min(10, finiteOr(input.topology4d[i], 0)));
		}
	}

	const content = input.content ?? '';
	const rel = (input.relativePath ?? '').toLowerCase();
	const lineCount = content ? content.split('\n').length : 0;
	const pathDepth = rel.split('/').filter(Boolean).length;

	vec[10] = Math.min(1, Math.log1p(lineCount) / Math.log1p(500));
	vec[11] = Math.min(1, Math.log1p(content.length) / Math.log1p(16000));
	vec[12] = Math.min(1, pathDepth / 12);
	vec[13] = /\.(ts|mts|js|mjs)$/.test(rel) ? 1 : 0;
	vec[14] = rel.endsWith('.svelte') ? 1 : 0;
	vec[15] = rel.endsWith('.py') ? 1 : 0;
	vec[16] = rel.endsWith('.go') ? 1 : 0;
	vec[17] = rel.endsWith('.sql') ? 1 : 0;
	vec[18] = /\.(spec|test)\.|\/tests\//.test(rel) ? 1 : 0;
	vec[19] = input.symbol && input.symbol.trim().length > 0 ? 1 : 0;

	const cstLen = input.cstSpan ? Math.max(0, finiteOr(input.cstSpan[1], 0) - finiteOr(input.cstSpan[0], 0)) : 0;
	vec[20] = Math.min(1, Math.log1p(cstLen) / Math.log1p(8000));
	vec[21] = Math.min(1, Math.log1p(Math.max(0, finiteOr(input.graphDegree, 0))) / Math.log1p(64));
	vec[22] = Math.max(0, Math.min(1, finiteOr(input.pagerank, 0)));

	if (vector768 && vector768.length === 768) {
		let fullSq = 0;
		let prefixSq = 0;
		for (let i = 0; i < 768; i++) {
			const val = finiteOr(vector768[i], 0);
			fullSq += val * val;
			if (i < 128) prefixSq += val * val;
		}
		if (fullSq > 1e-24) vec[23] = Math.sqrt(prefixSq / fullSq);
	}

	return vec;
}

export function buildAgenticDenseSearchQueryV1(
	query: string,
	representationId: IsolatedRepresentationFamilyV1,
): string {
	const trimmed = query.trim();
	if (!trimmed) throw new Error('AGENTIC_QUERY_EMPTY');
	return representationId === 'eg2_768'
		? `task: code retrieval | query: ${trimmed}`
		: trimmed;
}

export function buildAgenticDenseMlpIndexPacketV1(args: {
	input: CodebaseChunkContextInputV1;
	vector768: readonly number[];
	representationId: IsolatedRepresentationFamilyV1;
}): AgenticDenseMlpIndexPacketV1 {
	const { input, vector768, representationId } = args;
	if (representationId !== 'semantic_768' && representationId !== 'eg2_768') {
		throw new Error(`UNSUPPORTED_REPRESENTATION_ID:${String(representationId)}`);
	}
	const semantic768 = l2NormalizeVectorV1(vector768);
	if (semantic768.length !== 768) throw new Error(`EXPECTED_768D_VECTOR got=${semantic768.length}`);
	const context24 = buildContextualFeatureVectorV1(input, semantic768);
	const contextual792 = [...semantic768, ...context24];
	const packetSha256 =
		'sha256:' +
		createHash('sha256')
			.update(JSON.stringify({ representationId, id: input.id, contextual792 }))
			.digest('hex');

	return {
		schema: 'atlas.codebase-semantic-mlp-index-packet.v1',
		featureRevision: CODEBASE_MLP_CONTEXT_REVISION_V1,
		representationId,
		id: input.id,
		relativePath: input.relativePath,
		eg2DocumentPrompt:
			representationId === 'eg2_768'
				? encodeRetrievalDocument(input.content, input.relativePath || undefined).formattedText
				: null,
		semantic768,
		mrl256: sliceMrlL2V1(semantic768, 256),
		mrl128: sliceMrlL2V1(semantic768, 128),
		context24,
		contextual792,
		packetSha256,
		canonicalAuthority: false,
		derivedOnly: true,
	};
}
