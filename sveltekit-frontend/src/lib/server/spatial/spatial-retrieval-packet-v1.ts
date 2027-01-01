/**
 * Retrieval RPC packet for one spatial primitive (proto/active/spatial_registry.proto): a JSON descriptor
 * with ontology-linked tuples, plus a bounded slice of raw vertex words. Proposal data only: the terms are
 * not admitted ontology, nothing here writes, and no server is started.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
	buildOntologyLinkedTupleId,
	OntologyLinkedTupleV1Schema,
	type OntologyLinkedTupleV1
} from '../atlas/contracts/ontology-linked-tuple-v1.js';

export const SPATIAL_PACKET_MAX_VERTICES_V1 = 4096;

export interface SpatialPacketSourceV1 {
	primitiveId: string;
	evidenceId: string;
	sourceRevision: string;
	worldRevision: string;
	coordinateFrame: 'image_relief_local';
	geometryClass: 'ESTIMATED_RELATIVE';
	modelId: string;
	modelRevision: string;
	parameterRevision: string;
	artifactSha256: string;
	vertexCount: number;
	triangleCount: number;
	bounds: unknown;
	artifact: Uint8Array;
}

const sha = (data: string | Uint8Array) => `sha256:${createHash('sha256').update(data).digest('hex')}`;

/** Fixed facts of the row, one tuple each. The concept mapping is hand-written, hence labelSource 'manual'. */
export function synthesizeSpatialTuplesV1(source: SpatialPacketSourceV1): OntologyLinkedTupleV1[] {
	const sourceRef = `evidence:${source.evidenceId}`;
	const facts: Array<[surface: string, conceptId: string]> = [
		['triangle mesh', 'atlas-spatial:triangle_mesh'],
		['mesh vertex', 'atlas-spatial:mesh_vertex'],
		[source.coordinateFrame, 'atlas-spatial:image_relief_local'],
		[source.geometryClass, 'atlas-spatial:estimated_relative_geometry']
	];
	return facts.map(([surfaceText, conceptId]) =>
		OntologyLinkedTupleV1Schema.parse({
			tupleId: buildOntologyLinkedTupleId([source.primitiveId, source.artifactSha256, conceptId]),
			schemaVersion: 'ontology-linked-tuple.v1',
			sourceRef,
			surfaceText,
			label: surfaceText,
			labelKind: 'tag',
			labelSource: 'manual',
			ontologyIds: [],
			conceptIds: [conceptId],
			evidenceRefs: [sourceRef, source.artifactSha256],
			confidence: 1,
			evidenceState: 'REFERENCE_ONLY',
			lifecycle: 'DERIVED',
			provenance: {
				sourceTables: ['spatial_primitives_v1'],
				labelerVersion: 'atlas.spatial-retrieval-packet.v1',
				taggerVersion: null,
				ontologyVersion: 'atlas-spatial-terms-v1-proposal',
				nlpVersion: null,
				sourceRevision: source.sourceRevision
			}
		})
	);
}

export function buildSpatialRetrievalResponseV1(source: SpatialPacketSourceV1, firstOrdinal: number, vertexLimit: number) {
	const { artifact, ...descriptor } = source;
	if (sha(artifact) !== source.artifactSha256) throw new Error('SPATIAL_PACKET_ARTIFACT_DIGEST_MISMATCH');
	if (!Number.isInteger(firstOrdinal) || firstOrdinal < 0 || firstOrdinal >= source.vertexCount) {
		throw new RangeError('SPATIAL_PACKET_ORDINAL_OUT_OF_RANGE');
	}
	if (!Number.isInteger(vertexLimit) || vertexLimit < 1 || vertexLimit > SPATIAL_PACKET_MAX_VERTICES_V1) {
		throw new RangeError('SPATIAL_PACKET_LIMIT_OUT_OF_RANGE');
	}
	const count = Math.min(vertexLimit, source.vertexCount - firstOrdinal);
	const packetJson = JSON.stringify({
		schema: 'atlas.spatial-retrieval-packet.v1',
		canonicalAuthority: false,
		descriptor,
		vertexRegistry: { relation: 'spatial_primitive_vertices_v1', key: ['primitive_id', 'ordinal'] },
		tuples: synthesizeSpatialTuplesV1(source)
	});
	return {
		packet_json: packetJson,
		packet_sha256: sha(packetJson),
		// artifact: 8-byte header, then 4 bytes per vertex
		vertex_words_le: Buffer.from(artifact.subarray(8 + firstOrdinal * 4, 8 + (firstOrdinal + count) * 4)),
		first_ordinal: firstOrdinal,
		vertex_count: count
	};
}

const requestSchema = z.object({
	primitive_id: z.string().uuid(),
	first_ordinal: z.number().int().nonnegative(),
	vertex_limit: z.number().int().min(1).max(SPATIAL_PACKET_MAX_VERTICES_V1)
});

/**
 * gRPC unary handler. `load` must return only rows the caller may read (evidence is case-scoped);
 * an unreadable row and a missing row are the same NOT_FOUND.
 */
export function spatialPacketHandlerV1(
	load: (primitiveId: string, metadata: unknown) => Promise<SpatialPacketSourceV1 | null>
) {
	return (call: { request: unknown; metadata?: unknown }, callback: (error: { code: number; message: string } | null, value?: unknown) => void) => {
		const request = requestSchema.safeParse(call.request);
		if (!request.success) return callback({ code: 3, message: 'INVALID_ARGUMENT' });
		void load(request.data.primitive_id, call.metadata)
			.then((source) => {
				if (!source) return callback({ code: 5, message: 'NOT_FOUND' });
				if (request.data.first_ordinal >= source.vertexCount) return callback({ code: 11, message: 'OUT_OF_RANGE' });
				callback(null, buildSpatialRetrievalResponseV1(source, request.data.first_ordinal, request.data.vertex_limit));
			})
			.catch(() => callback({ code: 13, message: 'INTERNAL' }));
	};
}
