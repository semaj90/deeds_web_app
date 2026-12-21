import neo4j from 'neo4j-driver';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadRepoEnv } from './connection-config.mjs';
const env = loadRepoEnv(process.env);
if (!env.NEO4J_PASSWORD) throw Error('NEO4J_CREDENTIAL_REQUIRED');
const input = JSON.parse(readFileSync('.tmp/review/wave35-frozen-lineage-cohort-v2.json','utf8'));
const refs = [...new Set(input.candidates.map(r=>r.sourceRef))];
const driver = neo4j.driver(env.NEO4J_URI ?? 'bolt://127.0.0.1:7687',neo4j.auth.basic(env.NEO4J_USER ?? 'neo4j',env.NEO4J_PASSWORD),
  {connectionTimeout:5000,disableLosslessIntegers:true});
const session = driver.session({defaultAccessMode:neo4j.session.READ});
try {
  const result = await session.executeRead(tx=>tx.run(`MATCH (n:CodebaseFile)
    WHERE n.source_ref IN $refs OR n.sourceRef IN $refs
    RETURN properties(n) AS props LIMIT 512`, {refs}),{timeout:15000});
  const nodes = result.records.map(r=>r.get('props'));
  const qualified = input.candidates.flatMap(c=>nodes.filter(n=>
    (n.source_ref ?? n.sourceRef)===c.sourceRef &&
    (n.source_revision ?? n.sourceRevision)===c.sourceRevision &&
    (n.workspace_revision ?? n.workspaceRevision)===c.workspaceRevision).map(n=>({candidateId:c.canonicalId,sourceRef:c.sourceRef})));
  const report = {schema:'atlas.wave35.graph-cohort.v1', requested:input.candidates.length,
    nodesFound:nodes.length, exactIdentityMatches:qualified.length, matches:qualified,
    nodePropertyKeys:[...new Set(nodes.flatMap(n=>Object.keys(n)))].sort(),
    sourceRevisionPresent:nodes.filter(n=>n.source_revision || n.sourceRevision).length,
    workspaceRevisionPresent:nodes.filter(n=>n.workspace_revision || n.workspaceRevision).length,
    graphRevisionQualified:false, pprAvailable:false, canonicalAuthority:false, productionAdmission:false,
    checksum:createHash('sha256').update(JSON.stringify(qualified)).digest('hex')};
  writeFileSync('.tmp/review/wave35-graph-cohort-v1.json',JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify({nodesFound:nodes.length,exactIdentityMatches:qualified.length}));
} finally { await session.close(); await driver.close(); }
