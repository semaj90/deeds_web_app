import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
	encodeFeatureLabelBitmask,
	FEATURE_LABEL_REGISTRY,
	FeatureLabelV1Schema,
	type StandardFeatureLabel,
} from '../contracts/feature-label-v1.js';
import {
	buildContextManifestV2,
	ContextManifestV2Schema,
	type ContextManifestV2,
} from '../graph/context-manifest-v2.js';
import {
	assertCandidateOrdinalMapIntegrityV1,
	candidateOrdinalMapV1Schema,
	type CandidateOrdinalMapV1,
} from '../features/canonical-candidate-v1.js';

const SHA256 = /^sha256:[a-f0-9]{64}$/i;

const SourceEvidenceV1Schema = z.object({
	evidenceRef: z.string().trim().min(1),
	packetKey: z.string().trim().min(1),
	sourceRef: z.string().trim().min(1),
	sourceRevision: z.string().regex(SHA256),
	workspaceRevision: z.string().regex(SHA256),
	byteStart: z.number().int().nonnegative(),
	byteEnd: z.number().int().positive(),
	evidenceText: z.string().min(1),
	evidenceSha256: z.string().regex(SHA256),
	currentByteReadback: z.enum(['VERIFIED_MATCH', 'UNVERIFIED', 'MISMATCH']),
}).strict();

const TokenFeatureMapEntryV1Schema = z.object({
	tokenId: z.number().int().nonnegative(),
	tokenText: z.string().min(1),
	tokenizerRevision: z.string().min(1),
	featureName: z.string().refine((name) => name in FEATURE_LABEL_REGISTRY),
	featureId: z.number().int().positive(),
	featureSchemaRevision: z.string().regex(SHA256),
	mappingRevision: z.string().regex(SHA256),
	status: z.literal('REVIEWED'),
	evidenceRef: z.string().min(1),
}).strict();

const GraphSignalV1Schema = z.object({
	kind: z.enum(['TRACE_DAG', 'TRACE_KAG', 'HYPERGRAPH']),
	status: z.enum(['RESOLVED', 'UNRESOLVED']),
	graphRevision: z.string().min(1).nullable(),
	candidateOrdinal: z.number().int().nonnegative().nullable(),
	packetKey: z.string().min(1).nullable(),
	evidenceRefs: z.array(z.string().min(1)),
	advisoryOnly: z.literal(true),
}).strict();

const DomainConceptV1Schema = z.object({
	conceptId: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]*:[^\s]+$/),
	label: z.string().min(1),
	status: z.enum(['PROPOSED', 'REVIEWED']),
	evidenceRef: z.string().min(1),
}).strict();

const ClaimV1Schema = z.object({
	claimId: z.string().min(1),
	text: z.string().trim().min(1),
	supportQuote: z.string().trim().min(1),
	evidenceRef: z.string().min(1),
}).strict();

export const FeatureLabelGroundedContextInputV1Schema = z.object({
	manifest: ContextManifestV2Schema,
	ordinalMap: candidateOrdinalMapV1Schema,
	workspaceRevision: z.string().regex(SHA256),
	featureSchemaRevision: z.string().regex(SHA256),
	tokenFeatureMap: z.array(TokenFeatureMapEntryV1Schema),
	sources: z.array(SourceEvidenceV1Schema).min(1),
	featureLabels: z.array(FeatureLabelV1Schema),
	domainConcepts: z.array(DomainConceptV1Schema),
	graphSignals: z.array(GraphSignalV1Schema),
	claims: z.array(ClaimV1Schema),
}).strict();

export type FeatureLabelGroundedContextInputV1 = z.infer<typeof FeatureLabelGroundedContextInputV1Schema>;

export interface FeatureLabelGroundedContextV1 {
	schema: 'atlas.feature-label-grounded-context.v1';
	status: 'PROPOSAL_ONLY';
	proofUsable: false;
	querySha256: string;
	contextManifestSha256: string;
	workspaceRevision: string;
	featureSchemaRevision: string;
	featureTokenMap: Array<{ tokenId: number; tokenText: string; featureId: number; featureName: string; tokenizerRevision: string; mappingRevision: string }>;
	candidates: Array<{
		candidateOrdinal: number;
		packetKey: string;
		sourceRef: string;
		sourceRevision: string;
		evidenceRefs: string[];
		featureLabels: Array<{ featureId: number; featureName: string; value: boolean | number | string; evidenceRef: string }>;
		featureMaskHex: string;
		domainConcepts: Array<{ conceptId: string; label: string; status: 'PROPOSED' | 'REVIEWED'; evidenceRef: string }>;
		groundedClaims: Array<{ claimId: string; text: string; supportQuote: string; evidenceRef: string }>;
		advisorySignals: Array<{ kind: 'TRACE_DAG' | 'TRACE_KAG' | 'HYPERGRAPH'; graphRevision: string; evidenceRefs: string[] }>;
	}>;
	projectionPlan: {
		postgres: 'CANONICAL_READ_ONLY';
		featureRowTransportOwner: 'FeatureRowRpcPacketV1';
		valkey: 'BITFROST_DESCRIPTOR_PROPOSAL_ONLY';
		centroidKeySha256: string;
		writesPerformed: false;
	};
	grounding: { totalClaims: number; supportedClaims: number; unsupportedClaims: number; unsupportedClaimRate: number | null; method: 'EXACT_QUOTE_IN_REVISION_BOUND_EVIDENCE' };
	canonicalAuthority: false;
	writesPerformed: false;
	hiddenThoughtsPersisted: false;
	kvCachePersisted: false;
}

const sha256 = (value: string): string => createHash('sha256').update(value, 'utf8').digest('hex');

/**
 * Builds a non-persistent, revision-bound context proposal. Exact quote matching is a
 * conservative citation check; it does not claim semantic entailment or model hallucination rate.
 */
export function buildFeatureLabelGroundedContextV1(input: FeatureLabelGroundedContextInputV1): FeatureLabelGroundedContextV1 {
	const parsed = FeatureLabelGroundedContextInputV1Schema.parse(input);
	const manifest = parsed.manifest as ContextManifestV2;
	const ordinalMap = parsed.ordinalMap as CandidateOrdinalMapV1;
	assertCandidateOrdinalMapIntegrityV1(ordinalMap);
	const recomputed = buildContextManifestV2(manifest.v1, manifest.identityInput);
	if (recomputed.identityChecksum !== manifest.identityChecksum) throw new Error('CONTEXT_MANIFEST_IDENTITY_CHECKSUM_INVALID');
	if (manifest.identityInput.ordinalMapChecksum !== ordinalMap.ordinalMapChecksum) throw new Error('ORDINAL_MAP_CHECKSUM_MISMATCH');
	if (ordinalMap.workspaceRevision !== parsed.workspaceRevision) throw new Error('ORDINAL_MAP_WORKSPACE_REVISION_MISMATCH');
	if (manifest.identityInput.evidenceRevisions.featureRevision !== parsed.featureSchemaRevision) throw new Error('FEATURE_SCHEMA_REVISION_MISMATCH');
	if (manifest.identityInput.evidenceRevisions.sourceRevision == null) throw new Error('MANIFEST_SOURCE_REVISION_MISSING');
	if (!manifest.identityInput.sourceRevisionBindings) throw new Error('MANIFEST_SOURCE_REVISION_BINDINGS_MISSING');
	const manifestSourceBindings = new Map(manifest.identityInput.sourceRevisionBindings.map((binding) => [binding.sourceRef, binding.sourceRevision]));
	const allowedRefs = new Set(manifest.v1.evidenceRefs);
	const sourceByRef = new Map<string, z.infer<typeof SourceEvidenceV1Schema>>();
	const ordinalByEvidenceRef = new Map<string, number>();
	for (const source of parsed.sources) {
		if (sourceByRef.has(source.evidenceRef)) throw new Error(`DUPLICATE_EVIDENCE_REF:${source.evidenceRef}`);
		if (!allowedRefs.has(source.evidenceRef)) throw new Error(`EVIDENCE_REF_NOT_IN_CONTEXT_MANIFEST:${source.evidenceRef}`);
		if (source.workspaceRevision !== parsed.workspaceRevision) throw new Error(`EVIDENCE_WORKSPACE_REVISION_MISMATCH:${source.evidenceRef}`);
		if (manifestSourceBindings.get(source.sourceRef) !== source.sourceRevision) throw new Error(`MANIFEST_SOURCE_BINDING_MISMATCH:${source.evidenceRef}`);
		const matchedCandidates = ordinalMap.candidates.filter((candidate) => candidate.packetKey === source.packetKey && candidate.sourceRef === source.sourceRef && candidate.sourceRevision === source.sourceRevision && candidate.workspaceRevision === source.workspaceRevision);
		if (matchedCandidates.length !== 1) throw new Error(`ORDINAL_MAP_CANDIDATE_BINDING_NOT_UNIQUE:${source.evidenceRef}`);
		if (source.currentByteReadback !== 'VERIFIED_MATCH') throw new Error(`SOURCE_BYTE_READBACK_NOT_VERIFIED:${source.evidenceRef}`);
		if (source.byteEnd <= source.byteStart || Buffer.byteLength(source.evidenceText, 'utf8') !== source.byteEnd - source.byteStart) throw new Error(`EVIDENCE_BYTE_SPAN_INVALID:${source.evidenceRef}`);
		if (`sha256:${sha256(source.evidenceText)}` !== source.evidenceSha256) throw new Error(`EVIDENCE_CHECKSUM_MISMATCH:${source.evidenceRef}`);
		sourceByRef.set(source.evidenceRef, source);
		ordinalByEvidenceRef.set(source.evidenceRef, matchedCandidates[0].candidateOrdinal);
	}
	const tokenIds = new Set<number>();
	const featureTokenMap = parsed.tokenFeatureMap.map((entry) => {
		if (tokenIds.has(entry.tokenId)) throw new Error(`DUPLICATE_TOKEN_ID:${entry.tokenId}`);
		tokenIds.add(entry.tokenId);
		const registered = FEATURE_LABEL_REGISTRY[entry.featureName as StandardFeatureLabel];
		if (registered.featureId !== entry.featureId) throw new Error(`TOKEN_FEATURE_ID_NOT_FROM_REGISTRY:${entry.tokenId}`);
		if (entry.featureSchemaRevision !== parsed.featureSchemaRevision) throw new Error(`TOKEN_FEATURE_SCHEMA_REVISION_MISMATCH:${entry.tokenId}`);
		if (!allowedRefs.has(entry.evidenceRef) || !sourceByRef.has(entry.evidenceRef)) throw new Error(`TOKEN_FEATURE_EVIDENCE_NOT_ADMITTED:${entry.tokenId}`);
		return { tokenId: entry.tokenId, tokenText: entry.tokenText, featureId: entry.featureId, featureName: entry.featureName, tokenizerRevision: entry.tokenizerRevision, mappingRevision: entry.mappingRevision };
	});
	const candidates = new Map<number, FeatureLabelGroundedContextV1['candidates'][number]>();
	const ensureCandidate = (source: z.infer<typeof SourceEvidenceV1Schema>) => {
		const candidateOrdinal = ordinalByEvidenceRef.get(source.evidenceRef);
		if (candidateOrdinal === undefined) throw new Error(`ORDINAL_MAP_CANDIDATE_BINDING_MISSING:${source.evidenceRef}`);
		if (!manifest.v1.selectedNodeKeys.includes(source.packetKey)) throw new Error(`PACKET_NOT_SELECTED_IN_CONTEXT_MANIFEST:${source.packetKey}`);
		const existing = candidates.get(candidateOrdinal);
		if (existing && (existing.packetKey !== source.packetKey || existing.sourceRef !== source.sourceRef || existing.sourceRevision !== source.sourceRevision)) throw new Error(`CANDIDATE_ORDINAL_IDENTITY_COLLISION:${candidateOrdinal}`);
		if (existing) {
			existing.evidenceRefs.push(source.evidenceRef);
			return existing;
		}
		const candidate = {
			candidateOrdinal,
			packetKey: source.packetKey,
			sourceRef: source.sourceRef,
			sourceRevision: source.sourceRevision,
			evidenceRefs: [source.evidenceRef],
			featureLabels: [] as FeatureLabelGroundedContextV1['candidates'][number]['featureLabels'],
			featureMaskHex: '0x0',
			domainConcepts: [] as FeatureLabelGroundedContextV1['candidates'][number]['domainConcepts'],
			groundedClaims: [] as FeatureLabelGroundedContextV1['candidates'][number]['groundedClaims'],
			advisorySignals: [] as FeatureLabelGroundedContextV1['candidates'][number]['advisorySignals'],
		};
		candidates.set(candidateOrdinal, candidate);
		return candidate;
	};
	const labelsByEvidence = new Map<string, FeatureLabelGroundedContextV1['candidates'][number]['featureLabels']>();
	for (const label of parsed.featureLabels) {
		if (label.status !== 'PROVEN' && label.status !== 'REVIEWED') continue;
		const source = sourceByRef.get(label.evidence.ref);
		if (!source || !allowedRefs.has(label.evidence.ref)) throw new Error(`FEATURE_LABEL_EVIDENCE_NOT_ADMITTED:${label.evidence.ref}`);
		if (label.evidence.sourceContentSha256.toLowerCase() !== source.sourceRevision.toLowerCase().replace(/^sha256:/, '')) throw new Error(`FEATURE_LABEL_SOURCE_REVISION_MISMATCH:${label.evidence.ref}`);
		const [candidate] = ordinalMap.candidates.filter((item) => item.packetKey === source.packetKey
			&& item.sourceRef === source.sourceRef && item.sourceRevision === source.sourceRevision
			&& item.workspaceRevision === source.workspaceRevision);
		if (!candidate) throw new Error(`FEATURE_LABEL_CANDIDATE_BINDING_MISSING:${label.evidence.ref}`);
		if (label.featureName === 'AST_FUNCTION_DEFINED' && candidate.symbolVersionId !== label.canonicalId) {
			throw new Error(`FUNCTION_FEATURE_REQUIRES_MATCHING_SYMBOL_VERSION:${label.canonicalId}`);
		}
		const candidateIdentityRefs = new Set([
			candidate.canonicalId,
			candidate.packetKey,
			candidate.treeNodeId,
			candidate.symbolVersionId,
		].filter((value): value is string => value !== null));
		if (!candidateIdentityRefs.has(label.canonicalId)) {
			throw new Error(`FEATURE_LABEL_CANONICAL_ID_NOT_BOUND_TO_CANDIDATE:${label.canonicalId}`);
		}
		const list = labelsByEvidence.get(label.evidence.ref) ?? [];
		list.push({ featureId: label.featureId, featureName: label.featureName, value: label.value, evidenceRef: label.evidence.ref });
		labelsByEvidence.set(label.evidence.ref, list);
	}
	let supportedClaims = 0;
	for (const claim of parsed.claims) {
		if (!allowedRefs.has(claim.evidenceRef)) throw new Error(`CLAIM_EVIDENCE_NOT_IN_CONTEXT_MANIFEST:${claim.claimId}`);
		const source = sourceByRef.get(claim.evidenceRef);
		if (!source || !source.evidenceText.includes(claim.supportQuote)) continue;
		if (!manifest.v1.selectedNodeKeys.includes(source.packetKey)) throw new Error(`CLAIM_PACKET_NOT_SELECTED:${claim.claimId}`);
		ensureCandidate(source).groundedClaims.push({ claimId: claim.claimId, text: claim.text, supportQuote: claim.supportQuote, evidenceRef: claim.evidenceRef });
		supportedClaims++;
	}
	for (const source of parsed.sources) {
		if (!manifest.v1.selectedNodeKeys.includes(source.packetKey)) continue;
		const labels = labelsByEvidence.get(source.evidenceRef) ?? [];
		if (labels.length) {
			const candidate = ensureCandidate(source);
			candidate.featureLabels.push(...labels);
			const bitmaskLabels = parsed.featureLabels.filter((label) => candidate.evidenceRefs.includes(label.evidence.ref));
			candidate.featureMaskHex = `0x${encodeFeatureLabelBitmask(bitmaskLabels).toString(16)}`;
		}
	}
	for (const concept of parsed.domainConcepts) {
		const source = sourceByRef.get(concept.evidenceRef);
		if (!source) throw new Error(`CONCEPT_EVIDENCE_NOT_ADMITTED:${concept.conceptId}`);
		if (!manifest.v1.selectedNodeKeys.includes(source.packetKey)) continue;
		ensureCandidate(source).domainConcepts.push(concept);
	}
	for (const signal of parsed.graphSignals) {
		if (signal.status !== 'RESOLVED' || !signal.graphRevision || signal.graphRevision !== manifest.v1.graphRevision) continue;
		if (signal.candidateOrdinal === null || !signal.packetKey || signal.evidenceRefs.length === 0) continue;
		const candidateSource = parsed.sources.find((source) => ordinalByEvidenceRef.get(source.evidenceRef) === signal.candidateOrdinal && source.packetKey === signal.packetKey);
		if (!candidateSource || !manifest.v1.selectedNodeKeys.includes(signal.packetKey)) continue;
		if (signal.evidenceRefs.some((ref) => !allowedRefs.has(ref) || !sourceByRef.has(ref))) continue;
		const candidate = ensureCandidate(candidateSource);
		candidate.advisorySignals.push({ kind: signal.kind, graphRevision: signal.graphRevision, evidenceRefs: [...signal.evidenceRefs] });
	}
	const sourceRevisions = [...new Set([...candidates.values()].map((candidate) => candidate.sourceRevision))].sort();
	return {
		schema: 'atlas.feature-label-grounded-context.v1',
		status: 'PROPOSAL_ONLY',
		proofUsable: false,
		querySha256: `sha256:${sha256(manifest.v1.query)}`,
		contextManifestSha256: `sha256:${manifest.identityChecksum}`,
		workspaceRevision: parsed.workspaceRevision,
		featureSchemaRevision: parsed.featureSchemaRevision,
		featureTokenMap,
		candidates: [...candidates.values()].sort((a, b) => a.candidateOrdinal - b.candidateOrdinal).map((candidate) => ({ ...candidate, evidenceRefs: [...new Set(candidate.evidenceRefs)].sort() })),
		projectionPlan: {
			postgres: 'CANONICAL_READ_ONLY',
			featureRowTransportOwner: 'FeatureRowRpcPacketV1',
			valkey: 'BITFROST_DESCRIPTOR_PROPOSAL_ONLY',
			centroidKeySha256: `sha256:${sha256(JSON.stringify({ schema: 'atlas.bitfrost-centroid-descriptor.v1', contextManifestSha256: manifest.identityChecksum, workspaceRevision: parsed.workspaceRevision, featureSchemaRevision: parsed.featureSchemaRevision, sourceRevisions }))}`,
			writesPerformed: false,
		},
		grounding: {
			totalClaims: parsed.claims.length,
			supportedClaims,
			unsupportedClaims: parsed.claims.length - supportedClaims,
			unsupportedClaimRate: parsed.claims.length ? (parsed.claims.length - supportedClaims) / parsed.claims.length : null,
			method: 'EXACT_QUOTE_IN_REVISION_BOUND_EVIDENCE',
		},
		canonicalAuthority: false,
		writesPerformed: false,
		hiddenThoughtsPersisted: false,
		kvCachePersisted: false,
	};
}
