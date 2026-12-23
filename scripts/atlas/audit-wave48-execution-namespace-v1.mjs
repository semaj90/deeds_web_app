import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const raw=readFileSync('.tmp/review/wave48-structural-rebuild-proposal-v2.json');
const plan=JSON.parse(raw);
if(plan.results.length!==8) throw Error('SCOPE');
const db=new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv()),connectionTimeoutMillis:5000,statement_timeout:15000});
const results=[];
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const relation=(await db.query(`SELECT c.relkind::text,
    CASE WHEN c.relkind IN ('v','m') THEN pg_get_viewdef(c.oid,true) ELSE NULL END AS definition
    FROM pg_class c WHERE c.oid='public.graphify_execution_file_membership_v2'::regclass`)).rows[0];
  for(const p of plan.results){
    const rows=(await db.query(`SELECT DISTINCT m.execution_id::text,m.repository_id,e.workspace_id::text,
      e.workspace_revision,e.status,e.canonical_authority,w.id::text AS registered_workspace_id,
      a.execution_id::text AS selected_execution_id,a.authority_state,a.selection_receipt,a.import_receipt
      FROM public.graphify_execution_file_membership_v2 m
      LEFT JOIN public.graphify_executions e ON e.execution_id=m.execution_id
      LEFT JOIN public.workspaces w ON w.id=e.workspace_id
      LEFT JOIN public.graphify_execution_authority a ON a.workspace_id=e.workspace_id
        AND a.workspace_revision=e.workspace_revision
      WHERE m.repository_id=$1 AND m.source_ref=$2 AND m.code_source_revision=$3
      AND m.workspace_revision=$4 AND replace(m.content_hash,'sha256:','')=$5
      ORDER BY m.execution_id::text LIMIT 33`,[p.graphRepositoryId,p.sourceRef,p.sourceRevision,p.historicalWorkspace,p.sourceRevision.slice(7)])).rows;
    const unique=[...new Set(rows.map(r=>r.workspace_id).filter(Boolean))];
    const selected=rows.filter(r=>r.execution_id===r.selected_execution_id);
    const complete=rows.length>0 && rows.length<=32 && unique.length===1 && selected.length===1 && rows.every(r=>
      r.workspace_id===r.registered_workspace_id && r.workspace_revision===p.historicalWorkspace) &&
      ['COMPLETED','COMPLETED_REUSED'].includes(selected[0].status) &&
      ((selected[0].authority_state==='SELECTED' && !!selected[0].selection_receipt) ||
       (selected[0].authority_state==='LEGACY_IMPORTED' && !!selected[0].import_receipt));
    results.push({packetKey:p.packetKey,sourceRef:p.sourceRef,executionEvidence:rows,
      namespaceCandidate:complete?`workspace:${unique[0]}`:null,namespaceEvidenceComplete:complete,
      trustedWorkspaceAdmission:false});
  }
  await db.query('ROLLBACK');
  const report={schema:'atlas.wave48.execution-namespace-audit.v2',planSha256:sha(raw),relationKind:relation.relkind,
    viewDefinitionSha256:relation.definition===null?null:sha(relation.definition),
    results,canonicalWrites:false,productionAdmission:false,trainingEligible:false};
  writeFileSync('.tmp/review/wave48-execution-namespace-audit-v2.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({packets:results.length,namespaceEvidenceComplete:results.filter(r=>r.namespaceEvidenceComplete).length,executionRows:results.reduce((n,r)=>n+r.executionEvidence.length,0)}));
} finally { await db.end(); }
