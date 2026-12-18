import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { classifyChunkLineageMirrorCandidateV2 } from './chunk-lineage-mirror-policy-v2.mjs';
import { qualifyNormalizedLineEndingSpanV1, verifyNormalizedLineEndingSpanReadbackV1 } from './chunk-source-span-v1.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const stable = value => Array.isArray(value) ? '[' + value.map(stable).join(',') + ']'
  : value && typeof value === 'object' ? '{' + Object.keys(value).sort().map(k => JSON.stringify(k)+':'+stable(value[k])).join(',')+'}'
  : JSON.stringify(value);

export function verifyPacketReviewScopeV1(plan, bytes) {
  const {checksum,...cohort} = JSON.parse(bytes);
  if (cohort.schema !== 'atlas.svelte-source-test-cohort.v1' || cohort.repoId !== 'deeds-web-app' ||
      hash(bytes) !== plan.cohortSha256 || checksum !== 'sha256:'+hash(stable(cohort)) ||
      !/^sha256:[a-f0-9]{64}$/.test(cohort.workspaceRevision) || cohort.workspaceRevision !== plan.workspaceRevision ||
      !Array.isArray(cohort.ordinalMap) || cohort.ordinalMap.length < 1 || cohort.ordinalMap.length > 64 ||
      !Array.isArray(plan.results) || plan.results.length !== plan.rows ||
      plan.ordinalMapSha256 !== cohort.ordinalMapSha256 || plan.ordinalMapSha256 !== 'sha256:'+hash(stable(cohort.ordinalMap))) {
    throw Error('PACKET_REVIEW_SCOPE_MISMATCH');
  }
  const files = new Map(cohort.ordinalMap.map(r=>[r.sourceRef,r]));
  if (files.size !== cohort.ordinalMap.length || cohort.ordinalMap.some((r,i)=>r.ordinal!==i ||
      r.workspaceRevision!==plan.workspaceRevision || r.contentDigest!==r.sourceRevision) ||
      plan.results.some(r=>!files.has(r.sourceRef) || (r.disposition==='BIND' &&
        (r.sourceRevision!==files.get(r.sourceRef).sourceRevision || r.targetWorkspace!==plan.workspaceRevision ||
         r.sourceVerified!==true || r.bindingVerified!==true)))) throw Error('PACKET_REVIEW_FILE_DRIFT');
}

/** Diagnostic only. A proposed binding never authorizes a packet or membership write. */
export function classifyPacketWorkspaceRebindV1({packetKey, historicalWorkspace, targetWorkspace,
  historicalPacketChecksum, historicalSourceChecksum, currentSourceVerified, currentSourceChecksum,
  historicalMembershipQualified}) {
  if (!packetKey || !historicalMembershipQualified) return 'REVIEW_MISSING_MEMBERSHIP';
  if (!historicalWorkspace || historicalPacketChecksum !== historicalSourceChecksum || !historicalSourceChecksum)
    return 'REVIEW_HISTORICAL_BINDING';
  if (!currentSourceVerified || !currentSourceChecksum) return 'REVIEW_SOURCE_BINDING';
  if (historicalWorkspace !== targetWorkspace) return 'REVIEW_PACKET_WORKSPACE_REBIND';
  return 'RECHECK_READER';
}

// The historical single and multi freeze owner uses the same schema and hashes rows in file order.
export function indexFrozenMembershipsV1(document) {
  const rows = document.proposedMembershipRows;
  if (document.schema !== 'atlas.pkt-lineage-current-single-chunk-frozen-proposal.v1' ||
      document.writesPerformed !== false || document.mode !== 'READ_ONLY_PROPOSAL_FREEZE' ||
      !Array.isArray(rows) || document.proposedMembershipRowCount !== rows.length ||
      document.proposedMembershipSetChecksum !== 'sha256:' + hash(JSON.stringify(rows))) {
    throw Error('FROZEN_MEMBERSHIP_INTEGRITY_FAILED');
  }
  return Map.groupBy(rows, row => row.packetKey);
}

export function comparePacketMembersV1(expected, actual) {
  if (!actual?.length || !expected?.length || expected.length !== actual.length) return false;
  const unique = rows => ['chunkRowId','canonicalChunkId'].every(field =>
    rows.every(row => typeof row[field] === 'string' && row[field].length > 0) &&
    new Set(rows.map(row => row[field])).size === rows.length);
  if (!unique(expected) || !unique(actual)) return false;
  const byId = new Map(actual.map(row => [row.chunkRowId,row]));
  return expected.every(row => isDeepStrictEqual(row,byId.get(row.chunkRowId)));
}

export function verifyRebindChunkV1(expected, chunk, sourceBytes, binding, bridgeSourceRevisions) {
  const sourceRef = expected.sourceRef;
  const sourceRevision = 'sha256:' + hash(sourceBytes);
  const ordinal = chunk.chunk_id?.split(':').at(-1);
  if (chunk.id !== expected.id || chunk.chunk_id !== expected.chunkId ||
      chunk.source_ref !== sourceRef || chunk.relative_path !== sourceRef ||
      chunk.source_revision !== sourceRevision || expected.sourceRevision !== sourceRevision ||
      chunk.workspace_revision !== expected.storedWorkspace ||
      chunk.file_content_hash !== sourceRevision.slice(7) ||
      !/^(0|[1-9]\d*)$/.test(ordinal) || chunk.chunk_id !== `fullrepo:${sourceRef}:${ordinal}` ||
      chunk.content_hash !== hash(`${sourceRef}:${ordinal}:${chunk.content}`)) {
    throw Error('CHUNK_OR_SOURCE_DRIFT');
  }
  const descriptor = qualifyNormalizedLineEndingSpanV1({sourceBytes,chunkContent:chunk.content,sourceRef});
  const check = verifyNormalizedLineEndingSpanReadbackV1({descriptor,sourceBytes,
    chunkBytes:Buffer.from(chunk.content),expectedSourceRef:sourceRef,expectedSourceRevision:sourceRevision});
  if (!check.verified) throw Error('CHUNK_SPAN_READBACK_FAILED');
  const digest = binding.content_digest?.replace(/^sha256:/,'');
  const recipe = ['deeds-web-app',expected.targetWorkspace,sourceRef,sourceRevision,digest,
    sourceBytes.length,binding.producer_revision].join(':');
  if (binding.canonical_source_ref !== sourceRef || binding.source_revision !== sourceRevision ||
      binding.workspace_revision !== expected.targetWorkspace || digest !== sourceRevision.slice(7) ||
      !binding.producer_revision || Number(binding.byte_length) !== sourceBytes.length ||
      binding.binding_checksum !== hash(recipe)) throw Error('TARGET_BINDING_DRIFT');
  const mirrorPolicy = classifyChunkLineageMirrorCandidateV2({
    pathBindingCount:binding.path_count,pathExact:true,digestExact:true,
    representationRevision:chunk.representation_revision,bridgeSourceRevisions,
    bindingSourceRevision:binding.source_revision,bindingWorkspaceRevision:binding.workspace_revision,
    bindingChecksum:binding.binding_checksum,bindingProducerRevision:binding.producer_revision,
    chunkSourceRevision:chunk.source_revision,chunkWorkspaceRevision:chunk.workspace_revision,
    chunkBindingChecksum:chunk.lineage_binding_checksum,chunkProducerRevision:chunk.lineage_producer_revision
  });
  return {chunkRowId:chunk.id,canonicalChunkId:chunk.chunk_id,startByte:descriptor.startByte,
    endByte:descriptor.endByte,rawSpanSha256:descriptor.rawSpanSha256,recipe:descriptor.chunkRecipeRevision,
    mirrorPolicy,chunkProducerMissing:!chunk.lineage_producer_revision};
}
