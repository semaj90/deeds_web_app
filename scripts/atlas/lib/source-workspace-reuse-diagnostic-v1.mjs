import { createHash } from 'node:crypto';
import { qualifyNormalizedLineEndingSpanV1 } from './chunk-source-span-v1.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
export function assessSourceWorkspaceReuseV1({ sourceRef, sourceBytes, targetWorkspace, binding, chunk }) {
  const revision = 'sha256:' + sha(sourceBytes);
  const digest = String(binding?.content_digest ?? '').replace(/^sha256:/, '');
  const length = Number(binding?.byte_length);
  const recipe = ['deeds-web-app', targetWorkspace, sourceRef, revision, digest, length, binding?.producer_revision].join(':');
  const reasons = [];
  if (!/^sha256:[a-f0-9]{64}$/.test(targetWorkspace ?? '') || binding?.workspace_revision !== targetWorkspace ||
    binding?.canonical_source_ref !== sourceRef || binding?.source_revision !== revision ||
    digest !== revision.slice(7) || length !== sourceBytes.length || !binding?.producer_revision ||
    binding?.binding_checksum !== sha(recipe)) reasons.push('TARGET_BINDING_UNVERIFIED');
  if (chunk.source_ref !== sourceRef || chunk.source_revision !== revision ||
    String(chunk.file_content_hash ?? '').replace(/^sha256:/, '') !== revision.slice(7))
    reasons.push('CHUNK_SOURCE_REVISION_MISMATCH');
  const span = qualifyNormalizedLineEndingSpanV1({ sourceBytes, chunkContent: chunk.content, sourceRef });
  if (span.status !== 'BYTE_MATCH_NOT_ADMITTED') reasons.push('CHUNK_SPAN_UNPROVEN');
  return { disposition: reasons.length ? 'REVIEW' : 'BIND_PROPOSAL', reasons,
    sourceRevision: revision, targetWorkspace, storedWorkspace: chunk.workspace_revision ?? null,
    span: span.status === 'BYTE_MATCH_NOT_ADMITTED' ? {
      startByte: span.startByte, endByte: span.endByte, digest: span.sourceSpanDigest, method: span.method,
    } : null, canonicalAuthority: false, writesPerformed: false };
}
