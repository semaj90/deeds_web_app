import { createHash } from 'node:crypto';
import type pg from 'pg';
import { readRetrievedChunkLineageV1 } from '../identity/retrieved-chunk-lineage-reader-v1.js';
import { readCanonicalEg2EvidenceV1 } from '../openspec-board/canonical-eg2-evidence-reader-v1.js';
import { resolveExactChunkByteSpanV1 } from '../openspec-board/exact-chunk-source-byte-span-v1.mjs';
import type { ProvenChunkReadbackV1 } from '../openspec-board/task-to-ace-vertical-slice-v1.js';
import { createLiveSourceFetchPortV1 } from './live-source-fetch-port-v1.js';
import type { createVerifiedEg2ContextServiceV1 } from './verified-eg2-context-ports-v1.js';

type Reader = Parameters<typeof createVerifiedEg2ContextServiceV1>[0]['readDocuments'];
type Scope = Parameters<Reader>[0]['scope'];
type OrdinalMap = Parameters<Reader>[0]['ordinalMap'];

interface CandidateRow {
  repo_id: string;
  chunk_row_id: string;
  canonical_chunk_id: string;
  packet_key: string;
  source_ref: string;
  source_revision: string;
  workspace_revision: string;
  embedding_workspace_revision: string;
  representation_revision: string | null;
  content_hash: string;
  line_start: number | null;
  line_end: number | null;
  content: string | null;
}

/** Roots are server configuration keyed by canonical repository ID. Never accept paths from a request. */
export function createVerifiedEg2DocumentReaderV1(options: {
  pool: Pick<pg.Pool, 'query'>;
  rootsByRepositoryId: ReadonlyMap<string, string>;
  readLineage?: typeof readRetrievedChunkLineageV1;
  readCanonical?: typeof readCanonicalEg2EvidenceV1;
}): Reader {
  return async ({ scope, ordinalMap, signal }: { scope: Scope; ordinalMap: OrdinalMap; signal?: AbortSignal }) => {
    const candidates = ordinalMap.candidates;
    if (signal?.aborted || !candidates.length || candidates.length > 8 || ordinalMap.workspaceRevision !== scope.workspaceRevision
      || candidates.some(c => !c.packetKey || !scope.allowedSourceRefs.includes(c.sourceRef))
      || new Set(candidates.map(c => c.canonicalId)).size !== candidates.length) return null;
    const repos = scope.repositoryIds.filter(id => options.rootsByRepositoryId.has(id));
    const bindings = new Set((scope.repositorySourceBindings ?? []).map(binding => JSON.stringify([binding.repositoryId, binding.sourceRef])));
    if (!repos.length || !bindings.size) return null;
    // Resolve physical rows by the complete candidate identity. Do not pick the newest
    // matching row: duplicates are ambiguous and must be refused.
    const { rows } = await options.pool.query<CandidateRow>(`
      SELECT b.repo_id, c.id::text AS chunk_row_id, l.canonical_chunk_id,
             l.packet_key, l.source_ref, l.source_revision, b.workspace_revision,
             c.workspace_revision AS embedding_workspace_revision,
             c.representation_revision, c.content_hash, c.line_start, c.line_end, c.content
      FROM public.atlas_packet_chunk_lineage l
      JOIN public.codebase_chunk_index c ON c.id = l.chunk_row_id
        AND c.chunk_id = l.canonical_chunk_id AND c.source_ref = l.source_ref
        AND c.source_revision = l.source_revision
      JOIN public.atlas_workspace_source_bindings b ON b.canonical_source_ref = l.source_ref
        AND b.source_revision = l.source_revision
      JOIN public.atlas_packets p ON p.packet_key = l.packet_key AND p.source_ref = l.source_ref
        AND p.source_revision = l.source_revision AND p.workspace_revision_key = c.workspace_revision
        AND p.lineage_binding_checksum = c.lineage_binding_checksum
      WHERE b.repo_id = ANY($1::text[]) AND b.workspace_revision = $2
        AND l.source_ref = ANY($3::text[]) AND l.canonical_chunk_id::text = ANY($4::text[])
        AND EXISTS (
          SELECT 1 FROM unnest($5::text[], $6::text[]) AS allowed(repo_id, source_ref)
          WHERE allowed.repo_id = b.repo_id AND allowed.source_ref = l.source_ref
        )
        AND l.revision_status = 'PROVEN'
      LIMIT 65
    `, [repos, scope.workspaceRevision, candidates.map(c => c.sourceRef), candidates.map(c => c.canonicalId),
      (scope.repositorySourceBindings ?? []).map(b => b.repositoryId),
      (scope.repositorySourceBindings ?? []).map(b => b.sourceRef)]);
    if (signal?.aborted || rows.length !== candidates.length) return null;
    const selected: CandidateRow[] = [];
    for (const c of candidates) {
      const matches = rows.filter(r => r.canonical_chunk_id === c.canonicalId && r.packet_key === c.packetKey
        && r.source_ref === c.sourceRef && r.source_revision === c.sourceRevision
        && r.workspace_revision === scope.workspaceRevision
        && bindings.has(JSON.stringify([r.repo_id, r.source_ref])) && repos.includes(r.repo_id));
      if (matches.length !== 1) return null;
      selected.push(matches[0]!);
    }
    const chunks: ProvenChunkReadbackV1[] = [];
    for (const row of selected) {
      if (signal?.aborted) return null;
      const root = options.rootsByRepositoryId.get(row.repo_id);
      if (!root) return null;
      const lineage = await (options.readLineage ?? readRetrievedChunkLineageV1)([{
        chunkRowId: row.chunk_row_id, sourceRef: row.source_ref, sourceRevision: row.source_revision,
        workspaceRevision: row.workspace_revision,
      }], row.repo_id);
      if (signal?.aborted) return null;
      const proof = lineage[0];
      if (lineage.length !== 1 || proof?.status !== 'CHUNK_REVISION_QUALIFIED'
        || proof.packetKey !== row.packet_key || proof.canonicalChunkId !== row.canonical_chunk_id) return null;
      const bytes = createLiveSourceFetchPortV1({ baseDirectories: [root] }).readBytes(row.source_ref);
      if (!bytes || `sha256:${createHash('sha256').update(bytes).digest('hex')}` !== row.source_revision) return null;
      const sourceSpan = resolveExactChunkByteSpanV1({
        sourceBytes: bytes, lineStart: row.line_start, lineEnd: row.line_end, chunkContent: row.content,
      });
      if (!sourceSpan) return null;
      chunks.push({ chunkRowId: row.chunk_row_id, canonicalChunkId: row.canonical_chunk_id,
        packetKey: row.packet_key, sourceRef: row.source_ref, sourceRevision: row.source_revision,
        workspaceRevision: row.workspace_revision, embeddingWorkspaceRevision: row.embedding_workspace_revision,
        repositoryId: row.repo_id, representationRevision: row.representation_revision,
        contentHash: row.content_hash, diskSha256Matched: true, sourceSpan });
    }
    const knownRevisions = new Set(chunks.map(c => c.representationRevision).filter((r): r is string => r !== null));
    if (signal?.aborted || knownRevisions.size > 1) return null;
    const proofs = await (options.readCanonical ?? readCanonicalEg2EvidenceV1)(options.pool, chunks);
    const first = proofs[0];
    const revision = first?.representationRevision;
    if (signal?.aborted || !first || !revision || !/^sha256:[a-f0-9]{64}$/.test(revision)
      || (knownRevisions.size === 1 && !knownRevisions.has(revision))
      || proofs.length !== chunks.length || proofs.some(p => p.representationRevision !== revision || p.modelArtifactSha256 !== first.modelArtifactSha256
      || p.tokenizerSha256 !== first.tokenizerSha256 || p.inputRecipeSha256 !== first.inputRecipeSha256)) return null;
    for (const chunk of chunks) chunk.representationRevision = revision;
    return { chunks, proofs: new Map(proofs.map(p => [p.chunkRowId, p])), representationRevision: revision,
      modelArtifactSha256: first.modelArtifactSha256, tokenizerSha256: first.tokenizerSha256 };
  };
}
