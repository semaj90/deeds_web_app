import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const sha = b => 'sha256:' + createHash('sha256').update(b).digest('hex');
const boardBytes = readFileSync('.tmp/review/wave35-current-program-v2.json');
const task = JSON.parse(boardBytes).tasks.find(t => t.taskKey === 'parent-atlas-openspec-task-triage-pipeline:41');
if (!task || task.state !== 'OPEN' || task.executionState !== 'ACTIONABLE' ||
    task.taskIdentity.taskRevision !== task.blockHash || !task.hierarchy?.effectiveDependencies) throw Error('TASK_UNQUALIFIED');
const taskBytes = readFileSync(task.source);
const lines = taskBytes.toString('utf8').split(/\r?\n/);
if (!lines[task.line - 1]?.includes(task.text)) throw Error('TASK_SOURCE_DRIFT');
const path = '.okf/ontologies/atlas-domain-and-language-terms-v1.obo';
const bytes = readFileSync(path);
const text = bytes.toString('utf8');
const matches = [...text.matchAll(/^\[Term\]\r?\n([\s\S]*?)(?=^\[|$(?![\s\S]))/gm)];
const term = matches.find(m => /^id: ATLASDOM:test\r?$/m.test(m[1]));
if (!term) throw Error('ONTOLOGY_TERM_MISSING');
const byteStart = Buffer.byteLength(text.slice(0, term.index), 'utf8');
const byteEnd = byteStart + Buffer.byteLength(term[0], 'utf8');
const result = { schema: 'atlas.wave35.triage-ontology-proposal.v1', taskKey: task.taskKey,
  taskRevision: task.taskIdentity.taskRevision, taskSource: task.source, taskSourceSha256: sha(taskBytes),
  boardSha256: sha(boardBytes), effectiveDependencies: task.hierarchy.effectiveDependencies,
  ontology: { sourceRef: path, revision: sha(bytes), id: 'ATLASDOM:test', byteStart, byteEnd,
    spanSha256: sha(bytes.subarray(byteStart, byteEnd)), name: /^name: (.+)$/m.exec(term[1])?.[1].trim() },
  mapping: 'TESTING_TOPIC_PROPOSAL_ONLY', reviewed: false, graphAdmitted: false,
  canonicalAuthority: false, productionAdmission: false, writesPerformed: false };
writeFileSync('.tmp/review/wave35-triage-ontology-proposal-v1.json', JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ term: result.ontology.id, bytes: byteEnd - byteStart, dependencies: result.effectiveDependencies.length }));
