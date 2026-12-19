import pg from 'pg';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { searchDocCorpus } from '../../sveltekit-frontend/src/lib/server/atlas/docs/doc-intelligence-read-model.js';
import { readVerifiedCanonicalDocChunksV1 } from '../../sveltekit-frontend/src/lib/server/atlas/docs/external-doc-citation-readback-v1.js';
import { buildExternalDocLexicalOrdinalMapV1, buildExternalDocContextManifestFromFeatureSnapshotV1 } from '../../sveltekit-frontend/src/lib/server/atlas/docs/external-doc-context-manifest-v1.js';
import { buildExternalDocLexicalFeatureSnapshotV1 } from '../../sveltekit-frontend/src/lib/server/atlas/features/candidate-feature-snapshot-v1.js';
import { canonicalSha256V1 } from '../../sveltekit-frontend/src/lib/server/atlas/prefill/canonical-hash-v1.js';
import { countLlama8090TokensV1 } from '../../sveltekit-frontend/src/lib/server/atlas/context/task-evidence-brief-v1.js';

const query = process.argv.find(arg => arg.startsWith('--query='))?.slice(8) ?? 'pgvector HNSW';
const output = process.argv.find(arg => arg.startsWith('--output='))?.slice(9)
  ?? `.tmp/review/doc-lexical-ace-${Date.now()}.json`;
if (!/^\.tmp\/review\/[\w.-]+\.json$/.test(output)) throw new Error('SCRATCH_REPORT_PATH_REQUIRED');
const client = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  options: '-c default_transaction_read_only=on -c statement_timeout=15000' });
await client.connect();
try {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity = (await client.query("SELECT current_database() AS database, current_setting('transaction_read_only') AS read_only")).rows[0];
  if (identity.read_only !== 'on') throw new Error('READ_ONLY_REQUIRED');
  const search = await searchDocCorpus({ pool: client as never, root: process.cwd(), q: query,
    limit: 5, canonicalOfficialOnly: true });
  const readback = await readVerifiedCanonicalDocChunksV1({ pool: client as never, hits: search.hits });
  const map = buildExternalDocLexicalOrdinalMapV1({ readback, query });
  const snapshot = map && buildExternalDocLexicalFeatureSnapshotV1({ ordinalMap: map,
    producerRevision: 'atlas.external-doc-citation-readback.v1' });
  const manifest = snapshot && buildExternalDocContextManifestFromFeatureSnapshotV1({
    requestId: 'read-only-doc-lexical-replay', query, tokenBudget: 4096, readback,
    featureSnapshot: snapshot,
  });
  const frozen = JSON.parse(readFileSync(resolve('.tmp/review/external-doc-ordinal-universe-v1.json'), 'utf8'));
  const { checksum: frozenChecksum, ...frozenBody } = frozen;
  const frozenValid = frozen.schema === 'atlas.external-doc-ordinal-universe.v1'
    && frozenChecksum === 'sha256:' + createHash('sha256').update(JSON.stringify(frozenBody)).digest('hex');
  if (!frozenValid) throw new Error('FROZEN_DOCUMENT_CHECKSUM_INVALID');
  const byChunk = new Map(frozen.entries.map((entry: any) => [entry.chunkId, entry]));
  const frozenBindings = readback.citations.map(citation => {
    const entry: any = byChunk.get(citation.chunkId);
    const matches = entry && entry.pageId === citation.pageId
      && entry.pageEvidenceRevision === citation.sourceRevision
      && entry.chunkEvidenceRevision === citation.chunkEvidenceRevision
      && entry.chunkDigest === 'sha256:' + citation.chunkChecksum
      && entry.startByte === citation.startByte && entry.endByte === citation.endByte;
    return { chunkId: citation.chunkId, frozenOrdinal: matches ? entry.ordinal : null, matches: Boolean(matches) };
  });
  const frozenParity = frozenBindings.length > 0 && frozenBindings.every(row => row.matches);
  // Count the serialized manifest itself with the configured synthesis tokenizer.
  // This excludes any surrounding prompt and generation reserve.
  const env = loadRepoEnv(process.env);
  const tokenizerEndpoint = env.LLAMA_SERVER_URL;
  const modelId = env.LLAMA_SERVER_MODEL;
  let tokenReadback: { status: string; tokens: number | null; sha256: string | null } = {
    status: 'UNAVAILABLE', tokens: null, sha256: null,
  };
  if (manifest && tokenizerEndpoint && modelId) {
    const serialized = JSON.stringify(manifest);
    try {
      const tokens = await countLlama8090TokensV1({ text: serialized, modelId, endpoint: tokenizerEndpoint, timeoutMs: 5000 });
      tokenReadback = { status: tokens <= 4096 ? 'WITHIN_BUDGET' : 'OVER_BUDGET', tokens,
        sha256: createHash('sha256').update(serialized).digest('hex') };
    } catch { /* An unavailable tokenizer leaves the budget unverified. */ }
  }
  const report = {
    schema: 'atlas.external-doc-lexical-ace-readonly-replay.v1', identity,
    querySha256: createHash('sha256').update(query).digest('hex'),
    status: manifest && frozenParity ? 'LIVE_DOC_CONTEXT_BUILT' : 'BLOCKED',
    searchMode: search.mode, searchNote: search.postgresNote, hits: search.hits.length,
    citationStatus: readback.status, blockers: readback.blockers,
    ordinalMapChecksum: map?.ordinalMapChecksum ?? null,
    featureSnapshotChecksum: snapshot?.snapshot.snapshotChecksum ?? null,
    manifestChecksum: manifest?.identityChecksum ?? null,
    serializedManifestTokenReadback: tokenReadback,
    frozenCorpusChecksum: frozenChecksum, frozenOrdinalMapSha256: frozen.ordinalMapSha256,
    frozenParity, frozenBindings,
    featureAvailability: snapshot?.snapshot.rows.map(row => ({
      candidateOrdinal: row.candidateOrdinal,
      availability: row.featureAvailability,
    })) ?? [],
    selectedNodeKeys: manifest?.v1.selectedNodeKeys ?? [],
    writesPerformed: false, productionAdmission: false,
  };
  await client.query('ROLLBACK');
  mkdirSync('.tmp/review', { recursive: true });
  writeFileSync(resolve(output), JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  try { await client.query('ROLLBACK'); } catch {}
  throw error;
} finally { await client.end(); }
