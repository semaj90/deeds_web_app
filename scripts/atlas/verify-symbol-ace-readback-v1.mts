import { readFileSync, realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { qualifyNormalizedLineEndingSpanV1, verifyNormalizedLineEndingSpanReadbackV1 } from './lib/chunk-source-span-v1.mjs';
import { resolveQualifiedSymbolAnchorV1 } from './lib/qualified-exact-symbol-hit-v1.mjs';
import { parseNodeTreeSitterSource } from '../../sveltekit-frontend/src/lib/server/atlas/language/node-tree-sitter-structured-value.js';
import { utf16OffsetToUtf8Byte } from './lib/tree-sitter-coordinate-v1.mjs';

const [input, expected] = process.argv.slice(2);
const hash = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');
if (!/^\.tmp\/review\/[\w.-]+\.json$/.test(input ?? '') || !/^[a-f0-9]{64}$/.test(expected ?? ''))
  throw Error('RECEIPT_PATH_AND_SHA256_REQUIRED');
const bytes = readFileSync(input);
if (hash(bytes) !== expected) throw Error('RECEIPT_DIGEST_MISMATCH');
const receipt = JSON.parse(bytes.toString('utf8'));
if (receipt.schema !== 'atlas.symbol-ace-readonly-diagnostic.v1' || !Array.isArray(receipt.sourceReadbacks)
    || !receipt.sourceReadbacks.length || receipt.sourceReadbacks.length > 256
    || receipt.candidates !== receipt.sourceReadbacks.length
    || new Set(receipt.sourceReadbacks.map((r: { chunkId: string }) => r.chunkId)).size !== receipt.candidates)
  throw Error('RECEIPT_SCHEMA_INVALID');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()),
  options: '-c default_transaction_read_only=on -c statement_timeout=15000' });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const verified = [];
  for (const r of receipt.sourceReadbacks) {
    const rows = (await db.query(`SELECT v.source_ref,v.source_revision,v.workspace_revision,v.byte_start::int,v.byte_end::int,
      v.symbol_version_id,v.qualified_name,s.symbol_kind,c.id::text AS chunk_row_id,c.chunk_id,c.content,l.packet_key
      FROM atlas_symbol_versions v JOIN atlas_symbol_registry s ON s.stable_symbol_id=v.stable_symbol_id AND s.status='active'
      JOIN atlas_packet_chunk_lineage l ON l.packet_key=v.packet_key AND l.source_ref=v.source_ref
        AND l.source_revision=v.source_revision AND l.revision_status='PROVEN'
      JOIN codebase_chunk_index c ON c.id=l.chunk_row_id AND c.chunk_id=l.canonical_chunk_id
        AND c.source_ref=v.source_ref AND c.source_revision=v.source_revision AND c.workspace_revision=v.workspace_revision
      JOIN atlas_packets p ON p.packet_key=l.packet_key AND p.source_ref=v.source_ref
        AND p.source_revision=v.source_revision AND p.workspace_revision_key=v.workspace_revision
      JOIN atlas_workspace_source_bindings b ON b.repo_id='deeds-web-app' AND b.canonical_source_ref=v.source_ref
        AND b.source_revision=v.source_revision AND b.workspace_revision=v.workspace_revision
        AND lower(regexp_replace(b.content_digest,'^sha256:','','i'))=lower(regexp_replace(v.source_revision,'^sha256:','','i'))
        AND nullif(b.binding_checksum,'') IS NOT NULL
      WHERE v.symbol_version_id=$1 AND c.chunk_id=$2 AND l.packet_key=$3 LIMIT 2`,
      [r.symbolVersionId, r.chunkId, r.packetKey])).rows;
    if (rows.length !== 1) throw Error('RECEIPT_IDENTITY_NOT_UNIQUE');
    const row = rows[0];
    if (row.source_ref !== r.sourceRef || row.source_revision !== r.sourceRevision ||
        row.workspace_revision !== r.workspaceRevision || row.workspace_revision !== receipt.workspaceRevision)
      throw Error('RECEIPT_REVISION_MISMATCH');
    const file = realpathSync(resolve(REPO_ROOT, row.source_ref)), rel = relative(realpathSync(REPO_ROOT), file);
    if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_OUTSIDE_REPOSITORY');
    const sourceBytes = readFileSync(file);
    if ('sha256:' + hash(sourceBytes) !== row.source_revision) throw Error('SOURCE_DIGEST_MISMATCH');
    const span = qualifyNormalizedLineEndingSpanV1({ sourceBytes, chunkContent: row.content, sourceRef: row.source_ref });
    if (span.status !== 'BYTE_MATCH_NOT_ADMITTED' || !verifyNormalizedLineEndingSpanReadbackV1({ descriptor: span,
      sourceBytes, chunkBytes: Buffer.from(row.content), expectedSourceRef: row.source_ref,
      expectedSourceRevision: row.source_revision }).verified || span.rawSpanSha256 !== r.rawSpanSha256 ||
        span.startByte !== r.chunkSpan?.startByte || span.endByte !== r.chunkSpan?.endByte ||
        span.chunkRecipeRevision !== r.chunkRecipeRevision)
      throw Error('CHUNK_SPAN_MISMATCH');
    const anchor = resolveQualifiedSymbolAnchorV1({ candidateId: row.chunk_row_id, sourceRef: row.source_ref,
      sourceRevision: row.source_revision, workspaceRevision: row.workspace_revision,
      byteStart: span.startByte, byteEnd: span.endByte, sourceBytes }, row, receipt.query);
    if (!anchor || !r.symbolSpan || Object.entries(anchor).some(([key, value]) => r.symbolSpan[key] !== value) ||
        'sha256:' + hash(sourceBytes.subarray(anchor.startByte, anchor.endByte)) !== r.symbolSpanSha256)
      throw Error('SYMBOL_SPAN_MISMATCH');
    if (!r.declaration || r.declaration.startByte < anchor.startByte || r.declaration.endByte > anchor.endByte ||
        !['interface_declaration', 'class_declaration', 'abstract_class_declaration', 'function_declaration',
          'type_alias_declaration', 'enum_declaration', 'variable_declarator', 'method_definition',
          'method_signature', 'abstract_method_signature'].includes(r.declaration.type))
      throw Error('CST_DECLARATION_OUTSIDE_REGISTRY_SPAN');
    const sourceText = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(sourceBytes);
    const ext = /\.([cm]?[jt]s|[jt]sx)$/i.exec(row.source_ref)?.[1]?.toLowerCase();
    const language = ext === 'tsx' ? 'tsx' : ext === 'jsx' ? 'jsx' : ext && /^[cm]?ts$/.test(ext) ? 'typescript'
      : ext && /^[cm]?js$/.test(ext) ? 'javascript' : null;
    if (!language) throw Error('CST_LANGUAGE_UNSUPPORTED');
    const parsed = parseNodeTreeSitterSource({ source: sourceText, language });
    const stack = [parsed.rootNode];
    let found = false;
    while (stack.length) {
      const n = stack.pop()!, name = n.childForFieldName?.('name');
      if (n.type === r.declaration.type && name?.text === receipt.query &&
          utf16OffsetToUtf8Byte(sourceText, name.startIndex) === anchor.nameStartByte &&
          utf16OffsetToUtf8Byte(sourceText, name.endIndex) === anchor.nameEndByte &&
          utf16OffsetToUtf8Byte(sourceText, n.startIndex) === r.declaration.startByte &&
          utf16OffsetToUtf8Byte(sourceText, n.endIndex) === r.declaration.endByte) { found = true; break; }
      for (let i = 0; i < n.childCount; i++) { const child = n.child(i); if (child) stack.push(child); }
    }
    if (!found || parsed.parser_revision !== r.declaration.parserRevision ||
        parsed.grammar_revision !== r.declaration.grammarRevision) throw Error('CST_READBACK_MISMATCH');
    verified.push({ chunkId: r.chunkId, symbolVersionId: r.symbolVersionId, sourceRevision: r.sourceRevision });
  }
  console.log(JSON.stringify({ schema: 'atlas.symbol-ace-independent-readback.v1', inputSha256: expected,
    verified, workspaceAuthority: 'UNPROVEN', productionAdmission: false, writesPerformed: false }));
} finally { await db.query('ROLLBACK').catch(() => {}); await db.end(); }
