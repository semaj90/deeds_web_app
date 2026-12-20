import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { qualifyGoFtsResponseV1 } from '../../sveltekit-frontend/src/lib/server/retrieval/go-qualified-fts-v1.ts';
import { qualifyNormalizedLineEndingSpanV1, verifyNormalizedLineEndingSpanReadbackV1 } from './lib/chunk-source-span-v1.mjs';
import { buildBm25CorpusReferenceV1, scoreBm25QueryV1 } from './sparse/lib/bm25-corpus-reference-v1.mjs';
import { adaptTreeSitterEvidence } from './lib/treesitter-structural-observation-v1.mjs';
import { qualifiedExactSymbolHitsV1 } from './lib/qualified-exact-symbol-hit-v1.mjs';
import { materializeCandidateOrdinalMap } from '../../sveltekit-frontend/src/lib/server/atlas/features/canonical-candidate-v1.ts';
import { materializeCandidateFeatureSnapshot, candidateFeatureSnapshotOrdinalMapBindingErrorV1 } from '../../sveltekit-frontend/src/lib/server/atlas/features/candidate-feature-snapshot-v1.ts';

const [input, output, requestedQuery = 'PostgreSQL'] = process.argv.slice(2);
if (!input || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('USAGE_INPUT_OUTPUT');
const sha = x => createHash('sha256').update(x).digest('hex');
const raw = readFileSync(input), response = JSON.parse(raw), first = response.results?.[0];
const query = requestedQuery;
if (!first || response.query_checksum !== `sha256:${sha(query)}`) throw Error('QUERY_SCOPE_MISMATCH');
const qualified = qualifyGoFtsResponseV1(response, { workspaceRevision: first.workspace_revision,
  sourceRevisionByRef: { [first.source_ref]: first.source_revision }, scorer: 'PARADEDB_BM25' }, query);
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()), connectionTimeoutMillis: 5000,
  query_timeout: 15000, options: '-c default_transaction_read_only=on' });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const fence = (await db.query("SELECT current_database() AS db, current_setting('transaction_read_only') AS ro")).rows[0];
  if (fence.db !== 'legal_ai_db' || fence.ro !== 'on') throw Error('READ_FENCE_INVALID');
  const rows = (await db.query(`SELECT id::text, chunk_id, source_ref, source_revision, workspace_revision, content, content_hash
    FROM codebase_chunk_index WHERE id=ANY($1::uuid[])`, [qualified.map(r => r.id)])).rows;
  const symbols = (await db.query(`SELECT c.id::text AS chunk_row_id, v.symbol_version_id, v.qualified_name,
      v.byte_start::int, v.byte_end::int, v.source_ref, v.source_revision, v.workspace_revision
    FROM atlas_packet_chunk_lineage l
    JOIN codebase_chunk_index c ON c.id=l.chunk_row_id AND c.chunk_id=l.canonical_chunk_id
      AND c.source_ref=l.source_ref AND c.source_revision=l.source_revision
    JOIN atlas_symbol_versions v ON v.packet_key=l.packet_key AND v.source_ref=c.source_ref
      AND v.source_revision=c.source_revision AND v.workspace_revision=c.workspace_revision
    JOIN atlas_symbol_registry r ON r.stable_symbol_id=v.stable_symbol_id AND r.status='active'
    JOIN atlas_workspace_source_bindings b ON b.repo_id='deeds-web-app' AND b.canonical_source_ref=v.source_ref
      AND b.source_revision=v.source_revision AND b.workspace_revision=v.workspace_revision
      AND lower(regexp_replace(b.content_digest, '^sha256:', '', 'i'))=lower(regexp_replace(v.source_revision, '^sha256:', '', 'i'))
      AND nullif(b.binding_checksum,'') IS NOT NULL
    JOIN atlas_packets p ON p.packet_key=l.packet_key AND p.source_ref=v.source_ref
      AND p.source_revision=v.source_revision AND p.workspace_revision_key=v.workspace_revision
    WHERE c.id=ANY($1::uuid[]) AND l.revision_status='PROVEN' AND v.byte_end>v.byte_start
    LIMIT 257`, [qualified.map(r => r.id)])).rows;
  if (symbols.length > 256) throw Error('SYMBOL_COHORT_OVERFLOW');
  await db.query('ROLLBACK');
  if (rows.length !== qualified.length) throw Error('CANONICAL_COHORT_INCOMPLETE');
  const root = realpathSync(REPO_ROOT);
  const documents = qualified.map((r, ordinal) => {
    const row = rows.find(x => x.id === r.id);
    if (!row || row.chunk_id !== r.canonical_chunk_id || row.source_ref !== r.source_ref || row.source_revision !== r.source_revision ||
        row.workspace_revision !== r.workspace_revision || row.content_hash?.replace(/^sha256:/, '') !== r.content_hash.replace(/^sha256:/, '')) throw Error('ROW_BINDING_MISMATCH');
    const prefix = `fullrepo:${row.source_ref}:`, n = row.chunk_id?.startsWith(prefix) ? row.chunk_id.slice(prefix.length) : '';
    if (!/^(0|[1-9][0-9]*)$/.test(n) || sha(`${row.source_ref}:${n}:${row.content}`) !== row.content_hash.replace(/^sha256:/, '')) throw Error('CHUNK_HASH_INVALID');
    const target = realpathSync(resolve(root, row.source_ref)), rel = relative(root, target);
    if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_OUTSIDE_ROOT');
    const sourceBytes = readFileSync(target);
    const span = qualifyNormalizedLineEndingSpanV1({ sourceBytes, chunkContent: row.content, sourceRef: row.source_ref });
    if (span.status !== 'BYTE_MATCH_NOT_ADMITTED' || span.sourceRevision !== row.source_revision) throw Error('SOURCE_SPAN_INVALID');
    if (!verifyNormalizedLineEndingSpanReadbackV1({ descriptor: span, sourceBytes, chunkBytes: Buffer.from(row.content),
      expectedSourceRef: row.source_ref, expectedSourceRevision: row.source_revision }).verified) throw Error('SOURCE_SPAN_READBACK_INVALID');
    return { candidateId: row.id, canonicalId: row.chunk_id, sourceRef: row.source_ref, sourceRevision: row.source_revision,
      workspaceRevision: row.workspace_revision, ordinal, byteStart: span.startByte, byteEnd: span.endByte,
      text: row.content, sourceBytes, contentSha256: sha(row.content) };
  });
  const corpus = buildBm25CorpusReferenceV1(documents);
  const structural = new Map();
  for (const d of documents) {
    const key = JSON.stringify([d.sourceRef, d.sourceRevision]);
    if (structural.has(key)) continue;
    const language = /\.[cm]?js$/.test(d.sourceRef) ? 'javascript' : /\.[cm]?ts$/.test(d.sourceRef) ? 'typescript' : null;
    if (!language) continue;
    const res = await fetch('http://127.0.0.1:8095/ast/chunk', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ source: d.sourceBytes.toString('utf8'), language, filePath: d.sourceRef,
        sourceRef: d.sourceRef, sourceRevision: d.sourceRevision, workspaceRevision: d.workspaceRevision }), signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw Error(`AST_HTTP_${res.status}`);
    const rawAst = await res.json();
    if (rawAst.source_ref !== d.sourceRef || rawAst.source_revision !== d.sourceRevision || rawAst.workspace_revision !== d.workspaceRevision)
      throw Error('AST_SOURCE_BINDING_INVALID');
    const ast = adaptTreeSitterEvidence({ sourceRef: d.sourceRef, sourceRevision: d.sourceRevision, response: rawAst });
    if (ast.syntaxStatus !== 'CLEAN') throw Error('AST_SYNTAX_NOT_CLEAN');
    for (const node of ast.chunks) {
      if (node.startByte < 0 || node.endByte <= node.startByte || node.endByte > d.sourceBytes.length) throw Error('AST_SPAN_INVALID');
      new TextDecoder('utf-8', { fatal: true }).decode(d.sourceBytes.subarray(node.startByte, node.endByte));
    }
    structural.set(key, ast);
  }
  const structuralFor = d => {
    const ast = structural.get(JSON.stringify([d.sourceRef, d.sourceRevision]));
    if (!ast) return null;
    const overlaps = ast.chunks.filter(n => n.startByte < d.byteEnd && n.endByte > d.byteStart);
    return { observationChecksum: ast.observationChecksum, extractor: ast.extractor,
      overlappingNodes: overlaps.map(n => ({ evidenceKey: n.evidenceKey, kind: n.kind, startByte: n.startByte, endByte: n.endByte })),
      symbolIdentityQualified: false, depthFeatureQualified: false };
  };
  const symbolMatches = d => {
    const lf = Buffer.from(d.sourceBytes.toString('utf8').replaceAll('\r\n', '\n'));
    const mapped = symbols.flatMap(s => {
      if (s.chunk_row_id !== d.candidateId || s.source_revision !== d.sourceRevision ||
          s.byte_start < 0 || s.byte_end > lf.length || s.byte_end <= s.byte_start) return [];
      let text;
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(lf.subarray(s.byte_start, s.byte_end)); } catch { return []; }
      const span = qualifyNormalizedLineEndingSpanV1({ sourceBytes: d.sourceBytes, chunkContent: text, sourceRef: d.sourceRef });
      if (span.status !== 'BYTE_MATCH_NOT_ADMITTED' || span.sourceRevision !== d.sourceRevision ||
          !verifyNormalizedLineEndingSpanReadbackV1({ descriptor: span, sourceBytes: d.sourceBytes, chunkBytes: Buffer.from(text),
            expectedSourceRef: d.sourceRef, expectedSourceRevision: d.sourceRevision }).verified) return [];
      return [{ ...s, byte_start: span.startByte, byte_end: span.endByte }];
    });
    return qualifiedExactSymbolHitsV1(d, mapped, query);
  };
  const scores = new Map(scoreBm25QueryV1(corpus, query).scores.map(r => [r.candidateId, r.score]));
  const snapshotRevision = `sha256:${sha(JSON.stringify(documents.map(d => [d.canonicalId, d.sourceRevision, d.contentSha256])))}`;
  const ordinalMap = materializeCandidateOrdinalMap({ candidateSnapshotRevision: snapshotRevision,
    workspaceRevision: first.workspace_revision, producerRevision: 'qualified-lexical-13d-diagnostic-v1',
    candidates: documents.map((d, i) => ({ canonicalId: d.canonicalId, packetKey: qualified[i].packet_key,
      sourceRef: d.sourceRef, sourceRevision: d.sourceRevision, workspaceRevision: d.workspaceRevision,
      treeNodeId: null, symbolVersionId: null, graphRevision: null, semanticRevision: null,
      degradedIdentity: false, evidenceRefs: qualified[i].evidence_refs ?? [], representationBindings: [] })) });
  const byCanonical = new Map(documents.map(d => [d.canonicalId, d]));
  const ordered = ordinalMap.candidates.map(c => {
    const d = byCanonical.get(c.canonicalId);
    if (!d || c.sourceRevision !== d.sourceRevision || c.workspaceRevision !== d.workspaceRevision) throw Error('ORDINAL_BINDING_INVALID');
    return d;
  });
  const projected = ordered.map(d => ({ canonicalId: d.canonicalId, sourceRevision: d.sourceRevision,
    workspaceRevision: d.workspaceRevision, text: d.text, sourceSpanBytes: d.byteEnd - d.byteStart, bm25CsrScore: scores.get(d.candidateId),
    explicitSymbolHit: symbolMatches(d).length ? 1 : null }));
  const featureRevision = 'qualified-lexical-csr-diagnostic-v1';
  const featureSnapshot = materializeCandidateFeatureSnapshot({ ordinalMap, featureRevision,
    producerRevision: featureRevision, rows: ordinalMap.candidates.map((c, i) => ({
      schema: 'atlas.candidate-feature-row.v1', candidateOrdinal: i, canonicalId: c.canonicalId,
      packetKey: c.packetKey, sourceRef: c.sourceRef, treeNodeId: c.treeNodeId,
      symbolVersionId: c.symbolVersionId, workspaceRevision: c.workspaceRevision, sourceRevision: c.sourceRevision,
      graphRevision: c.graphRevision, semanticRevision: c.semanticRevision, featureRevision,
      representationBindings: c.representationBindings, degradedIdentity: c.degradedIdentity,
      evidenceRefs: c.evidenceRefs, lexicalRelevance: projected[i].bm25CsrScore, laneMask: ['lexical']
    })) });
  const bindingError = candidateFeatureSnapshotOrdinalMapBindingErrorV1({ snapshot: featureSnapshot, ordinalMap });
  if (bindingError) throw Error(`FEATURE_SNAPSHOT_BINDING_INVALID:${bindingError}`);
  const python = spawnSync(resolve(REPO_ROOT, '.venv/Scripts/python.exe'), ['-m', 'atlas_compute.qualified_rank_feature_projection_v1'], {
    input: JSON.stringify({ rows: projected, query }), encoding: 'utf8', timeout: 60000,
    env: { ...process.env, PYTHONPATH: 'python', PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8',
      OMP_NUM_THREADS: '2', OPENBLAS_NUM_THREADS: '2', MKL_NUM_THREADS: '2', CUDA_VISIBLE_DEVICES: '' } });
  if (python.error || python.status !== 0) throw Error(`PYTHON_PROJECTION_FAILED:${python.error?.code ?? python.status}:${python.stderr?.slice(-800) ?? ''}`);
  const result = JSON.parse(python.stdout);
  const report = { schema: 'atlas.qualified-lexical-13d-diagnostic.v1', inputSha256: sha(raw), querySha256: sha(query),
    candidateSnapshotRevision: snapshotRevision, ordinalMapChecksum: ordinalMap.ordinalMapChecksum,
    candidateFeatureSnapshotChecksum: featureSnapshot.snapshotChecksum, candidateFeatureRevision: featureRevision,
    structuralCoverage: { parsedSources: structural.size, registryJoinedRows: symbols.length,
      exactSymbolHitRows: ordered.filter(d => symbolMatches(d).length > 0).length },
    featureSchemaRevision: 'atlas-rank-features-v1', featureNamesSha256: sha(JSON.stringify(result.featureNames)),
    corpusReceiptSha256: corpus.receiptSha256, weightingRevision: corpus.weightingRevision,
    normalization: 'CSR_BM25_DIVIDED_BY_COHORT_MAX', rows: ordered.map((d, i) => ({ candidateOrdinal: i, candidateId: d.candidateId,
      canonicalId: d.canonicalId, sourceRef: d.sourceRef, sourceRevision: d.sourceRevision, workspaceRevision: d.workspaceRevision,
      byteStart: d.byteStart, byteEnd: d.byteEnd, contentSha256: d.contentSha256, structuralObservation: structuralFor(d),
      exactSymbolMatches: symbolMatches(d).map(s => ({ symbolVersionId: s.symbol_version_id, qualifiedName: s.qualified_name,
        startByte: s.byte_start, endByte: s.byte_end })),
      values: result.values[i], availability: result.availability[i] })),
    featureNames: result.featureNames, featureCoverage: Object.fromEntries(result.featureNames.map((name, j) =>
      [name, result.availability.filter(row => row[j]).length])), canonicalAuthority: false, productionAdmission: false, writesPerformed: false,
    limitations: ['Workspace authority is not established.', 'Only CSR BM25, byte n-grams and byte length are measured. No learned ranking was executed.'] };
  writeFileSync(output, JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ output, sha256: sha(readFileSync(output)), rows: report.rows.length,
    availablePerRow: report.rows.map(r => r.availability.filter(Boolean).length) }));
} catch (error) { await db.query('ROLLBACK').catch(() => {}); throw error; }
finally { await db.end(); }
