import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { materializeCandidateOrdinalMap } from '../features/canonical-candidate-v1.js';
import { joinNumericalOrdinalAssignmentsV1 } from './numerical-ordinal-assignment-adapter-v1.js';

const workspaceRevision = `sha256:${'a'.repeat(64)}`;
const representationRevision = `sha256:${'b'.repeat(64)}`;
const sourceRevision = `sha256:${'c'.repeat(64)}`;
const vectorSha256 = 'd'.repeat(64);

function fixture(kind: 'som' | 'kmeans' = 'som') {
	const ordinalMap = materializeCandidateOrdinalMap({
		candidateSnapshotRevision: 'snapshot:fixture:v1',
		workspaceRevision,
		producerRevision: 'producer:fixture:v1',
		candidates: [{
			canonicalId: 'chunk:fixture:1',
			packetKey: 'packet:fixture:1',
			sourceRef: 'src/fixture.ts',
			treeNodeId: 'tree:fixture:1',
			symbolVersionId: 'symbol:fixture:1',
			workspaceRevision,
			sourceRevision,
			graphRevision: 'graph:fixture:v1',
			semanticRevision: representationRevision,
			degradedIdentity: false,
			evidenceRefs: ['evidence:fixture:1']
		}]
	});
	const artifact = {
		schema: kind === 'som' ? 'atlas.som-ordinal-assignments.v1' : 'atlas.kmeans-ordinal-assignments.v1',
		workspaceRevision,
		representationRevision,
		inputCandidateOrdinals: [0],
		candidateIdentityBindings: [{
			candidateOrdinal: 0,
			packetKey: 'packet:fixture:1',
			sourceRef: 'src/fixture.ts',
			sourceRevision,
			domainId: 'domain:fixture',
			featureId: 'feature:fixture',
			featureLabel: 'fixture',
			taxonomyRevision: `sha256:${'e'.repeat(64)}`,
			vectorSha256
		}],
		assignments: [kind === 'som'
			? { candidateOrdinal: 0, somRow: 0, somColumn: 0, somBmuId: 0 }
			: { candidateOrdinal: 0, kmeansClusterId: 0 }],
		receipt: { rows: 1, dimensions: 768, input_checksum: 'matrix-checksum-v1', grid_rows: 20, grid_columns: 20 },
		assignmentRevision: `sha256:${'f'.repeat(64)}`,
		authority: 'PROPOSAL_ONLY',
		canonicalAuthority: false,
		promotionEligible: false
	};
	const artifactBytes = new TextEncoder().encode(JSON.stringify(artifact));
	const expectedArtifactSha256 = `sha256:${createHash('sha256').update(artifactBytes).digest('hex')}`;
	const run = (override: Partial<Parameters<typeof joinNumericalOrdinalAssignmentsV1>[0]> = {}) => joinNumericalOrdinalAssignmentsV1({
		artifactBytes,
		expectedArtifactSha256,
		ordinalMap,
		expectedWorkspaceRevision: workspaceRevision,
		expectedRepresentationRevision: representationRevision,
		expectedInputMatrixChecksum: 'matrix-checksum-v1',
		expectedVectorSha256ByOrdinal: new Map([[0, vectorSha256]]),
		...override
	});
	return { run, artifact, ordinalMap };
}

describe('joinNumericalOrdinalAssignmentsV1', () => {
	it('accepts source-bound zero cluster and BMU IDs as proposal-only assignments', () => {
		const som = fixture('som').run();
		expect(som.assignments).toEqual([{ candidateOrdinal: 0, kmeansClusterId: null, somRow: 0, somColumn: 0, somBmuId: 0 }]);
		expect(som.authority).toBe('PROPOSAL_ONLY');
		expect(som.promotionEligible).toBe(false);
		const kmeans = fixture('kmeans').run();
		expect(kmeans.assignments[0]?.kmeansClusterId).toBe(0);
	});

	it('rejects bytes that do not match the independently supplied artifact digest', () => {
		const { run } = fixture();
		expect(() => run({ expectedArtifactSha256: `sha256:${'0'.repeat(64)}` })).toThrow('ASSIGNMENT_ARTIFACT_READBACK_DIGEST_MISMATCH');
	});

	it('rejects stale representation revisions and mismatched matrix checksums', () => {
		const { run } = fixture();
		expect(() => run({ expectedRepresentationRevision: `sha256:${'0'.repeat(64)}` })).toThrow('ASSIGNMENT_REPRESENTATION_REVISION_STALE');
		expect(() => run({ expectedInputMatrixChecksum: 'other-matrix' })).toThrow('ASSIGNMENT_INPUT_MATRIX_CHECKSUM_MISMATCH');
	});

	it('rejects an assignment identity mismatch even when the ordinal number matches', () => {
		const { run, artifact } = fixture();
		artifact.candidateIdentityBindings[0]!.sourceRef = 'src/other.ts';
		const artifactBytes = new TextEncoder().encode(JSON.stringify(artifact));
		const digest = `sha256:${createHash('sha256').update(artifactBytes).digest('hex')}`;
		expect(() => run({ artifactBytes, expectedArtifactSha256: digest })).toThrow('ASSIGNMENT_IDENTITY_BINDING_MISMATCH:0');
	});
});
