/**
 * Runtime-cache admission gate (EXACT_HIT / NEAR_HIT / REJECTED) reusing
 * `hashRuntimeCacheBody` from `./runtime-cache-key.js`.
 * Pure, in-memory, fail-closed — performs zero Valkey or database writes.
 */

import { hashRuntimeCacheBody } from './runtime-cache-key.js';

export type RuntimeCacheDecision = 'EXACT_HIT' | 'NEAR_HIT' | 'REJECTED';

export interface RuntimeCacheIdentityV1 {
	actorId: string;
	aclRevision: string;
	workspaceId: string;
	workspaceRevision: string;
	sourceRevision: string;
	sourceChecksum: string;
	eg2ArtifactSha256: string;
	eg2Endpoint: '/embed' | '/v1/embeddings';
	eg2QueryRecipe: string;
	queryVectorSha256: string;
	representationRevision: string;
	projectionRevision: string;
	graphSnapshotId: string;
	ordinalEpoch: number;
	featureAbiRevision: string;
	featureMaskHex: string;
	rankerRevision: string;
	ornithModelId: string;
	reasoningMode: string;
	maxCompletionTokens: number;
	responseSchemaRevision: string;
	dspyExecutionMode: 'predict' | 'native_rlm';
	interpreterRevision: string;
	toolRegistryRevision: string;
	dspyAdapter: string;
	dspySignatureRevision: string;
	promptRevision: string;
	ontologyRevision: string;
	aceCheckpointSha256: string;
}

export interface RuntimeCacheAdmissionEntryV1 {
	keyDigest: string;
	identity: RuntimeCacheIdentityV1;
	sealedProposalSha256: string;
	revoked: boolean;
}

export interface RuntimeCacheAdmissionResultV1 {
	decision: RuntimeCacheDecision;
	reason: string;
	keyDigest: string;
	candidateHintOnly: boolean;
	reusable: boolean;
}

const HARD_SECURITY_AND_REV_FIELDS: Array<[keyof RuntimeCacheIdentityV1, string]> = [
	['actorId', 'ACTOR_MISMATCH'],
	['aclRevision', 'ACL_REVISION_MISMATCH'],
	['workspaceId', 'WORKSPACE_MISMATCH'],
	['workspaceRevision', 'WORKSPACE_REVISION_MISMATCH'],
	['sourceRevision', 'SOURCE_REVISION_MISMATCH'],
	['sourceChecksum', 'SOURCE_CHECKSUM_MISMATCH'],
	['eg2ArtifactSha256', 'EG2_ARTIFACT_MISMATCH'],
	['eg2Endpoint', 'EG2_ENDPOINT_MISMATCH'],
	['eg2QueryRecipe', 'EG2_RECIPE_MISMATCH'],
	['representationRevision', 'REPRESENTATION_REVISION_MISMATCH'],
	['projectionRevision', 'PROJECTION_REVISION_MISMATCH'],
	['graphSnapshotId', 'GRAPH_SNAPSHOT_MISMATCH'],
	['ordinalEpoch', 'ORDINAL_EPOCH_MISMATCH'],
	['featureAbiRevision', 'FEATURE_ABI_MISMATCH'],
	['featureMaskHex', 'FEATURE_MASK_MISMATCH'],
	['rankerRevision', 'RANKER_REVISION_MISMATCH'],
	['ornithModelId', 'MODEL_MISMATCH'],
	['reasoningMode', 'REASONING_MODE_MISMATCH'],
	['maxCompletionTokens', 'COMPLETION_BUDGET_MISMATCH'],
	['responseSchemaRevision', 'RESPONSE_SCHEMA_MISMATCH'],
	['dspyExecutionMode', 'EXECUTION_MODE_MISMATCH'],
	['interpreterRevision', 'INTERPRETER_REVISION_MISMATCH'],
	['toolRegistryRevision', 'TOOL_REGISTRY_REVISION_MISMATCH'],
	['dspyAdapter', 'DSPY_ADAPTER_MISMATCH'],
	['dspySignatureRevision', 'SIGNATURE_REVISION_MISMATCH'],
	['promptRevision', 'PROMPT_REVISION_MISMATCH'],
	['ontologyRevision', 'ONTOLOGY_REVISION_MISMATCH'],
	['aceCheckpointSha256', 'ACE_CHECKPOINT_MISMATCH'],
];

export async function computeRuntimeCacheIdentityDigestV1(
	identity: RuntimeCacheIdentityV1,
): Promise<string> {
	return `sha256:${await hashRuntimeCacheBody(identity)}`;
}

export async function evaluateRuntimeCacheAdmissionV1(
	requestIdentity: RuntimeCacheIdentityV1,
	cached: RuntimeCacheAdmissionEntryV1 | null,
	currentAuthorized: boolean,
): Promise<RuntimeCacheAdmissionResultV1> {
	const keyDigest = await computeRuntimeCacheIdentityDigestV1(requestIdentity);
	if (currentAuthorized !== true) {
		return { decision: 'REJECTED', reason: 'AUTHORIZATION_DENIED', keyDigest, candidateHintOnly: false, reusable: false };
	}
	if (!cached) {
		return { decision: 'REJECTED', reason: 'CACHE_MISS', keyDigest, candidateHintOnly: false, reusable: false };
	}
	if (cached.revoked !== false) {
		return { decision: 'REJECTED', reason: 'CACHE_ENTRY_REVOKED', keyDigest, candidateHintOnly: false, reusable: false };
	}
	if (typeof cached.sealedProposalSha256 !== 'string' || !cached.sealedProposalSha256.trim()) {
		return { decision: 'REJECTED', reason: 'MISSING_SEALED_RECEIPT', keyDigest, candidateHintOnly: false, reusable: false };
	}
	for (const id of [requestIdentity, cached.identity]) {
		if (!id || typeof id.queryVectorSha256 !== 'string' || !id.queryVectorSha256.trim() ||
			HARD_SECURITY_AND_REV_FIELDS.some(([field]) => {
				const value = id[field];
				if (field === 'ordinalEpoch' || field === 'maxCompletionTokens')
					return typeof value !== 'number' || !Number.isSafeInteger(value) || value < (field === 'ordinalEpoch' ? 0 : 1);
				return typeof value !== 'string' || !value.trim();
			})) {
			return { decision: 'REJECTED', reason: 'INCOMPLETE_IDENTITY', keyDigest, candidateHintOnly: false, reusable: false };
		}
	}
	for (const [field, reason] of HARD_SECURITY_AND_REV_FIELDS) {
		if (cached.identity[field] !== requestIdentity[field]) {
			return { decision: 'REJECTED', reason, keyDigest, candidateHintOnly: false, reusable: false };
		}
	}
	if (cached.identity.queryVectorSha256 !== requestIdentity.queryVectorSha256) {
		if (cached.keyDigest !== await computeRuntimeCacheIdentityDigestV1(cached.identity)) {
			return { decision: 'REJECTED', reason: 'KEY_DIGEST_MISMATCH', keyDigest, candidateHintOnly: false, reusable: false };
		}
		// Same actor, ACL, workspace, source, epoch, model, recipe, and ontology — vector differs:
		// never reuse the sealed answer directly; expose as candidate hint only.
		return { decision: 'NEAR_HIT', reason: 'QUERY_VECTOR_DIFFERS_HINT_ONLY', keyDigest, candidateHintOnly: true, reusable: false };
	}
	if (cached.keyDigest !== keyDigest) {
		return { decision: 'REJECTED', reason: 'KEY_DIGEST_MISMATCH', keyDigest, candidateHintOnly: false, reusable: false };
	}
	return { decision: 'EXACT_HIT', reason: 'IDENTITY_AND_AUTH_VERIFIED', keyDigest, candidateHintOnly: false, reusable: true };
}
