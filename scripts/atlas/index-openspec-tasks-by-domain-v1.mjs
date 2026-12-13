// Build overlapping domain views over an existing OpenSpec implementation program.
// This is an index only. It does not reclassify tasks, select work, or write ledgers.
import fs from 'node:fs';
import path from 'node:path';

const [inputArg, outputArg] = process.argv.slice(2);
if (!inputArg || !outputArg) throw new Error('USAGE: node scripts/atlas/index-openspec-tasks-by-domain-v1.mjs <program.json> <output-prefix>');
const inputPath = path.resolve(inputArg);
const prefix = path.resolve(outputArg);
const program = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
if (!Array.isArray(program.tasks) || !program.summary) throw new Error('IMPLEMENTATION_PROGRAM_SCHEMA_INVALID');

const domains = [
  ['authority_source_identity', /source authority|source revision|workspace revision|admission|grant|packet identity|source binding|profile reconciliation|current workspace/i],
  ['classification_ontology', /feature.?label|domain.?classif|atlasdom|taxonomy|obo|ontology|concept|entity extraction/i],
  ['eg2_retrieval_lexical', /eg2|embedding|mrl|qdrant|bm25|bm42|searchruntime|retrieval|candidate snapshot/i],
  ['ast_symbols_indexing', /ast.?grep|tree.?sitter|ts.?morph|symbol registry|symbol-to|source span|structural extraction/i],
  ['graph_topology_rtx', /k.?means|page.?rank|\bppr\b|\bkag\b|graph|cuml|cutile|\bsimt\b|cuda|rtx|spectral|\bsom\b|topology/i],
  ['feature_abi_scorer', /feature matrix|feature snapshot|feature.?schema|scorer|rerank|13d|16d|availability mask|null feature|packed feature/i],
  ['ace_context_dspy', /\bace(?:[0-9]+|v[0-9]+)?\b|context.?manifest|prompt.?map|dspy|prefill|context engineering|mastra|prompt tournament/i],
  ['learning_evaluation', /xgboost|gru|mlp|fm.?rank|backprop|golden|training|ranker|tournament|verified outcome|learning/i],
  ['execution_trace_workboard', /workboard|openspec|dependency|work.?package|queue|fsm|trace|receipt|idempotency/i],
  ['runtime_deployment', /sidecar|docker|container|deployment|health|8095|8098|8094|18094|service restart/i],
];

const byTask = new Map();
const views = Object.fromEntries(domains.map(([key]) => [key, []]));
views.unclassified = [];
const assignments = new Map();
const packageIds = new Set();
for (const { id, taskKeys } of program.workPackages) {
  if (!id || packageIds.has(id)) throw new Error('PACKAGE_ID_INVALID');
  packageIds.add(id);
  for (const key of taskKeys) {
    if (assignments.has(key)) throw new Error('DUPLICATE_PACKAGE_ASSIGNMENT');
    assignments.set(key, id);
  }
}
for (const key of program.reviewQueue.taskKeys) {
  if (assignments.has(key)) throw new Error('DUPLICATE_REVIEW_ASSIGNMENT');
  assignments.set(key, null);
}
for (const task of program.tasks) {
  if (!task.taskKey || !task.source || !Number.isInteger(task.line)) throw new Error('TASK_SOURCE_IDENTITY_MISSING');
  if (byTask.has(task.taskKey)) throw new Error(`DUPLICATE_TASK_KEY:${task.taskKey}`);
  byTask.set(task.taskKey, task);
  if (task.state !== 'OPEN' || assignments.get(task.taskKey) !== (task.workPackageId ?? null)) {
    throw new Error(`OPEN_TASK_ASSIGNMENT_INVALID:${task.taskKey}`);
  }
  const text = `${task.text ?? ''} ${task.change ?? ''}`.replaceAll('_', ' ');
  const matches = domains.filter(([, pattern]) => pattern.test(text)).map(([domain]) => domain);
  if (!matches.length) matches.push('unclassified');
  for (const domain of matches) views[domain].push({
    taskKey: task.taskKey,
    ledgerId: task.ledgerId ?? null,
    blockHash: task.blockHash,
    change: task.change,
    source: task.source,
    line: task.line,
    status: task.state,
    gate: task.gateState,
    mutation: task.mutationClass,
    program: task.primaryProgramId ?? 'REVIEW_REQUIRED',
    owner: task.owner ?? null,
    canonicalOwner: task.canonicalOwner ?? null,
    package: task.workPackageId ?? null,
    text: task.text,
  });
}
for (const rows of Object.values(views)) rows.sort((a, b) => a.source.localeCompare(b.source) || a.line - b.line || a.taskKey.localeCompare(b.taskKey));

const exported = new Set(Object.values(views).flatMap(rows => rows.map(row => row.taskKey)));
if (assignments.size !== byTask.size || packageIds.size !== program.summary.workPackageCount ||
    [...byTask.keys()].some(key => !exported.has(key))) throw new Error('DOMAIN_EXPORT_COVERAGE_MISMATCH');
const workboard = {
  schema: 'atlas.openspec-domain-task-index.v1',
  input: inputPath,
  generatedAt: program.generatedAt,
  sourceProgramSchema: program.schema,
  counts: {
    tasksIndexed: exported.size,
    packagedTasks: assignments.size - program.reviewQueue.taskKeys.length,
    reviewQueueTasks: program.reviewQueue.taskKeys.length,
    totalTasks: program.summary.totalTasks,
    openTasks: program.summary.openTasks,
    completedTasks: program.summary.completedTasks,
    packages: program.summary.workPackageCount,
    duplicateAssignments: program.summary.duplicateTaskAssignments,
    missingAssignments: program.summary.missingTaskAssignments,
    foreignAssignments: program.summary.foreignTaskAssignments,
    inventedDependencies: program.summary.dependenciesInvented,
    schedulerSelected: program.summary.schedulerSelectedOpenTasks,
  },
  policy: 'Overlapping keyword discovery views only. Original task identity, source, gate, program, owner and package are preserved. Keyword matches do not establish ownership or readiness.',
  domains: Object.fromEntries(Object.entries(views).map(([key, rows]) => [key, { count: rows.length, tasks: rows }])),
};
if (workboard.counts.tasksIndexed !== workboard.counts.openTasks) throw new Error('OPEN_TASK_COVERAGE_MISMATCH');
fs.mkdirSync(path.dirname(prefix), { recursive: true });
fs.writeFileSync(`${prefix}.json`, `${JSON.stringify(workboard, null, 2)}\n`, { flag: 'wx' });
const md = [
  '# OpenSpec tasks by domain', '',
  `Source program: ${inputPath}`, `Generated: ${program.generatedAt}`, '',
  `Open tasks indexed ${workboard.counts.tasksIndexed}/${workboard.counts.openTasks}; total tasks ${workboard.counts.totalTasks}; packages ${workboard.counts.packages}.`,
  `Assignment audit: duplicate ${workboard.counts.duplicateAssignments}; missing ${workboard.counts.missingAssignments}; foreign ${workboard.counts.foreignAssignments}; invented dependencies ${workboard.counts.inventedDependencies}; scheduler selected ${workboard.counts.schedulerSelected}.`, '',
  `Packages contain ${workboard.counts.packagedTasks} tasks. The review queue contains ${workboard.counts.reviewQueueTasks}.`,
  'Groups overlap. Tasks without a keyword match appear under unclassified. Assignment and readiness come from the program.',
  ...Object.entries(workboard.domains).flatMap(([domain, group]) => ['', `## ${domain} (${group.count})`, '', ...group.tasks.map((t) => `- ${t.taskKey} — ${t.source}:${t.line}; ${t.status}/${t.gate}; ${t.program}; owner ${t.owner ?? 'unresolved'}; package ${t.package ?? 'none'} — ${t.text}`)]),
].join('\n');
fs.writeFileSync(`${prefix}.md`, `${md}\n`, { flag: 'wx' });
console.log(JSON.stringify({ schema: workboard.schema, counts: workboard.counts, domainCounts: Object.fromEntries(Object.entries(views).map(([k, v]) => [k, v.length])), outputs: [`${prefix}.json`, `${prefix}.md`] }, null, 2));
