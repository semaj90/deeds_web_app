import pg from 'pg';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { loadTaskTriageCorpusV1 } from './lib/openspec-task-triage-shards-v1.mjs';
import { readbackCurrentTaskCardsV1 } from './lib/readback-current-task-cards-v1.mjs';
import { taskBlock } from './lib/wfu-metadata.mjs';
import { buildContextManifestV2, verifyContextManifestV2Selection } from '../../sveltekit-frontend/src/lib/server/atlas/graph/context-manifest-v2.js';
import { countLlama8090TokensV1 } from '../../sveltekit-frontend/src/lib/server/atlas/context/task-evidence-brief-v1.js';
import { normalizeLlamaServerBaseUrlV1, resolveLoadedLlamaModel } from '../../sveltekit-frontend/src/lib/server/ai/llama-server-model-resolver.js';
import { readSerializedChatTokensV1 } from '../../sveltekit-frontend/src/lib/server/atlas/context/serialized-chat-token-readback-v1.js';
import { readVerifiedCanonicalDocChunksV1 } from '../../sveltekit-frontend/src/lib/server/atlas/docs/external-doc-citation-readback-v1.js';
import type { DocSearchHit } from '../../sveltekit-frontend/src/lib/server/atlas/docs/doc-intelligence-read-model.js';

// Read only the bounded, pinned selection. No source bodies are printed.
const path = process.argv[2];
const expectedSha256 = process.argv[3];
if (!path || !/^[a-f0-9]{64}$/.test(expectedSha256 ?? '')) throw new Error('RECEIPT_PATH_AND_SHA256_REQUIRED');
const bytes = readFileSync(path);
if (createHash('sha256').update(bytes).digest('hex') !== expectedSha256) throw new Error('RECEIPT_SHA256_MISMATCH');
const receipt = JSON.parse(bytes.toString('utf8'));
const manifest = receipt.selectedManifest;
if (manifest?.schema !== 'atlas.context-manifest.v2' || !Array.isArray(receipt.selectedUniverseKeys)
  || receipt.selectedUniverseKeys.length > 10) throw new Error('INVALID_SELECTED_MANIFEST');
const keys = receipt.selectedUniverseKeys as string[];
const candidates = receipt.fallbackReceipt?.candidateKeys as string[] | undefined;
if (!candidates || JSON.stringify(keys) !== JSON.stringify(manifest.v1.selectedNodeKeys)
  || buildContextManifestV2(manifest.v1, manifest.identityInput).identityChecksum !== manifest.identityChecksum
  || receipt.selectedManifestChecksum !== manifest.identityChecksum
  || manifest.v1.snapshotId !== receipt.diagnosticTrace?.fusionChecksum) throw new Error('MANIFEST_BINDING_MISMATCH');
verifyContextManifestV2Selection(manifest, { snapshotId: manifest.v1.snapshotId,
  ordinalMapChecksum: manifest.identityInput.ordinalMapChecksum, selectedOrdinals: keys.map(k => candidates.indexOf(k)) });
const ids = (receipt.selectedUniverseKeys as string[]).filter(k => k.startsWith('EXTERNAL_DOC_CHUNK:'))
  .map(k => k.slice('EXTERNAL_DOC_CHUNK:'.length));
if (!ids.length || new Set(ids).size !== ids.length) throw new Error('INVALID_DOCUMENT_SELECTION');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  options: '-c default_transaction_read_only=on -c statement_timeout=10000' });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity = (await db.query("SELECT current_database() AS database, current_setting('transaction_read_only') AS read_only")).rows[0];
  if (identity.database !== 'legal_ai_db' || identity.read_only !== 'on') throw new Error('READ_ONLY_DATABASE_REQUIRED');
  const rows = (await db.query(`SELECT c.chunk_id, c.page_id, c.evidence_revision AS chunk_revision,
    p.url, p.provider, p.product, p.product_version, p.source_authority, p.evidence_revision AS page_revision
    FROM public.atlas_external_doc_chunks c JOIN public.atlas_external_doc_pages p ON p.id=c.page_id
    WHERE c.chunk_id=ANY($1::text[])`, [ids])).rows;
  if (rows.length !== ids.length) throw new Error('CANONICAL_SELECTION_MISSING');
  const refs = new Set<string>(manifest.v1.evidenceRefs);
  const bindings = new Map<string, string>(manifest.identityInput.sourceRevisionBindings.map(
    (b: { sourceRef: string; sourceRevision: string }) => [b.sourceRef, b.sourceRevision]));
  const hits = ids.map(id => {
    const row = rows.find(r => r.chunk_id === id);
    if (!row || row.source_authority !== 'OFFICIAL' || !refs.has(row.chunk_revision)
      || bindings.get(row.url) !== row.page_revision) throw new Error('PINNED_DOCUMENT_REVISION_MISMATCH');
    return { chunkId: id, pageId: row.page_id, chunkEvidenceRevision: row.chunk_revision,
      url: row.url, provider: row.provider, product: row.product, productVersion: row.product_version,
      revision: row.page_revision, sourceClass: 'CANONICAL', authorityClass: 'OFFICIAL' } as DocSearchHit;
  });
  const result = await readVerifiedCanonicalDocChunksV1({ pool: db as never, hits });
  if (result.status !== 'VERIFIED' || result.citations.length !== ids.length) throw new Error('CANONICAL_BYTE_READBACK_BLOCKED');
  const textByKey = new Map(result.citations.map(c => ['EXTERNAL_DOC_CHUNK:' + c.chunkId, c.verifiedText]));
  const taskKeys = keys.filter(k => k.startsWith('OPENSPEC_TASKCARD:'));
  if (taskKeys.length) {
    const corpus = loadTaskTriageCorpusV1('docs/reports/openspec-task-triage-corpus-v1.json');
    const hashes = corpus.taskCardCorpus.source.taskFileHashes as Record<string, string>;
    const selected = corpus.taskCardCorpus.cards.filter((c: { stableKey: string }) => taskKeys.includes('OPENSPEC_TASKCARD:' + c.stableKey));
    const { accepted } = readbackCurrentTaskCardsV1({ root: process.cwd(), cards: selected, taskFileHashes: hashes });
    for (const card of accepted) {
      const source = readFileSync(resolve(card.sourcePath));
      const offsets = [0];
      for (let i = 0; i < source.length; i++) if (source[i] === 10) offsets.push(i + 1);
      const lines = source.toString('utf8').split(/\r?\n/);
      const first = card.sourceLine - 1;
      let end = offsets[first + taskBlock(lines, first).length] ?? source.length;
      if (source[end - 1] === 10) end--;
      if (source[end - 1] === 13) end--;
      textByKey.set('OPENSPEC_TASKCARD:' + card.stableKey, source.subarray(offsets[first], end).toString('utf8'));
    }
  }
  if (keys.some(k => !textByKey.has(k))) throw new Error('SELECTED_EVIDENCE_UNAVAILABLE');
  const rendered = [JSON.stringify(manifest), ...keys.map(k => textByKey.get(k)!)].join('\n');
  const digest = createHash('sha256').update(rendered).digest('hex');
  if (digest !== receipt.selectedPromptReadback?.sha256) throw new Error('SELECTED_PROMPT_DIGEST_MISMATCH');
  const env = loadRepoEnv(process.env);
  if (!env.LLAMA_SERVER_URL) throw new Error('TOKENIZER_ENDPOINT_UNAVAILABLE');
  const endpoint = normalizeLlamaServerBaseUrlV1(env.LLAMA_SERVER_URL);
  const { resolvedModel: modelId } = await resolveLoadedLlamaModel(endpoint, env.LLAMA_SERVER_MODEL ?? null, 5000);
  const propsResponse = await fetch(endpoint + '/props', { signal: AbortSignal.timeout(5000), redirect: 'error' });
  if (!propsResponse.ok) throw new Error('TOKENIZER_IDENTITY_UNAVAILABLE');
  const props = await propsResponse.json() as { model_path?: string; build_info?: string; model_alias?: string };
  if (!props.model_path || !props.build_info) throw new Error('TOKENIZER_IDENTITY_UNAVAILABLE');
  const tokenizerIdentity = 'runtime-props:' + createHash('sha256').update(JSON.stringify(
    [props.model_path, props.build_info, props.model_alias ?? null])).digest('hex');
  if (tokenizerIdentity !== receipt.diagnosticPromptPlan?.tokenizerIdentity) throw new Error('TOKENIZER_RUNTIME_CHANGED');
  const tokens = await countLlama8090TokensV1({ text: rendered, modelId, endpoint, timeoutMs: 5000 });
  const chat = await readSerializedChatTokensV1({ endpoint, modelId, messages: [{ role: 'user', content: rendered }] });
  if (tokens !== receipt.selectedPromptReadback.tokens || chat.promptSha256 !== receipt.diagnosticChatTokenReadback?.promptSha256
    || chat.tokenSha256 !== receipt.diagnosticChatTokenReadback?.tokenSha256) throw new Error('TOKEN_READBACK_MISMATCH');
  let offlineJudge: unknown = null;
  if (process.argv.includes('--offline-judge')) {
    const citation = result.citations[0];
    const child = spawnSync(process.platform === 'win32' ? 'py' : 'python3',
      [...(process.platform === 'win32' ? ['-3.13'] : []), '-B', 'scripts/atlas/prove-memory-conflict-readback-v1.py'], {
        input: JSON.stringify({ chunk_id: citation.chunkId, evidence_revision: citation.chunkEvidenceRevision,
          text: citation.verifiedText, chunk_checksum: citation.chunkChecksum, source_revision: citation.sourceRevision }),
        encoding: 'utf8', timeout: 30000, maxBuffer: 1024 * 1024,
      });
    if (child.status !== 0) throw new Error('OFFLINE_CONFLICT_JUDGE_FAILED');
    offlineJudge = JSON.parse(child.stdout);
  }
  console.log(JSON.stringify({ schema: 'atlas.memory-conflict-cohort-readback.v1', status: 'VERIFIED',
    inputSha256: createHash('sha256').update(bytes).digest('hex'), manifestChecksum: manifest.identityChecksum,
    readOnly: true, writesPerformed: false, canonicalAuthority: false,
    promptSha256: digest, tokens, chatTokens: chat.tokens, tokenizerIdentity, offlineJudge,
    excludedNonDocumentCount: receipt.selectedUniverseKeys.length - ids.length,
    chunks: result.citations.map(c => ({ chunkId: c.chunkId, sourceRevision: c.sourceRevision,
      evidenceRevision: c.chunkEvidenceRevision, chunkChecksum: c.chunkChecksum,
      byteLength: Buffer.byteLength(c.verifiedText, 'utf8') })) }, null, 2));
} finally {
  try { await db.query('ROLLBACK'); } finally { await db.end(); }
}
