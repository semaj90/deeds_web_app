import { pool } from '$lib/server/db/client.js';
import { buildKagMutualIndexV1 } from './kag-mutual-index-v1.js';
import { createHyperedgeV1, HyperedgeV1Schema, type HyperedgeV1, type HyperedgeParticipantV1 } from '../../graph/hyperedge-contract.js';
import { NaryFactProposalV1Schema, verifyNaryFactProposalChecksumV1 } from '../graph/nary-fact-proposal-v1.js';
import { materializeAdmittedNaryFactProposalV1 } from '../graph/nary-proposal-hyperedge-materializer-v1.js';
import { OntologyLinkedTupleV1Schema, type OntologyLinkedTupleV1 } from '../contracts/ontology-linked-tuple-v1.js';
import { PACKET_KEY_V2_PATTERN } from '../identity/packet-key-v2.js';
import {
  PacketIncidenceLineageV1Schema,
  type PacketIncidenceLineageV1,
} from '../lineage/packet-incidence-lineage-v1.js';
import { verifyPacketIncidenceLineagesAgainstPostgresV1 } from '../lineage/packet-incidence-postgres-readback-v1.js';

/**
 * KAG "next steps" item 1 (openspec/changes/parent-atlas-ace-rlm-bitfrost-integration).
 *
 * Read-side counterpart to `kag-persistence-row-v1.ts` (which maps
 * contract -> Postgres row for writes). This maps Postgres rows back to
 * `OntologyLinkedTupleV1`/`HyperedgeV1` for a bounded set of canonical ids,
 * then runs them through the existing pure `buildKagMutualIndexV1()` to
 * produce `SearchResult.provenance.hypergraphNeighbors`.
 *
 * Fail-open by design: any DB error or empty input returns the empty shape,
 * never throws. This is purely additive/informational evidence attached to
 * `provenance` after ranking is already final — it must never gate or alter
 * scoring, fusion, or reranking.
 */

const MAX_CANONICAL_IDS = 256;
export const MAX_KAG_HYPEREDGE_MEMBER_ROWS_V1 = 4096;
export const MAX_KAG_TUPLE_READBACK_ROWS_V1 = 1024;

export interface KagTraversalSnapshotV1 {
  workspaceRevision: string;
  graphRevision: string;
}

export interface KagHypergraphNeighborV1 {
  canonicalId: string;
  hyperedgeIds: string[];
  neighborCanonicalIds?: string[];
  neighborStoragePacketKeys?: string[];
  candidateBindings?: Array<{
    canonicalId: string;
    packetKey: string;
    sourceRef: string;
    sourceRevision: string;
    workspaceRevision: string;
    graphRevision: string;
    hyperedgeId: string;
  }>;
}

export interface KagHypergraphNeighborsReceiptV1 {
  requestedCanonicalIds: number;
  matchedTuples: number;
  matchedHyperedges: number;
  neighbors: KagHypergraphNeighborV1[];
}

export interface QualifiedOntologyTupleReadbackV1 {
  requestedPacketKeys: number;
  matchedTupleCount: number;
  unmatchedPacketKeys: string[];
  tuples: OntologyLinkedTupleV1[];
}

const EMPTY_RECEIPT: KagHypergraphNeighborsReceiptV1 = {
  requestedCanonicalIds: 0,
  matchedTuples: 0,
  matchedHyperedges: 0,
  neighbors: [],
};

interface OntologyLinkedTupleRow {
  tuple_id: string;
  schema_version: string;
  packet_key: string | null;
  source_ref: string;
  tree_node_id: string | null;
  document_id: string | null;
  title_id: string | null;
  surface_text: string;
  token_index: number | null;
  part_of_speech: string | null;
  label: string;
  label_kind: string;
  label_source: string;
  ontology_ids: string[];
  concept_ids: string[];
  participants: unknown;
  evidence_refs: string[];
  relation_revision: string | null;
  evidence_span: unknown;
  confidence: number;
  evidence_state: string;
  lifecycle: string;
  provenance: unknown;
  packet_source_ref?: string;
  packet_source_revision?: string | null;
  packet_workspace_revision?: string | null;
}

interface HyperedgeMemberRow {
  lifecycle?: string;
  provenance?: unknown;
  hyperedge_id: string;
  contract_hyperedge_id: string | null;
  relation_type: string;
  workspace_revision: string;
  source_revision: string;
  graph_revision: string;
  producer_revision: string;
  evidence_refs: string[];
  checksum: string;
  packet_key: string | null;
  properties: unknown;
  member_id: string;
  member_type: string;
  member_role: string;
  ordinal: number | null;
}

function rowToOntologyLinkedTupleV1(row: OntologyLinkedTupleRow): OntologyLinkedTupleV1 {
  return {
    tupleId: row.tuple_id,
    schemaVersion: 'ontology-linked-tuple.v1',
    packetKey: row.packet_key ?? undefined,
    sourceRef: row.source_ref,
    treeNodeId: row.tree_node_id ?? undefined,
    documentId: row.document_id ?? undefined,
    titleId: row.title_id ?? undefined,
    surfaceText: row.surface_text,
    tokenIndex: row.token_index,
    partOfSpeech: row.part_of_speech,
    label: row.label,
    labelKind: row.label_kind as OntologyLinkedTupleV1['labelKind'],
    labelSource: row.label_source as OntologyLinkedTupleV1['labelSource'],
    ontologyIds: row.ontology_ids ?? [],
    conceptIds: row.concept_ids ?? [],
    participants: (row.participants ?? []) as OntologyLinkedTupleV1['participants'],
    evidenceRefs: row.evidence_refs ?? [],
    relationRevision: row.relation_revision ?? undefined,
    evidenceSpan: (row.evidence_span ?? undefined) as OntologyLinkedTupleV1['evidenceSpan'],
    confidence: Number(row.confidence),
    evidenceState: row.evidence_state as OntologyLinkedTupleV1['evidenceState'],
    lifecycle: row.lifecycle as OntologyLinkedTupleV1['lifecycle'],
    provenance: row.provenance as OntologyLinkedTupleV1['provenance'],
  };
}

/** Strict, read-only tuple readback against the canonical packet/source/workspace owner.
 * This proves row binding only; it does not admit the relation or its evidence. */
export async function readQualifiedOntologyTuplesStrictV1(
  packetKeys: readonly string[],
  snapshot: KagTraversalSnapshotV1,
): Promise<QualifiedOntologyTupleReadbackV1> {
  const uniquePacketKeys = [...new Set(packetKeys.map((key) => key.trim()).filter(Boolean))].sort();
  if (uniquePacketKeys.length === 0) {
    return { requestedPacketKeys: 0, matchedTupleCount: 0, unmatchedPacketKeys: [], tuples: [] };
  }
  if (uniquePacketKeys.length > MAX_CANONICAL_IDS) throw new Error('KAG_TUPLE_PACKET_LIMIT_EXCEEDED');
  if (!snapshot.workspaceRevision.trim() || !snapshot.graphRevision.trim()) {
    throw new Error('KAG_TRAVERSAL_SNAPSHOT_REQUIRED');
  }
  if (uniquePacketKeys.some((key) => !PACKET_KEY_V2_PATTERN.test(key))) {
    throw new Error('KAG_CANONICAL_PACKET_KEY_V2_REQUIRED');
  }

  const result = await pool.query<OntologyLinkedTupleRow>(
    `
      SELECT t.tuple_id, t.schema_version, t.packet_key, t.source_ref, t.tree_node_id, t.document_id,
             t.title_id, t.surface_text, t.token_index, t.part_of_speech, t.label, t.label_kind,
             t.label_source, t.ontology_ids, t.concept_ids, t.participants, t.evidence_refs,
             t.relation_revision, t.evidence_span, t.confidence, t.evidence_state, t.lifecycle,
             t.provenance, p.source_ref AS packet_source_ref,
             p.source_revision AS packet_source_revision,
             p.workspace_revision_key AS packet_workspace_revision
        FROM atlas_ontology_linked_tuples t
        JOIN atlas_packets p ON p.packet_key = t.packet_key
       WHERE t.packet_key = ANY($1::text[])
         AND p.workspace_revision_key = $2
         AND t.provenance->>'workspaceRevision' = $2
         AND t.provenance->>'graphRevision' = $3
         AND p.source_ref = t.source_ref
         AND p.source_revision = t.provenance->>'sourceRevision'
       ORDER BY t.packet_key, t.tuple_id
       LIMIT $4
    `,
    [uniquePacketKeys, snapshot.workspaceRevision, snapshot.graphRevision, MAX_KAG_TUPLE_READBACK_ROWS_V1 + 1],
  );
  if (result.rows.length > MAX_KAG_TUPLE_READBACK_ROWS_V1) {
    throw new Error('KAG_TUPLE_READBACK_ROW_LIMIT_EXCEEDED');
  }

  const requested = new Set(uniquePacketKeys);
  const tupleIds = new Set<string>();
  const tuples = result.rows.map((row) => {
    const tuple = OntologyLinkedTupleV1Schema.parse(rowToOntologyLinkedTupleV1(row));
    const sourceRevision = tuple.provenance.sourceRevision;
    if (!tuple.packetKey || !requested.has(tuple.packetKey)) throw new Error('KAG_TUPLE_PACKET_KEY_READBACK_MISMATCH');
    if (tupleIds.has(tuple.tupleId)) throw new Error(`KAG_TUPLE_DUPLICATE_ID:${tuple.tupleId}`);
    tupleIds.add(tuple.tupleId);
    if (!sourceRevision || sourceRevision !== row.packet_source_revision) {
      throw new Error(`KAG_TUPLE_SOURCE_REVISION_READBACK_MISMATCH:${tuple.tupleId}`);
    }
    if (tuple.sourceRef !== row.packet_source_ref || row.packet_workspace_revision !== snapshot.workspaceRevision) {
      throw new Error(`KAG_TUPLE_PACKET_BINDING_READBACK_MISMATCH:${tuple.tupleId}`);
    }
    if (tuple.provenance.workspaceRevision !== snapshot.workspaceRevision
      || tuple.provenance.graphRevision !== snapshot.graphRevision) {
      throw new Error(`KAG_TUPLE_SNAPSHOT_READBACK_MISMATCH:${tuple.tupleId}`);
    }
    return tuple;
  });
  const matchedPackets = new Set(tuples.map((tuple) => tuple.packetKey!));
  return {
    requestedPacketKeys: uniquePacketKeys.length,
    matchedTupleCount: tuples.length,
    unmatchedPacketKeys: uniquePacketKeys.filter((key) => !matchedPackets.has(key)),
    tuples,
  };
}

function rowsToHyperedgeV1(contractHyperedgeId: string, rows: HyperedgeMemberRow[]): HyperedgeV1 | null {
  const first = rows[0];
  if (!first) return null;
  const sameHeader = rows.every((row) => row.contract_hyperedge_id === first.contract_hyperedge_id
    && row.relation_type === first.relation_type
    && row.workspace_revision === first.workspace_revision
    && row.source_revision === first.source_revision
    && row.graph_revision === first.graph_revision
    && row.producer_revision === first.producer_revision
    && row.checksum === first.checksum
    && JSON.stringify([...(row.evidence_refs ?? [])].sort()) === JSON.stringify([...(first.evidence_refs ?? [])].sort()));
  if (!sameHeader || !/^sha256:[0-9a-f]{64}$/.test(first.source_revision)) {
    throw new Error(`KAG_HYPEREDGE_HEADER_MISMATCH:${contractHyperedgeId}`);
  }
  const participants: HyperedgeParticipantV1[] = rows
    .map((row) => ({
      canonicalId: row.member_id,
      role: row.member_role,
      ordinal: row.ordinal ?? undefined,
    }))
    .filter((p) => p.canonicalId && p.role);
  if (participants.length < 2) return null;
  if (participants.length !== rows.length) throw new Error(`KAG_HYPEREDGE_DUPLICATE_OR_INVALID_MEMBER:${contractHyperedgeId}`);
  const edge = createHyperedgeV1({
    predicate: first.relation_type,
    participants,
    evidenceRefs: first.evidence_refs ?? [],
    workspaceRevision: first.workspace_revision,
    graphRevision: first.graph_revision,
    sourceRevision: first.source_revision,
    producerRevision: first.producer_revision,
  });
  if (edge.hyperedgeId !== contractHyperedgeId || edge.checksum !== first.checksum) {
    throw new Error(`KAG_HYPEREDGE_CHECKSUM_MISMATCH:${contractHyperedgeId}`);
  }
  return HyperedgeV1Schema.parse(edge);
}

/**
 * Read real `OntologyLinkedTupleV1`/`HyperedgeV1` rows for a bounded set of
 * canonical ids (packetKey ?? sourceRef) and resolve them into
 * `SearchResult.provenance.hypergraphNeighbors` entries via the existing
 * pure `buildKagMutualIndexV1()`.
 */
export async function readKagHypergraphNeighborsV1(
  canonicalIds: readonly string[],
  options: { strict?: boolean; snapshot?: KagTraversalSnapshotV1 } = {},
): Promise<KagHypergraphNeighborsReceiptV1> {
  const uniqueIds = [...new Set(canonicalIds.filter(Boolean))].slice(0, MAX_CANONICAL_IDS);
  if (uniqueIds.length === 0) return EMPTY_RECEIPT;

  try {
    const snapshot = options.snapshot;
    if (options.strict && (!snapshot?.workspaceRevision?.trim() || !snapshot?.graphRevision?.trim())) {
      throw new Error('KAG_TRAVERSAL_SNAPSHOT_REQUIRED');
    }
    if (options.strict && uniqueIds.some((id) => !PACKET_KEY_V2_PATTERN.test(id))) {
      throw new Error('KAG_CANONICAL_PACKET_KEY_V2_REQUIRED');
    }
    if (options.strict) return await readExactPacketIncidenceV1(uniqueIds, snapshot!);
    const hyperedgeRevisionFilter = snapshot
      ? `\n            AND h.workspace_revision = $2\n            AND h.graph_revision = $3`
      : '';
    const hyperedgeParams = snapshot
      ? [uniqueIds, snapshot.workspaceRevision, snapshot.graphRevision]
      : [uniqueIds];
    const tupleRevisionFilter = snapshot
      ? `\n            AND provenance->>'workspaceRevision' = $2\n            AND provenance->>'graphRevision' = $3`
      : '';
    const tupleParams = snapshot ? [uniqueIds, snapshot.workspaceRevision, snapshot.graphRevision] : [uniqueIds];
    const [tupleResult, memberResult] = await Promise.all([
      pool.query<OntologyLinkedTupleRow>(
        `
          SELECT tuple_id, schema_version, packet_key, source_ref, tree_node_id, document_id,
                 title_id, surface_text, token_index, part_of_speech, label, label_kind,
                 label_source, ontology_ids, concept_ids, participants, evidence_refs,
                 relation_revision, evidence_span, confidence, evidence_state, lifecycle,
                 provenance
          FROM atlas_ontology_linked_tuples
          WHERE (packet_key = ANY($1::text[]) OR source_ref = ANY($1::text[]))${tupleRevisionFilter}
        `,
        tupleParams,
      ),
      pool.query<HyperedgeMemberRow>(
        `
          SELECT h.hyperedge_id, h.contract_hyperedge_id, h.relation_type, h.packet_key,
                 h.workspace_revision, h.source_revision, h.graph_revision, h.producer_revision,
                 h.evidence_refs, h.checksum, h.properties, m.member_id, m.member_type, m.member_role, m.ordinal
          FROM atlas_hyperedges h
          JOIN atlas_hyperedge_members m ON m.hyperedge_id = h.hyperedge_id
          WHERE h.hyperedge_id IN (
              SELECT DISTINCT hyperedge_id FROM atlas_hyperedge_members WHERE member_id = ANY($1::text[])
            )${hyperedgeRevisionFilter}
        `,
        hyperedgeParams,
      ),
    ]);

    const tuples = tupleResult.rows.map(rowToOntologyLinkedTupleV1);

    const membersByContractId = new Map<string, HyperedgeMemberRow[]>();
    // Bridge-produced edges (e.g. taxonomy edges) have no contract_hyperedge_id; key them by hyperedge_id.
    for (const row of memberResult.rows) {
      const key = row.contract_hyperedge_id ?? row.hyperedge_id;
      const existing = membersByContractId.get(key);
      if (existing) existing.push(row);
      else membersByContractId.set(key, [row]);
    }
    const hyperedges = [...membersByContractId.entries()]
      .map(([contractHyperedgeId, rows]) => rowsToHyperedgeV1(contractHyperedgeId, rows))
      .filter((edge): edge is HyperedgeV1 => edge !== null);

    const index = buildKagMutualIndexV1(tuples, hyperedges);
    const neighbors: KagHypergraphNeighborV1[] = [];
    for (const canonicalId of uniqueIds) {
      const hyperedgeIds = index.canonicalIdToHyperedgeIds.get(canonicalId);
      if (hyperedgeIds && hyperedgeIds.length > 0) {
        neighbors.push({ canonicalId, hyperedgeIds: [...hyperedgeIds] });
      }
    }

    return {
      requestedCanonicalIds: uniqueIds.length,
      matchedTuples: tuples.length,
      matchedHyperedges: hyperedges.length,
      neighbors,
    };
  } catch (error) {
    if (options.strict) throw error;
    console.warn('[kag-hypergraph-reader-v1] read failed, returning empty (fail-open):', error);
    return { ...EMPTY_RECEIPT, requestedCanonicalIds: uniqueIds.length };
  }
}

interface StoredPacketIncidenceRowV1 {
  lineage_checksum: string;
  input_checksum: string;
  packet_key: string;
  canonical_id: string;
  source_revision: string;
  neighbor_packet_key: string;
  neighbor_canonical_id: string;
  neighbor_source_revision: string;
  edge_type: string;
  workspace_revision: string;
  graph_revision: string;
  producer_id: string;
  producer_revision: string;
  evidence_refs: string[];
  lineage: unknown;
}

async function readExactPacketIncidenceV1(
  canonicalIds: readonly string[],
  snapshot: KagTraversalSnapshotV1,
): Promise<KagHypergraphNeighborsReceiptV1> {
  const result = await pool.query<StoredPacketIncidenceRowV1>(
    `SELECT lineage_checksum, input_checksum, packet_key, canonical_id, source_revision,
            neighbor_packet_key, neighbor_canonical_id, neighbor_source_revision, edge_type,
            workspace_revision, graph_revision, producer_id, producer_revision, evidence_refs, lineage
       FROM atlas_packet_incidence
      WHERE canonical_id = ANY($1::text[])
        AND workspace_revision = $2
        AND graph_revision = $3
      ORDER BY lineage_checksum
      LIMIT $4`,
    [canonicalIds, snapshot.workspaceRevision, snapshot.graphRevision, MAX_KAG_HYPEREDGE_MEMBER_ROWS_V1 + 1],
  );
  if (result.rows.length > MAX_KAG_HYPEREDGE_MEMBER_ROWS_V1) {
    throw new Error('KAG_PACKET_INCIDENCE_ROW_LIMIT_EXCEEDED');
  }
  const lineages = result.rows.map(parseStoredPacketIncidenceRowV1);
  const endpointResolutions = await verifyPacketIncidenceLineagesAgainstPostgresV1(lineages, snapshot);
  const neighborsByPacket = new Map<string, {
    hyperedgeIds: Set<string>;
    canonicalIds: Set<string>;
    storageKeys: Set<string>;
    candidateBindings: Map<string, NonNullable<KagHypergraphNeighborV1['candidateBindings']>[number]>;
  }>();
  for (const lineage of lineages) {
    const current = neighborsByPacket.get(lineage.canonicalId) ?? {
      hyperedgeIds: new Set<string>(), canonicalIds: new Set<string>(), storageKeys: new Set<string>(), candidateBindings: new Map(),
    };
    current.hyperedgeIds.add(`packet-incidence:${lineage.lineageChecksum}`);
    current.canonicalIds.add(lineage.neighborCanonicalId);
    current.storageKeys.add(lineage.neighborPacketKey);
    const endpoint = endpointResolutions.get(lineage.neighborPacketKey);
    if (endpoint?.status === 'RESOLVED' && endpoint.sourceRef && endpoint.sourceRevision) {
      current.candidateBindings.set(lineage.neighborPacketKey, {
        canonicalId: lineage.neighborCanonicalId,
        packetKey: lineage.neighborPacketKey,
        sourceRef: endpoint.sourceRef,
        sourceRevision: endpoint.sourceRevision,
        workspaceRevision: snapshot.workspaceRevision,
        graphRevision: snapshot.graphRevision,
        hyperedgeId: `packet-incidence:${lineage.lineageChecksum}`,
      });
    }
    neighborsByPacket.set(lineage.canonicalId, current);
  }
  return {
    requestedCanonicalIds: canonicalIds.length,
    matchedTuples: 0,
    matchedHyperedges: lineages.length,
    neighbors: [...neighborsByPacket.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([canonicalId, value]) => ({
      canonicalId,
      hyperedgeIds: [...value.hyperedgeIds].sort(),
      neighborCanonicalIds: [...value.canonicalIds].sort(),
      neighborStoragePacketKeys: [...value.storageKeys].sort(),
      candidateBindings: [...value.candidateBindings.values()].sort((a, b) => a.packetKey.localeCompare(b.packetKey)),
    })),
  };
}

function parseStoredPacketIncidenceRowV1(row: StoredPacketIncidenceRowV1): PacketIncidenceLineageV1 {
  const value = typeof row.lineage === 'string' ? JSON.parse(row.lineage) : row.lineage;
  const lineage = PacketIncidenceLineageV1Schema.parse(value);
  if (
    lineage.lineageChecksum !== row.lineage_checksum
    || lineage.inputChecksum !== row.input_checksum
    || lineage.packetKey !== row.packet_key
    || lineage.canonicalId !== row.canonical_id
    || lineage.sourceRevision !== row.source_revision
    || lineage.neighborPacketKey !== row.neighbor_packet_key
    || lineage.neighborCanonicalId !== row.neighbor_canonical_id
    || lineage.neighborSourceRevision !== row.neighbor_source_revision
    || lineage.edgeType !== row.edge_type
    || lineage.workspaceRevision !== row.workspace_revision
    || lineage.graphRevision !== row.graph_revision
    || lineage.producerId !== row.producer_id
    || lineage.producerRevision !== row.producer_revision
    || JSON.stringify([...lineage.evidenceRefs].sort()) !== JSON.stringify([...(row.evidence_refs ?? [])].sort())
  ) {
    throw new Error(`PACKET_INCIDENCE_READBACK_COLUMN_MISMATCH:${row.lineage_checksum}`);
  }
  return lineage;
}

/** Strict read-only seam for governed DAG execution. Existing callers keep
 * the historical fail-open wrapper above; this boundary preserves typed DB
 * failures for receipts instead of converting them into empty success. */
export async function readKagHypergraphNeighborsStrictV1(
  canonicalIds: readonly string[],
  snapshot: KagTraversalSnapshotV1,
): Promise<KagHypergraphNeighborsReceiptV1> {
  return readKagHypergraphNeighborsV1(canonicalIds, { strict: true, snapshot });
}

/** Strict role-preserving read for the bounded traversal coordinator. This is
 * deliberately separate from the compact OAK neighbor receipt so traversal
 * never has to reconstruct an n-ary fact from IDs alone. */
async function readKagHyperedgeRecordsStrictV1(
  canonicalIds: readonly string[],
  snapshot: KagTraversalSnapshotV1,
  options: { requireAdmittedNary?: boolean } = {},
): Promise<Array<{ edge: HyperedgeV1; proposal?: ReturnType<typeof NaryFactProposalV1Schema.parse> }>> {
  const uniqueIds = [...new Set(canonicalIds.filter(Boolean))].slice(0, MAX_CANONICAL_IDS);
  if (uniqueIds.length === 0) return [];
  if (!snapshot.workspaceRevision.trim() || !snapshot.graphRevision.trim()) {
    throw new Error('KAG_TRAVERSAL_SNAPSHOT_REQUIRED');
  }
  const result = await pool.query<HyperedgeMemberRow>(
    `
      SELECT h.hyperedge_id, h.contract_hyperedge_id, h.relation_type, h.workspace_revision,
             h.source_revision, h.graph_revision, h.producer_revision, h.evidence_refs,
             h.checksum, h.lifecycle, h.provenance, h.packet_key, m.member_id, m.member_role, m.ordinal
      FROM atlas_hyperedges h
      JOIN atlas_hyperedge_members m ON m.hyperedge_id = h.hyperedge_id
      WHERE h.contract_hyperedge_id IS NOT NULL
        AND h.workspace_revision = $2
        AND h.graph_revision = $3
        AND h.source_revision ~ '^sha256:[0-9a-f]{64}$'
        AND cardinality(h.evidence_refs) > 0
        ${options.requireAdmittedNary ? "AND h.lifecycle IN ('OBSERVED', 'DERIVED') AND h.provenance->>'state' = 'ADMITTED'" : ''}
        AND h.hyperedge_id IN (
          SELECT DISTINCT hyperedge_id FROM atlas_hyperedge_members WHERE member_id = ANY($1::text[])
        )
      ORDER BY h.contract_hyperedge_id, m.ordinal NULLS LAST, m.member_id
      LIMIT $4
    `,
    [uniqueIds, snapshot.workspaceRevision, snapshot.graphRevision, MAX_KAG_HYPEREDGE_MEMBER_ROWS_V1 + 1],
  );
  if (result.rows.length > MAX_KAG_HYPEREDGE_MEMBER_ROWS_V1) {
    throw new Error('KAG_HYPEREDGE_MEMBER_ROW_LIMIT_EXCEEDED');
  }
  const grouped = new Map<string, HyperedgeMemberRow[]>();
  for (const row of result.rows) grouped.set(row.contract_hyperedge_id, [...(grouped.get(row.contract_hyperedge_id) ?? []), row]);
  const edges: Array<{ edge: HyperedgeV1; proposal?: ReturnType<typeof NaryFactProposalV1Schema.parse> }> = [];
  for (const [id, rows] of grouped) {
    let contractRows = rows;
    let admittedProposal: ReturnType<typeof NaryFactProposalV1Schema.parse> | undefined;
    if (options.requireAdmittedNary) {
      const first = rows[0]!;
      const provenance = first.provenance as { state?: unknown; sourceRef?: unknown; naryFactProposal?: unknown } | null | undefined;
      const proposal = NaryFactProposalV1Schema.safeParse(provenance?.naryFactProposal);
      if (!['OBSERVED', 'DERIVED'].includes(first.lifecycle ?? '') || provenance?.state !== 'ADMITTED' ||
          !proposal.success || proposal.data.admission !== 'ADMITTED' ||
          !verifyNaryFactProposalChecksumV1(proposal.data) ||
          provenance.sourceRef !== proposal.data.sourceRef || first.packet_key !== proposal.data.packetKey) continue;
      admittedProposal = proposal.data;
      // The relational ordinal is mandatory. Restore an absent contract ordinal
      // only when the admitted proposal and the writer's deterministic order agree.
      const expected = materializeAdmittedNaryFactProposalV1(admittedProposal);
      const ordinals = new Map(expected.participants.map((p, index) => [
        JSON.stringify([p.canonicalId, p.role]), { stored: p.ordinal ?? index, original: p.ordinal },
      ]));
      if (rows.length !== ordinals.size ||
          new Set(rows.map((row) => JSON.stringify([row.member_id, row.member_role]))).size !== rows.length) {
        throw new Error(`KAG_HYPEREDGE_MEMBER_BINDING_MISMATCH:${id}`);
      }
      contractRows = rows.map((row) => {
        const ordinal = ordinals.get(JSON.stringify([row.member_id, row.member_role]));
        if (!ordinal || row.ordinal !== ordinal.stored) throw new Error(`KAG_HYPEREDGE_MEMBER_BINDING_MISMATCH:${id}`);
        return { ...row, ordinal: ordinal.original ?? null };
      });
    }
    const edge = rowsToHyperedgeV1(id, contractRows);
    if (edge && options.requireAdmittedNary) {
      const admitted = materializeAdmittedNaryFactProposalV1(admittedProposal!);
      if (admitted.hyperedgeId !== edge.hyperedgeId || admitted.checksum !== edge.checksum) continue;
    }
    if (edge) edges.push({ edge, ...(admittedProposal ? { proposal: admittedProposal } : {}) });
  }
  return edges;
}

export async function readKagHyperedgesStrictV1(
  canonicalIds: readonly string[], snapshot: KagTraversalSnapshotV1,
  options: { requireAdmittedNary?: boolean } = {},
): Promise<HyperedgeV1[]> {
  return (await readKagHyperedgeRecordsStrictV1(canonicalIds, snapshot, options)).map(({ edge }) => edge);
}

const KAG_CODE_RELATIONS_V1 = [
  'CALLS', 'IMPORTS', 'EXPORTS', 'REFERENCES', 'IMPLEMENTS', 'EXTENDS', 'DEPENDS_ON',
  'TESTS', 'RUNE_DEPENDENCY', 'EVENT_DISPATCH', 'API_CONTRACT_OBSERVED',
] as const;

/** Strict n-ary code-fact reader for bounded retrieval expansion. Taxonomy and
 * binary edges are excluded; every returned contract is checksum-verified. */
export async function readKagCodeHyperedgesStrictV1(
  canonicalIds: readonly string[],
  snapshot: KagTraversalSnapshotV1,
): Promise<HyperedgeV1[]> {
  const edges = await readKagHyperedgesStrictV1(canonicalIds, snapshot, { requireAdmittedNary: true });
  return edges.filter((edge) => KAG_CODE_RELATIONS_V1.includes(edge.predicate as typeof KAG_CODE_RELATIONS_V1[number])
    && edge.participants.length >= 3
    && edge.participants.some((participant) => PACKET_KEY_V2_PATTERN.test(participant.canonicalId)));
}

/** Return the stored, verified proposal alongside the independently checked
 * relational membership. No proposal is reconstructed from an edge. */
export async function readKagCodeNaryProposalsStrictV1(
  canonicalIds: readonly string[], snapshot: KagTraversalSnapshotV1,
): Promise<Array<ReturnType<typeof NaryFactProposalV1Schema.parse>>> {
  const records = await readKagHyperedgeRecordsStrictV1(canonicalIds, snapshot, { requireAdmittedNary: true });
  return records.flatMap(({ edge, proposal }) => proposal && edge.participants.length >= 3 &&
    KAG_CODE_RELATIONS_V1.includes(edge.predicate as typeof KAG_CODE_RELATIONS_V1[number]) &&
    edge.participants.some((participant) => PACKET_KEY_V2_PATTERN.test(participant.canonicalId))
    ? [proposal] : []);
}

export interface KagPacketCandidateBindingV1 {
  canonicalId: string;
  packetKey: string;
  sourceRef: string;
  sourceRevision: string;
  workspaceRevision: string;
  graphRevision: string;
}

/** Resolve traversed canonical packet identities back to exact current packet
 * rows. This never derives identity from a path or accepts a stale revision. */
export async function resolveKagPacketCandidateBindingsStrictV1(
  canonicalIds: readonly string[],
  snapshot: KagTraversalSnapshotV1,
): Promise<KagPacketCandidateBindingV1[]> {
  const unique = [...new Set(canonicalIds)].slice(0, MAX_CANONICAL_IDS);
  if (unique.length === 0) return [];
  const { resolvePacketKeyResolutionV2 } = await import('../identity/packet-identity-resolver.js');
  const resolved = await Promise.all(unique.map(async (canonicalId) => {
    try {
      const identity = await resolvePacketKeyResolutionV2(canonicalId);
      return identity.canonicalPacketKey === canonicalId ? { canonicalId, packetKey: identity.storagePacketKey } : null;
    } catch {
      return null;
    }
  }));
  const identities = resolved.filter((value): value is { canonicalId: string; packetKey: string } => value !== null);
  if (identities.length === 0) return [];
  const packetKeys = [...new Set(identities.map((identity) => identity.packetKey))];
  const result = await pool.query<{
    packet_key: string;
    source_ref: string | null;
    source_revision: string | null;
    workspace_revision_key: string | null;
  }>(
    `SELECT packet_key, source_ref, source_revision, workspace_revision_key
       FROM atlas_packets
      WHERE packet_key = ANY($1::text[])
        AND workspace_revision_key = $2
        AND source_revision ~ '^sha256:[0-9a-f]{64}$'`,
    [packetKeys, snapshot.workspaceRevision],
  );
  const returnedKeys = new Set(result.rows.map((row) => row.packet_key));
  if (returnedKeys.size !== result.rows.length) {
    throw new Error('KAG_PACKET_BINDING_DUPLICATE_STORAGE_KEY');
  }
  const rows = new Map(result.rows.map((row) => [row.packet_key, row]));
  return identities.flatMap(({ canonicalId, packetKey }) => {
    const row = rows.get(packetKey);
    if (!row?.source_ref?.trim() || !row.source_revision || !/^sha256:[0-9a-f]{64}$/.test(row.source_revision)) return [];
    return [{
      canonicalId,
      packetKey,
      sourceRef: row.source_ref,
      sourceRevision: row.source_revision,
      workspaceRevision: snapshot.workspaceRevision,
      graphRevision: snapshot.graphRevision,
    }];
  });
}
