import pg from 'pg';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { resolveCurrentWorkspaceFrameV1, computeWorkspaceFrameAuthorityV1 } from './lib/current-workspace-frame-selector-v1.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
const hash = b => createHash('sha256').update(b).digest('hex');
const raw = readFileSync('.tmp/review/wave48-task-function-integrity-v4.json');
const audit = JSON.parse(raw);
const rows = audit.results.filter(r => r.classification === 'SOURCE_BOUND_PROPOSAL')
  .map(r => ({taskKey:r.taskKey, sourceRef:r.sourceRef, sourceRevision:r.sourceRevision,
    start:r.declaration.byteStart, end:r.declaration.byteEnd,
    hash:r.declaration.declarationSha256 ?? r.declaration.sha256, name:r.symbolName}));
const db = new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv(process.env)),
  connectionTimeoutMillis:5000, statement_timeout:15000});
const results = [];
const frame = resolveCurrentWorkspaceFrameV1({root:REPO_ROOT,argv:[],env:{}});
const authority = computeWorkspaceFrameAuthorityV1(frame,{currentAtEvaluation:null});
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  for (let i=0; i<rows.length; i+=100) {
    const batch = rows.slice(i,i+100);
    const matches = (await db.query(`SELECT x.n::int n, v.symbol_version_id, v.stable_symbol_id,
      v.workspace_revision, v.qualified_name, r.status, r.symbol_kind, r.canonical_name
      FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY x(j,n)
      JOIN public.atlas_symbol_versions v ON v.source_ref=x.j->>'sourceRef'
       AND v.source_revision=x.j->>'sourceRevision' AND v.byte_start=(x.j->>'start')::bigint
       AND v.byte_end=(x.j->>'end')::bigint
       AND v.declaration_hash IN (x.j->>'hash','sha256:'||(x.j->>'hash'))
      JOIN public.atlas_symbol_registry r ON r.stable_symbol_id=v.stable_symbol_id
      ORDER BY x.n,v.symbol_version_id`, [JSON.stringify(batch)])).rows;
    const grouped = Map.groupBy(matches, m => m.n);
    batch.forEach((r,j) => {
      const hits = grouped.get(j+1) ?? [];
      const active = hits.filter(h => h.status === 'active' &&
        (h.canonical_name === r.name || h.qualified_name === r.name) &&
        ['function','method'].includes(h.symbol_kind));
      results.push({...r, state:active.length === 1 ? 'EXACT_HISTORICAL_BINDING' :
        active.length > 1 ? 'AMBIGUOUS' : hits.length ? 'REGISTRY_NAME_KIND_OR_STATUS_MISMATCH' : 'NO_EXACT_BINDING',
        matches:active.length === 1 ? active : [], reviewed:false, workspaceAdmitted:false});
    });
  }
  const refs = [...new Map(results.filter(r => r.state === 'EXACT_HISTORICAL_BINDING')
    .map(r => [r.sourceRef,{sourceRef:r.sourceRef,sourceRevision:r.sourceRevision}])).values()];
  const verified = new Map();
  for (let i=0; i<refs.length; i+=100) {
    const batch = refs.slice(i,i+100);
    const bindings = (await db.query(`SELECT b.* FROM jsonb_array_elements($1::jsonb) x(j)
      JOIN public.atlas_workspace_source_bindings b ON b.repo_id='deeds-web-app'
        AND b.workspace_revision=$2 AND b.canonical_source_ref=x.j->>'sourceRef'
        AND b.source_revision=x.j->>'sourceRevision'`, [JSON.stringify(batch),frame.selectedWorkspaceRevision])).rows;
    for (const ref of batch) {
      const hits = bindings.filter(b => b.canonical_source_ref === ref.sourceRef && b.source_revision === ref.sourceRevision);
      const b = hits[0], bytes = readContainedSourceBytesV1(REPO_ROOT,ref.sourceRef);
      const digest = hash(bytes);
      const checksum = b && hash(['deeds-web-app',frame.selectedWorkspaceRevision,ref.sourceRef,
        ref.sourceRevision,digest,bytes.length,b.producer_revision].join(':'));
      if (hits.length === 1 && ref.sourceRevision === 'sha256:' + digest &&
          b.content_digest?.replace(/^sha256:/,'') === digest && Number(b.byte_length) === bytes.length &&
          b.producer_revision && b.binding_checksum === checksum) verified.set(ref.sourceRef,checksum);
    }
  }
  for (const r of results) r.selectedFrameSourceBindingChecksum = verified.get(r.sourceRef) ?? null;
  await db.query('ROLLBACK');
} finally { await db.end(); }
const counts = results.reduce((m,r) => (m[r.state]=(m[r.state]??0)+1,m),{});
const report = {schema:'atlas.wave48.task-symbol-registry.v1', inputSha256:hash(raw), counts, results,
  selectedWorkspace:frame.selectedWorkspaceRevision, frameStatus:frame.status, authorityStatus:authority.canonicalAuthority,
  canonicalAuthority:false, productionAdmission:false, trainingEligible:false, writesPerformed:false};
writeFileSync('.tmp/review/wave48-task-symbol-registry-v3.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({rows:results.length,counts}));
