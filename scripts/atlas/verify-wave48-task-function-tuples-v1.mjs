import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
const hash = b => createHash('sha256').update(b).digest('hex');
const root = realpathSync('.');
const bytes = readFileSync('.tmp/review/wave48-task-function-tuples-v3.json');
const data = JSON.parse(bytes);
const registryBytes = readFileSync('.tmp/review/wave48-task-symbol-registry-v2.json');
const registry = JSON.parse(registryBytes);
if (data.registrySha256 !== hash(registryBytes)) throw Error('REGISTRY_DIGEST');
const bindings = new Map(registry.results.map(r => [JSON.stringify([r.taskKey,r.sourceRef,r.sourceRevision,r.start,r.end]),r]));
const auditBytes = readFileSync('.tmp/review/wave48-task-function-integrity-v4.json');
const audit = JSON.parse(auditBytes);
if (data.inputSha256 !== hash(auditBytes)) throw Error('AUDIT_DIGEST');
const expected = new Map(audit.results.filter(r => r.classification === 'SOURCE_BOUND_PROPOSAL')
  .map(r => [JSON.stringify([r.taskKey,r.sourceRef,r.sourceRevision,r.declaration.byteStart,r.declaration.byteEnd]),r]));
const seen = new Set();
for (const entry of data.tuples) {
  const t = entry.tuple, p = t.provenance, s = t.evidenceSpan;
  const key = JSON.stringify([entry.taskKey,t.sourceRef,p.sourceRevision,s.start,s.end]);
  const row = expected.get(key);
  if (!row || seen.has(t.tupleId) || entry.reviewed || entry.qualification !== 'PROPOSAL_ONLY' ||
      t.evidenceState !== 'GATED' || t.ontologyIds.length || t.conceptIds.length ||
      p.workspaceRevision || t.participants[0].role !== 'source' || t.participants[1].role !== 'task')
    throw Error('TUPLE_AUTHORITY');
  const file = realpathSync(path.resolve(root,t.sourceRef)), rel = path.relative(root,file);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw Error('SCOPE');
  const source = readFileSync(file);
  const span = hash(source.subarray(s.start,s.end));
  if ('sha256:' + hash(source) !== p.sourceRevision || p.evidenceSpanChecksum !== 'sha256:' + span ||
      t.tupleId !== 'proposal:' + hash(JSON.stringify([entry.taskKey,t.sourceRef,p.sourceRevision,s.start,s.end,span])))
    throw Error('SOURCE_BINDING');
  const b = bindings.get(key);
  const symbol = t.participants.find(p => p.entityKind === 'ast_symbol');
  if (!b || (b.state === 'EXACT_HISTORICAL_BINDING'
    ? !symbol || symbol.entityId !== b.matches[0].stable_symbol_id ||
      entry.historicalSymbolBinding?.symbolVersionId !== b.matches[0].symbol_version_id
    : !!symbol)) throw Error('SYMBOL_BINDING');
  seen.add(t.tupleId);
  expected.delete(key);
}
if (expected.size) throw Error('MISSING_TUPLES');
const receipt = { schema:'atlas.wave48.task-function-tuple-readback.v1', tupleSha256:hash(bytes),
  auditSha256:hash(auditBytes), verified:seen.size, reviewed:0, ontologyBound:0,
  canonicalAuthority:false, productionAdmission:false, trainingEligible:false };
writeFileSync('.tmp/review/wave48-task-function-tuple-readback-v2.json', JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(receipt));
