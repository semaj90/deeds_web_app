import { createHash } from 'node:crypto';
import { z } from 'zod';
import { assertCandidateOrdinalMapIntegrityV1, candidateOrdinalMapV1Schema, type CandidateOrdinalMapV1 } from '../features/canonical-candidate-v1.js';

const Sha256Revision = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const HexSha256 = z.string().regex(/^[a-f0-9]{64}$/);
const IdentityBinding = z.object({
	candidateOrdinal: z.number().int().min(0).max(0xffff_ffff),
	packetKey: z.string().min(1),
	sourceRef: z.string().min(1),
	sourceRevision: Sha256Revision,
	vectorSha256: HexSha256
}).passthrough();
const CommonArtifact = z.object({
	schema: z.enum(['atlas.som-ordinal-assignments.v1', 'atlas.kmeans-ordinal-assignments.v1']),
	workspaceRevision: Sha256Revision,
	representationRevision: Sha256Revision,
	inputCandidateOrdinals: z.array(z.number().int().min(0).max(0xffff_ffff)),
	candidateIdentityBindings: z.array(IdentityBinding),
	assignments: z.array(z.record(z.string(), z.unknown())),
	receipt: z.object({
		rows: z.number().int().positive(),
		dimensions: z.number().int().positive(),
		input_checksum: z.string().min(1),
		grid_rows: z.number().int().positive().optional(),
		grid_columns: z.number().int().positive().optional()
	}).passthrough(),
	assignmentRevision: Sha256Revision,
	authority: z.literal('PROPOSAL_ONLY'),
	canonicalAuthority: z.literal(false),
	promotionEligible: z.literal(false)
}).strict();

export type QualifiedNumericalAssignmentV1 = {
	candidateOrdinal: number;
	kmeansClusterId: number | null;
	somRow: number | null;
	somColumn: number | null;
	somBmuId: number | null;
};

export type NumericalOrdinalAssignmentJoinV1 = {
	schema: 'atlas.numerical-ordinal-assignment-join.v1';
	status: 'QUALIFIED_PROPOSAL';
	assignmentRevision: string;
	artifactSha256: string;
	candidateSnapshotRevision: string;
	ordinalMapChecksum: string;
	workspaceRevision: string;
	representationRevision: string;
	inputMatrixChecksum: string;
	assignments: QualifiedNumericalAssignmentV1[];
	authority: 'PROPOSAL_ONLY';
	canonicalAuthority: false;
	promotionEligible: false;
};

/**
 * Joins the existing Python SOM/KMeans assignment owners to the exact current candidate map.
 * The artifact bytes must come from an authorized readback owner; this function verifies their
 * digest and identities, but does not provide that storage/authorization authority itself.
 */
export function joinNumericalOrdinalAssignmentsV1(input: {
	artifactBytes: Uint8Array;
	expectedArtifactSha256: string;
	ordinalMap: CandidateOrdinalMapV1;
	expectedWorkspaceRevision: string;
	expectedRepresentationRevision: string;
	expectedInputMatrixChecksum: string;
	expectedVectorSha256ByOrdinal: ReadonlyMap<number, string>;
}): NumericalOrdinalAssignmentJoinV1 {
	const ordinalMap = candidateOrdinalMapV1Schema.parse(input.ordinalMap);
	assertCandidateOrdinalMapIntegrityV1(ordinalMap);
	const artifactSha256 = `sha256:${createHash('sha256').update(input.artifactBytes).digest('hex')}`;
	if (artifactSha256 !== input.expectedArtifactSha256) throw new Error('ASSIGNMENT_ARTIFACT_READBACK_DIGEST_MISMATCH');
	let raw: unknown;
	try {
		raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(input.artifactBytes));
	} catch {
		throw new Error('ASSIGNMENT_ARTIFACT_JSON_INVALID');
	}
	const artifact = CommonArtifact.parse(raw);
	if (artifact.workspaceRevision !== input.expectedWorkspaceRevision) throw new Error('ASSIGNMENT_WORKSPACE_REVISION_STALE');
	if (artifact.representationRevision !== input.expectedRepresentationRevision) throw new Error('ASSIGNMENT_REPRESENTATION_REVISION_STALE');
	if (artifact.receipt.input_checksum !== input.expectedInputMatrixChecksum) throw new Error('ASSIGNMENT_INPUT_MATRIX_CHECKSUM_MISMATCH');

	const expectedOrdinals = ordinalMap.candidates.map((candidate) => candidate.candidateOrdinal).sort((a, b) => a - b);
	const inputOrdinals = [...artifact.inputCandidateOrdinals].sort((a, b) => a - b);
	if (new Set(inputOrdinals).size !== inputOrdinals.length || inputOrdinals.length !== expectedOrdinals.length ||
		inputOrdinals.some((ordinal, index) => ordinal !== expectedOrdinals[index])) {
		throw new Error('ASSIGNMENT_CANDIDATE_ORDINAL_SET_MISMATCH');
	}
	if (artifact.receipt.rows !== expectedOrdinals.length || artifact.candidateIdentityBindings.length !== expectedOrdinals.length ||
		artifact.assignments.length !== expectedOrdinals.length) {
		throw new Error('ASSIGNMENT_ROW_COUNT_MISMATCH');
	}

	const candidatesByOrdinal = new Map(ordinalMap.candidates.map((candidate) => [candidate.candidateOrdinal, candidate]));
	const vectorsByOrdinal = input.expectedVectorSha256ByOrdinal;
	for (let index = 0; index < artifact.inputCandidateOrdinals.length; index += 1) {
		const ordinal = artifact.inputCandidateOrdinals[index]!;
		const binding = artifact.candidateIdentityBindings[index]!;
		const candidate = candidatesByOrdinal.get(ordinal);
		if (!candidate || binding.candidateOrdinal !== ordinal || binding.packetKey !== candidate.packetKey ||
			binding.sourceRef !== candidate.sourceRef || binding.sourceRevision !== candidate.sourceRevision ||
			binding.vectorSha256 !== vectorsByOrdinal.get(ordinal)) {
			throw new Error(`ASSIGNMENT_IDENTITY_BINDING_MISMATCH:${ordinal}`);
		}
	}

	const assignments: QualifiedNumericalAssignmentV1[] = [];
	for (const row of artifact.assignments) {
		const ordinal = row.candidateOrdinal;
		if (typeof ordinal !== 'number' || !Number.isInteger(ordinal) || !candidatesByOrdinal.has(ordinal)) {
			throw new Error('ASSIGNMENT_ROW_ORDINAL_INVALID');
		}
		if (artifact.schema === 'atlas.kmeans-ordinal-assignments.v1') {
			const clusterId = row.kmeansClusterId;
			if (typeof clusterId !== 'number' || !Number.isInteger(clusterId) || clusterId < 0 || clusterId > 0xffff_ffff) {
				throw new Error(`KMEANS_CLUSTER_ID_INVALID:${ordinal}`);
			}
			assignments.push({ candidateOrdinal: ordinal, kmeansClusterId: clusterId, somRow: null, somColumn: null, somBmuId: null });
		} else {
			const rowIndex = row.somRow;
			const column = row.somColumn;
			const bmuId = row.somBmuId;
			const gridRows = artifact.receipt.grid_rows;
			const gridColumns = artifact.receipt.grid_columns;
			if (typeof gridRows !== 'number' || typeof gridColumns !== 'number' ||
				typeof rowIndex !== 'number' || !Number.isInteger(rowIndex) || rowIndex < 0 || rowIndex >= gridRows ||
				typeof column !== 'number' || !Number.isInteger(column) || column < 0 || column >= gridColumns ||
				typeof bmuId !== 'number' || !Number.isInteger(bmuId) || bmuId !== rowIndex * gridColumns + column) {
				throw new Error(`SOM_COORDINATE_OR_BMU_INVALID:${ordinal}`);
			}
			assignments.push({ candidateOrdinal: ordinal, kmeansClusterId: null, somRow: rowIndex, somColumn: column, somBmuId: bmuId });
		}
	}
	assignments.sort((a, b) => a.candidateOrdinal - b.candidateOrdinal);
	if (assignments.some((assignment, index) => assignment.candidateOrdinal !== expectedOrdinals[index])) {
		throw new Error('ASSIGNMENT_ROWS_DO_NOT_COVER_EXACT_ORDINAL_SET');
	}

	return {
		schema: 'atlas.numerical-ordinal-assignment-join.v1',
		status: 'QUALIFIED_PROPOSAL',
		assignmentRevision: artifact.assignmentRevision,
		artifactSha256,
		candidateSnapshotRevision: ordinalMap.candidateSnapshotRevision,
		ordinalMapChecksum: ordinalMap.ordinalMapChecksum,
		workspaceRevision: artifact.workspaceRevision,
		representationRevision: artifact.representationRevision,
		inputMatrixChecksum: artifact.receipt.input_checksum,
		assignments,
		authority: 'PROPOSAL_ONLY',
		canonicalAuthority: false,
		promotionEligible: false
	};
}
