import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const sha = b => createHash('sha256').update(b).digest('hex');
const raw = readFileSync('.tmp/review/wave35-current-program-v2.json');
const board = JSON.parse(raw);
// Existing workboard references for review. Each link is checked against its source.
const mapping = {
  openspec: ['atlas-directory-first-analysis-v1:103'],
  schemaLineage: ['atlas-directory-first-analysis-v1:67'],
  frozenCorpus: ['parent-atlas-document-governance-master-index:279'],
  externalDocs: ['parent-atlas-document-governance-master-index:235'],
  structural: ['atlas-directory-first-analysis-v1:23'],
  binary: ['parent-atlas-ml-graph-retrieval-convergence:724'],
  lexicalSemantic: ['parent-atlas-eg2-mrl-symbol-reranker-pipeline:307'],
  topology: ['parent-atlas-workboard-feature-utility-fabric:657'],
  graph: ['parent-atlas-candidate-feature-execution-fabric:741'],
  frameworks: ['parent-atlas-agent-framework-integration-hardening:3', 'parent-atlas-agent-framework-integration-hardening:19'],
  ace: ['parent-atlas-ace-rlm-bitfrost-integration:15607'],
  ordinal: ['parent-atlas-ace-bitfrost-cache-correctness:1030'],
  featureReview: ['parent-atlas-candidate-feature-execution-fabric:1878'],
};
const tasks = new Map(board.tasks.map(t => [t.taskKey, t]));
if (tasks.size !== board.tasks.length) throw Error('DUPLICATE_TASK_KEY');
const files = new Map(), links = [];
for (const [workstream, keys] of Object.entries(mapping)) for (const key of keys) {
  const task = tasks.get(key);
  if (!task) throw Error('TASK_MISSING:' + key);
  if (!files.has(task.source)) files.set(task.source, sha(readFileSync(task.source)));
  const sourceSha256 = files.get(task.source);
  if ('sha256:' + sourceSha256 !== board.source.sourceFileHashes[task.source]) throw Error('SOURCE_CHANGED:' + task.source);
  links.push({ workstream, taskKey: key, source: task.source, line: task.line, sourceSha256,
    taskBlockHash: task.blockHash, executionState: task.executionState, text: task.text,
    relationship: 'REVIEW_CANDIDATE', schedulerPermission: 'NOT_SELECTED' });
}
const report = { schema: 'atlas.wave35.openspec-work-map.v1', boardSha256: sha(raw),
  links, workstreamCount: Object.keys(mapping).length, canonicalAuthority: false,
  productionAdmission: false, taskClosureAuthorized: false };
writeFileSync('.tmp/review/wave35-openspec-work-map-v1.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ workstreams: report.workstreamCount, links: links.length }));
