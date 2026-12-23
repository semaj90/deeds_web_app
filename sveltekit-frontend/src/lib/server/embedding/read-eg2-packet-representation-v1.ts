import type { Pool } from 'pg';
import { readCanonicalEg2EvidenceV1 } from '../atlas/openspec-board/canonical-eg2-evidence-reader-v1.js';
import type { ProvenChunkReadbackV1 } from '../atlas/openspec-board/task-to-ace-vertical-slice-v1.js';
import { bindEg2PacketRepresentationV1, EG2_PACKET_SOURCE_REPRESENTATION_ID,
  type Eg2PacketRegistryRowV1 } from './eg2-packet-representation-binding-v1.js';

/** Resolve provenance from PostgreSQL in one read-only snapshot before preparing a packet binding. */
export async function readEg2PacketRepresentationV1(pool: Pick<Pool, 'connect'>, input: {
  chunk: ProvenChunkReadbackV1;
  packetKey: string;
  sourceRef: string;
  sourceRevision: string;
  workspaceRevision: string;
  bindingChecksum: string;
  vector: readonly number[] | Float32Array;
  sourceRepresentationId?: string;
  sourceDimension?: number;
  encoderRevision?: string;
}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query("SET LOCAL statement_timeout = '15s'");
    const membership = await client.query(`SELECT l.packet_key
      FROM public.codebase_chunk_index c
      JOIN public.atlas_packet_chunk_lineage l ON l.chunk_row_id=c.id
        AND l.canonical_chunk_id=c.chunk_id AND l.source_ref=c.source_ref
        AND l.source_revision=c.source_revision
      JOIN public.atlas_packets p ON p.packet_key=l.packet_key
        AND p.source_ref=l.source_ref AND p.source_revision=l.source_revision
        AND p.workspace_revision_key=c.workspace_revision
        AND p.lineage_binding_checksum=c.lineage_binding_checksum
      WHERE c.id=$1::uuid AND c.chunk_id=$2 AND c.source_ref=$3
        AND c.source_revision=$4 AND c.workspace_revision=$5 AND l.packet_key=$6
        AND p.lineage_binding_checksum=$8 AND l.revision_status='PROVEN'
        AND l.membership_status IN ('EXACT_SINGLE_MEMBER','EXACT_MULTI_MEMBER')
        AND coalesce(l.lineage_producer_revision,'') <> ''
        AND EXISTS (SELECT 1 FROM public.atlas_workspace_source_bindings b
          WHERE b.repo_id=$7 AND b.workspace_revision=$5 AND b.canonical_source_ref=$3
            AND b.source_revision=$4 AND b.content_digest=c.file_content_hash)`,
      [input.chunk.chunkRowId, input.chunk.canonicalChunkId, input.sourceRef,
       input.sourceRevision, input.workspaceRevision, input.packetKey, input.chunk.repositoryId ?? '', input.bindingChecksum]);
    if (!input.chunk.repositoryId || membership.rows.length !== 1 ||
        input.chunk.sourceRef !== input.sourceRef || input.chunk.sourceRevision !== input.sourceRevision ||
        input.chunk.workspaceRevision !== input.workspaceRevision || input.chunk.packetKey !== input.packetKey) {
      throw new Error('EG2_PACKET_LINEAGE_NOT_PROVEN');
    }
    const rows = await client.query<Eg2PacketRegistryRowV1>(`SELECT representation_id,schema_version,
      upstream_model_id,upstream_revision,tokenizer_revision,artifact_digest,native_dimensions,
      output_dimensions,dimension_method,normalization,pooling,quantization,input_role,
      prompt_template_id,prompt_template_revision,max_input_tokens,truncation_policy
      FROM public.atlas_representations WHERE representation_id=$1
        AND verification_status IN ('SAMPLE_VERIFIED','PRODUCTION_VERIFIED')`, [EG2_PACKET_SOURCE_REPRESENTATION_ID]);
    if (rows.rows.length !== 1) throw new Error('EG2_PACKET_REGISTRY_NOT_VERIFIED');
    const [evidence] = await readCanonicalEg2EvidenceV1(client, [input.chunk]);
    if (!evidence) throw new Error('EG2_PACKET_EVIDENCE_MISSING');
    return { binding: bindEg2PacketRepresentationV1({ ...input, evidence, registry: rows.rows[0]! }), evidence };
  } finally {
    try { await client.query('ROLLBACK'); } finally { client.release(); }
  }
}
