import pg from 'pg';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { loadTaskTriageCorpusV1 } from './lib/openspec-task-triage-shards-v1.mjs';
import { readbackCurrentTaskCardsV1 } from './lib/readback-current-task-cards-v1.mjs';
import { taskBlock } from './lib/wfu-metadata.mjs';
import { buildBm25CorpusReferenceV1, scoreBm25QueryV1 } from './sparse/lib/bm25-corpus-reference-v1.mjs';
import { searchDocCorpus } from '../../sveltekit-frontend/src/lib/server/atlas/docs/doc-intelligence-read-model.js';
import { readVerifiedCanonicalDocChunksV1 } from '../../sveltekit-frontend/src/lib/server/atlas/docs/external-doc-citation-readback-v1.js';
import { buildExternalDocLexicalOrdinalMapV1, buildExternalDocContextManifestFromFeatureSnapshotV1 } from '../../sveltekit-frontend/src/lib/server/atlas/docs/external-doc-context-manifest-v1.js';
import { buildExternalDocLexicalFeatureSnapshotV1 } from '../../sveltekit-frontend/src/lib/server/atlas/features/candidate-feature-snapshot-v1.js';
import { materializeOpenSpecTaskOrdinalMapV1 } from '../../sveltekit-frontend/src/lib/server/atlas/features/canonical-candidate-v1.js';
import { buildSearchRuntimeUniverseSelectedCandidateSetV1, verifySearchRuntimeUniverseSelectedCandidateSetV1 } from '../../sveltekit-frontend/src/lib/server/atlas/retrieval/search-runtime-selected-candidate-set-v1.js';
import { createSearchRuntime } from '../../sveltekit-frontend/src/lib/server/retrieval/search-runtime.js';
import { resolveCurrentOpenSpecTaskBindingV1 } from '../../sveltekit-frontend/src/lib/server/atlas/openspec-board/task-receipt-view-v1.js';
import { buildCrossCorpusContextManifestV1 } from '../../sveltekit-frontend/src/lib/server/atlas/retrieval/cross-corpus-context-manifest-v1.js';
import { verifyContextManifestV2Selection } from '../../sveltekit-frontend/src/lib/server/atlas/graph/context-manifest-v2.js';

const query = process.argv.find(arg => arg.startsWith('--query='))?.slice(8) ?? 'pgvector HNSW';
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const requestId = 'read-only-mixed-lexical-replay';
const corpus = loadTaskTriageCorpusV1('docs/reports/openspec-task-triage-corpus-v1.json');
const files = corpus.taskCardCorpus.source.taskFileHashes as Record<string, string>;
const { accepted: cards, rejected } = readbackCurrentTaskCardsV1({
  root: process.cwd(), cards: corpus.taskCardCorpus.cards, taskFileHashes: files,
});
const staleTasks = Object.values(rejected).reduce((sum: number, count: any) => sum + Number(count), 0);
// Score the verified source blocks using the existing BM25 reference owner.
// The historical workspace identity remains unadmitted.
const sourceCache = new Map<string, { bytes: Buffer; lines: string[]; offsets: number[] }>();
const documents = cards.map((card: any, ordinal: number) => {
  let file = sourceCache.get(card.sourcePath);
  if (!file) {
    const bytes = readFileSync(resolve(card.sourcePath));
    if ('sha256:' + hash(bytes) !== files[card.sourcePath]) throw new Error('TASK_SOURCE_CHANGED_DURING_REPLAY');
    const offsets = [0];
    for (let i = 0; i < bytes.length; i++) if (bytes[i] === 10) offsets.push(i + 1);
    file = { bytes, offsets, lines: bytes.toString('utf8').split(/\r?\n/) };
    sourceCache.set(card.sourcePath, file);
  }
  const first = card.sourceLine - 1;
  const count = taskBlock(file.lines, first).length;
  const byteStart = file.offsets[first];
  let byteEnd = file.offsets[first + count] ?? file.bytes.length;
  if (file.bytes[byteEnd - 1] === 10) byteEnd--;
  if (file.bytes[byteEnd - 1] === 13) byteEnd--;
  const text = file.bytes.subarray(byteStart, byteEnd).toString('utf8');
  return { candidateId: card.stableKey, ordinal, sourceRef: card.sourcePath,
    sourceRevision: files[card.sourcePath], workspaceRevision: corpus.taskCardCorpus.source.workspaceRevision,
    byteStart, byteEnd, text, sourceBytes: file.bytes, contentSha256: hash(text) };
});
const taskScores = documents.length ? scoreBm25QueryV1(buildBm25CorpusReferenceV1(documents), query).scores : [];
const taskHits = taskScores.filter((row: any) => row.score > 0).slice(0, 5)
  .map((row: any) => ({ card: cards[row.ordinal], score: row.score }));
const client = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  options: '-c default_transaction_read_only=on -c statement_timeout=15000' });
await client.connect();
try {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity = (await client.query("SELECT current_database() AS database, current_setting('transaction_read_only') AS read_only")).rows[0];
  if (identity.read_only !== 'on') throw new Error('READ_ONLY_REQUIRED');
  const search = await searchDocCorpus({ pool: client as never, root: process.cwd(), q: query, limit: 5, canonicalOfficialOnly: true });
  const readback = await readVerifiedCanonicalDocChunksV1({ pool: client as never, hits: search.hits });
  const docMap = buildExternalDocLexicalOrdinalMapV1({ readback, query });
  if (!docMap?.rowCount || !taskHits.length) throw new Error(
    `MIXED_LEXICAL_COHORT_EMPTY:docs=${search.hits.length}:citations=${readback.citations.length}:tasks=${taskHits.length}:eligible=${cards.length}:mode=${search.mode}`
  );
  const queryDigest = hash(query);
  const common = { requestId, queryDigest, retrievalPolicyRevision: 'readonly-lexical-diagnostic-v1' };
  const docUniverse = { universeKind: 'EXTERNAL_DOC_CHUNK' as const, ordinalMap: docMap };
  const docSelection = buildSearchRuntimeUniverseSelectedCandidateSetV1({
    ...common, universeMap: docUniverse,
    selectedCandidates: docMap.candidates.map(row => ({
      candidateOrdinal: row.candidateOrdinal, universeKind: 'EXTERNAL_DOC_CHUNK' as const,
      chunkId: row.chunkId, pageId: row.pageId, sourceRevision: row.sourceRevision,
      chunkEvidenceRevision: row.chunkEvidenceRevision, chunkChecksum: row.chunkChecksum,
      score: 1 / row.retrievalRank, evidenceRefs: [row.chunkEvidenceRevision],
    })),
  });
  const taskCards = taskHits.map((row: any) => row.card);
  const taskMap = materializeOpenSpecTaskOrdinalMapV1({
    taskCards, taskFileHashes: files, workspaceRevision: corpus.taskCardCorpus.source.workspaceRevision,
    sourcePopulationChecksum: 'sha256:' + hash(JSON.stringify(taskCards.map((card: any) => [card.stableKey, card.taskRevision]))),
    producerRevision: 'readonly-task-file-readback-v1',
  });
  const taskUniverse = { universeKind: 'OPENSPEC_TASKCARD' as const, ordinalMap: taskMap };
  const taskSelection = buildSearchRuntimeUniverseSelectedCandidateSetV1({
    ...common, universeMap: taskUniverse,
    selectedCandidates: taskMap.candidates.map(row => ({
      candidateOrdinal: row.candidateOrdinal, universeKind: 'OPENSPEC_TASKCARD' as const,
      taskStableKey: row.taskStableKey, taskRevision: row.taskRevision, sourcePath: row.sourcePath,
      sourceFileRevision: row.sourceFileRevision, workspaceRevision: row.workspaceRevision,
      taskCardChecksum: row.taskCardChecksum,
      score: taskHits.find((hit: any) => hit.card.stableKey === row.taskStableKey)?.score ?? 0,
      evidenceRefs: [row.sourceFileRevision],
    })),
  });
  verifySearchRuntimeUniverseSelectedCandidateSetV1(docSelection, docUniverse);
  verifySearchRuntimeUniverseSelectedCandidateSetV1(taskSelection, taskUniverse);
  const fused = await createSearchRuntime({ readOnly: true }).fuseUniverseSelections({
    requestId, lanes: [docSelection, taskSelection],
  });
  const task = taskMap.candidates[0];
  const taskBinding = await resolveCurrentOpenSpecTaskBindingV1({
    logicalTaskKey: task.taskStableKey, taskRevision: task.taskRevision,
  });
  const snapshot = buildExternalDocLexicalFeatureSnapshotV1({ ordinalMap: docMap,
    producerRevision: 'atlas.external-doc-citation-readback.v1' });
  const manifest = snapshot && buildExternalDocContextManifestFromFeatureSnapshotV1({
    requestId, query, tokenBudget: 4096, readback, featureSnapshot: snapshot,
    ...(taskBinding.status === 'CURRENT' && taskBinding.taskBinding.sourceFileSha256 === task.sourceFileRevision
      ? { taskBinding: taskBinding.taskBinding } : {}),
  });
  const qualifiedBinding = taskBinding.status === 'CURRENT' && taskBinding.taskBinding.sourceFileSha256 === task.sourceFileRevision
    ? taskBinding.taskBinding : undefined;
  const mixedManifest = buildCrossCorpusContextManifestV1({
    query, requestId, tokenBudget: 4096, fusion: fused,
    lanes: [{ selection: docSelection, universe: docUniverse }, { selection: taskSelection, universe: taskUniverse }],
    retrievalPolicyRevision: common.retrievalPolicyRevision, acePlaybookRevision: 'readonly-mixed-replay-v1',
    ...(qualifiedBinding ? { taskBinding: qualifiedBinding } : {}),
  });
  verifyContextManifestV2Selection(mixedManifest, {
    snapshotId: fused.fusionChecksum, ordinalMapChecksum: fused.fusionChecksum,
    selectedOrdinals: fused.fused.map((_, index) => index),
  });
  const report = {
    schema: 'atlas.mixed-lexical-readonly-replay.v1', status: manifest ? 'MIXED_FUSION_DOC_CONTEXT_PROVEN' : 'BLOCKED',
    identity, head: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    querySha256: queryDigest, docMode: search.mode, citationStatus: readback.status,
    docCount: docMap.rowCount, taskCount: taskMap.rowCount, staleTasksExcluded: staleTasks,
    taskWorkspaceRevision: taskMap.workspaceRevision, taskWorkspaceCurrentness: 'UNPROVEN',
    taskScorer: 'BM25_REFERENCE_SOURCE_BLOCKS', docOrdinalChecksum: docMap.ordinalMapChecksum,
    taskOrdinalChecksum: taskMap.ordinalMapChecksum, fusionChecksum: fused.fusionChecksum,
    fusedKeys: fused.fused.map(row => row.universeKey), docManifestChecksum: manifest?.identityChecksum ?? null,
    taskBindingStatus: taskBinding.status,
    taskBoundDocumentManifestProven: Boolean(manifest?.identityInput.taskBinding),
    mixedContextManifestProven: true, mixedManifestChecksum: mixedManifest.identityChecksum,
    productionAdmission: false, writesPerformed: false,
  };
  await client.query('ROLLBACK');
  mkdirSync('.tmp/review', { recursive: true });
  const output = process.argv.find(arg => arg.startsWith('--output='))?.slice('--output='.length)
    ?? '.tmp/review/goal-mixed-lexical-readonly-v1.json';
  if (!/^\.tmp\/review\/[a-zA-Z0-9._-]+\.json$/.test(output)) throw new Error('SCRATCH_OUTPUT_REQUIRED');
  writeFileSync(output, JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  try { await client.query('ROLLBACK'); } catch {}
  throw error;
} finally { await client.end(); }
