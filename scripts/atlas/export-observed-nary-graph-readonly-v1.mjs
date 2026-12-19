import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
const [graphRevision,workspaceRevision,output] = process.argv.slice(2);
if (!graphRevision || !/^sha256:[a-f0-9]{64}$/.test(workspaceRevision ?? '') ||
    !/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('SCOPE_REQUIRED');
const { Client } = createRequire(new URL('../../sveltekit-frontend/package.json',import.meta.url))('pg');
const db = new Client({connectionString:resolveDatabaseUrl(loadRepoEnv(process.env)),options:'-c default_transaction_read_only=on'});
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout='30s'");
  const edges=(await db.query(`SELECT h.hyperedge_id::text id,h.graph_revision "graphRevision",
    h.workspace_revision "workspaceRevision",h.source_revision "sourceRevision",h.lifecycle,h.checksum,
    h.relation_type "relationType",h.evidence_refs "evidenceRefs",
    jsonb_agg(jsonb_build_object('id',m.member_id,'type',m.member_type,'role',m.member_role,'ordinal',m.ordinal)
      ORDER BY m.ordinal) members
    FROM atlas_hyperedges h JOIN atlas_hyperedge_members m USING(hyperedge_id)
    WHERE h.graph_revision=$1 AND h.workspace_revision=$2 AND h.lifecycle='OBSERVED'
      AND h.relation_type='IMPLEMENTS_TASK_EVIDENCE'
    GROUP BY h.hyperedge_id HAVING count(*) BETWEEN 3 AND 64 ORDER BY h.hyperedge_id LIMIT 65`,
    [graphRevision,workspaceRevision])).rows;
  await db.query('ROLLBACK');
  if (!edges.length || edges.length>64) throw Error('BOUNDED_GRAPH_SCOPE_INVALID');
  const body={schema:'atlas.observed-hypergraph-input.v1',graphRevision,workspaceRevision,edges,
    canonicalAuthority:false,writesPerformed:false};
  const bytes=JSON.stringify(body,null,2);
  writeFileSync(output,bytes,{flag:'wx'});
  console.log(JSON.stringify({output,edges:edges.length,sha256:createHash('sha256').update(bytes).digest('hex')}));
} finally { await db.query('ROLLBACK').catch(()=>{}); await db.end(); }
