import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { canonicalSha256V1 } from '../prefill/canonical-hash-v1.js';
import { createFeatureLabelV1 } from '../contracts/feature-label-v1.js';
import { materializeCandidateOrdinalMap } from '../features/canonical-candidate-v1.js';
import { buildContextManifestV2 } from '../graph/context-manifest-v2.js';
import { buildFeatureLabelGroundedContextV1 } from './feature-label-grounded-context-v1.js';

const digest = (value: string) => `sha256:${createHash('sha256').update(value, 'utf8').digest('hex')}`;

function fixture() {
	const workspaceRevision = digest('workspace');
	const sourceRevision = digest('source bytes');
	const featureSchemaRevision = digest('feature schema');
	const evidenceRef = 'fixture:src/parser.ts#bytes:0-37';
	const sourceRef = 'src/parser.ts';
	const packetKey = 'packet:parser';
	const evidenceText = 'The parser returns a validated packet.';
	const bindings = [{ sourceRef, sourceRevision }];
	const graphRevision = digest('graph');
	const ordinalMap = materializeCandidateOrdinalMap({
		candidateSnapshotRevision: digest('candidate snapshot'), workspaceRevision, producerRevision: 'fixture-ordinal-map-v1',
		candidates: [{ canonicalId: packetKey, packetKey, sourceRef, sourceRevision, workspaceRevision, treeNodeId: null, symbolVersionId: null, graphRevision, semanticRevision: digest('semantic'), degradedIdentity: false, evidenceRefs: [evidenceRef] }],
	});
	const manifest = buildContextManifestV2({
		schema: 'atlas.context-manifest.v1', requestId: 'fixture-request', snapshotId: 'fixture-snapshot',
		graphRevision, query: 'How does packet validation work?', candidateBucket: 1, candidateCount: 1,
		tokenBudget: 128, selectedNodeKeys: [packetKey], evidenceRefs: [evidenceRef], producerRevision: 'fixture-context-v1',
	}, {
		selectedOrdinalSetChecksum: digest('selected ordinals'),
		evidenceRevisions: { sourceRevision, representationRevision: digest('representation'), featureRevision: featureSchemaRevision, ontologyRevision: digest('ontology'), modelRevision: digest('model'), promptTemplateRevision: digest('prompt') },
		ordinalMapChecksum: ordinalMap.ordinalMapChecksum, retrievalPolicyRevision: 'fixture-retrieval-v1', acePlaybookRevision: 'fixture-ace-v1',
		sourceRevisionBindings: bindings,
		sourceRevisionBindingsChecksum: canonicalSha256V1({ schema: 'atlas.context-manifest-source-revision-bindings.v1', bindings }),
	});
	const source = {
		packetKey, sourceRef, sourceRevision, workspaceRevision, evidenceRef,
		byteStart: 0, byteEnd: Buffer.byteLength(evidenceText), evidenceText,
		evidenceSha256: digest(evidenceText), currentByteReadback: 'VERIFIED_MATCH' as const,
	};
	const featureLabel = createFeatureLabelV1({
		canonicalId: 'symbol:parser', featureName: 'AST_FUNCTION_DEFINED', value: true, status: 'REVIEWED',
		evidence: { type: 'ast_observation', ref: evidenceRef, sourceContentSha256: sourceRevision.slice('sha256:'.length) },
	});
	return {
		manifest, workspaceRevision, featureSchemaRevision, ordinalMap, source, featureLabel,
		base: {
			manifest, workspaceRevision, featureSchemaRevision, ordinalMap,
			tokenFeatureMap: [{ tokenId: 2201, tokenText: 'parser', tokenizerRevision: 'tokenizer-v1', featureName: 'AST_FUNCTION_DEFINED', featureId: 1, featureSchemaRevision, mappingRevision: digest('token map'), status: 'REVIEWED' as const, evidenceRef }],
			sources: [source], featureLabels: [featureLabel], domainConcepts: [],
			graphSignals: [
				{ kind: 'TRACE_DAG' as const, status: 'UNRESOLVED' as const, graphRevision: null, candidateOrdinal: null, packetKey: null, evidenceRefs: [], advisoryOnly: true as const },
				{ kind: 'TRACE_KAG' as const, status: 'RESOLVED' as const, graphRevision: manifest.v1.graphRevision ?? null, candidateOrdinal: 0, packetKey, evidenceRefs: [evidenceRef], advisoryOnly: true as const },
			],
			claims: [{ claimId: 'claim-1', text: 'The parser produces a validated packet.', supportQuote: 'returns a validated packet', evidenceRef }],
		},
	};
}

describe('feature-label grounded context proposal v1', () => {
	it('keeps feature IDs distinct from token IDs and emits advisory-only graph and cache descriptors', () => {
		const f = fixture();
		const result = buildFeatureLabelGroundedContextV1(f.base);
		expect(result.candidates).toHaveLength(1);
		expect(result.candidates[0]).toMatchObject({ candidateOrdinal: 0, packetKey: 'packet:parser', featureMaskHex: '0x1' });
		expect(result.featureTokenMap[0]).toMatchObject({ tokenId: 2201, featureId: 1 });
		expect(result.candidates[0].advisorySignals.map((x) => x.kind)).toEqual(['TRACE_KAG']);
		expect(result.grounding).toMatchObject({ totalClaims: 1, supportedClaims: 1, unsupportedClaims: 0, unsupportedClaimRate: 0 });
		expect(JSON.stringify(result)).not.toContain('The parser returns a validated packet.');
		expect(result.projectionPlan).toMatchObject({ postgres: 'CANONICAL_READ_ONLY', valkey: 'BITFROST_DESCRIPTOR_PROPOSAL_ONLY', writesPerformed: false });
		expect(result).toMatchObject({ canonicalAuthority: false, writesPerformed: false, hiddenThoughtsPersisted: false, kvCachePersisted: false });
	});

	it('counts an unsupported claim and leaves it out of the ACE candidate packet', () => {
		const f = fixture();
		const result = buildFeatureLabelGroundedContextV1({ ...f.base, claims: [{ claimId: 'invented', text: 'The parser is GPU accelerated.', supportQuote: 'GPU accelerated', evidenceRef: f.source.evidenceRef }] });
		expect(result.grounding).toMatchObject({ totalClaims: 1, supportedClaims: 0, unsupportedClaims: 1, unsupportedClaimRate: 1 });
		expect(result.candidates[0].groundedClaims).toHaveLength(0);
	});

	it('rejects stale byte readback, wrong source binding, and evidence outside the manifest', () => {
		const f = fixture();
		expect(() => buildFeatureLabelGroundedContextV1({ ...f.base, sources: [{ ...f.source, currentByteReadback: 'UNVERIFIED' }] })).toThrow('SOURCE_BYTE_READBACK_NOT_VERIFIED');
		expect(() => buildFeatureLabelGroundedContextV1({ ...f.base, sources: [{ ...f.source, sourceRevision: digest('stale source') }] })).toThrow('MANIFEST_SOURCE_BINDING_MISMATCH');
		expect(() => buildFeatureLabelGroundedContextV1({ ...f.base, claims: [{ ...f.base.claims[0], evidenceRef: 'outside-manifest' }] })).toThrow('CLAIM_EVIDENCE_NOT_IN_CONTEXT_MANIFEST');
	});

	it('rejects token-to-feature aliasing that disagrees with the reviewed feature registry', () => {
		const f = fixture();
		expect(() => buildFeatureLabelGroundedContextV1({
			...f.base,
			tokenFeatureMap: [{ ...f.base.tokenFeatureMap[0], featureId: 2201 }],
		})).toThrow('TOKEN_FEATURE_ID_NOT_FROM_REGISTRY');
	});
});
