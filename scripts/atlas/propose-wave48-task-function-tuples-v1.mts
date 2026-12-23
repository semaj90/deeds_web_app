import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { OntologyLinkedTupleV1Schema } from '../../sveltekit-frontend/src/lib/server/atlas/contracts/ontology-linked-tuple-v1.js';

const root = realpathSync('.');
const hash = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');
const input = readFileSync('.tmp/review/wave48-task-function-integrity-v4.json');
const audit = JSON.parse(input.toString());
const registryBytes = readFileSync('.tmp/review/wave48-task-symbol-registry-v2.json');
const registry = JSON.parse(registryBytes.toString());
if (registry.inputSha256 !== hash(input)) throw Error('REGISTRY_AUDIT_BINDING');
const registryByKey = new Map<string, any>(registry.results.map((r: any) =>
  [JSON.stringify([r.taskKey,r.sourceRef,r.sourceRevision,r.start,r.end]),r]));
const output = process.argv[2];
if (!/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('SCRATCH_OUTPUT_REQUIRED');
function readSource(ref: string) {
  const full = realpathSync(path.resolve(root, ref));
  const rel = path.relative(root, full);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw Error('SOURCE_SCOPE');
  return readFileSync(full);
}
const tuples = [];
const refused: Record<string, number> = {};
for (const row of audit.results) {
  if (row.classification !== 'SOURCE_BOUND_PROPOSAL') continue;
  const d = row.declaration;
  const source = readSource(row.sourceRef);
  const taskBytes = readSource(row.taskRef);
  const line = taskBytes.toString('utf8').split(/\r?\n/)[row.taskLine - 1];
  const taskText = line?.trim().replace(/^- \[ \]\s+/, '');
  const valid = d && Number.isSafeInteger(d.byteStart) && Number.isSafeInteger(d.byteEnd)
    && d.byteStart >= 0 && d.byteEnd > d.byteStart && d.byteEnd <= source.length
    && 'sha256:' + hash(source) === row.sourceRevision
    && hash(source.subarray(d.byteStart, d.byteEnd)) === (d.declarationSha256 ?? d.sha256)
    && /^\s*- \[ \]\s+/.test(line ?? '') && hash(row.taskRef + '\n' + taskText) === row.taskKey;
  if (!valid) { refused.SOURCE_OR_TASK_DRIFT = (refused.SOURCE_OR_TASK_DRIFT ?? 0) + 1; continue; }
  const spanHash = hash(source.subarray(d.byteStart, d.byteEnd));
  const binding = registryByKey.get(JSON.stringify([row.taskKey,row.sourceRef,row.sourceRevision,d.byteStart,d.byteEnd]));
  const historical = binding?.state === 'EXACT_HISTORICAL_BINDING' ? binding.matches[0] : null;
  const taskRevision = 'sha256:' + hash(taskBytes);
  const identity = [row.taskKey, row.sourceRef, row.sourceRevision, d.byteStart, d.byteEnd, spanHash];
  const tuple = OntologyLinkedTupleV1Schema.parse({
    tupleId: 'proposal:' + hash(JSON.stringify(identity)), schemaVersion: 'ontology-linked-tuple.v1',
    sourceRef: row.sourceRef, surfaceText: row.symbolName, label: 'task_function_candidate',
    labelKind: 'tag', labelSource: 'regex', ontologyIds: [], conceptIds: [],
    participants: [
      { entityId: row.sourceRef, entityKind: 'source_ref', role: 'source', label: row.symbolName },
      { entityId: row.taskRef, entityKind: 'source_ref', role: 'task', label: row.taskKey },
      ...(historical ? [{entityId:historical.stable_symbol_id,entityKind:'ast_symbol',role:'symbol'}] : [])
    ],
    evidenceRefs: ['sha256:' + spanHash, taskRevision, ...(historical ? [historical.symbol_version_id] : [])],
    evidenceSpan: { sourceRef: row.sourceRef, start: d.byteStart, end: d.byteEnd },
    confidence: 0, evidenceState: 'GATED', lifecycle: 'OBSERVED',
    provenance: { sourceTables: [], labelerVersion: null, taggerVersion: null, ontologyVersion: null,
      nlpVersion: null, sourceRevision: row.sourceRevision, taskRevision,
      evidenceSpanChecksum: 'sha256:' + spanHash, producerId: 'wave48-task-function-proposal-v1',
      producerRevision: 'sha256:' + hash(input), inputDigest: 'sha256:' + hash(JSON.stringify(identity)) }
  });
  tuples.push({ taskKey: row.taskKey, evidence: row.evidence, qualification: 'PROPOSAL_ONLY',
    reviewed: false, confidenceMeaning: 'UNSCORED', workspaceRevision: null,
    historicalSymbolBinding: historical ? {stableSymbolId:historical.stable_symbol_id,
      symbolVersionId:historical.symbol_version_id, workspaceRevision:historical.workspace_revision} : null, tuple });
}
writeFileSync(output, JSON.stringify({ schema: 'atlas.wave48.task-function-tuples.v1',
  inputSha256: hash(input), registrySha256: hash(registryBytes), tuples, refused, canonicalAuthority: false, productionAdmission: false,
  trainingEligible: false, writesPerformed: false }, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ tuples: tuples.length, refused, output }));
