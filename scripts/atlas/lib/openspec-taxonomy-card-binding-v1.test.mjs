import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { bindOpenSpecTaxonomyCardsV1, bindOpenSpecSemanticClustersV1, bindOpenSpecStructuralCanaryV1, bindOpenSpecHypergraphCanaryV1 } from './openspec-taxonomy-card-binding-v1.mjs';

test('binds only matching source coordinates and digest; rejects substituted export', () => {
  const bytes = Buffer.from(JSON.stringify({ taskId: 'change:L5', sourceRef: 'a.md', line: 5,
    sourceSha256: 'sha256:abc', cluster_id: 'em:02', text: 'task title' }) + '\n');
  const input = { bytes, expectedSha256: createHash('sha256').update(bytes).digest('hex'),
    cards: [{ stableKey: 'stable', taskRevision: 'revision', sourcePath: 'a.md', sourceLine: 5, claim: 'task title' }],
    taskFileHashes: { 'a.md': 'sha256:abc' } };
  assert.equal(bindOpenSpecTaxonomyCardsV1(input)[0].status, 'PROPOSAL_ONLY');
  assert.equal(bindOpenSpecTaxonomyCardsV1({ ...input, taskFileHashes: { 'a.md': 'sha256:stale' } })[0].status, 'UNBOUND');
  assert.equal(bindOpenSpecTaxonomyCardsV1({ ...input, cards: [{ ...input.cards[0], claim: 'different task' }] })[0].status, 'UNBOUND');
  assert.throws(() => bindOpenSpecTaxonomyCardsV1({ ...input, expectedSha256: '0'.repeat(64) }), /CHECKSUM_MISMATCH/);
});

test('graph witnesses require exact query and continuous role-qualified paths', () => {
  const sha = b => createHash('sha256').update(b).digest('hex');
  const domainBytes = Buffer.from(JSON.stringify({ taskId: 'a', taskRevision: 'r', sourceRef: 'p', sourceSha256: 's' }) + '\n');
  const taxonomyBytes = Buffer.from(JSON.stringify({ taskId: 'a', taskRevision: 'r', sourceRef: 'p', sourceSha256: 's', status: 'SOURCE_LINE_VERIFIED' }) + '\n');
  const report = { schema: 'atlas.openspec-task-hypergraph-canary.v1', taxonomySha256: sha(taxonomyBytes),
    canonicalAuthority: false, datastoreWrites: false, graphRevision: 'g', results: [{ query: 'q', converged: true,
      expandedTop5: [{ taskNode: 'task:a', score: 0.5, witness: { target: 'task:a', hops: 1,
        steps: [{ from: 'concept:x', to: 'task:a', fact: 'fact:1', fromRole: 'Domain', toRole: 'Task' }] } }] }] };
  const bind = (r, query = 'q') => { const reportBytes = Buffer.from(JSON.stringify(r)); return bindOpenSpecHypergraphCanaryV1({
    reportBytes, expectedSha256: sha(reportBytes), taxonomyBytes, expectedTaxonomySha256: sha(taxonomyBytes),
    domainBytes, expectedDomainSha256: sha(domainBytes), query }); };
  assert.equal(bind(report).get('a').score, 0.5);
  assert.equal(bind(report, 'other').size, 0);
  const broken = structuredClone(report); broken.results[0].expandedTop5[0].witness.steps[0].to = 'task:b';
  assert.throws(() => bind(broken), /WITNESS_INVALID/);
});

test('structural observations cannot cross source revisions', () => {
  const sha = b => createHash('sha256').update(b).digest('hex');
  const taxonomyBytes = Buffer.from(JSON.stringify({ taskId: 'a', taskRevision: 'r', sourceRef: 'p', sourceSha256: 's' }) + '\n');
  const report = { schema: 'atlas.openspec-task-ast-canary.v1', canonicalAuthority: false, writesPerformed: false,
    results: [{ ref: 'p', sourceRevision: 's', syntaxStatus: 'RECOVERED_WITH_ERRORS', scanCompleteness: 'PARTIAL_AST_FAILED',
      bindings: [{ taskId: 'a', taskRevision: 'r', status: 'SOURCE_LINE_VERIFIED', coveringSyntaxNodes: [], markdownSections: [] }] }] };
  const bind = value => { const reportBytes = Buffer.from(JSON.stringify(value));
    return bindOpenSpecStructuralCanaryV1({ reportBytes, expectedSha256: sha(reportBytes), taxonomyBytes, taxonomySha256: sha(taxonomyBytes) }); };
  assert.equal(bind(report).get('a').symbolAuthority, false);
  assert.throws(() => bind({ ...report, results: [{ ...report.results[0], sourceRevision: 'stale' }] }), /IDENTITY_MISMATCH/);
});

test('independent text clusters require matching population and checksums', () => {
  const sha = b => createHash('sha256').update(b).digest('hex');
  const row = { taskId: 'a', taskRevision: 'r', sourceRef: 'p', sourceSha256: 's' };
  const taxonomyBytes = Buffer.from(JSON.stringify(row) + '\n');
  const bytes = Buffer.from(JSON.stringify({ ...row, cluster: 19, clusterCosine: 0.5 }) + '\n');
  const input = { bytes, taxonomyBytes, taxonomySha256: sha(taxonomyBytes),
    summary: { algorithm: 'tfidf-svd64-existing-emeans-v1', assignmentsSha256: sha(bytes), rows: 1 } };
  assert.equal(bindOpenSpecSemanticClustersV1(input).get('a').cluster, 19);
  assert.throws(() => bindOpenSpecSemanticClustersV1({ ...input, bytes: Buffer.from('{}') }), /RECEIPT_INVALID/);
  const foreign = Buffer.from(JSON.stringify({ ...row, taskRevision: 'stale' }) + '\n');
  assert.throws(() => bindOpenSpecSemanticClustersV1({ ...input, bytes: foreign,
    summary: { ...input.summary, assignmentsSha256: sha(foreign) } }), /IDENTITY_MISMATCH/);
});
