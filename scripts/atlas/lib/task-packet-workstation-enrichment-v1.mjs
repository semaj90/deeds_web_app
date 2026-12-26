/**
 * ACEPKT-11 — Workstation metadata enrichment for task context packets.
 *
 * Adds `feature`, `domain` and `topology` fields to a packet from their EXISTING owners
 * (`atlas_feature_map`, `atlas_topology_index`) using caller-supplied lookups, so this module
 * opens no connection and writes nothing. Missing values stay `null` and are recorded in a
 * presence mask; no join is invented (topology is attached only through an exact
 * `atlas_feature_map.packet_id === atlas_topology_index.packet_key` match).
 *
 * The enrichment is additive: it never changes `taskId`, `contextChecksum`, `recommendRequest`
 * or the upsert key of the packet it decorates.
 */
import { createHash } from 'node:crypto';

export const WORKSTATION_ENRICHMENT_SCHEMA_V1 = 'atlas.task-packet-workstation-enrichment.v1';

/** Order is part of the contract: bit i of the mask is FIELD_ORDER[i], LSB0. */
export const WORKSTATION_FIELD_ORDER_V1 = Object.freeze([
  'feature_id',
  'cluster_id',
  'som_cluster',
  'domain_class',
  'community_id',
  'kmeans_cluster_id',
  'pagerank',
  'authority_score',
]);

const finite = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/**
 * Deterministic repo-path -> owner `source_ref` candidates.
 * `atlas_feature_map.source_ref` and `atlas_packets.source_ref` store `sveltekit-frontend/` files
 * relative to the app root (`src/lib/...`). Never performs basename or fuzzy matching.
 */
export function candidateOwnerSourceRefsV1(repoPath) {
  const norm = String(repoPath ?? '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (!norm) return [];
  const out = [{ ownerRef: norm, resolution: 'EXACT_REPO_PATH' }];
  const prefix = 'sveltekit-frontend/';
  if (norm.startsWith(prefix) && norm.length > prefix.length) {
    out.push({ ownerRef: norm.slice(prefix.length), resolution: 'SVELTEKIT_FRONTEND_APP_REL' });
  }
  return out;
}

function resolveFromMapV1(map, repoPath) {
  for (const cand of candidateOwnerSourceRefsV1(repoPath)) {
    if (map.has(cand.ownerRef)) {
      return { row: map.get(cand.ownerRef), matchedOwnerRef: cand.ownerRef, resolution: cand.resolution };
    }
  }
  return { row: null, matchedOwnerRef: null, resolution: 'UNRESOLVED' };
}

/** Pure: build one file's enrichment record from already-read owner rows. */
export function enrichFileMetadataV1(
  sourceRef,
  { featureRow = null, packetRow = null, topologyRow = null, domainClass = null, pathResolution = null } = {},
) {
  const packetJoinKey = text(packetRow?.packet_key);
  const featureJoinKey = text(featureRow?.packet_id);
  const matchedViaPacket = Boolean(topologyRow && packetJoinKey && packetJoinKey === topologyRow.packet_key);
  const matchedViaFeature = Boolean(topologyRow && featureJoinKey && featureJoinKey === topologyRow.packet_key);
  const topologyExact = matchedViaPacket || matchedViaFeature;
  const hasCandidateOwnerForTopo = Boolean((packetRow || featureRow) && topologyRow);
  const topo = topologyExact ? topologyRow : null;

  const fields = {
    feature_id: text(featureRow?.feature_id),
    cluster_id: text(featureRow?.cluster_id),
    som_cluster: text(featureRow?.som_cluster),
    domain_class: text(domainClass ?? packetRow?.domain_class),
    community_id: topo?.community_id == null ? null : String(topo.community_id),
    kmeans_cluster_id: topo?.kmeans_cluster_id == null ? null : finite(Number(topo.kmeans_cluster_id)),
    pagerank: finite(topo?.pagerank == null ? null : Number(topo.pagerank)),
    authority_score: finite(topo?.authority_score == null ? null : Number(topo.authority_score)),
  };
  let mask = 0;
  WORKSTATION_FIELD_ORDER_V1.forEach((name, i) => {
    if (fields[name] !== null) mask |= 1 << i;
  });
  return {
    sourceRef,
    ...(pathResolution ? { pathResolution } : {}),
    fields,
    presenceMask: mask,
    presenceMaskHex: `0x${mask.toString(16).padStart(2, '0')}`,
    featureMapMatched: Boolean(featureRow),
    packetOwnerMatched: Boolean(packetRow),
    topologyJoin: topologyExact
      ? 'EXACT_PACKET_KEY'
      : hasCandidateOwnerForTopo
        ? 'KEY_MISMATCH_REFUSED'
        : 'NOT_AVAILABLE',
    topologyJoinOwner: matchedViaPacket
      ? 'atlas_packets.packet_key'
      : matchedViaFeature
        ? 'atlas_feature_map.packet_id'
        : null,
  };
}

/**
 * Pure: decorate a packet. `lookups.featureBySourceRef`, `lookups.packetBySourceRef`, and
 * `lookups.topologyByPacketKey` are Maps the caller filled with read-only queries.
 * Enriches declared reads/writes plus any concrete files resolved into `CURRENT_BYTES_DECLARED_SCOPE` excerpts.
 */
export function enrichTaskPacketWithWorkstationMetadataV1(packet, lookups = {}) {
  const featureBySourceRef = lookups.featureBySourceRef ?? new Map();
  const packetBySourceRef = lookups.packetBySourceRef ?? new Map();
  const topologyByPacketKey = lookups.topologyByPacketKey ?? new Map();
  const domainBySourceRef = lookups.domainBySourceRef ?? new Map();
  const declaredExcerptFiles = Array.isArray(packet.excerpts)
    ? packet.excerpts
        .filter((e) => e && e.qualification === 'CURRENT_BYTES_DECLARED_SCOPE' && typeof e.path === 'string')
        .map((e) => e.path)
    : [];
  const files = [...new Set([...(packet.writes ?? []), ...(packet.reads ?? []), ...declaredExcerptFiles])].sort();
  const entries = files.map((file) => {
    const featHit = resolveFromMapV1(featureBySourceRef, file);
    const pktHit = resolveFromMapV1(packetBySourceRef, file);
    const domHit = resolveFromMapV1(domainBySourceRef, file);
    const featureRow = featHit.row;
    const packetRow = pktHit.row;
    const topologyRow =
      (packetRow?.packet_key && topologyByPacketKey.get(packetRow.packet_key)) ||
      (featureRow?.packet_id && topologyByPacketKey.get(featureRow.packet_id)) ||
      null;
    const pathResolution =
      featHit.resolution !== 'UNRESOLVED'
        ? featHit.resolution
        : pktHit.resolution !== 'UNRESOLVED'
          ? pktHit.resolution
          : 'UNRESOLVED';
    return enrichFileMetadataV1(file, {
      featureRow,
      packetRow,
      topologyRow,
      domainClass: domHit.row,
      pathResolution,
    });
  });
  const body = {
    schema: WORKSTATION_ENRICHMENT_SCHEMA_V1,
    fieldOrder: WORKSTATION_FIELD_ORDER_V1,
    bitOrder: 'LSB0',
    canonicalAuthority: false,
    derivedOnly: true,
    writesPerformed: false,
    fileCount: entries.length,
    withAnyMetadata: entries.filter((e) => e.presenceMask !== 0).length,
    files: entries,
  };
  const checksum = `sha256:${createHash('sha256').update(JSON.stringify(body)).digest('hex')}`;
  return { ...packet, workstationMetadata: { ...body, checksum } };
}
