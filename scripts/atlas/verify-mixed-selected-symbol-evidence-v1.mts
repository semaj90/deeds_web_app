import { readFileSync, realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { resolveQualifiedSymbolAnchorV1 } from './lib/qualified-exact-symbol-hit-v1.mjs';
import { qualifyNormalizedLineEndingSpanV1, verifyNormalizedLineEndingSpanReadbackV1 } from './lib/chunk-source-span-v1.mjs';
import { ContextManifestV2Schema, buildContextManifestV2, verifyContextManifestV2Selection } from '../../sveltekit-frontend/src/lib/server/atlas/graph/context-manifest-v2.js';
import { parseNodeTreeSitterSource } from '../../sveltekit-frontend/src/lib/server/atlas/language/node-tree-sitter-structured-value.js';
import { utf16OffsetToUtf8Byte } from './lib/tree-sitter-coordinate-v1.mjs';
const hash = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');
const [path, digest] = process.argv.slice(2);
if (!/^\.tmp\/review\/[\w.-]+\.json$/.test(path ?? '') || !/^[a-f0-9]{64}$/.test(digest ?? '')) throw Error('INPUT_INVALID');
const bytes = readFileSync(path);
if (hash(bytes) !== digest) throw Error('RECEIPT_DIGEST_MISMATCH');
const report = JSON.parse(bytes.toString('utf8'));
if (report.schema !== 'atlas.mixed-lexical-readonly-replay.v1' || !Array.isArray(report.selectedSymbolEvidence)
    || !report.selectedSymbolEvidence.length || report.selectedSymbolEvidence.length > 256
    || !Array.isArray(report.selectedUniverseKeys)) throw Error('SELECTED_SYMBOL_EVIDENCE_MISSING');
const manifest = ContextManifestV2Schema.parse(report.selectedManifest);
if (buildContextManifestV2(manifest.v1, manifest.identityInput).identityChecksum !== manifest.identityChecksum ||
    manifest.identityChecksum !== report.selectedManifestChecksum ||
    manifest.v1.snapshotId !== report.fusionChecksum ||
    JSON.stringify(manifest.v1.selectedNodeKeys) !== JSON.stringify(report.selectedUniverseKeys))
  throw Error('SELECTED_MANIFEST_IDENTITY_MISMATCH');
const ordinals = report.selectedUniverseKeys.map((key: string) => report.fusedKeys.indexOf(key));
if (ordinals.some((n: number) => n < 0) || new Set(report.fusedKeys).size !== report.fusedKeys.length)
  throw Error('SELECTED_MANIFEST_ORDINAL_INVALID');
verifyContextManifestV2Selection(manifest, { snapshotId: report.fusionChecksum,
  ordinalMapChecksum: report.fusionChecksum, selectedOrdinals: ordinals });
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()),
  options: '-c default_transaction_read_only=on -c statement_timeout=10000' });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const verified = [], seen = new Set<string>();
  for (const evidence of report.selectedSymbolEvidence) {
    const key = 'PACKET_CANDIDATE:' + evidence.canonicalId;
    if (!report.selectedUniverseKeys.includes(key) || seen.has(key)) throw Error('SELECTED_SYMBOL_IDENTITY_INVALID');
    seen.add(key);
    const rows = (await db.query(`SELECT c.id::text AS chunk_row_id,c.chunk_id,c.content,c.source_ref,c.source_revision,
      c.workspace_revision,v.symbol_version_id,v.qualified_name,v.byte_start::int,v.byte_end::int,s.symbol_kind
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
      WHERE c.id::text=$1 AND c.chunk_id=$2 AND v.symbol_version_id=$3 LIMIT 2`,
      [evidence.chunkRowId, evidence.canonicalId, evidence.symbolVersionId])).rows;
    if (rows.length !== 1) throw Error('SELECTED_SYMBOL_JOIN_AMBIGUOUS_OR_MISSING');
    const row = rows[0];
    if (row.source_ref !== evidence.sourceRef || row.source_revision !== evidence.sourceRevision ||
        row.workspace_revision !== evidence.workspaceRevision) throw Error('SELECTED_SYMBOL_REVISION_MISMATCH');
    const file = realpathSync(resolve(REPO_ROOT, row.source_ref)), rel = relative(realpathSync(REPO_ROOT), file);
    if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_OUTSIDE_REPOSITORY');
    const sourceBytes = readFileSync(file);
    if ('sha256:' + hash(sourceBytes) !== row.source_revision) throw Error('SOURCE_DIGEST_MISMATCH');
    const chunk = qualifyNormalizedLineEndingSpanV1({ sourceBytes, chunkContent: row.content, sourceRef: row.source_ref });
    if (chunk.status !== 'BYTE_MATCH_NOT_ADMITTED' || !verifyNormalizedLineEndingSpanReadbackV1({
      descriptor: chunk, sourceBytes, chunkBytes: Buffer.from(row.content), expectedSourceRef: row.source_ref,
      expectedSourceRevision: row.source_revision }).verified) throw Error('CHUNK_BYTES_UNVERIFIED');
    const anchor = resolveQualifiedSymbolAnchorV1({ candidateId: row.chunk_row_id, sourceRef: row.source_ref,
      sourceRevision: row.source_revision, workspaceRevision: row.workspace_revision,
      byteStart: chunk.startByte, byteEnd: chunk.endByte, sourceBytes }, row, row.qualified_name);
    if (!anchor || !evidence.span || Object.entries(anchor).some(([k, v]) => evidence.span[k] !== v) ||
        hash(sourceBytes.subarray(anchor.startByte, anchor.endByte)) !== evidence.sourceSpanSha256)
      throw Error('SELECTED_SYMBOL_SPAN_MISMATCH');
    if (!manifest.v1.evidenceRefs.includes(row.symbol_version_id) ||
        !manifest.v1.evidenceRefs.includes('sha256:' + evidence.sourceSpanSha256) ||
        !manifest.identityInput.sourceRevisionBindings?.some(b =>
          b.sourceRef === row.source_ref && b.sourceRevision === row.source_revision))
      throw Error('SELECTED_SYMBOL_MANIFEST_BINDING_MISSING');
    const ext = /\.([cm]?[jt]s|[jt]sx)$/i.exec(row.source_ref)?.[1]?.toLowerCase();
    const language = ext === 'tsx' ? 'tsx' : ext === 'jsx' ? 'jsx' : ext && /^[cm]?ts$/.test(ext) ? 'typescript'
      : ext && /^[cm]?js$/.test(ext) ? 'javascript' : null;
    if (!language) throw Error('SELECTED_SYMBOL_CST_LANGUAGE_UNSUPPORTED');
    const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(sourceBytes);
    const parsed = parseNodeTreeSitterSource({ source, language });
    const stack = [parsed.rootNode];
    let declarationFound = false;
    while (stack.length) {
      const node = stack.pop()!, name = node.childForFieldName?.('name');
      if (['interface_declaration', 'class_declaration', 'abstract_class_declaration', 'function_declaration',
        'type_alias_declaration', 'enum_declaration', 'variable_declarator', 'method_definition',
        'method_signature', 'abstract_method_signature'].includes(node.type) && name &&
        utf16OffsetToUtf8Byte(source, name.startIndex) === anchor.nameStartByte &&
        utf16OffsetToUtf8Byte(source, name.endIndex) === anchor.nameEndByte &&
        (utf16OffsetToUtf8Byte(source, node.startIndex) ?? -1) >= anchor.startByte &&
        (utf16OffsetToUtf8Byte(source, node.endIndex) ?? Infinity) <= anchor.endByte) {
        declarationFound = true; break;
      }
      for (let i = 0; i < node.childCount; i++) { const child = node.child(i); if (child) stack.push(child); }
    }
    if (!declarationFound) throw Error('SELECTED_SYMBOL_CST_UNVERIFIED');
    verified.push({ key, symbolVersionId: row.symbol_version_id, sourceRevision: row.source_revision });
  }
  console.log(JSON.stringify({ schema: 'atlas.mixed-selected-symbol-readback.v1', inputSha256: digest,
    verified, workspaceAuthority: 'UNPROVEN', productionAdmission: false, writesPerformed: false }));
} finally { await db.query('ROLLBACK').catch(() => {}); await db.end(); }
