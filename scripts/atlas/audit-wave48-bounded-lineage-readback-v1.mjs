import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
const root = realpathSync('.');
const raw = readFileSync('.tmp/review/wave35-topology-frozen-v2-qualified/manifest.json');
const manifest = JSON.parse(raw);
const db = new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv()),connectionTimeoutMillis:5000,
  statement_timeout:10000,options:'-c default_transaction_read_only=on'});
const results = [];
try {
  await db.connect();
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const state = (await db.query("SELECT current_database() db,current_setting('transaction_read_only') ro")).rows[0];
  if (state.db !== 'legal_ai_db' || state.ro !== 'on') throw Error('READ_ONLY_REQUIRED');
  // Point lookups avoid the unbounded packet-wide join used by the historical planner.
  for (const r of manifest.rows.slice(0, 16)) {
    const found = (await db.query(`SELECT c.id::text,c.chunk_id,c.source_ref,c.source_revision,
      c.workspace_revision,c.content,c.content_hash,c.representation_revision,c.lineage_binding_checksum,
      l.packet_key,l.membership_status,l.revision_status,l.lineage_producer_revision
      FROM public.codebase_chunk_index c LEFT JOIN public.atlas_packet_chunk_lineage l
      ON l.chunk_row_id=c.id AND l.canonical_chunk_id=c.chunk_id
        AND l.source_ref=c.source_ref AND l.source_revision=c.source_revision
      WHERE c.chunk_id=$1 LIMIT 3`,[r.canonicalId])).rows;
    let sourceMatch = false, spanMatch = false;
    try {
      const file = realpathSync(path.resolve(root,r.sourceRef));
      if (!file.startsWith(root + path.sep)) throw Error('SCOPE');
      const bytes = readFileSync(file);
      sourceMatch = 'sha256:' + sha(bytes) === r.sourceRevision;
      if (found.length === 1 && typeof found[0].content === 'string' && found[0].content.length) {
        const content = Buffer.from(found[0].content);
        spanMatch = bytes.indexOf(content) >= 0 && bytes.indexOf(content) === bytes.lastIndexOf(content);
      }
    } catch {}
    results.push({candidateId:r.candidateId,canonicalId:r.canonicalId,sourceRef:r.sourceRef,
      expectedSourceRevision:r.sourceRevision,storedWorkspaceRevision:r.workspaceRevision,
      matches:found.length,sourceMatch,uniqueExactContentSpan:spanMatch,
      existingLineage:found.map(x=>({packetKey:x.packet_key,revisionStatus:x.revision_status,
        membershipStatus:x.membership_status})),executionEligible:false});
  }
  await db.query('ROLLBACK');
} finally { await db.end(); }
const report = {schema:'atlas.wave48.bounded-lineage-readback.v1',manifestSha256:sha(raw),results,
  trustedWorkspaceRevision:null,blocker:'NO_OPERATOR_PIN',writesPerformed:false,canonicalAuthority:false,
  productionAdmission:false,trainingEligible:false};
writeFileSync('.tmp/review/wave48-bounded-lineage-readback-v1.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({sample:results.length,matched:results.filter(r=>r.sourceMatch && r.uniqueExactContentSpan).length}));
