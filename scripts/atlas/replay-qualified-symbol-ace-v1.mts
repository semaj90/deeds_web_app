import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { qualifyNormalizedLineEndingSpanV1, verifyNormalizedLineEndingSpanReadbackV1 } from './lib/chunk-source-span-v1.mjs';
import { resolveQualifiedSymbolAnchorV1 } from './lib/qualified-exact-symbol-hit-v1.mjs';
import { parseNodeTreeSitterSource } from '../../sveltekit-frontend/src/lib/server/atlas/language/node-tree-sitter-structured-value.js';
import { utf16OffsetToUtf8Byte } from './lib/tree-sitter-coordinate-v1.mjs';
import { materializeCandidateOrdinalMap } from '../../sveltekit-frontend/src/lib/server/atlas/features/canonical-candidate-v1.js';
import { materializeCandidateFeatureSnapshot, candidateFeatureSnapshotOrdinalMapBindingErrorV1 } from '../../sveltekit-frontend/src/lib/server/atlas/features/candidate-feature-snapshot-v1.js';
import { buildSearchRuntimeUniverseSelectedCandidateSetV1 } from '../../sveltekit-frontend/src/lib/server/atlas/retrieval/search-runtime-selected-candidate-set-v1.js';
import { buildCrossCorpusContextManifestV1 } from '../../sveltekit-frontend/src/lib/server/atlas/retrieval/cross-corpus-context-manifest-v1.js';
import { verifyContextManifestV2Selection } from '../../sveltekit-frontend/src/lib/server/atlas/graph/context-manifest-v2.js';
import { createSearchRuntime } from '../../sveltekit-frontend/src/lib/server/retrieval/search-runtime.js';
import { countLlama8090TokensV1, selectAndValidatePromptWithTokenizerV1 } from '../../sveltekit-frontend/src/lib/server/atlas/context/task-evidence-brief-v1.js';
import { buildBm25CorpusReferenceV1, scoreBm25QueryV1 } from './sparse/lib/bm25-corpus-reference-v1.mjs';

const [query, output] = process.argv.slice(2);
if (!/^[A-Za-z_$][\w$]{2,100}$/.test(query ?? '') || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('INVALID_ARGUMENTS');
const hash = (x: string | Buffer) => createHash('sha256').update(x).digest('hex');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()), options: '-c default_transaction_read_only=on -c statement_timeout=15000' });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const rows = (await db.query(`SELECT v.source_ref,v.source_revision,v.workspace_revision,v.byte_start::int,v.byte_end::int,
      v.symbol_version_id,v.qualified_name,c.id::text AS chunk_row_id,c.chunk_id,c.content,c.content_hash,l.packet_key
    FROM atlas_symbol_versions v JOIN atlas_symbol_registry s ON s.stable_symbol_id=v.stable_symbol_id AND s.status='active'
    JOIN atlas_packet_chunk_lineage l ON l.packet_key=v.packet_key AND l.source_ref=v.source_ref AND l.source_revision=v.source_revision AND l.revision_status='PROVEN'
    JOIN codebase_chunk_index c ON c.id=l.chunk_row_id AND c.chunk_id=l.canonical_chunk_id AND c.source_ref=v.source_ref
      AND c.source_revision=v.source_revision AND c.workspace_revision=v.workspace_revision
    JOIN atlas_packets p ON p.packet_key=l.packet_key AND p.source_ref=v.source_ref AND p.source_revision=v.source_revision
      AND p.workspace_revision_key=v.workspace_revision
    JOIN atlas_workspace_source_bindings b ON b.repo_id='deeds-web-app' AND b.canonical_source_ref=v.source_ref
      AND b.source_revision=v.source_revision AND b.workspace_revision=v.workspace_revision
      AND lower(regexp_replace(b.content_digest,'^sha256:','','i'))=lower(regexp_replace(v.source_revision,'^sha256:','','i'))
      AND nullif(b.binding_checksum,'') IS NOT NULL
    WHERE v.qualified_name=$1 AND v.byte_end>v.byte_start ORDER BY v.source_ref,c.id LIMIT 257`, [query])).rows;
  await db.query('ROLLBACK');
  if (rows.length > 256) throw Error('SYMBOL_COHORT_OVERFLOW');
  const accepted = [];
  const exclusions: Record<string, number> = {};
  const exclude = (reason: string) => { exclusions[reason] = (exclusions[reason] ?? 0) + 1; };
  for (const r of rows) {
    try {
      const file = realpathSync(resolve(REPO_ROOT, r.source_ref)), rel = relative(realpathSync(REPO_ROOT), file);
      if (rel.startsWith('..') || isAbsolute(rel)) { exclude('SOURCE_OUTSIDE_REPOSITORY'); continue; }
      const bytes = readFileSync(file);
      if (`sha256:${hash(bytes)}` !== r.source_revision) { exclude('SOURCE_REVISION_MISMATCH'); continue; }
      const span = qualifyNormalizedLineEndingSpanV1({ sourceBytes: bytes, chunkContent: r.content, sourceRef: r.source_ref });
      if (span.status !== 'BYTE_MATCH_NOT_ADMITTED' || !verifyNormalizedLineEndingSpanReadbackV1({ descriptor: span, sourceBytes: bytes,
        chunkBytes: Buffer.from(r.content), expectedSourceRef: r.source_ref, expectedSourceRevision: r.source_revision }).verified) {
        if (process.env.ATLAS_SYMBOL_SPAN_DIAGNOSTIC === '1') console.error(JSON.stringify({ sourceRef: r.source_ref,
          chunkId: r.chunk_id, reason: span.reason ?? 'SPAN_READBACK_FAILED', contentLength: r.content?.length }));
        exclude('CHUNK_SOURCE_SPAN_UNVERIFIED'); continue;
      }
      const doc = { candidateId: r.chunk_row_id, sourceRef: r.source_ref, sourceRevision: r.source_revision,
        workspaceRevision: r.workspace_revision, byteStart: span.startByte, byteEnd: span.endByte, sourceBytes: bytes };
      const symbolSpan = resolveQualifiedSymbolAnchorV1(doc, r, query);
      if (!symbolSpan && process.env.ATLAS_SYMBOL_SPAN_DIAGNOSTIC === '1') {
        console.error(JSON.stringify({ reason: 'SYMBOL_SPAN_UNRESOLVED', sourceRef: r.source_ref,
          start: r.byte_start, end: r.byte_end, chunkStart: span.startByte, chunkEnd: span.endByte,
          rawLength: bytes.length, normalizedLength: Buffer.from(bytes.toString('utf8').replaceAll('\r\n', '\n')).length }));
      }
      if (!symbolSpan) { exclude('SYMBOL_SPAN_UNRESOLVED'); continue; }
      if (accepted.some(a => a.row.chunk_row_id === r.chunk_row_id)) { exclude('DUPLICATE_CHUNK'); continue; }
      const extension = /\.([cm]?[jt]sx?)$/i.exec(r.source_ref)?.[1]?.toLowerCase();
      const language = extension === 'tsx' ? 'tsx' : extension === 'jsx' ? 'jsx'
        : extension && /^[cm]?ts$/.test(extension) ? 'typescript'
        : extension && /^[cm]?js$/.test(extension) ? 'javascript' : null;
      if (!language) { exclude('PARSER_LANGUAGE_UNSUPPORTED'); continue; }
      const sourceText = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      const parsed = parseNodeTreeSitterSource({ source: sourceText, language });
      const stack = [parsed.rootNode];
      let declaration = null;
      while (stack.length) {
        const node = stack.pop()!;
        if (['interface_declaration', 'class_declaration', 'abstract_class_declaration', 'function_declaration',
          'type_alias_declaration', 'enum_declaration', 'variable_declarator', 'method_definition',
          'method_signature', 'abstract_method_signature'].includes(node.type)) {
          const name = node.childForFieldName?.('name');
          const startByte = utf16OffsetToUtf8Byte(sourceText, node.startIndex);
          const endByte = utf16OffsetToUtf8Byte(sourceText, node.endIndex);
          const nameStart = name ? utf16OffsetToUtf8Byte(sourceText, name.startIndex) : null;
          const nameEnd = name ? utf16OffsetToUtf8Byte(sourceText, name.endIndex) : null;
          if (name?.text === query && startByte !== null && endByte !== null &&
              nameStart === symbolSpan.nameStartByte && nameEnd === symbolSpan.nameEndByte &&
              startByte >= symbolSpan.startByte && endByte <= symbolSpan.endByte) {
            declaration = { type: node.type, startByte, endByte, parserRevision: parsed.parser_revision, grammarRevision: parsed.grammar_revision };
            break;
          }
        }
        for (let i = node.childCount - 1; i >= 0; i--) {
          const child = node.child(i);
          if (child) stack.push(child);
        }
      }
      if (!declaration) { exclude('CST_DECLARATION_UNVERIFIED'); continue; }
      accepted.push({ row: r, span, symbolSpan: { ...symbolSpan,
        rawSpanSha256: `sha256:${hash(bytes.subarray(symbolSpan.startByte, symbolSpan.endByte))}` }, declaration });
    } catch { exclude('SOURCE_OR_PARSER_ERROR'); }
  }
  if (!accepted.length) throw Error(`QUALIFIED_SYMBOL_COHORT_EMPTY:${JSON.stringify({ rows: rows.length, exclusions })}`);
  const workspaceRevision = accepted[0].row.workspace_revision;
  if (accepted.some(a => a.row.workspace_revision !== workspaceRevision)) throw Error('MIXED_WORKSPACE');
  const map = materializeCandidateOrdinalMap({ workspaceRevision, candidateSnapshotRevision: `sha256:${hash(JSON.stringify(accepted.map(a => [a.row.chunk_row_id, a.span.chunkContentSha256])))}`,
    producerRevision: 'symbol-readback-diagnostic-v1', candidates: accepted.map(a => ({ canonicalId: a.row.chunk_id,
      packetKey: a.row.packet_key, sourceRef: a.row.source_ref, sourceRevision: a.row.source_revision, workspaceRevision,
      symbolVersionId: a.row.symbol_version_id, treeNodeId: null, graphRevision: null, semanticRevision: null,
      evidenceRefs: [`${a.symbolSpan.rawSpanSha256}`] })) });
  const featureRevision = 'symbol-readback-diagnostic-v1';
  const snapshot = materializeCandidateFeatureSnapshot({ ordinalMap: map, featureRevision, producerRevision: featureRevision,
    rows: map.candidates.map(c => ({ ...c, schema: 'atlas.candidate-feature-row.v1', featureRevision, laneMask: ['ast'] })) });
  const bindingError = candidateFeatureSnapshotOrdinalMapBindingErrorV1({ snapshot, ordinalMap: map });
  if (bindingError) throw Error(bindingError);
  const byCanonical = new Map(accepted.map(a => [a.row.chunk_id, a]));
  const documents = map.candidates.map((c, ordinal) => {
    const a = byCanonical.get(c.canonicalId);
    if (!a) throw Error('SYMBOL_ORDINAL_BINDING_MISSING');
    const sourceBytes = readFileSync(resolve(REPO_ROOT, c.sourceRef!));
    const rawSpan = sourceBytes.subarray(a.span.startByte, a.span.endByte);
    if (`sha256:${hash(rawSpan)}` !== a.span.rawSpanSha256) throw Error('SYMBOL_RAW_SPAN_CHANGED');
    return { candidateId: a.row.chunk_row_id, canonicalId: c.canonicalId, sourceRef: c.sourceRef!,
      sourceRevision: c.sourceRevision, workspaceRevision, ordinal, byteStart: a.span.startByte,
      byteEnd: a.span.endByte, text: rawSpan.toString('utf8'), sourceBytes,
      contentSha256: hash(rawSpan) };
  });
  const corpus = buildBm25CorpusReferenceV1(documents);
  const lexical = new Map(scoreBm25QueryV1(corpus, query).scores.map((s: { candidateId: string; score: number }) => [s.candidateId, s.score]));
  const projection = spawnSync(resolve(REPO_ROOT, '.venv/Scripts/python.exe'), ['-m', 'atlas_compute.qualified_rank_feature_projection_v1'], {
    input: JSON.stringify({ query, rows: documents.map(d => ({ canonicalId: d.canonicalId, sourceRevision: d.sourceRevision,
      workspaceRevision, sourceRef: d.sourceRef, text: d.text, sourceSpanBytes: d.byteEnd - d.byteStart,
      bm25CsrScore: lexical.get(d.candidateId), explicitSymbolHit: 1,
      symbolObservation: { canonicalId: d.canonicalId, sourceRef: d.sourceRef, sourceRevision: d.sourceRevision, workspaceRevision,
        symbolVersionId: byCanonical.get(d.canonicalId)!.row.symbol_version_id,
        qualifiedName: byCanonical.get(d.canonicalId)!.row.qualified_name,
        sourceSpanSha256: byCanonical.get(d.canonicalId)!.symbolSpan.rawSpanSha256.slice('sha256:'.length) } })) }),
    encoding: 'utf8', timeout: 60000, env: { ...process.env, PYTHONPATH: 'python', PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8',
      CUDA_VISIBLE_DEVICES: '', OMP_NUM_THREADS: '2', OPENBLAS_NUM_THREADS: '2', MKL_NUM_THREADS: '2' } });
  if (projection.error || projection.status !== 0) throw Error('SYMBOL_FEATURE_PROJECTION_FAILED');
  const features = JSON.parse(projection.stdout);
  if (features.availability.length !== documents.length) throw Error('SYMBOL_FEATURE_ROW_COUNT');
  const requestId = 'symbol-readonly-diagnostic', policy = 'symbol-readonly-v1';
  const universe = { universeKind: 'PACKET_CANDIDATE' as const, ordinalMap: map };
  const selection = buildSearchRuntimeUniverseSelectedCandidateSetV1({ requestId, queryDigest: hash(query), retrievalPolicyRevision: policy,
    universeMap: universe, selectedCandidates: map.candidates.map(c => ({ candidateOrdinal: c.candidateOrdinal, canonicalId: c.canonicalId,
      packetKey: c.packetKey!, sourceRef: c.sourceRef!, sourceRevision: c.sourceRevision, workspaceRevision, score: 1, evidenceRefs: c.evidenceRefs })) });
  const fusion = await createSearchRuntime({ readOnly: true }).fuseUniverseSelections({ requestId, lanes: [selection] });
  const manifest = buildCrossCorpusContextManifestV1({ query, requestId, tokenBudget: 4096, fusion, lanes: [{ selection, universe }],
    retrievalPolicyRevision: policy, acePlaybookRevision: policy });
  verifyContextManifestV2Selection(manifest, { snapshotId: fusion.fusionChecksum, ordinalMapChecksum: fusion.fusionChecksum,
    selectedOrdinals: fusion.fused.map((_, i) => i) });
  const env = loadRepoEnv(process.env);
  const tokens = env.LLAMA_SERVER_MODEL ? await countLlama8090TokensV1({ text: JSON.stringify(manifest), modelId: env.LLAMA_SERVER_MODEL,
    endpoint: env.LLAMA_SERVER_URL, timeoutMs: 5000 }) : null;
  const wholePrompt = env.LLAMA_SERVER_MODEL && env.LLAMA_SERVER_URL ? await selectAndValidatePromptWithTokenizerV1({
    items: documents.map(d => ({ id: d.canonicalId, text: d.text, relevanceScore: 1, graphScore: 0, evidenceQuality: 1 })),
    promptPrefix: JSON.stringify(manifest), modelId: env.LLAMA_SERVER_MODEL, endpoint: env.LLAMA_SERVER_URL,
    contextWindow: 4096, generationReserve: 0, timeoutMs: 5000,
  }) : null;
  const report = { schema: 'atlas.symbol-ace-readonly-diagnostic.v1', query, workspaceRevision, ordinalMapChecksum: map.ordinalMapChecksum,
    featureSnapshotChecksum: snapshot.snapshotChecksum, manifestChecksum: manifest.identityChecksum, candidates: map.candidates.length,
    serializedManifestTokens: tokens, withinBudget: tokens === null ? null : tokens <= 4096,
    wholePromptTokens: wholePrompt?.wholePromptTokens ?? null,
    wholePromptWithinBudget: wholePrompt ? wholePrompt.wholePromptTokens <= 4096 : null,
    wholePromptSelectedItems: wholePrompt?.selection.selected.length ?? null,
    featureNames: features.featureNames, featureAvailability: features.availability, featureValues: features.values,
    featureAuthority: 'DIAGNOSTIC_ONLY', exclusions, corpusReceiptSha256: corpus.receiptSha256,
    sourceReadbacks: accepted.map(a => ({ chunkId: a.row.chunk_id, symbolVersionId: a.row.symbol_version_id,
      sourceRef: a.row.source_ref, sourceRevision: a.row.source_revision, rawSpanSha256: a.span.rawSpanSha256,
      workspaceRevision: a.row.workspace_revision, packetKey: a.row.packet_key,
      chunkSpan: { startByte: a.span.startByte, endByte: a.span.endByte },
      symbolSpan: { startByte: a.symbolSpan.startByte, endByte: a.symbolSpan.endByte, space: a.symbolSpan.space,
        nameStartByte: a.symbolSpan.nameStartByte, nameEndByte: a.symbolSpan.nameEndByte },
      symbolSpanSha256: a.symbolSpan.rawSpanSha256, chunkRecipeRevision: a.span.chunkRecipeRevision, declaration: a.declaration })),
    productionAdmission: false, workspaceAuthority: 'UNPROVEN', writesPerformed: false };
  const data = JSON.stringify(report, null, 2);
  writeFileSync(output, data, { flag: 'wx' });
  console.log(JSON.stringify({ output, candidates: report.candidates, sha256: hash(data), manifestChecksum: report.manifestChecksum }));
} finally { await db.query('ROLLBACK').catch(() => {}); await db.end(); }
