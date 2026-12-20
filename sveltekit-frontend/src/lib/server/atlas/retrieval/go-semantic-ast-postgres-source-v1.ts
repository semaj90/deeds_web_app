import { createHash } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { derivePacketRevisionV1 } from '../identity/packet-revision-v1.js';
import { createGoSemanticAstSourceV1, type AdmittedSemanticAstBindingV1 } from './go-semantic-ast-source-v1.js';

const hash = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const digest = (v: string) => v.replace(/^sha256:/, '');
type Row = Record<string, unknown>;
export interface SemanticAstReadConnectionV1 {
  query(sql: string, params?: unknown[]): Promise<{ rows: Row[] }>;
  release(): void;
}

/** Exact symbol lookup only. Admission and source bytes are rechecked independently by Go. */
export function createPostgresGoSemanticAstSourceV1(options: {
  connect: () => Promise<SemanticAstReadConnectionV1>;
  sourceRoot: string;
  fetchPackets?: Parameters<typeof createGoSemanticAstSourceV1>[0]['fetchPackets'];
}) {
  return createGoSemanticAstSourceV1({ fetchPackets: options.fetchPackets, resolveBindings: async (input) => {
    input.signal?.throwIfAborted();
    const symbol = input.query.trim();
    if (!symbol || symbol.length > 256 || !/^[\w$.:]+$/u.test(symbol)) return [];
    const grantBindings = input.grant.repositorySourceBindings;
    if (!grantBindings?.length) throw new Error('GO_AST_REPOSITORY_SOURCE_BINDINGS_REQUIRED');
    const allowedPairs = new Set(grantBindings.map(b => JSON.stringify([b.repositoryId, b.sourceRef])));
    const db = await options.connect();
    let rows: Row[];
    try {
      await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await db.query("SET LOCAL statement_timeout = '5s'");
      const result = await db.query(`SELECT p.packet_key, p.source_ref, p.source_revision, p.content_hash AS packet_hash,
        p.metadata->'canonical_packet_admission'->>'packetRevision' AS packet_revision,
        p.metadata->'canonical_packet_admission'->>'workspaceRevision' AS admitted_workspace,
        p.metadata->'canonical_packet_admission'->>'authorityScope' AS authority_scope,
        p.metadata->'canonical_packet_admission'->>'bindingChecksum' AS admitted_checksum,
        c.chunk_id::text AS chunk_id, c.content, c.content_hash, c.metadata->'source_span' AS span,
        sv.symbol_version_id, sv.upstream_node_id, sv.qualified_name, sv.byte_start, sv.byte_end,
        a.qualified_symbol, a.source_content_hash, b.content_digest, b.byte_length, b.binding_checksum,
        b.repo_id, b.producer_revision, e.execution_id::text AS execution_id
        FROM public.atlas_packets p
        JOIN public.atlas_workspace_source_bindings b ON b.repo_id=ANY($1::text[])
          AND b.workspace_revision=p.workspace_revision_key AND b.canonical_source_ref=p.source_ref AND b.source_revision=p.source_revision
        JOIN public.atlas_repository_identity ri ON ri.source_authority_repo_id=b.repo_id
        JOIN public.graphify_executions e ON e.execution_id::text=p.metadata->'canonical_packet_admission'->>'executionId'
          AND e.workspace_revision::text=p.workspace_revision_key AND e.workspace_id::text=p.workspace_id::text
          AND e.canonical_authority IS TRUE AND e.status IN ('COMPLETED','COMPLETED_REUSED')
        JOIN public.graphify_execution_authority ea ON ea.execution_id=e.execution_id AND ea.workspace_id=e.workspace_id
          AND ea.workspace_revision=e.workspace_revision AND ea.authority_state IN ('SELECTED','LEGACY_IMPORTED')
        JOIN public.graphify_execution_file_membership_v2 em ON em.execution_id=e.execution_id AND em.repository_id='repo:root'
          AND em.workspace_revision::text=p.workspace_revision_key AND em.source_ref::text=p.source_ref
          AND em.code_source_revision::text=p.source_revision AND replace(em.content_hash::text,'sha256:','')=b.content_digest
          AND em.byte_length=b.byte_length
        JOIN public.atlas_packet_chunk_lineage l ON l.packet_key=p.packet_key AND l.source_ref=p.source_ref
          AND l.source_revision=p.source_revision AND l.revision_status='PROVEN'
          AND l.membership_status IN ('EXACT_SINGLE_MEMBER','EXACT_MULTI_MEMBER')
        JOIN public.codebase_chunk_index c ON c.id=l.chunk_row_id AND c.chunk_id::text=l.canonical_chunk_id
          AND c.source_ref=p.source_ref AND c.source_revision=p.source_revision AND c.repo_id=ri.repository_id
          AND c.workspace_revision=p.workspace_revision_key
        JOIN public.atlas_symbol_versions sv ON sv.packet_key=p.packet_key AND sv.source_ref=p.source_ref
          AND sv.source_revision=p.source_revision AND sv.workspace_revision=p.workspace_revision_key AND sv.upstream_chunk_id=l.canonical_chunk_id
        JOIN public.atlas_symbol_registry sr ON sr.stable_symbol_id=sv.stable_symbol_id AND sr.status='active'
        JOIN public.atlas_ast_nodes a ON a.tree_node_id=sv.upstream_node_id AND a.source_revision=p.source_revision
          AND a.relative_path=lower(p.source_ref) AND a.repo_id=ri.repository_id AND a.workspace_id=p.workspace_id
        WHERE p.workspace_id::text=$2 AND p.workspace_revision_key=$3 AND p.source_ref=ANY($4::text[])
          AND EXISTS (SELECT 1 FROM unnest($6::text[], $7::text[]) AS allowed(repo_id, source_ref)
            WHERE allowed.repo_id=b.repo_id AND allowed.source_ref=p.source_ref)
          AND sv.qualified_name=$5 AND a.qualified_symbol=sv.qualified_name
          AND a.source_content_hash IN (b.content_digest,p.source_revision)
        ORDER BY p.packet_key,sv.symbol_version_id LIMIT 65`,
      [input.grant.repositoryIds, input.grant.workspaceId, input.grant.workspaceRevision, input.grant.allowedSourceRefs, symbol,
        grantBindings.map(b => b.repositoryId), grantBindings.map(b => b.sourceRef)]);
      rows = result.rows;
      await db.query('ROLLBACK');
    } catch (error) {
      try { await db.query('ROLLBACK'); } catch { /* Preserve the original failure. */ }
      throw error;
    } finally { db.release(); }
    if (rows.length > 64) throw new Error('GO_AST_BINDING_LIMIT_EXCEEDED');
    const root = await realpath(options.sourceRoot);
    const bindings: AdmittedSemanticAstBindingV1[] = [];
    for (const r of rows) {
      input.signal?.throwIfAborted();
      const str = (key: string) => typeof r[key] === 'string' ? r[key] as string : '';
      const sourceRef = str('source_ref'), sourceRevision = str('source_revision'), packetKey = str('packet_key');
      if (!input.grant.repositoryIds.includes(str('repo_id')) || !allowedPairs.has(JSON.stringify([str('repo_id'), sourceRef]))) {
        throw new Error('GO_AST_REPOSITORY_SOURCE_BINDING_MISMATCH');
      }
      if (!input.grant.allowedSourceRefs.includes(sourceRef) || input.sourceRevisionByRef[sourceRef] !== sourceRevision ||
          str('admitted_workspace') !== input.grant.workspaceRevision || str('authority_scope') !== 'ADMITTED_EXECUTION_SOURCE_BINDING' ||
          !input.grant.repositoryIds.includes(str('repo_id')) || !str('execution_id') || !str('producer_revision') ||
          !str('binding_checksum') || str('admitted_checksum') !== str('binding_checksum') ||
          hash([str('repo_id'), input.grant.workspaceRevision, sourceRef, sourceRevision, str('content_digest'),
            String(r.byte_length), str('producer_revision')].join(':')) !== str('binding_checksum'))
        throw new Error('GO_AST_POSTGRES_ADMISSION_MISMATCH');
      const packetRevision = derivePacketRevisionV1({ packetKey, sourceRef, sourceRevision,
        contentDigest: str('packet_hash'), packetSchemaRevision: 'atlas-packet-schema-v1' }).packetRevision;
      if (packetRevision !== str('packet_revision')) throw new Error('GO_AST_PACKET_REVISION_MISMATCH');
      const file = await realpath(path.resolve(root, sourceRef));
      const rel = path.relative(root, file);
      if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) throw new Error('GO_AST_SOURCE_PATH_INVALID');
      const info = await stat(file);
      if (!info.isFile() || info.size > 16 * 1024 * 1024) throw new Error('GO_AST_SOURCE_SIZE_INVALID');
      const sourceBytes = await readFile(file);
      const span = r.span as Record<string, unknown> | null;
      const start = Number(r.byte_start), end = Number(r.byte_end), cs = Number(span?.startByte), ce = Number(span?.endByte);
      const normalized = span?.method === 'UNIQUE_CRLF_TO_LF_NORMALIZED_MATCH';
      if (!span || span.status !== 'BYTE_MATCH_NOT_ADMITTED' || span.sourceRef !== sourceRef || span.sourceRevision !== sourceRevision ||
          Number(span.sourceByteLength) !== sourceBytes.length || Number(r.byte_length) !== sourceBytes.length ||
          'sha256:' + hash(sourceBytes) !== sourceRevision || digest(str('content_digest')) !== hash(sourceBytes) ||
          digest(str('source_content_hash')) !== hash(sourceBytes) || str('qualified_symbol') !== symbol ||
          ![start, end, cs, ce].every(Number.isSafeInteger) || cs < 0 || start < cs || end <= start || ce < end || ce > sourceBytes.length ||
          !['EXACT_PRODUCER_BYTE_RANGE', 'UNIQUE_EXACT_CONTENT_MATCH', 'UNIQUE_CRLF_TO_LF_NORMALIZED_MATCH'].includes(String(span.method)))
        throw new Error('GO_AST_SOURCE_SPAN_MISMATCH');
      const raw = sourceBytes.subarray(cs, ce), content = str('content'), chunkId = str('chunk_id');
      const prefix = `fullrepo:${sourceRef}:`, ordinal = chunkId.startsWith(prefix) ? chunkId.slice(prefix.length) : '';
      const chunkHashRecipe = hash(content) === str('content_hash') ? 'utf8_v1' as const :
        /^\d+$/.test(ordinal) && hash(`${sourceRef}:${ordinal}:${content}`) === str('content_hash') ? 'fullrepo_path_ordinal_v1' as const : null;
      const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
      try {
        utf8.decode(sourceBytes);
        utf8.decode(sourceBytes.subarray(start, end));
        utf8.decode(raw);
      } catch { throw new Error('GO_AST_SOURCE_SPAN_UTF8_INVALID'); }
      if (digest(String(span.sourceSpanDigest)) !== hash(raw) || !chunkHashRecipe ||
          (normalized ? span.chunkRecipeRevision !== 'crlf_to_lf_v1' || digest(String(span.chunkContentSha256)) !== hash(content) ||
            !Buffer.from(raw.toString('utf8').replaceAll('\r\n', '\n')).equals(Buffer.from(content)) : !raw.equals(Buffer.from(content))))
        throw new Error('GO_AST_SOURCE_SPAN_MISMATCH');
      bindings.push({ workspaceId: input.grant.workspaceId, workspaceRevision: input.grant.workspaceRevision,
        packetKey, packetRevision, sourceRef, sourceRevision, chunkId, contentHash: str('content_hash'), chunkHashRecipe,
        symbolVersionId: str('symbol_version_id'), qualifiedSymbol: symbol, treeNodeId: str('upstream_node_id'), startByte: start, endByte: end,
        astContentHash: hash(sourceBytes.subarray(start, end)), chunkStartByte: cs, chunkEndByte: ce,
        chunkRecipe: normalized ? 'crlf_to_lf_v1' : 'raw_v1', content, sourceBytes,
        threadId: input.runId, resourceId: input.grant.workspaceId });
    }
    return bindings;
  } });
}
