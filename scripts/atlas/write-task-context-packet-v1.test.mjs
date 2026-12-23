import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildTaskContextPacket, mentionedReads, readExcerpts, redactSecrets, verifyExcerpts } from './build-task-context-packet-v1.mjs';
import { declaredTaskIds, fitPacket, reviewedRecommendation, tableEvidence, toRow, unsupportedClaims } from './write-task-context-packet-v1.mjs';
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
