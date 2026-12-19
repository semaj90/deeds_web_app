import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { evaluateFrozenSymbolRegistryV1 } from './frozen-symbol-registry-diagnostic-v1.mjs';

const sha = (b) => createHash('sha256').update(b).digest('hex');
const workspaceRevision = 'sha256:' + 'a'.repeat(64);
function fixture() {
  const candidates = ['retryJob', 'flushCache'].map((name, ordinal) => {
    const contentUtf8 = 'function ' + name + '() {}';
    const hash = sha(contentUtf8);
    const sourceRef = 'fixture://' + name;
    const sourceRevision = 'sha256:' + hash;
    return { candidateId: 'fixture:' + ordinal, candidateOrdinal: ordinal, contentUtf8,
      contentSha256: hash, sourceRef, sourceRevision, workspaceRevision, fixtureOnly: true,
      expectedDomain: 'backend', symbols: [{ name, qualifiedName: name, symbolVersionId: 'symbol:' + ordinal,
        sourceRef, sourceRevision, workspaceRevision, byteStart: 9, byteEnd: 9 + name.length }],
      entities: [] };
  });
  return { candidates, relations: [], workspaceRevision, queries: [{ caseId: 'q', query: 'retryJob' }],
    taxonomy: { version: 1, domains: [{ id: 'backend', label: 'Backend', description: 'Backend code' }] } };
}
test('binds exact symbols and lexical results to a frozen candidate map without assigning a domain', () => {
  const r = evaluateFrozenSymbolRegistryV1(fixture());
  assert.deepEqual(r.results[0].exactSymbolVersions, ['symbol:0']);
  assert.equal(r.results[0].lexical[0].candidateId, 'fixture:0');
  assert.equal(r.results[0].domainProposal, null);
  assert.equal(r.productionAdmission, false);
});
test('rejects stale symbol source and altered bytes', () => {
  const a = fixture();
  a.candidates[0].symbols[0].sourceRevision = 'stale';
  assert.throws(() => evaluateFrozenSymbolRegistryV1(a), /SPAN_INVALID/);
  const b = fixture();
  b.candidates[0].contentUtf8 += 'x';
  assert.throws(() => evaluateFrozenSymbolRegistryV1(b), /SOURCE_INVALID/);
});
test('rejects relation evidence that substitutes another byte span', () => {
  const f = fixture();
  const c = f.candidates[0];
  const span = { byteStart: 9, byteEnd: 17 };
  c.entities.push({ entityId: 'entity:0', sourceRef: c.sourceRef,
    sourceRevision: c.sourceRevision, workspaceRevision: f.workspaceRevision,
    evidenceSpan: span, needle: 'retryJob' });
  f.relations.push({ relationId: 'relation:0', fixtureOnly: true, productionAdmission: false,
    participants: [{ entityId: 'entity:0', evidence: { sourceRef: c.sourceRef,
      sourceRevision: c.sourceRevision, workspaceRevision: f.workspaceRevision,
      evidenceSpan: { byteStart: 0, byteEnd: 8 } } }] });
  assert.throws(() => evaluateFrozenSymbolRegistryV1(f), /RELATION_STALE/);
});
test('preserves relation roles and bounded path witnesses for a non-seeded candidate', () => {
  const f = fixture();
  f.candidates.push({ ...f.candidates[1], candidateId: 'fixture:2', candidateOrdinal: 2,
    sourceRef: 'fixture://third', symbols: [] });
  for (let i = 0; i < 3; i++) {
    const c = f.candidates[i], span = { byteStart: 9, byteEnd: i === 0 ? 17 : 19 };
    c.entities = [{ entityId: 'entity:' + i, sourceRef: c.sourceRef, sourceRevision: c.sourceRevision,
      workspaceRevision: f.workspaceRevision, evidenceSpan: span, needle: i === 0 ? 'retryJob' : 'flushCache' }];
  }
  f.relations = [[0, 1], [1, 2]].map((ids, index) => ({
    relationId: 'relation:' + index, predicate: 'CALLS', fixtureOnly: true, productionAdmission: false,
    participants: ids.map((i, role) => ({ entityId: 'entity:' + i, role: role ? 'CALLEE' : 'CALLER',
      evidence: { sourceRef: f.candidates[i].sourceRef, sourceRevision: f.candidates[i].sourceRevision,
        workspaceRevision: f.workspaceRevision, evidenceSpan: f.candidates[i].entities[0].evidenceSpan } }))
  }));
  const result = evaluateFrozenSymbolRegistryV1(f).results[0].graphExpansion;
  assert.ok(result.witnesses.some((w) => w.to.candidateId !== w.from.candidateId
    && w.from.role && w.to.role && w.predicate === 'CALLS'));
  assert.equal(result.truncated, false);
});
