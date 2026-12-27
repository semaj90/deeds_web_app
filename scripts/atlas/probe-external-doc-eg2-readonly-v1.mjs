import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const output = process.argv[2];
if (!/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('NEW_SCRATCH_OUTPUT_REQUIRED');
const query = process.argv.find(arg => arg.startsWith('--query='))?.slice(8).trim() || null;
if (query && query.length > 256) throw Error('QUERY_TOO_LONG');
const sha = value => createHash('sha256').update(value).digest('hex');
const { Client } = createRequire(new URL('../../sveltekit-frontend/package.json', import.meta.url))('pg');
const db = new Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  options: '-c default_transaction_read_only=on', connectionTimeoutMillis: 5000, query_timeout: 15000 });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const state = (await db.query("select current_database() database, current_setting('transaction_read_only') read_only")).rows[0];
  if (state.database !== 'legal_ai_db' || state.read_only !== 'on') throw Error('READ_ONLY_PROFILE_REQUIRED');
  const rows = (await db.query(`select c.chunk_id,c.text,c.chunk_checksum,c.evidence_revision,
    p.id::text page_id,p.content_hash page_checksum,p.evidence_revision page_revision
    from public.atlas_external_doc_chunks c join public.atlas_external_doc_pages p on p.id=c.page_id
    where c.content_embedding is not null and c.evidence_revision is not null
      and p.evidence_revision is not null and p.content_hash is not null
      and length(c.text) between 20 and 400
      and ($1::text is null or c.search_vector @@ plainto_tsquery('english',$1))
    order by case when $1::text is null then 0 else ts_rank(c.search_vector,plainto_tsquery('english',$1)) end desc,
      c.chunk_id limit 2`, [query])).rows;
  if (rows.length !== 2 || rows.some(r => sha(r.text) !== r.chunk_checksum?.replace(/^sha256:/, '')
    || !r.evidence_revision || !r.page_revision || !r.page_checksum)) throw Error('SOURCE_COHORT_INVALID');
  const health = await (await fetch('http://127.0.0.1:8094/health', {signal:AbortSignal.timeout(5000)})).json();
  const artifact = health.artifact_manifest_sha256, tokenizer = health.artifacts?.tokenizer_sha256;
  if (health.status !== 'ok' || !/^[a-f0-9]{64}$/.test(artifact ?? '') ||
    !/^[a-f0-9]{64}$/.test(tokenizer ?? '') || !health.model_id) throw Error('WORKER_UNQUALIFIED');
  const code = `import json,sys,hashlib
from types import SimpleNamespace
from atlas_okf_docs_pipeline import _embed_manifest_texts_v1
p=json.load(sys.stdin)
m=SimpleNamespace(embedding_backend="EG2_ONNX",embedding_document_prompt="Document",embedding_query_prompt="Retrieval-query",embedding_url="http://127.0.0.1:8094",embedding_model=p["model"],embedding_batch_size=2)
v,r=_embed_manifest_texts_v1(m,p["texts"],purpose="document")
assert r["artifact_manifest_sha256"]==p["artifact"] and r["tokenizer_sha256"]==p["tokenizer"]
assert len(r["input_sha256"])==len(v)==len(p["texts"])
result={"profile":r["profile"],"providers":r["execution_providers"],"artifact":r["artifact_manifest_sha256"],"tokenizer":r["tokenizer_sha256"],"inputHashes":r["input_sha256"],"vectorHashes":[hashlib.sha256(x.astype("<f4",copy=False).tobytes()).hexdigest() for x in v]}
if p.get("query"):
 import numpy as np
 q,qr=_embed_manifest_texts_v1(m,[p["query"]],purpose="query")
 assert qr["artifact_manifest_sha256"]==p["artifact"] and qr["tokenizer_sha256"]==p["tokenizer"]
 assert qr["worker_instance_id"]==r["worker_instance_id"]
 scores=(v @ q[0]).astype(np.float32)
 assert np.isfinite(scores).all()
 result["query"]={"inputSha256":qr["input_sha256"][0],"vectorSha256":hashlib.sha256(q[0].astype("<f4",copy=False).tobytes()).hexdigest(),"scores":[float(x) for x in scores]}
print(json.dumps(result))
`;
  const child = spawnSync('.venv/Scripts/python.exe', ['-c', code], { encoding:'utf8', timeout:120000,
    input:JSON.stringify({texts:rows.map(r=>r.text),model:health.model_id,artifact,tokenizer,query}),
    env:{...process.env,PYTHONUTF8:'1',PYTHONPATH:'python'} });
  if (child.status !== 0) throw Error('EG2_PROBE_FAILED');
  const result = JSON.parse(child.stdout);
  const report = {schema:'atlas.external-doc-eg2-readonly-probe.v1', observedAt:new Date().toISOString(),
    database:state.database, model:health.model_id, profile:result.profile, providers:result.providers,
    artifact:result.artifact, tokenizer:result.tokenizer, dimensions:768,
    rows:rows.map((r,i)=>({chunkId:r.chunk_id,pageId:r.page_id,chunkChecksum:r.chunk_checksum,
      evidenceRevision:r.evidence_revision,pageChecksum:r.page_checksum,pageRevision:r.page_revision,
      inputSha256:result.inputHashes[i],vectorF32leSha256:result.vectorHashes[i],
      queryDocumentCosine:result.query?.scores[i] ?? null})),
    query:result.query ? {textSha256:sha(query),inputSha256:result.query.inputSha256,
      vectorF32leSha256:result.query.vectorSha256,recipe:'Retrieval-query',documentRecipe:'Document'} : null,
    writesPerformed:false,productionAdmission:false,canonicalVectorParity:'NOT_ESTABLISHED'};
  await db.query('ROLLBACK');
  const bytes = JSON.stringify(report,null,2);
  writeFileSync(output,bytes,{flag:'wx'});
  console.log(JSON.stringify({output,rows:rows.length,sha256:sha(bytes),writesPerformed:false}));
} finally { await db.query('ROLLBACK').catch(()=>{}); await db.end(); }
