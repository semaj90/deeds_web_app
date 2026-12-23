import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const sha = b => createHash('sha256').update(b).digest('hex');
const root = '.tmp/review/';
const names = {
  previous: root + 'wave48-frozen-gates-v3.json',
  graph: root + 'wave48-observed-graph-verification-v1.json',
  ppr: root + 'wave48-observed-role-ppr-v1.json',
  bounds: root + 'wave48-observed-hyperedge-bounds-v2.json',
  repair: '.tmp/atlas/wave48-top10-isolated-v5/receipt.json',
  outcome: '.tmp/atlas/wave48-top10-isolated-v5/learning-outcome-v1.json',
  patch: '.tmp/atlas/wave48-top10-isolated-v5/repair.patch'
};
const bytes = Object.fromEntries(Object.entries(names).map(([k, p]) => [k, readFileSync(p)]));
const data = Object.fromEntries(Object.entries(bytes).filter(([k]) => k !== 'patch').map(([k, b]) => [k, JSON.parse(b)]));
if (!data.graph.witnessesVerified || !data.graph.bitmapVerified || data.graph.maxDensePprError > 1e-5 ||
    data.graph.graphAdmission || data.ppr.graphAdmission || data.repair.patchSha256 !== sha(bytes.patch) ||
    !data.repair.canonicalFilesUnchanged || data.repair.after.exitCode !== 0 ||
    data.repair.proposedTestsAgainstOriginal.exitCode === 0 || data.outcome.executionGrant !== null ||
    data.outcome.canonicalTaskClosed || data.outcome.trainingEligible) throw Error('ACCEPTANCE_BINDING');
const report = {
  schema: 'atlas.wave48.acceptance-readback.v1',
  artifacts: Object.fromEntries(Object.entries(names).map(([k, path]) => [path, sha(bytes[k])])),
  observedGraph: { nodes: data.graph.nodes, edges: data.graph.edges, maxDensePprError: data.graph.maxDensePprError,
    pathCounts: data.bounds.results.map(r => r.paths.length), graphAdmission: false },
  repair: { taskId: data.outcome.outcome.taskId, isolatedTestsPassed: true, executionGrant: null,
    canonicalTaskClosed: false, humanReviewRequired: true },
  remaining: ['TRUSTED_WORKSPACE_PIN', 'CURRENT_GRAPH_ADMISSION', 'REVIEWED_LABELS',
    'CANONICAL_TASK_EXECUTION_GRANT', 'SOM_REPRESENTATION_BINDING', 'LIVE_OPTIONAL_TOOL_REGISTRATION'],
  canonicalAuthority: false, productionAdmission: false, trainingEligible: false, writesPerformed: false
};
writeFileSync(root + 'wave48-acceptance-readback-v1.json', JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ graphNodes: report.observedGraph.nodes, task: report.repair.taskId, remaining: report.remaining.length }));
