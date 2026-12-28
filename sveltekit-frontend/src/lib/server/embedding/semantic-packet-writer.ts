import path from 'node:path';
import { sql } from 'drizzle-orm';
import { db, pool } from '$lib/server/db/client.js';
import { atlasPackets } from '$lib/server/db/schema/atlas-packets.js';
import { computePacketKey as computeCanonicalPacketKey } from '$lib/server/atlas/identity/packet-key-builder.js';
import { resolveCanonicalPacketKey } from '$lib/server/atlas/identity/packet-identity-resolver.js';
import {
	CANONICAL_SEMANTIC_ENCODER_REVISION,
	buildCanonicalSemanticLineage,
	type CanonicalSemanticLineage,
} from '$lib/server/embedding/semantic-lineage.js';
import {
	buildSemanticPacketWriteAdmissionV1,
	validateSemanticPacketExecutionAuthorityV1,
	type SemanticPacketExecutionAuthorityReceiptV1,
	type WorkspaceRevisionTournamentAdmissionReceiptV1,
} from './semantic-packet-write-admission-v1.js';
import type { WorkspaceSourceBindingV1 } from '$lib/server/atlas/identity/workspace-source-binding-v1.js';
import { derivePacketRevisionV1 } from '$lib/server/atlas/identity/packet-revision-v1.js';
import type { ProvenChunkReadbackV1 } from '../atlas/openspec-board/task-to-ace-vertical-slice-v1.js';
import { readEg2PacketRepresentationV1 } from './read-eg2-packet-representation-v1.js';

export interface PersistCanonicalSemanticPacketEmbeddingInput {
	packetId?: string;
	packetKey: string;
	sourceRef: string;
	/**
	 * Revision of the source content this embedding was computed from (e.g. a
	 * content hash or git blob SHA). Optional and left NULL when the caller has
	 * no real revision evidence -- never synthesize a value here. Added
	 * 2026-09-09 alongside the atlas_packets.source_revision column migration;
	 * no current caller supplies it yet (see PACKET_WRITE_REVISION_CONTRACT_01).
	 */
	sourceRevision?: string | null;
	/** Whole-source content digest used for exact source/packet joins. */
	contentHash?: string | null;
	treeNodeId?: string | null;
	titleId?: string | null;
	vector: readonly number[] | Float32Array;
	encoderRevision?: string;
	representationRevision: number;
	sourceRepresentationId?: string;
	sourceDimension?: number;
	projectionRepresentationId?: string | null;
	projectionDimension?: number | null;
	featureId?: string;
	featureLabel?: string;
	sourceKind?: string;
	sourcePath?: string | null;
	summary?: string | null;
	metadata?: Record<string, unknown>;
	topology?: Record<string, unknown>;
	vectors?: Record<string, unknown>;
}

export interface PersistCanonicalSemanticPacketEmbeddingResult {
	packetId: string;
	packetKey: string;
	lineage: CanonicalSemanticLineage;
}

type AtlasPacketWriter = {
	insert: typeof db.insert;
};

type AdmittedPacketLineage = {
	workspaceRevisionKey: string;
	lineageBindingChecksum: string;
	lineageProducerRevision: string;
	sourceRepresentationId?: string;
	sourceRepresentationRevision?: string;
	boundPacketKey?: string;
	eg2SourceRepresentation?: Record<string, string>;
};

async function resolvePersistedPacketKey(
	input: PersistCanonicalSemanticPacketEmbeddingInput
): Promise<string> {
	const providedPacketKey = input.packetKey.trim();
	const sourceRef = input.sourceRef.trim();
	const treeNodeId = input.treeNodeId?.trim() || '';
	const titleId = input.titleId?.trim() || '';

	const structuredKey = sourceRef && treeNodeId && titleId
		? computeCanonicalPacketKey(sourceRef, treeNodeId, titleId)
		: '';

	if (providedPacketKey) {
		const resolvedPacketKey = await resolveCanonicalPacketKey(providedPacketKey);
		if (structuredKey && resolvedPacketKey !== structuredKey) {
			throw new Error(
				`PACKET_KEY_MISMATCH_CANONICAL_RESOLUTION expected=${structuredKey} provided=${resolvedPacketKey}`
			);
		}
		return resolvedPacketKey;
	}

	if (structuredKey) {
		return structuredKey;
	}

	throw new Error('PACKET_KEY_REQUIRED_OR_CANONICAL_SOURCE_FIELDS_REQUIRED');
}

export async function persistCanonicalSemanticPacketEmbedding(
	input: PersistCanonicalSemanticPacketEmbeddingInput,
	database: AtlasPacketWriter = db,
): Promise<PersistCanonicalSemanticPacketEmbeddingResult> {
	return persistSemanticPacketEmbedding(input, database);
}

async function persistSemanticPacketEmbedding(
	input: PersistCanonicalSemanticPacketEmbeddingInput,
	database: AtlasPacketWriter,
	admittedLineage?: AdmittedPacketLineage,
): Promise<PersistCanonicalSemanticPacketEmbeddingResult> {
	const packetKey = await resolvePersistedPacketKey(input);
	if (admittedLineage?.boundPacketKey && packetKey !== admittedLineage.boundPacketKey) {
		throw new Error('EG2_PACKET_CANONICAL_KEY_MISMATCH');
	}
	const packetId = input.packetId?.trim() || packetKey;
	const sourceRef = input.sourceRef.trim() || packetKey;
	const encoderRevision =
		input.encoderRevision === undefined
			? CANONICAL_SEMANTIC_ENCODER_REVISION
			: input.encoderRevision.trim();
	if (!encoderRevision) {
		throw new Error('SEMANTIC_768_ENCODER_REVISION_REQUIRED');
	}
	const lineage = buildCanonicalSemanticLineage({
		vector: input.vector,
		encoderRevision,
		representationRevision: input.representationRevision,
	});

	const directoryPath = path.dirname(input.sourcePath?.trim() || sourceRef);
	const now = new Date();
	const featureId = input.featureId?.trim() || lineage.representationId;
	// Never synthesized from representationId: keep unresolved NULL and preserve existing label on conflict.
	const featureLabel = input.featureLabel?.trim() || null;
	const conflictFeatureLabel = sql`COALESCE(${featureLabel}, ${atlasPackets.featureLabel})`;
	const sourceRepresentationId = admittedLineage?.sourceRepresentationId ?? input.sourceRepresentationId ?? lineage.representationId;
	const sourceDimension = input.sourceDimension ?? lineage.dimension;
	// Never synthesized: NULL when the caller has no real revision evidence.
	const sourceRevision = input.sourceRevision?.trim() || null;
	const contentHash = input.contentHash?.trim() || null;
	// PACKET-WRITER-SOURCE-REVISION-PRESERVATION-01 (2026-09-09): the conflict
	// branch below never overwrites a previously-stored source_revision with
	// NULL. If this call supplies a real value, it wins (matches "existing A,
	// incoming B -> B" for the create-time INSERT path; full SOURCE_REVISION_CONFLICT
	// semantics for a genuine A->B disagreement belong to decidePacketWrite/
	// executePacketWriteTransaction, not this function, once it's wired
	// through them). If this call supplies no value (undefined/null), any
	// existing proven value is preserved via COALESCE rather than clobbered --
	// closing the exact risk this file's prior comment flagged but did not fix.
	const conflictSourceRevision = sql`COALESCE(${sourceRevision}, ${atlasPackets.sourceRevision})`;

	// PACKET-WRITER-SUMMARY-FIELD-WIRING-01 (2026-09-09): input.summary was
	// previously declared on PersistCanonicalSemanticPacketEmbeddingInput but
	// never read anywhere in this function -- any caller passing it had the
	// value silently dropped. Wired now using the same never-clobber pattern
	// as source_revision above: a supplied summary is used, but an existing
	// stored summary is never overwritten with NULL on conflict (real summary
	// population is a separate later-pass concern -- see
	// backfill-summary-layers-from-chunks.mjs / backfill-atlas-packet-summaries-from-layers.mjs
	// -- this write path must not clobber that pass's output either).
	const summary = input.summary?.trim() || null;
	const conflictSummary = sql`COALESCE(${summary}, ${atlasPackets.summary})`;

	await database
		.insert(atlasPackets)
		.values({
			packetId,
			packetKey,
			sourceRef,
			sourceRevision,
			contentHash,
			directoryPath,
			featureId,
			featureLabel,
			packetUlid: packetId,
			sourceKind: input.sourceKind ?? 'codebase',
			sourcePath: input.sourcePath ?? sourceRef,
			summary,
			embedding: Array.from(input.vector),
			payload: input.metadata ?? {},
			metadata: {
				...(input.metadata ?? {}),
				eg2_source_representation: admittedLineage?.eg2SourceRepresentation ?? null,
				semantic_lineage: lineage,
			},
			topology: input.topology ?? {},
			vectors: input.vectors ?? {},
			representationRevision: lineage.representationRevision,
			sourceRepresentationId,
			sourceRepresentationRevision: admittedLineage?.sourceRepresentationRevision ?? null,
			sourceDimension,
			projectionRepresentationId: input.projectionRepresentationId ?? null,
			projectionDimension: input.projectionDimension ?? null,
			encoderRevision: lineage.encoderRevision,
			embeddingDigest: lineage.embeddingDigest,
			workspaceRevisionKey: admittedLineage?.workspaceRevisionKey ?? null,
			lineageBindingChecksum: admittedLineage?.lineageBindingChecksum ?? null,
			lineageProducerRevision: admittedLineage?.lineageProducerRevision ?? null,
			createdAt: now,
			updatedAt: now,
		})
		.onConflictDoUpdate({
			target: atlasPackets.packetId,
			set: {
				packetKey,
				sourceRef,
				sourceRevision: conflictSourceRevision,
				contentHash,
				directoryPath,
				featureId,
				featureLabel: conflictFeatureLabel,
				sourceKind: input.sourceKind ?? 'codebase',
				sourcePath: input.sourcePath ?? sourceRef,
				summary: conflictSummary,
				embedding: Array.from(input.vector),
				payload: input.metadata ?? {},
				metadata: {
					...(input.metadata ?? {}),
					eg2_source_representation: admittedLineage?.eg2SourceRepresentation ?? null,
					semantic_lineage: lineage,
				},
				topology: input.topology ?? {},
				vectors: input.vectors ?? {},
				representationRevision: lineage.representationRevision,
				sourceRepresentationId,
				// Clear an old digest when an unqualified writer replaces the vector.
				sourceRepresentationRevision: admittedLineage?.sourceRepresentationRevision ?? null,
				sourceDimension,
				projectionRepresentationId: input.projectionRepresentationId ?? null,
				projectionDimension: input.projectionDimension ?? null,
				encoderRevision: lineage.encoderRevision,
				embeddingDigest: lineage.embeddingDigest,
				workspaceRevisionKey: admittedLineage?.workspaceRevisionKey ?? atlasPackets.workspaceRevisionKey,
				lineageBindingChecksum: admittedLineage?.lineageBindingChecksum ?? atlasPackets.lineageBindingChecksum,
				lineageProducerRevision: admittedLineage?.lineageProducerRevision ?? atlasPackets.lineageProducerRevision,
				updatedAt: now,
			},
		});

	return {
		packetId,
		packetKey,
		lineage,
	};
}

/**
 * Canonical current-corpus entrypoint. Unlike the historical-compatible
 * writer above, this path cannot accept nullable source lineage: admission is
 * produced from an exact execution-owned source binding and is validated
 * before the existing transactional writer is reached. Workspace revision is
 * retained in packet metadata because the legacy atlas_packets column is an
 * integer cache epoch; the source/workspace binding remains the authority.
 */
export async function persistAdmittedSemanticPacketEmbedding(
	input: Omit<PersistCanonicalSemanticPacketEmbeddingInput, 'sourceRef' | 'sourceRevision' | 'contentHash' | 'metadata'> & {
		binding: WorkspaceSourceBindingV1;
		tournamentAdmission: WorkspaceRevisionTournamentAdmissionReceiptV1;
		executionReceipt: SemanticPacketExecutionAuthorityReceiptV1;
		/** Candidate locator only. Evidence is independently read from PostgreSQL. */
		eg2Chunk?: ProvenChunkReadbackV1;
		metadata?: Record<string, unknown>;
	},
	database: AtlasPacketWriter = db,
): Promise<PersistCanonicalSemanticPacketEmbeddingResult> {
	const execution = validateSemanticPacketExecutionAuthorityV1({
		tournamentAdmission: input.tournamentAdmission,
		executionReceipt: input.executionReceipt,
	});
	const admission = buildSemanticPacketWriteAdmissionV1({
		packetKey: input.packetKey,
		binding: input.binding,
		admittedWorkspaceRevision: input.tournamentAdmission.workspaceRevision,
		executionId: execution.executionId,
	});
	if (input.tournamentAdmission.projectionWritesAuthorized === false) {
		throw new Error('SEMANTIC_PACKET_PROJECTION_WRITES_NOT_AUTHORIZED');
	}
	const resolvedEg2 = input.eg2Chunk ? await readEg2PacketRepresentationV1(pool, {
		chunk: input.eg2Chunk,
		packetKey: admission.packetKey,
		sourceRef: admission.sourceRef,
		sourceRevision: admission.sourceRevision,
		workspaceRevision: admission.workspaceRevision,
		bindingChecksum: admission.bindingChecksum,
		vector: input.vector,
		sourceRepresentationId: input.sourceRepresentationId,
		sourceDimension: input.sourceDimension,
		encoderRevision: input.encoderRevision,
	}) : undefined;
	const representationBinding = resolvedEg2?.binding;
	const packetRevision = derivePacketRevisionV1({
		packetKey: admission.packetKey,
		sourceRef: admission.sourceRef,
		sourceRevision: admission.sourceRevision,
		contentDigest: admission.contentDigest,
		packetSchemaRevision: 'atlas-packet-schema-v1',
	});
	const metadata = {
		...(input.metadata ?? {}),
		canonical_packet_admission: {
			executionId: admission.executionId,
			workspaceRevision: admission.workspaceRevision,
			bindingChecksum: admission.bindingChecksum,
			authorityScope: admission.authorityScope,
			packetRevision: packetRevision.packetRevision,
		},
	};

	return persistSemanticPacketEmbedding({
		...input,
		packetKey: admission.packetKey,
		sourceRef: admission.sourceRef,
		sourceRevision: admission.sourceRevision,
		contentHash: admission.contentDigest,
		metadata,
		...(representationBinding ? { encoderRevision: representationBinding.encoderRevision } : {}),
	}, database, {
		workspaceRevisionKey: admission.workspaceRevision,
		lineageBindingChecksum: admission.bindingChecksum,
		lineageProducerRevision: input.binding.producerRevision,
		...(representationBinding ? {
			boundPacketKey: admission.packetKey,
			sourceRepresentationId: representationBinding.sourceRepresentationId,
			sourceRepresentationRevision: representationBinding.sourceRepresentationRevision,
			eg2SourceRepresentation: {
				schema: 'atlas.eg2-packet-source-representation.v1',
				chunkRowId: resolvedEg2!.evidence.chunkRowId,
				representationRevision: representationBinding.sourceRepresentationRevision,
				modelRevision: representationBinding.encoderRevision,
					inputRecipeRevision: resolvedEg2!.evidence.inputRecipeSha256,
					inferenceRepresentationRevision: resolvedEg2!.evidence.representationRevision,
				modelArtifactSha256: resolvedEg2!.evidence.modelArtifactSha256,
				tokenizerSha256: resolvedEg2!.evidence.tokenizerSha256,
				inputRecipeSha256: resolvedEg2!.evidence.inputRecipeSha256,
				inputSha256: resolvedEg2!.evidence.inputSha256,
				vectorSha256: resolvedEg2!.evidence.vectorSha256,
				executionReceiptSha256: resolvedEg2!.evidence.executionReceiptSha256,
			},
		} : {}),
	});
}
