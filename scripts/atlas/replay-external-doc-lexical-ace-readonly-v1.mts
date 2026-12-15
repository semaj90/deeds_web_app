import pg from 'pg';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { searchDocCorpus } from '../../sveltekit-frontend/src/lib/server/atlas/docs/doc-intelligence-read-model.js';
import { readVerifiedCanonicalDocChunksV1 } from '../../sveltekit-frontend/src/lib/server/atlas/docs/external-doc-citation-readback-v1.js';
import { buildExternalDocLexicalOrdinalMapV1, buildExternalDocContextManifestFromFeatureSnapshotV1 } from '../../sveltekit-frontend/src/lib/server/atlas/docs/external-doc-context-manifest-v1.js';
import { buildExternalDocLexicalFeatureSnapshotV1 } from '../../sveltekit-frontend/src/lib/server/atlas/features/candidate-feature-snapshot-v1.js';

const query = process.argv.find(arg => arg.startsWith('--query='))?.slice(8) ?? 'pgvector HNSW';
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
  const report = {
    schema: 'atlas.external-doc-lexical-ace-readonly-replay.v1', identity,
    querySha256: createHash('sha256').update(query).digest('hex'),
    status: manifest ? 'LIVE_DOC_CONTEXT_BUILT' : 'BLOCKED',
    searchMode: search.mode, searchNote: search.postgresNote, hits: search.hits.length,
    citationStatus: readback.status, blockers: readback.blockers,
    ordinalMapChecksum: map?.ordinalMapChecksum ?? null,
    featureSnapshotChecksum: snapshot?.snapshot.snapshotChecksum ?? null,
    manifestChecksum: manifest?.identityChecksum ?? null,
    selectedNodeKeys: manifest?.v1.selectedNodeKeys ?? [],
    writesPerformed: false, productionAdmission: false,
  };
  await client.query('ROLLBACK');
  mkdirSync('.tmp/review', { recursive: true });
  writeFileSync(resolve('.tmp/review/goal-doc-lexical-ace-readonly-v1.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  try { await client.query('ROLLBACK'); } catch {}
  throw error;
} finally { await client.end(); }
