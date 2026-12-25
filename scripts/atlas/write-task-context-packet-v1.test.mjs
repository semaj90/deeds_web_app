import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildTaskContextPacket, mentionedReads, readExcerpts, redactSecrets, verifyExcerpts } from './build-task-context-packet-v1.mjs';
import { declaredTaskIds, fitPacket, reviewedRecommendation, tableEvidence, toRow, unsupportedClaims, taskEvidence } from './write-task-context-packet-v1.mjs';
import { sha256 } from './lib/wfu-metadata.mjs';

const task = {
  stableKey: 'change#1', source: 'openspec/changes/change/tasks.md', line: 1, blockHash: 'sha256:x',
  text: 'DOC-01 Rerun the crawler for the captured site', state: 'OPEN',
  declared: { params: { site: 'oaklib' }, reads: ['scripts/a.py'], writes: ['out/dir'] },
};
const lines = [`- [ ] ${task.text}`];

test('packet carries fields, keywords and unreviewed tuples', () => {
  const packet = buildTaskContextPacket({ task, lines });
  assert.deepEqual(packet.params, { site: 'oaklib' });
  assert.ok(packet.keywords.includes('oaklib') && packet.keywords.includes('crawler'));
  assert.ok(!packet.keywords.includes('the'));
  assert.ok(packet.tuples.length === 3 && packet.tuples.every((t) => t.reviewed === false));
  assert.deepEqual(packet.recommendRequest.allowedTargetCandidateIds, ['out/dir']);
});

test('changed tuples change the request checksum but not the upsert key', () => {
  const a = buildTaskContextPacket({ task, lines });
  const b = buildTaskContextPacket({ task, lines, extraTuples: [{ subject: 's', predicate: 'p', object: 'o', reviewed: false }] });
  assert.equal(a.contextChecksum, b.contextChecksum);
  assert.notEqual(a.recommendRequest.contextManifestChecksum, b.recommendRequest.contextManifestChecksum);
});

test('no declared files means no recommendation request', () => {
  const packet = buildTaskContextPacket({ task: { ...task, declared: { params: { a: 'b' } } }, lines });
  assert.equal(packet.recommendRequest, null);
  assert.equal(packet.recommendRequestOmitted, 'NO_DECLARED_FILES');
});

test('excerpts are bounded and never read secrets or files outside the repository', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'excerpt-'));
  mkdirSync(path.join(root, 'dir'));
  writeFileSync(path.join(root, '.env'), 'TOKEN=abc');
  writeFileSync(path.join(root, 'a.txt'), [...Array(200).keys()].map((i) => (i === 150 ? 'needle here' : `line ${i}`)).join('\n'));
  const { excerpts, omitted } = readExcerpts(root, ['a.txt', '.env', 'dir', 'missing', '..'], ['needle']);
  assert.equal(excerpts.length, 1);
  assert.ok(excerpts[0].text.includes('needle') && excerpts[0].startLine <= 151 && excerpts[0].endLine >= 151);
  assert.deepEqual(omitted.map((o) => o.reason), ['SECRET_PATH', 'EMPTY_DIRECTORY', 'NOT_FOUND', 'OUTSIDE_REPOSITORY']);
  const packet = buildTaskContextPacket({ task, lines, excerpts });
  assert.ok(packet.recommendRequest.allowedEvidenceRefs.some((r) => r.startsWith('a.txt#L')));
  assert.equal(packet.excerpts[0].text, undefined);
});

test('row shape and declared-task selection', () => {
  const row = toRow(buildTaskContextPacket({ task, lines }));
  assert.equal(row.length, 8);
  assert.equal(JSON.parse(row[4]).recommendation, undefined);
  const workboard = { taskInventory: [task, { ...task, stableKey: 'change#2', declared: null }, { ...task, stableKey: 'change#3', state: 'DONE' }] };
  assert.deepEqual(declaredTaskIds(workboard), ['change#1']);
});

test('excerpt byte spans and digests are exact, and a changed file is detected', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'excerpt-'));
  const file = path.join(root, 'a.txt');
  writeFileSync(file, 'héllo — first\r\nneedle ✓ second\r\nthird\r\n');
  const [excerpt] = readExcerpts(root, ['a.txt'], ['needle']).excerpts;
  const raw = readFileSync(file).subarray(excerpt.startByte, excerpt.endByte);
  assert.equal(excerpt.excerptSha256, sha256(raw));
  assert.equal(raw.toString('utf8').replace(/\r\n/g, '\n'), excerpt.text);
  assert.equal(excerpt.sourceRevision, sha256(readFileSync(file)));
  assert.equal(excerpt.workspaceRevision, null);
  assert.deepEqual(verifyExcerpts(root, [excerpt]), []);
  writeFileSync(file, 'changed');
  assert.deepEqual(verifyExcerpts(root, [excerpt]), [{ path: 'a.txt', reason: 'FILE_CHANGED' }]);
});

test('credential-shaped content is redacted', () => {
  const fake = ['AKIA', 'ABCDEFGHIJKLMNOP'].join('');
  const out = redactSecrets(`const password = "hunter2hunter2";\nurl=postgres://u:p4ssw0rd@host/db\n${fake}\nconst total = 3;`);
  assert.equal(out.redactions, 3);
  assert.ok(!/hunter2|p4ssw0rd|AKIAABC/.test(out.text) && out.text.includes('const total = 3;'));
});

test('directories are bounded and an oversized report yields only the exact record', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'excerpt-'));
  mkdirSync(path.join(root, 'dir'));
  for (const n of [1, 2, 3, 4, 5]) writeFileSync(path.join(root, 'dir', `f${n}.txt`), `body ${n}`);
  const listed = readExcerpts(root, ['dir'], ['f4']);
  assert.equal(listed.excerpts.length, 3);
  assert.equal(listed.excerpts[0].path, 'dir/f4.txt');
  assert.equal(listed.omitted[0].files, 5);
  writeFileSync(path.join(root, 'big.json'), JSON.stringify({ kind: 'report', tasks: { 'c:2': { note: 'wanted }{' }, 'c:3': { pad: 'x'.repeat(2_100_000) } } }, null, 2));
  const [hit] = readExcerpts(root, ['big.json'], [], { recordKey: 'c:2' }).excerpts;
  assert.equal(hit.qualification, 'RECORD_MATCHED_BY_LINE_UNVERIFIED');
  assert.ok(hit.text.includes('wanted') && !hit.text.includes('xxx'));
  const [header] = readExcerpts(root, ['big.json'], [], { recordKey: 'c:9' }).excerpts;
  assert.equal(header.qualification, 'NO_EXACT_RECORD_REPORT_HEADER_ONLY');
});

test('the excerpt budget shrinks to fit, and an unmeasured prompt is not called fitting', async () => {
  const build = (total) => ({ total, packet: { recommendRequest: { total } } });
  const fit = await fitPacket(build, async (r) => r.total, 4096);
  assert.deepEqual([fit.total, fit.tokenStatus], [3500, 'WITHIN_BUDGET']);
  const down = await fitPacket(build, async () => { throw new Error('down'); });
  assert.equal(down.promptTokens, null);
  assert.match(down.tokenStatus, /^UNMEASURED/);
});

test('a non-table name yields no table evidence', async () => {
  const client = { query: async () => ({ rows: [] }) };
  assert.deepEqual(await tableEvidence(client, ['missing', 'a/b', 'x"; drop table y']), []);
});

test('a reviewed recommendation is reused only for the request it answered', () => {
  const report = { packets: [{ taskId: 'change#1', recommendation: { recommendation: 'do it', contextManifestChecksum: 'sha256:a' } }] };
  assert.equal(reviewedRecommendation(report, 'change#1', 'sha256:a').recommendation, 'do it');
  assert.throws(() => reviewedRecommendation(report, 'change#1', 'sha256:b'), /REQUEST_CHANGED_SINCE_REVIEW/);
  assert.throws(() => reviewedRecommendation(report, 'change#2', 'sha256:a'), /NO_REVIEWED_RECOMMENDATION/);
});

test('files and numbers the model was never shown are flagged', () => {
  const request = { taskContext: 'run index.ts with 500', excerpts: [], allowedEvidenceRefs: [], allowedTargetCandidateIds: [] };
  assert.deepEqual(unsupportedClaims({ recommendation: 'Edit worker.ts near index.ts', nextValidationStep: 'see 500 of 999' }, request), ['worker.ts', '999']);
});

const bare = { ...task, declared: undefined };
const proposal = { source: task.source, title: task.text, screen: 'LIKELY_TASK', reportOnly: false, proposedReads: ['scripts/b.py'] };

test('mentioned files are used only when the task declares none', () => {
  assert.deepEqual(mentionedReads([proposal], bare, lines), ['scripts/b.py']);
  assert.deepEqual(mentionedReads([proposal], task, lines), []);
  assert.deepEqual(mentionedReads([proposal], { ...task, declared: { reads: [] } }, lines), []);
});

test('screened, report-only or ambiguous proposals give nothing', () => {
  assert.deepEqual(mentionedReads([{ ...proposal, screen: 'LIKELY_NOTE' }], bare, lines), []);
  assert.deepEqual(mentionedReads([{ ...proposal, reportOnly: true }], bare, lines), []);
  assert.deepEqual(mentionedReads([proposal, proposal], bare, lines), []);
  assert.deepEqual(mentionedReads([{ ...proposal, title: 'other' }], bare, lines), []);
});

test('mentioned files are labelled and never counted as declared', () => {
  const excerpts = [{ path: 'scripts/b.py', sha256: 'sha256:y', startLine: 1, endLine: 1, qualification: 'CURRENT_BYTES_DECLARED_SCOPE', text: 'x' }];
  const packet = buildTaskContextPacket({ task: bare, lines, excerpts, mentioned: ['scripts/b.py'] });
  assert.equal(packet.readsBasis, 'MENTIONED_IN_TASK_TEXT');
  assert.deepEqual(packet.reads, []);
  assert.equal(packet.dspyRequest, null);
  assert.equal(packet.excerpts[0].qualification, 'CURRENT_BYTES_MENTIONED_SCOPE');
  assert.deepEqual(packet.tuples.map((t) => [t.predicate, t.basis, t.reviewed]), [['mentions', 'MENTIONED_IN_TASK_TEXT', false]]);
  assert.match(packet.recommendRequest.taskContext, /mentions scripts\/b\.py \(unreviewed/);
  assert.deepEqual(JSON.parse(toRow(packet)[4]).mentionedReads, ['scripts/b.py']);
  assert.equal(buildTaskContextPacket({ task, lines, mentioned: ['scripts/b.py'] }).contextChecksum, buildTaskContextPacket({ task, lines }).contextChecksum);
});

test('related fields need matching file, line and task hash, and stay marked as not dependencies', async () => {
  const { relatedFields } = await import('./write-task-context-packet-v1.mjs');
  const index = new Map([['a/tasks.md:3', { taskHash: 'sha256:x', sequenceId: 2, summary: null, statedDependencies: [], related: [] }]]);
  assert.equal(relatedFields(index, { source: 'a/tasks.md', line: 3, blockHash: 'sha256:y' }), null);
  assert.equal(relatedFields(index, { source: 'a/tasks.md', line: 4, blockHash: 'sha256:x' }), null);
  const fields = relatedFields(index, { source: 'a/tasks.md', line: 3, blockHash: 'sha256:x' });
  assert.equal(fields.sequenceId, 2);
  assert.equal(fields.relatedAreDependencies, false);
});

test('proposal packet abstains on missing signals and never claims authority', async () => {
  const m = await import('./write-task-context-packet-v1.mjs');
  const packet = m.proposalPacket({
    packet: { taskRevision: 'sha256:a', keywords: [], tuples: [] }, task: { source: 'x/tasks.md', line: 3, text: 'do it' },
    related: null, sourceRevision: 'sha256:b', candidates: null, dependencies: [], bm25Terms: [], files: [], symbols: [],
  });
  assert.deepEqual(Object.values(packet.observed), [false, false, false, false, false, false]);
  assert.equal(packet.workspace_revision, null);
  assert.equal(packet.sequence_id, null);
  for (const key of ['dependency_verified', 'canonical_authority', 'dispatch_authorized', 'training_eligible']) assert.equal(packet[key], false);
});

test('stated dependencies need one matching task in the same file; similar tasks stay candidates', async () => {
  const m = await import('./write-task-context-packet-v1.mjs');
  const all = [{ file: 'f', id: 'A-1', taskHash: 'h1' }, { file: 'f', id: 'A-2', taskHash: 'h2' }, { file: 'f', id: 'A-2', taskHash: 'h3' }, { file: 'g', id: 'A-9', taskHash: 'h4' }];
  assert.deepEqual(m.statedDependencyHashes(all, 'f', ['A-1', 'A-2', 'A-9']).map((d) => d.taskHash), ['h1']);
  const axis = (i) => m.unitVector(Array.from({ length: 768 }, (_, j) => (j === i ? 2 : 0.001)));
  const vectors = new Map([['q', axis(0)], ['near', axis(0)], ['far', axis(1)]]);
  assert.equal(m.denseTopK(vectors, 'q', 1)[0].taskHash, 'near');
  assert.equal(m.denseTopK(vectors, 'absent'), null);
  assert.throws(() => m.unitVector([1, 2]), /VECTOR_DIM_2/);
  assert.deepEqual(m.symbolNames('call `loadTask()` and `x` and `buildPacket`'), ['loadTask', 'buildPacket']);
});

test('openspec context reports dependency states and does not count as task evidence', async () => {
  const { openSpecContext, buildTaskContextPacket } = await import('./build-task-context-packet-v1.mjs');
  const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const root = mkdtempSync(path.join(os.tmpdir(), 'acerec-'));
  mkdirSync(path.join(root, 'c/specs/x'), { recursive: true });
  writeFileSync(path.join(root, 'c/proposal.md'), '# Proposal\nalpha packet work\n');
  writeFileSync(path.join(root, 'c/specs/x/spec.md'), '# Spec\nalpha requirement\n');
  const lines = ['- [x] **AB-01 Done.** a', '- [ ] **AB-02 Open.** b',
    '- [ ] **AB-03 Task.** alpha <!-- wfu: depends=AB-01,AB-02,AB-09; writes=c/proposal.md -->', '- [ ] **AB-04 Bare.** alpha'];
  const task = { source: 'c/tasks.md', line: 3, text: 'AB-03 Task. alpha', stableKey: 'c#1', declared: { writes: ['c/proposal.md'] } };
  const spec = openSpecContext(root, task, lines, ['alpha']);
  assert.deepEqual(spec.dependencies.map((d) => d.state), ['CHECKED', 'NOT_CHECKED', 'NOT_FOUND']);
  assert.deepEqual(spec.unmetGates, ['AB-02', 'AB-09']);
  assert.equal(spec.excerpts.length, 2);
  assert.equal(taskEvidence(spec.excerpts).length, 0);
  const packet = buildTaskContextPacket({ task, lines, excerpts: spec.excerpts, openspec: spec });
  assert.match(packet.recommendRequest.taskContext, /depends AB-02 state=NOT_CHECKED/);
  assert.equal(openSpecContext(root, { ...task, line: 4 }, lines, ['alpha']).dependencies, null);
});

// --- request v2: task-text resolution and code-checked decisions ---
const fakeRepo = (files, hits = []) => ({ files, tracked: new Set(files), grep: () => hits });
const v2Resolution = { files: [], symbols: [], ambiguities: [], gates: [], commands: [], exists: () => true };

test('backticked paths and symbols resolve only when exact and unique', async () => {
  const { resolveTaskText } = await import('./build-task-context-packet-v1.mjs');
  const repo = fakeRepo(['a/one.ts', 'a/dup.ts', 'b/dup.ts', 'c/def.ts', 'c/def.test.ts'], [
    { path: 'c/def.ts', line: 7, text: 'export function loadThing(x) {' }, { path: 'c/def.test.ts', line: 1, text: 'function loadThing() {' },
    { path: 'a/dup.ts', line: 1, text: 'export class TwoOwners {' }, { path: 'b/dup.ts', line: 2, text: 'export class TwoOwners {' },
  ]);
  const got = resolveTaskText(repo, 'Fix `a/one.ts:12`, `dup.ts`, `gone/none.ts`, `loadThing()`, `TwoOwners`, `NotThereV1` and `plain`');
  assert.deepEqual(got.files, [{ path: 'a/one.ts', basis: 'EXACT_PATH' }, { path: 'c/def.ts', basis: 'SYMBOL_DEFINITION' }]);
  assert.deepEqual(got.symbols, [{ name: 'loadThing', path: 'c/def.ts', line: 7 }]);
  assert.deepEqual(got.ambiguities.map((a) => [a.name, a.matches]), [['dup.ts', 2], ['gone/none.ts', 0], ['TwoOwners', 2], ['NotThereV1', 0]]);
});

test('stated gates are followed and only unmet ones are reported', async () => {
  const { statedGates, taskDoneState } = await import('./build-task-context-packet-v1.mjs');
  const doc = ['- [ ] AB-01 Decide.', '- [ ] AB-02 Export, blocked on AB-01.', '- [x] AB-03 Done.', '- [ ] AB-04 Write, blocked until AB-02 and AB-03 pass.'];
  assert.deepEqual(statedGates(doc, doc[3]), [{ id: 'AB-02', state: 'NOT_CHECKED' }, { id: 'AB-01', state: 'NOT_CHECKED' }]);
  assert.deepEqual(statedGates(doc, '- [ ] mentions AB-01 only'), []);
  assert.equal(taskDoneState({ state: 'OPEN' }, '- [ ] AB-05 = DONE, tests pass'), 'STATED_DONE');
  assert.equal(taskDoneState({ state: 'OPEN' }, '- [ ] AB-05 DONE for v1; the reader remains open'), null);
});

test('section context has exact spans, stays under its own heading and is not file evidence', async () => {
  const { sectionContext } = await import('./build-task-context-packet-v1.mjs');
  const root = mkdtempSync(path.join(tmpdir(), 'section-'));
  const text = `# A\n- [ ] other\n## B\n- [x] before é\n- [ ] target\n  detail\n- [x] ${'after ✓ '.repeat(400)}\n## C\n- [ ] outside\n`;
  writeFileSync(path.join(root, 'tasks.md'), text);
  const found = sectionContext(root, { source: 'tasks.md', line: 5 }, text.split('\n'));
  assert.deepEqual(found.map((e) => [e.startLine, e.endLine]), [[3, 4], [7, 7]]);
  assert.deepEqual(verifyExcerpts(root, found), []);
  assert.ok(!found.some((e) => /outside|other|\uFFFD/.test(e.text)));
  assert.equal(taskEvidence(found).length, 0);
});

test('v2 changes only the request, and drops unresolved extractor tuples from it', () => {
  const extraTuples = [{ subject: 's', predicate: 'p', object: 'o', reviewed: false, basis: 'feature_ontology_tuples' }];
  const v1 = buildTaskContextPacket({ task, lines, extraTuples });
  const v2 = buildTaskContextPacket({ task, lines, extraTuples, resolution: v2Resolution });
  assert.equal(v1.contextChecksum, v2.contextChecksum);
  assert.deepEqual(v1.tuples, v2.tuples);
  assert.equal(v1.recommendRequest.schema, 'atlas.dspy-recommend-request.v1');
  assert.equal(v2.recommendRequest.schema, 'atlas.dspy-recommend-request.v2');
  assert.equal(v1.recommendRequest.tuples.length - v2.recommendRequest.tuples.length, 1);
  assert.equal(buildTaskContextPacket({ task, lines, resolution: { ...v2Resolution, exists: () => false } }).recommendRequestOmitted, 'NO_FILE_EVIDENCE');
});

test('acceptance commands must run a real script or a tracked test and never apply', async () => {
  const { acceptanceCommandProblem, acceptanceCommands } = await import('./build-task-context-packet-v1.mjs');
  const repo = fakeRepo(['scripts/worker.mjs', 'scripts/worker.test.mjs', 'sveltekit-frontend/src/a.spec.ts']);
  const scripts = [{ name: 'x:test', command: 'node --test scripts/worker.test.mjs', dir: '', run: 'npm run x:test' },
    { name: 'x:go', command: 'node w.mjs --apply', dir: '', run: 'npm run x:go' }, { name: 'test', command: 'vitest', dir: 'sveltekit-frontend/', run: 'npm --prefix sveltekit-frontend run test' }];
  const check = (c) => acceptanceCommandProblem(repo, scripts, c);
  assert.deepEqual(acceptanceCommands(repo, scripts, ['scripts/worker.mjs']), ['npm run x:test']);
  for (const ok of ['npm run x:test', 'node --test scripts/worker.test.mjs', 'npm --prefix sveltekit-frontend run test -- run src/a.spec.ts']) assert.equal(check(ok), null, ok);
  for (const bad of ['', null, 'npm run nope', 'npm run x:go', 'node --test gone.test.mjs', 'npm run x:test && rm -rf .', 'node scripts/worker.mjs',
    'npm --prefix sveltekit-frontend run test -- run src/gone.spec.ts']) assert.ok(check(bad), String(bad));
});

test('code decides done, blocked, no-file and failed checks; the model cannot overrule them', async () => {
  const { decideTask } = await import('./write-task-context-packet-v1.mjs');
  const repo = fakeRepo(['a.mjs', 'a.test.mjs']);
  const excerpts = [{ section: 'window' }];
  const packet = { taskId: 't', recommendRequest: { contextManifestChecksum: 'c', taskContext: '', excerpts: [], allowedEvidenceRefs: [], allowedTargetCandidateIds: [] } };
  const good = { decision: 'RECOMMEND', recommendation: 'Do it', nextValidationStep: 'Test', blockers: [], ownerFile: 'a.mjs', acceptanceCommand: 'node --test a.test.mjs', targetCandidates: ['a.mjs'] };
  let asked = 0;
  const run = (over = {}, output = good) => decideTask({ task: { state: 'OPEN' }, packet, excerpts, tokenStatus: 'WITHIN_BUDGET', block: '- [ ] x',
    resolution: { ...v2Resolution, exists: (p) => repo.tracked.has(p) }, ...over }, { repo, scripts: [], ask: () => { asked += 1; return { output }; } });
  assert.equal(run({ task: { state: 'DONE' } }).abstainReason, 'TASK_ALREADY_CHECKED');
  assert.equal(run({ resolution: { ...v2Resolution, gates: [{ id: 'G-1', state: 'NOT_CHECKED' }] } }).abstainReason, 'BLOCKED_BY_STATED_GATE');
  assert.equal(run({ excerpts: [{ section: 'openspec' }] }).abstainReason, 'NO_FILE_EVIDENCE');
  assert.equal(asked, 0);
  assert.equal(run().decision, 'RECOMMEND');
  assert.equal(run({}, { ...good, ownerFile: 'gone.mjs' }).abstainReason, 'TARGET_NOT_FOUND:gone.mjs');
  const failed = run({}, { ...good, acceptanceCommand: 'npm run invented' });
  assert.deepEqual([failed.decision, failed.recommendation, failed.rejectedOutput.recommendation], ['ABSTAIN', null, 'Do it']);
  const row = JSON.parse(toRow(buildTaskContextPacket({ task, lines }), undefined, failed)[4]);
  assert.equal(row.recommendation, undefined);
  assert.equal(row.recommendDecision.decision, 'ABSTAIN');
});

test('a definition in a CRLF file is found by the real git search', async () => {
  const { spawnSync } = await import('node:child_process');
  const { repoIndex, resolveTaskText } = await import('./build-task-context-packet-v1.mjs');
  const root = mkdtempSync(path.join(tmpdir(), 'crlf-'));
  writeFileSync(path.join(root, 'ids.ts'), "// ids\r\nexport const CHAT_MODEL_ID = 'x';\r\n");
  for (const args of [['init', '-q'], ['-c', 'core.autocrlf=false', 'add', 'ids.ts']]) assert.equal(spawnSync('git', args, { cwd: root }).status, 0);
  assert.deepEqual(resolveTaskText(repoIndex(root), 'use `CHAT_MODEL_ID`').symbols, [{ name: 'CHAT_MODEL_ID', path: 'ids.ts', line: 2 }]);
});

test('PROPOSE_CREATE is off by default, needs proof of absence, and names near-match owners', async () => {
  const { decideTask } = await import('./write-task-context-packet-v1.mjs');
  const files = ['pkg/rerank/crossencoder-rerank.ts', 'pkg/old-backups/crossencoder-rerank.ts', 'pkg/other.ts'];
  const make = (repo, block, on) => decideTask({ task: { state: 'OPEN', source: 't.md', line: 1 }, packet: { taskId: 't', sourceRef: 't.md#L1', recommendRequest: null, recommendRequestOmitted: 'NO_FILE_EVIDENCE' },
    excerpts: [], tokenStatus: 'NO_REQUEST', block, resolution: { ...v2Resolution, ambiguities: [{ name: 'CrossencoderRerankV1', kind: 'symbol', matches: 0, candidates: [] }] } },
  { repo, scripts: [], proposeCreate: on, ask: () => assert.fail('no model call') });
  const block = '- [ ] CE-02 Implement `CrossencoderRerankV1`.';
  assert.equal(make(fakeRepo(files), block, undefined).decision, 'ABSTAIN');
  const on = make(fakeRepo(files), block, true);
  assert.deepEqual([on.decision, on.authority, on.place, on.nearMatchOwners[0].path], ['PROPOSE_CREATE', 'PROPOSAL_ONLY', 'pkg/rerank', files[0]]);
  assert.ok(on.found.searched.some((s) => s.includes('any mention')) && on.recommendation.includes(files[0]));
  assert.equal(make(fakeRepo(files, [{ path: 'x.ts', line: 1, text: 'CrossencoderRerankV1' }]), block, true).decision, 'ABSTAIN');
  assert.equal(make(fakeRepo(files), '- [ ] CE-02 Do not add `CrossencoderRerankV1`.', true).decision, 'ABSTAIN');
  assert.equal(make(fakeRepo(['zzz.ts']), block, true).abstainReason, 'MISSING_IMPLEMENTATION_NO_EXISTING_PLACE');
});

test('a model abstention is retried once unless a decision marker is quoted', async () => {
  const { decideTask } = await import('./write-task-context-packet-v1.mjs');
  const request = { contextManifestChecksum: 'c1', taskContext: 'x', excerpts: [], allowedEvidenceRefs: [], allowedTargetCandidateIds: ['a.mjs'] };
  const no = { decision: 'ABSTAIN', abstainReason: 'MODEL: a person must decide', rejectedOutput: null };
  const yes = { decision: 'RECOMMEND', recommendation: 'Run it', nextValidationStep: 'Read it', blockers: [], ownerFile: 'a.mjs', acceptanceCommand: 'node --test a.test.mjs', targetCandidates: ['a.mjs'] };
  const run = (block, answers) => {
    const seen = [];
    const result = decideTask({ task: { state: 'OPEN', source: 't.md', line: 1 }, packet: { taskId: 't', recommendRequest: request }, excerpts: [{ section: 'window', path: 'a.mjs', startLine: 1, endLine: 2 }],
      tokenStatus: 'WITHIN_BUDGET', block, resolution: v2Resolution }, { repo: fakeRepo(['a.mjs', 'a.test.mjs']), scripts: [], ask: (q) => { seen.push(q); return { output: answers[seen.length - 1] }; } });
    return { result, seen };
  };
  const once = run('- [ ] Wire the reader', [no, yes]);
  assert.deepEqual([once.seen.length, once.result.decision, once.result.contextManifestChecksum], [2, 'RECOMMEND', 'c1']);
  assert.notEqual(once.seen[1].contextManifestChecksum, 'c1');
  assert.deepEqual([run('- [ ] Wire', [no, no, yes]).seen.length, run('- [ ] Wire', [no, no]).result.decision], [2, 'ABSTAIN']);
  const marked = run('- [ ] Wire it; needs operator approval first', [no, yes]);
  assert.equal(marked.seen.length, 1);
  assert.match(marked.result.found.decisionMarkers[0].quote, /needs operator approval/);
  const choice = run('- [ ] **AB-01** Decide the name', [yes]);
  assert.deepEqual([choice.seen.length, choice.result.abstainReason], [0, 'PERSON_DECISION_REQUIRED']);
});
