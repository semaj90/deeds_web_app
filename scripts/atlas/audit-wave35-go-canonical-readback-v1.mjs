// Independently reconcile a bounded authenticated Go response against PG18.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { REPO_ROOT } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
import { assessGoEg2BindingProbeV1 } from './lib/go-eg2-binding-probe-v1.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const receiptBytes = readFileSync('.tmp/review/wave35-go-authenticated-probe-v23.json');
const prior = JSON.parse(receiptBytes);
const registryBytes = readFileSync('.tmp/review/eg2-turbo8-serving-registry-audit-20261221-v1.json');
if (sha(registryBytes) !== prior.sourceReceiptSha256) throw Error('REGISTRY_BINDING');
const registry = JSON.parse(registryBytes).results.find(r => r.collection === 'codebase_chunks_eg2_768_turbo8');
if (!registry?.qualified || registry.workspaceRevision !== prior.workspaceRevision) throw Error('REGISTRY_SCOPE');
const env = loadRepoEnv(), token = env.SERVICE_AUTH_TOKEN?.trim();
if (!token) throw Error('SERVICE_AUTH_TOKEN_UNAVAILABLE');
const scopeBytes = readFileSync('.tmp/review/wave35-go-canonical-readback-v3.json');
const scope = JSON.parse(scopeBytes);
if (scope.workspaceRevision !== prior.workspaceRevision || scope.results.length !== 3 ||
    scope.results.some(r => !r.pgIdentityMatched || r.localSourceBytes !== 'MATCH'))
  throw Error('SOURCE_SCOPE_UNVERIFIED');
const sourceRefs = scope.results.map(r => r.sourceRef);
const sourceRevisionByRef = Object.fromEntries(scope.results.map(r => [r.sourceRef,r.sourceRevision]));
if (new Set(sourceRefs).size !== sourceRefs.length) throw Error('DUPLICATE_SOURCE_SCOPE');
const response = await fetch('http://127.0.0.1:8100/search/codebase', {
  method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer '+token },
  body: JSON.stringify({ query: 'Where is MRL512 projection admission validated?', limit: 3,
    representation_id: 'embeddinggemma2_768', projection_revision: prior.projectionRevision,
    source_refs: sourceRefs, source_revision_by_ref: sourceRevisionByRef,
    atlas_context: { workspace_id: prior.workspaceId, workspace_revision: prior.workspaceRevision } }),
  signal: AbortSignal.timeout(20000)
});
const data = await response.json();
const assessment = assessGoEg2BindingProbeV1(data, { workspaceRevision: prior.workspaceRevision,
  projectionRevision: prior.projectionRevision, registryRevision: registry.registryRevision,
  candidateRepresentationId: 'semantic_768_eg2_trt_rtx_v1' });
if (!response.ok || assessment.failures.length || data.chunks.length !== 3 ||
    data.chunks.some(c => sourceRevisionByRef[c.source_ref] !== c.source_revision) ||
    !/^sha256:[a-f0-9]{64}$/.test(data.verified_query_vector_sha256 ?? '')) throw Error('GO_RESPONSE_UNQUALIFIED');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(env), connectionTimeoutMillis: 5000,
  statement_timeout: 15000, options: '-c default_transaction_read_only=on' });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const state = (await db.query("SELECT current_database() database,current_setting('transaction_read_only') read_only")).rows[0];
  if (state.database !== 'legal_ai_db' || state.read_only !== 'on') throw Error('READ_ONLY_REQUIRED');
  const results = [];
  for (const c of data.chunks) {
    // Go binds the requested workspace through the source binding. The chunk and
    // packet retain their original workspace stamp. Projection revision comes
    // from the registry, independently of the legacy chunk representation.
    const rows = (await db.query(`SELECT c.id::text,c.chunk_id,c.source_ref,c.source_revision,c.workspace_revision,
      c.content_hash,c.representation_revision,c.lineage_binding_checksum,l.packet_key,l.canonical_chunk_id,
      l.membership_status,l.revision_status,l.lineage_producer_revision,b.binding_checksum,
      b.content_digest,b.byte_length,b.producer_revision
      FROM public.codebase_chunk_index c
      JOIN public.atlas_packet_chunk_lineage l ON l.chunk_row_id=c.id AND l.canonical_chunk_id=c.chunk_id
        AND l.source_ref=c.source_ref AND l.source_revision=c.source_revision
        AND l.revision_status='PROVEN' AND l.membership_status IN ('EXACT_SINGLE_MEMBER','EXACT_MULTI_MEMBER')
        AND coalesce(l.lineage_producer_revision,'') <> ''
      JOIN public.atlas_packets p ON p.packet_key=l.packet_key AND p.source_ref=l.source_ref
        AND p.source_revision=l.source_revision AND p.workspace_revision_key=c.workspace_revision
        AND p.lineage_binding_checksum=c.lineage_binding_checksum
      JOIN public.atlas_workspace_source_bindings b ON b.repo_id='deeds-web-app'
        AND b.canonical_source_ref=l.source_ref AND b.source_revision=l.source_revision
        AND b.workspace_revision=$3
      WHERE c.chunk_id=$1 AND l.packet_key=$2`,
      [c.chunk_id,c.packet_key,prior.workspaceRevision])).rows;
    const r = rows[0];
    const bindingChecksum = r && sha(Buffer.from(['deeds-web-app',prior.workspaceRevision,c.source_ref,
      c.source_revision, c.source_revision.slice(7), r.byte_length, r.producer_revision].join(':')));
    let sourceBytes = 'UNAVAILABLE', actualByteLength = null;
    try {
      const bytes = readContainedSourceBytesV1(REPO_ROOT, c.source_ref);
      actualByteLength = bytes.length;
      sourceBytes = 'sha256:'+sha(bytes) === c.source_revision ? 'MATCH' : 'DRIFTED';
    } catch {}
    const matched = rows.length === 1 && r.source_ref === c.source_ref && r.source_revision === c.source_revision &&
      r.content_hash === c.content_hash && c.representation_revision === registry.registryRevision &&
      !!r.lineage_binding_checksum && r.binding_checksum === bindingChecksum &&
      r.content_digest?.replace(/^sha256:/,'') === c.source_revision.slice(7) &&
      Number(r.byte_length) === actualByteLength && sourceBytes === 'MATCH';
    results.push({ chunkId: c.chunk_id, packetKey: c.packet_key, sourceRef: c.source_ref,
      sourceRevision: c.source_revision, pgMatches: rows.length, pgIdentityMatched: matched, localSourceBytes: sourceBytes,
      storedWorkspaceRevision: r?.workspace_revision ?? null,
      checks: r ? { sourceRef: r.source_ref === c.source_ref, sourceRevision: r.source_revision === c.source_revision,
        contentHash: r.content_hash === c.content_hash, registryRepresentation: c.representation_revision === registry.registryRevision,
        lineageChecksumPresent: !!r.lineage_binding_checksum, bindingChecksumVerified: r.binding_checksum === bindingChecksum } : null });
  }
  await db.query('ROLLBACK');
  const report = { schema: 'atlas.wave35.go-canonical-readback.v1', priorSha256: sha(receiptBytes),
    registrySha256: sha(registryBytes), sourceScopeReceiptSha256: sha(scopeBytes),
    workspaceId: prior.workspaceId, workspaceRevision: prior.workspaceRevision,
    projectionRevision: prior.projectionRevision, queryVectorSha256: data.verified_query_vector_sha256,
    results, canonicalAuthority: false, productionAdmission: false, trainingEligible: false, writesPerformed: false };
  writeFileSync(process.argv[2] ?? '.tmp/review/wave35-go-canonical-readback-v4.json', JSON.stringify(report,null,2)+'\n', {flag:'wx'});
  console.log(JSON.stringify({ rows: results.length, pgMatched: results.filter(r=>r.pgIdentityMatched).length,
    localByteMatches: results.filter(r=>r.localSourceBytes==='MATCH').length }));
  if (results.some(r=>!r.pgIdentityMatched)) process.exitCode = 1;
} finally {
  await db.query('ROLLBACK').catch(()=>{});
  await db.end();
}
