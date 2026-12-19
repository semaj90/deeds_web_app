import pg from 'pg';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { bindExternalDocEg2CanaryV1 } from './lib/external-doc-eg2-canary-binding-v1.mjs';
import { searchDocCorpus } from '../../sveltekit-frontend/src/lib/server/atlas/docs/doc-intelligence-read-model.js';
import { readVerifiedCanonicalDocChunksV1 } from '../../sveltekit-frontend/src/lib/server/atlas/docs/external-doc-citation-readback-v1.js';

const [receiptPath, expectedSha, output, ...options] = process.argv.slice(2);
if (!receiptPath || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw new Error('SCRATCH_INPUT_OUTPUT_REQUIRED');
if (options.length > 1 || options.some(option => !option.startsWith('--query='))) throw new Error('INVALID_AUDIT_OPTIONS');
const sha = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
const receiptBytes = readFileSync(receiptPath);
if (sha(receiptBytes) !== expectedSha) throw new Error('EG2_CANARY_RECEIPT_CHECKSUM_MISMATCH');
const receipt = JSON.parse(receiptBytes.toString('utf8'));
const health = await (await fetch('http://127.0.0.1:8094/health', {signal: AbortSignal.timeout(5000)})).json();
const promptBytes = readFileSync('models/embeddinggemma2/onnx-q8/config_sentence_transformers.json');
const promptArtifact = health.artifacts?.files?.find((file: any) => file.path === 'config_sentence_transformers.json');
if (health.status !== 'ok' || health.artifact_manifest_sha256 !== receipt.artifact ||
    health.artifacts?.tokenizer_sha256 !== receipt.tokenizer || health.model_id !== receipt.model ||
    !promptArtifact || sha(promptBytes) !== promptArtifact.sha256) throw new Error('EG2_PROMPT_ARTIFACT_MISMATCH');
const prompts = JSON.parse(promptBytes.toString('utf8')).prompts;
const frozen = JSON.parse(readFileSync('.tmp/review/external-doc-ordinal-universe-v1.json', 'utf8'));
const { checksum, ...body } = frozen;
if (checksum !== 'sha256:' + sha(JSON.stringify(body))) throw new Error('FROZEN_DOCUMENT_CHECKSUM_INVALID');
const ordinalMap = frozen.entries.map(({ordinal,chunkId,pageId,chunkEvidenceRevision,pageEvidenceRevision,chunkDigest,startByte,endByte}: any) =>
  ({ordinal,chunkId,pageId,chunkEvidenceRevision,pageEvidenceRevision,chunkDigest,startByte,endByte}));
if (frozen.ordinalMapSha256 !== 'sha256:' + sha(JSON.stringify(ordinalMap)) ||
    ordinalMap.some((entry: any, index: number) => entry.ordinal !== index)) throw new Error('FROZEN_ORDINAL_MAP_INVALID');
const frozenById = new Map<string, any>(frozen.entries.map((e: any) => [e.chunkId, e]));
if (frozenById.size !== frozen.entries.length) throw new Error('DUPLICATE_FROZEN_CHUNK');
const query = options[0]?.slice('--query='.length).trim() ?? 'pgvector HNSW';
if (query.length < 2 || query.length > 256 || sha(query) !== receipt.query?.textSha256) {
  throw new Error('EG2_CANARY_QUERY_IDENTITY_MISMATCH');
}
const db = new pg.Client({connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  options: '-c default_transaction_read_only=on -c statement_timeout=15000', connectionTimeoutMillis: 5000});
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity = (await db.query("SELECT current_database() database, current_setting('transaction_read_only') read_only")).rows[0];
  if (identity.database !== 'legal_ai_db' || identity.read_only !== 'on') throw new Error('READ_ONLY_PROFILE_REQUIRED');
  const search = await searchDocCorpus({pool: db as never, root: process.cwd(), q: query, limit: 5, canonicalOfficialOnly: true});
  const readback = await readVerifiedCanonicalDocChunksV1({pool: db as never, hits: search.hits});
  const bindings = bindExternalDocEg2CanaryV1({receiptBytes, receiptSha256: expectedSha, query,
    citations: readback.citations, frozenById, prompts});
  const report = {schema:'atlas.external-doc-eg2-query-binding-audit.v1', identity, receiptSha256:expectedSha,
    citationStatus:readback.status, bindings, qualifiedCanaryRows:bindings.filter(r => r.cosine !== null).length,
    productionAdmission:false, canonicalEg2VectorsPresent:false, writesPerformed:false,
    limitations:['Fresh CPU inference canary only; scores are not over the historical EG1 projection.',
      'No production representation registry or retrieval admission is granted.']};
  await db.query('ROLLBACK');
  const bytes = JSON.stringify(report,null,2);
  writeFileSync(output, bytes, {flag:'wx'});
  console.log(JSON.stringify({output, sha256:sha(bytes), rows:bindings.length,
    qualifiedCanaryRows:report.qualifiedCanaryRows, citationStatus:readback.status}));
} finally { await db.query('ROLLBACK').catch(()=>{}); await db.end(); }
