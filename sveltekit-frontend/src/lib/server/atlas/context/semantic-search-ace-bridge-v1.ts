import { createHash } from 'node:crypto';
import { buildManifestBoundPromptPlanV1 } from './context-manifest-prompt-plan-v1.js';
import type { SearchRuntimeContextManifestShadowV1 } from '../retrieval/search-runtime-context-manifest-shadow-v1.js';
import type { SearchResult } from '../../retrieval/search-runtime.js';
import type { BuildManifestBoundPromptPlanV1Input } from './context-manifest-prompt-plan-v1.js';
import { canonicalSha256V1 } from '../prefill/canonical-hash-v1.js';
import { buildContextManifestV2, verifyContextManifestV2Selection } from '../graph/context-manifest-v2.js';
import { serializeAceManifestWithinBudgetV1 } from './ace-packet-v3-context-manifest-bridge-v1.js';
import { candidateFeatureSnapshotIntegrityErrorV1 } from '../features/candidate-feature-snapshot-v1.js';
import { lineSpanToBytes, sourceRevisionOfBytes, type SourceFetchPortV1 } from '../execution/topk-evidence-fetch-v1.js';

export type SemanticSearchPromptBindingV1 = Omit<BuildManifestBoundPromptPlanV1Input, 'admission' | 'segments'> & {
  countTokens: (text: string) => Promise<number>;
  sourceFetchPort: SourceFetchPortV1;
};

/** Only the server's admitted snapshot may bind search evidence to a prompt plan. */
export async function bridgeSemanticSearchAceV1(input: {
  shadow: SearchRuntimeContextManifestShadowV1;
  packets: SearchResult['packets'];
  requestId: string;
  query: string;
  workspaceRevision: string;
  binding: SemanticSearchPromptBindingV1;
}) {
  const { shadow, binding } = input;
  if (shadow.status !== 'ADMITTED') throw new Error('SEMANTIC_ACE_ADMISSION_REQUIRED');
  const snapshot = shadow.join.snapshot;
  if (!snapshot || shadow.join.requestId !== input.requestId ||
      snapshot.workspaceRevision !== input.workspaceRevision ||
      shadow.manifest.manifest.v1.requestId !== input.requestId ||
      shadow.manifest.manifest.identityInput.ordinalMapChecksum !== snapshot.ordinalMapChecksum ||
      shadow.manifest.manifest.v1.snapshotId !== snapshot.candidateSnapshotRevision) {
    throw new Error('SEMANTIC_ACE_SNAPSHOT_MISMATCH');
  }
  const snapshotError = candidateFeatureSnapshotIntegrityErrorV1(snapshot);
  if (snapshotError) throw new Error(`SEMANTIC_ACE_SNAPSHOT_INVALID:${snapshotError}`);
  const manifest = shadow.manifest.manifest;
  if (!manifest.identityInput.queryChecksum || manifest.v1.query !== input.query)
    throw new Error('SEMANTIC_ACE_QUERY_BINDING_MISMATCH');
  if (buildContextManifestV2(manifest.v1, manifest.identityInput).identityChecksum !== manifest.identityChecksum)
    throw new Error('SEMANTIC_ACE_MANIFEST_CHECKSUM_MISMATCH');
  verifyContextManifestV2Selection(manifest, { snapshotId: snapshot.candidateSnapshotRevision,
    ordinalMapChecksum: snapshot.ordinalMapChecksum, selectedOrdinals: snapshot.rows.map((row) => row.candidateOrdinal) });
  const byKey = new Map(input.packets.map((p) => [p.packet_key, p]));
  if (byKey.size !== input.packets.length || snapshot.rows.length !== input.packets.length)
    throw new Error('SEMANTIC_ACE_CANDIDATE_SET_MISMATCH');
  const refs = new Map(shadow.manifest.manifest.identityInput.sourceRevisionBindings?.map((b) => [b.sourceRef, b.sourceRevision]));
  const segments: BuildManifestBoundPromptPlanV1Input['segments'][number][] = [];
  const receiptRows = [];
  for (const row of snapshot.rows) {
    const packet = row.packetKey ? byKey.get(row.packetKey) : undefined;
    if (!packet || row.degradedIdentity || !row.sourceRef || !row.sourceRevision ||
        packet.source_ref !== row.sourceRef || packet.source_revision !== row.sourceRevision ||
        packet.workspace_revision !== input.workspaceRevision || row.workspaceRevision !== input.workspaceRevision ||
        refs.get(row.sourceRef) !== row.sourceRevision || !packet.content?.trim() || !row.evidenceRefs.length) {
      throw new Error('SEMANTIC_ACE_SOURCE_AUTHORITY_MISMATCH');
    }
    const span = binding.sourceFetchPort.lookupSpan({ ordinal: row.candidateOrdinal, canonicalId: row.canonicalId,
      packetKey: row.packetKey, treeNodeId: row.treeNodeId, symbolVersionId: row.symbolVersionId });
    const bytes = span?.sourceRef === row.sourceRef ? binding.sourceFetchPort.readBytes(row.sourceRef) : null;
    const range = bytes && span ? (span.unit === 'bytes' ? { start: span.start, end: span.end }
      : lineSpanToBytes(bytes, span.start, span.end)) : null;
    if (!bytes || sourceRevisionOfBytes(bytes) !== row.sourceRevision || !range ||
        !Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end) ||
        range.start < 0 || range.end <= range.start || range.end > bytes.length)
      throw new Error('SEMANTIC_ACE_SOURCE_BYTES_UNQUALIFIED');
    let verifiedText: string;
    try { verifiedText = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(range.start, range.end)); }
    catch { throw new Error('SEMANTIC_ACE_SOURCE_BYTES_UNQUALIFIED'); }
    if (verifiedText !== packet.content) throw new Error('SEMANTIC_ACE_SOURCE_BYTES_MISMATCH');
    const tokenCount = await binding.countTokens(verifiedText);
    if (!Number.isSafeInteger(tokenCount) || tokenCount < 0) throw new Error('SEMANTIC_ACE_TOKEN_COUNT_INVALID');
    segments.push({ ordinal: segments.length, kind: 'EVIDENCE', packetKey: row.packetKey,
      evidenceRefs: [...row.evidenceRefs], tokenCount,
      contentChecksum: createHash('sha256').update(packet.content, 'utf8').digest('hex') });
    receiptRows.push({ packetKey: row.packetKey, sourceRef: row.sourceRef, sourceRevision: row.sourceRevision,
      workspaceRevision: row.workspaceRevision, ordinal: row.candidateOrdinal, rank: packet.fusion_rank ?? packet.retrieved_rank ?? null,
      domainHint: packet.domain_class ?? null, domainHintAuthority: false as const });
  }
  const { countTokens: _count, sourceFetchPort: _source, ...planOptions } = binding;
  const budget = await serializeAceManifestWithinBudgetV1(shadow.manifest, binding.countTokens, manifest.v1.tokenBudget);
  if (segments.reduce((total, segment) => total + segment.tokenCount, 0) > Math.min(4096, manifest.v1.tokenBudget))
    throw new Error('SEMANTIC_ACE_EVIDENCE_TOKEN_BUDGET_EXCEEDED');
  const plan = buildManifestBoundPromptPlanV1({ ...planOptions, admission: shadow.manifest, segments });
  return { ...plan, rankingReceiptChecksum: canonicalSha256V1({
    schema: 'atlas.semantic-search-ace-ranking-binding.v1', requestId: input.requestId,
    snapshotChecksum: snapshot.snapshotChecksum, rows: receiptRows,
  }), sourceBindings: receiptRows, serializedManifestTokenCount: budget.tokenCount,
    canonicalAuthority: false as const, writesPerformed: false as const };
}
