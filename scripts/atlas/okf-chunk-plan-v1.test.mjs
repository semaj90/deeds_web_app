import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildOkfChunkPlanV1 } from './plan-okf-chunks-v1.mjs';
import { searchOkfChunkPlanBatchV1, searchOkfChunkPlanV1 } from './search-okf-chunk-plan-v1.mjs';
import { validateOkfChunkPlanV1 } from './validate-okf-chunk-plan-v1.mjs';

test('OKF planning covers text/ontology formats, is worker-count deterministic, and rechecks bytes before search', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'atlas-okf-plan-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const scan = path.join(root, '.okf');
  await mkdir(path.join(scan, 'docs'), { recursive: true });
  await writeFile(path.join(scan, 'docs', 'guide.html'), '<h1>Cosine retrieval</h1>\n<p>π and citation spans.</p>\n', 'utf8');
  await writeFile(path.join(scan, 'docs', 'terms.obo'), '[Term]\nid: ATLAS:0001\nname: retrieval\n', 'utf8');
  await writeFile(path.join(scan, 'record.jsonl'), '{"query":"cosine retrieval"}\n', 'utf8');
  await writeFile(path.join(scan, 'rules.yaml'), 'topic: retrieval\n', 'utf8');
  await writeFile(path.join(scan, 'ignored.bin'), Buffer.from([0, 255, 0]));

  const single = await buildOkfChunkPlanV1({ root, scanRoot: '.okf', maxBytes: 256, limit: 100, workers: 1 });
  const parallel = await buildOkfChunkPlanV1({ root, scanRoot: '.okf', maxBytes: 256, limit: 100, workers: 3 });
  assert.equal(single.sourceCount, 4, 'HTML, OBO, JSONL, and YAML are included while binary files are excluded');
  assert.deepEqual(single.sources, parallel.sources);
  assert.deepEqual(single.chunks, parallel.chunks);
  assert.equal(single.workspaceRevision, parallel.workspaceRevision);
  assert.equal(single.sourceManifestRevision, single.workspaceRevision);
  assert.equal(single.workspaceAuthority, false);
  assert.equal(single.admittedWorkspaceRevision, null);
  assert.equal(single.canonicalAuthority, false);

  const validation = await validateOkfChunkPlanV1(parallel, { root });
  assert.equal(validation.status, 'VALIDATED_PRE_ADMISSION');
  assert.equal(validation.readbackValid, true);
  assert.equal(validation.sourceReadbackCount, 4);
  assert.equal(validation.chunkReadbackCount, parallel.chunkCount);

  const search = await searchOkfChunkPlanV1(parallel, 'cosine retrieval', { root, topK: 5 });
  assert.ok(search.candidateCount > 0);
  assert.ok(search.candidates.every((candidate) => candidate.canonicalAuthority === false));

  await writeFile(path.join(scan, 'docs', 'guide.html'), '<h1>Cosine retrieval changed</h1>\n', 'utf8');
  const staleValidation = await validateOkfChunkPlanV1(parallel, { root });
  assert.equal(staleValidation.status, 'REJECTED');
  assert.ok(staleValidation.failures.includes('source_byte_readback_mismatch'));
  await assert.rejects(() => searchOkfChunkPlanV1(parallel, 'cosine', { root }), /CHUNK_SOURCE_REVISION_STALE/);
});

test('OKF validation and search reject a forged chunk identity even when source bytes are current', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'atlas-okf-forged-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, '.okf'), { recursive: true });
  await writeFile(path.join(root, '.okf', 'ontology.owl'), '<Ontology>retrieval</Ontology>\n', 'utf8');
  const plan = await buildOkfChunkPlanV1({ root, scanRoot: '.okf', workers: 1, maxBytes: 256 });
  plan.chunks[0].chunkId = 'sha256:' + '0'.repeat(64);
  const validation = await validateOkfChunkPlanV1(plan, { root });
  assert.equal(validation.status, 'REJECTED');
  assert.ok(validation.failures.includes('chunk_id_binding_mismatch'));
  await assert.rejects(() => searchOkfChunkPlanV1(plan, 'retrieval', { root }), /CHUNK_ID_BINDING_MISMATCH/);
});

test('batched lexical search shares one verified plan pass and matches single-query results', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'atlas-okf-batch-search-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const scan = path.join(root, '.okf');
  await mkdir(path.join(scan, 'docs'), { recursive: true });
  await writeFile(path.join(scan, 'docs', 'retrieval.html'), '<p>OpenSpec retrieval and evidence spans.</p>\n', 'utf8');
  await writeFile(path.join(scan, 'ontologies.obo'), '[Term]\nid: ATLAS:1\nname: ontology evidence\n', 'utf8');
  const plan = await buildOkfChunkPlanV1({ root, scanRoot: '.okf', workers: 2, maxBytes: 256 });
  const queries = ['OpenSpec retrieval', 'ontology evidence'];
  const batched = await searchOkfChunkPlanBatchV1(plan, queries, { root, topK: 3 });
  const independent = await Promise.all(queries.map((query) => searchOkfChunkPlanV1(plan, query, { root, topK: 3 })));
  assert.deepEqual(batched, independent);
  assert.equal(batched[0].scoreAlgorithm, 'LOCAL_BM25_K1_1_2_B_0_75');
  assert.deepEqual(batched[0].queryTerms, ['openspec', 'retrieval']);
  assert.ok(batched[0].candidates.every((row) => row.matchedTerms.every((term) => !['and', 'the', 'to'].includes(term))));
  assert.equal(batched[0].candidates[0].sourceRef, 'workspace:docs/retrieval.html');
  assert.equal(batched[1].candidates[0].sourceRef, 'workspace:ontologies.obo');
  await assert.rejects(() => searchOkfChunkPlanBatchV1(plan, [], { root }), /CHUNK_SEARCH_BATCH_SIZE_INVALID/);
  await assert.rejects(() => searchOkfChunkPlanBatchV1(plan, Array.from({ length: 129 }, () => 'retrieval'), { root }), /CHUNK_SEARCH_BATCH_SIZE_INVALID/);
});

test('OKF search rejects a source symlink that resolves outside the scanned corpus', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'atlas-okf-symlink-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const scan = path.join(root, '.okf');
  await mkdir(scan, { recursive: true });
  const externalDir = path.join(root, 'external');
  await mkdir(externalDir, { recursive: true });
  await writeFile(path.join(externalDir, 'escaped.html'), '<p>outside retrieval evidence</p>', 'utf8');
  const link = path.join(scan, 'linked');
  try {
    await (await import('node:fs/promises')).symlink(externalDir, link, 'junction');
  } catch (error) {
    if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error?.code)) return t.skip('symlink creation unavailable on this host');
    throw error;
  }
  const plan = await buildOkfChunkPlanV1({ root, scanRoot: '.okf', workers: 1, maxBytes: 256 });
  assert.equal(plan.sourceCount, 0, 'planner must not follow symlinks');
  const forged = {
    ...plan,
    sourceCount: 1,
    sources: [{ sourceRef: 'workspace:linked/escaped.html', relativePath: 'linked/escaped.html', sourceRevision: 'sha256:' + '0'.repeat(64), byteLength: 33 }],
    chunks: [],
  };
  await assert.rejects(() => searchOkfChunkPlanV1(forged, 'retrieval', { root }), /CHUNK_SOURCE_REALPATH_OUTSIDE_SCAN_ROOT/);
});
