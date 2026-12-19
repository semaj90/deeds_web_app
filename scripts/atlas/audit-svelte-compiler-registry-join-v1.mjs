import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
import { qualifyNormalizedLineEndingSpanV1 } from './lib/chunk-source-span-v1.mjs';
import { joinSvelteCompilerRegistryV1 } from './lib/svelte-compiler-registry-join-v1.mjs';
import { proposeSvelteCompilerChunkBindingsV1 } from './lib/svelte-compiler-chunk-proposal-v1.mjs';
import { proposeSvelteExternalChunkLinksV1 } from './lib/svelte-external-chunk-proposal-v1.mjs';
import { qualifyCompilerExternalSourceChunkV1 } from './lib/compiler-external-source-chunk-v1.mjs';

const [input, output, recoveryPath] = process.argv.slice(2);
if (!input || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('SCRATCH_OUTPUT_REQUIRED');
const sha = b => createHash('sha256').update(b).digest('hex');
const inputBytes = fs.readFileSync(input), cohort = JSON.parse(inputBytes);
if (cohort.schema !== 'atlas.svelte-virtual-symbol-cohort-observation.v1' || cohort.writesPerformed !== false ||
    cohort.rows.length > 64 || new Set(cohort.rows.map(r => r.sourceRef)).size !== cohort.rows.length) throw Error('INVALID_COHORT');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()), options: '-c default_transaction_read_only=on -c statement_timeout=15000' });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const { rows } = await db.query(`SELECT s.symbol_version_id,s.packet_key,s.source_ref,s.source_revision,s.workspace_revision,
    s.qualified_name,s.byte_start::text,s.byte_end::text,c.chunk_id::text,c.content,c.content_hash
    FROM atlas_symbol_versions s JOIN atlas_symbol_registry r ON r.stable_symbol_id=s.stable_symbol_id AND r.status='active'
    JOIN atlas_packet_chunk_lineage l ON l.packet_key=s.packet_key AND l.source_ref=s.source_ref AND l.source_revision=s.source_revision AND l.revision_status='PROVEN'
    JOIN codebase_chunk_index c ON c.id=l.chunk_row_id AND c.chunk_id::text=l.canonical_chunk_id AND c.chunk_id::text=s.upstream_chunk_id
      AND c.source_ref=s.source_ref AND c.source_revision=s.source_revision AND c.workspace_revision=s.workspace_revision
    WHERE s.workspace_revision=$1 AND s.source_ref=ANY($2::text[]) ORDER BY s.source_ref,s.symbol_version_id LIMIT 20001`,
    [cohort.workspaceRevision, cohort.rows.map(r => r.sourceRef)]);
  if (rows.length > 20000) throw Error('REGISTRY_COHORT_OVERFLOW');
  const recoveryBytes = recoveryPath ? fs.readFileSync(recoveryPath) : null;
  const recovery = recoveryBytes ? JSON.parse(recoveryBytes) : null;
  if (recovery && (recovery.schema !== 'atlas.svelte-chunk-recovery-plan.v1' || recovery.workspaceRevision !== cohort.workspaceRevision ||
      recovery.ordinalMapSha256 !== cohort.ordinalMapSha256 || recovery.writesPerformed !== false)) throw Error('RECOVERY_SCOPE_MISMATCH');
  const selected = recovery ? recovery.results.filter(r => r.disposition === 'BIND') : [];
  if (selected.length > 1000 || new Set(selected.map(r => r.id)).size !== selected.length) throw Error('RECOVERY_IDENTITY_INVALID');
  const chunks = recovery ? await db.query(`SELECT id::text,chunk_id,source_ref,source_revision,workspace_revision,content,content_hash
    FROM codebase_chunk_index WHERE id=ANY($1::uuid[]) ORDER BY source_ref,id`, [selected.map(r => r.id)]) :
    await db.query(`SELECT id::text,source_ref,source_revision,workspace_revision,content,content_hash
    FROM codebase_chunk_index WHERE source_ref=ANY($1::text[]) AND workspace_revision=$2 ORDER BY source_ref,id LIMIT 5001`,
    [cohort.rows.map(r => r.sourceRef), cohort.workspaceRevision]);
  if (chunks.rows.length > 5000) throw Error('CHUNK_COHORT_OVERFLOW');
  const externalRefs = new Set();
  for (const row of cohort.rows) for (const o of row.observations ?? []) for (const d of o.externalDeclarations ?? []) {
    const rel = path.relative(REPO_ROOT, d.filePath).replaceAll('\\', '/');
    if (rel && !rel.startsWith('../') && !path.isAbsolute(rel) && !rel.split('/').includes('.svelte-kit')) externalRefs.add(rel);
  }
  if (externalRefs.size > 128) throw Error('EXTERNAL_COHORT_OVERFLOW');
  const externalChunks = await db.query(`SELECT id::text,chunk_id,source_ref,source_revision,workspace_revision,content,content_hash
    FROM codebase_chunk_index WHERE source_ref=ANY($1::text[]) ORDER BY source_ref,id LIMIT 5001`, [[...externalRefs]]);
  if (externalChunks.rows.length > 5000) throw Error('EXTERNAL_CHUNK_COHORT_OVERFLOW');
  await db.query('ROLLBACK');
  const bySource = new Map(cohort.rows.map(r => [r.sourceRef, r]));
  const groups = new Map();
  for (const r of rows) {
    const key = JSON.stringify([r.source_ref, r.chunk_id]);
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const results = [];
  for (const group of groups.values()) {
    const r = group[0], observation = bySource.get(r.source_ref);
    if (!observation || observation.outcome !== 'ANALYZED' || observation.sourceRevision !== r.source_revision) continue;
    const bytes = readContainedSourceBytesV1(REPO_ROOT, r.source_ref);
    if ('sha256:' + sha(bytes) !== r.source_revision || sha(r.content) !== r.content_hash) continue;
    const span = qualifyNormalizedLineEndingSpanV1({ sourceBytes: bytes, chunkContent: r.content, sourceRef: r.source_ref });
    if (span.status !== 'BYTE_MATCH_NOT_ADMITTED') continue;
    const symbols = group.map(s => ({ ...s, chunk_row_id: s.chunk_id, byte_start: Number(s.byte_start), byte_end: Number(s.byte_end) }));
    const joined = joinSvelteCompilerRegistryV1({ document: { candidateId: r.chunk_id, sourceRef: r.source_ref,
      sourceRevision: r.source_revision, workspaceRevision: r.workspace_revision, sourceBytes: bytes,
      byteStart: span.startByte, byteEnd: span.endByte }, observation, symbols });
    results.push({ sourceRef: r.source_ref, chunkId: r.chunk_id, joined: joined.joined });
  }
  const report = { schema: 'atlas.svelte-compiler-registry-join.v1', inputSha256: sha(inputBytes),
    workspaceRevision: cohort.workspaceRevision, registryRows: rows.length, evaluatedChunks: results.length,
    joinedDeclarations: results.reduce((n,r) => n+r.joined.length,0),
    joinedReferences: results.reduce((n,r) => n+r.joined.reduce((m,s) => m+s.references.length,0),0),
    results, canonicalAuthority: false, writesPerformed: false };
  const chunkGroups = new Map();
  for (const c of chunks.rows) chunkGroups.set(c.source_ref, [...(chunkGroups.get(c.source_ref) ?? []), c]);
  const proposals = [];
  const verifiedSources = [];
  const sourceByPath = new Map();
  const recoveryById = new Map(selected.map(r => [r.id, r]));
  for (const [ref, group] of chunkGroups) {
    const observation = bySource.get(ref);
    if (!observation || observation.outcome !== 'ANALYZED') continue;
    const bytes = readContainedSourceBytesV1(REPO_ROOT, ref);
    if ('sha256:' + sha(bytes) !== observation.sourceRevision) continue;
    const validHash = c => {
      const raw = sha(c.content), prefix = `fullrepo:${ref}:`;
      const ordinal = typeof c.chunk_id === 'string' && c.chunk_id.startsWith(prefix) ? c.chunk_id.slice(prefix.length) : '';
      return raw === c.content_hash || (/^\d+$/.test(ordinal) && sha(`${ref}:${ordinal}:${c.content}`) === c.content_hash);
    };
    const candidates = group.filter(c => c.source_revision === observation.sourceRevision && validHash(c) &&
      (!recovery || (recoveryById.get(c.id)?.sourceRef === ref && recoveryById.get(c.id)?.sourceRevision === c.source_revision &&
        recoveryById.get(c.id)?.storedWorkspace === c.workspace_revision && recoveryById.get(c.id)?.targetWorkspace === cohort.workspaceRevision)))
      .map(c => ({ chunkId: c.id, content: c.content, descriptor: qualifyNormalizedLineEndingSpanV1({ sourceBytes: bytes, chunkContent: c.content, sourceRef: ref }) }))
      .filter(c => c.descriptor.status === 'BYTE_MATCH_NOT_ADMITTED');
    const p = proposeSvelteCompilerChunkBindingsV1({ sourceBytes: bytes, sourceRef: ref, sourceRevision: observation.sourceRevision,
      workspaceRevision: cohort.workspaceRevision, chunks: candidates, observation });
    proposals.push({ sourceRef: ref, results: p.results });
    const source = { sourceRef: ref, sourceBytes: bytes, observation, proposals: p.results };
    verifiedSources.push(source);
    sourceByPath.set(path.resolve(REPO_ROOT, ref).replaceAll('\\', '/'), source);
  }
  const external = proposeSvelteExternalChunkLinksV1({ sourceByPath, sources: verifiedSources });
  report.externalChunkProposals = external.results;
  const externalByRef = new Map();
  for (const c of externalChunks.rows) externalByRef.set(c.source_ref, [...(externalByRef.get(c.source_ref) ?? []), c]);
  const externalSourceProposals = [];
  for (const row of verifiedSources) for (const o of row.observation.observations ?? []) if (!o.declarationName) for (const d of o.externalDeclarations ?? []) {
    const sourceMatches = row.proposals.filter(p => p.startByte === o.startByte && p.endByte === o.endByte &&
      p.name === o.name && p.status === 'SOURCE_CHUNK_PROPOSAL');
    const ref = path.relative(REPO_ROOT, d.filePath).replaceAll('\\', '/');
    const group = externalByRef.get(ref) ?? [];
    let result = { status: sourceMatches.length !== 1 ? 'REFERENCE_CHUNK_UNVERIFIED' : 'TARGET_SOURCE_UNVERIFIED', symbolVersionId: null };
    if (sourceMatches.length === 1 && externalRefs.has(ref)) {
      const bytes = readContainedSourceBytesV1(REPO_ROOT, ref);
      result = qualifyCompilerExternalSourceChunkV1({ sourceBytes: bytes, sourceRef: ref, declaration: d, chunks: group });
    }
    externalSourceProposals.push({ sourceRef: row.sourceRef, startByte: o.startByte,
      endByte: o.endByte, sourceRevision: row.observation.sourceRevision, workspaceRevision: cohort.workspaceRevision,
      sourceChunkId: sourceMatches.length === 1 ? sourceMatches[0].chunkId : null, targetSourceRef: ref,
      targetSourceRevision: d.sourceSha256, targetDeclarationSpan: { startByte: d.startByte, endByte: d.endByte, kind: d.kind }, ...result });
  }
  report.externalSourceProposals = externalSourceProposals;
  report.chunkProposals = { files: proposals.length, observations: proposals.reduce((n,p) => n+p.results.length,0),
    recoverySha256: recoveryBytes ? sha(recoveryBytes) : null, scope: recovery ? 'HISTORICAL_BIND_PROPOSALS_ONLY' : 'CURRENT_WORKSPACE',
    uniquelyBound: proposals.reduce((n,p) => n+p.results.filter(x => x.status === 'SOURCE_CHUNK_PROPOSAL').length,0),
    results: proposals };
  const data = JSON.stringify(report, null, 2);
  fs.writeFileSync(output, data, { flag: 'wx' });
  console.log(JSON.stringify({ output, sha256: sha(data), registryRows: report.registryRows, evaluatedChunks: report.evaluatedChunks,
    joinedDeclarations: report.joinedDeclarations, joinedReferences: report.joinedReferences }));
} finally { await db.query('ROLLBACK').catch(() => {}); await db.end(); }
