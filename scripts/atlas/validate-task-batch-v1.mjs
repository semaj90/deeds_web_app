#!/usr/bin/env node
/**
 * Re-runs the evidence for checked OpenSpec tasks and writes one receipt file per task. No database writes.
 * Commands come only from the cohort file, never from task text. A skipped or missing test is not a pass.
 *
 *   node scripts/atlas/validate-task-batch-v1.mjs <cohort.json> <closure-receipt.json> [--rerun]
 *
 * A task is skipped when its newest receipt is PROVEN for the same task block, criteria and commands, and its
 * implementation and test files are unchanged. Imports of those files are not tracked: use --rerun after
 * changing shared code. Tasks with http, absent or present checks always run.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseUnittestOutput, reusablePass } from './lib/task-validation-v1.mjs';
import { blockHash, taskBlock } from './lib/wfu-metadata.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const [cohortFile, sourceReceipt] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const rerun = process.argv.includes('--rerun');
const sha = (bytes) => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
const fileSha = (file) => (existsSync(path.join(ROOT, file)) ? sha(readFileSync(path.join(ROOT, file))) : null);
const cohort = JSON.parse(readFileSync(path.resolve(cohortFile), 'utf8'));
const tickets = JSON.parse(readFileSync(path.resolve(sourceReceipt), 'utf8')).tickets;
const scratch = mkdtempSync(path.join(tmpdir(), 'task-validation-'));

function run(name, spec) {
  const env = { ...process.env, CUDA_VISIBLE_DEVICES: '-1', PYTHONDONTWRITEBYTECODE: '1' };
  let exe; let argv; let cwd = ROOT; let report;
  if (spec.kind === 'vitest') {
    cwd = path.join(ROOT, 'sveltekit-frontend');
    report = path.join(scratch, `${name}.json`);
    exe = process.execPath;
    argv = ['node_modules/vitest/vitest.mjs', 'run', spec.spec, '--reporter=json', `--outputFile=${report}`];
  } else if (spec.kind === 'node') {
    cwd = path.join(ROOT, 'sveltekit-frontend');
    exe = process.execPath;
    argv = ['--test', '--test-reporter=tap', spec.spec];
  } else if (spec.kind === 'unittest') {
    cwd = path.join(ROOT, 'python');
    env.PYTHONPATH = '.';
    exe = 'py';
    argv = ['-3.13', '-m', 'unittest', 'discover', '-v', '-s', 'tests', '-p', spec.pattern];
  } else if (spec.kind === 'absent' || spec.kind === 'present') {
    exe = 'git';
    argv = ['grep', '-n', '--untracked', '-E', spec.regex, '--', ...spec.paths];
  } else if (spec.kind === 'script') {
    cwd = path.join(ROOT, 'python');
    env.PYTHONPATH = '.';
    exe = 'py';
    argv = ['-3.13', spec.script, ...spec.args];
  } else if (spec.kind === 'http') {
    if (!/^http:\/\/127\.0\.0\.1:\d+\//.test(spec.url)) throw new Error(`HTTP_CHECK_MUST_BE_LOOPBACK:${spec.url}`);
    exe = 'curl';
    argv = ['-s', '-m', '8', spec.url];
  } else throw new Error(`UNKNOWN_COMMAND_KIND:${spec.kind}`);
  const started = Date.now();
  const r = spawnSync(exe, argv, { cwd, env, encoding: 'utf8', timeout: 300000, maxBuffer: 64 * 1024 * 1024 });
  const output = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  let tests = [];
  if (spec.kind === 'vitest' && existsSync(report)) {
    tests = JSON.parse(readFileSync(report, 'utf8')).testResults.flatMap((f) => f.assertionResults.map((a) => ({ name: a.fullName, status: a.status })));
  } else if (spec.kind === 'node') {
    tests = [...output.matchAll(/^\s*(ok|not ok) \d+ - (.*?)(\s+# (?:SKIP|TODO).*)?$/gm)]
      .map((m) => ({ name: m[2], status: m[3] ? 'skipped' : m[1] === 'ok' ? 'passed' : 'failed' }));
  } else if (spec.kind === 'unittest') {
    ({ tests } = parseUnittestOutput(output));
  }
  // `git grep` exits 1 when nothing matches, which is the passing case for an absence check.
  let ok; let observed;
  if (spec.kind === 'absent') ok = r.status === 1;
  else if (spec.kind === 'present') ok = r.status === 0;
  else if (spec.kind === 'script' || spec.kind === 'http') {
    let body = null;
    try { body = JSON.parse((r.stdout ?? '').trim().split('\n').at(-1)); } catch { /* not JSON: fails below */ }
    observed = Object.fromEntries(Object.keys(spec.expect).map((k) => [k, k.split('.').reduce((o, p) => o?.[p], body) ?? null]));
    ok = r.status === 0 && Object.entries(spec.expect).every(([k, v]) => observed[k] === v);
  } else if (spec.kind === 'unittest') {
    // Fail closed if the parser saw a different number of tests than unittest ran.
    ok = r.status === 0 && parseUnittestOutput(output).complete;
  } else ok = r.status === 0 && tests.length > 0;
  return {
    command: [path.basename(exe), ...argv.filter((a) => !a.startsWith('--outputFile'))].join(' '), cwd: path.relative(ROOT, cwd) || '.',
    exitCode: r.status, ok, durationMs: Date.now() - started, outputSha256: sha(output),
    passed: tests.filter((t) => t.status === 'passed').length, failed: tests.filter((t) => ['failed', 'fail', 'error'].includes(t.status)).length,
    notRun: tests.filter((t) => !['passed', 'failed', 'fail', 'error'].includes(t.status)).length,
    tests, observed, matches: spec.kind === 'absent' || spec.kind === 'present' ? output.split('\n').filter(Boolean).slice(0, 20) : undefined,
  };
}

/** Test files a command reads, or null when its outcome depends on more than files (http, git grep). */
function commandFiles(spec) {
  if (spec.kind === 'vitest' || spec.kind === 'node') return [`sveltekit-frontend/${spec.spec}`];
  if (spec.kind === 'script') return [`python/${spec.script}`, ...spec.args.map((a) => `python/${a}`).filter((f) => existsSync(path.join(ROOT, f)))];
  if (spec.kind === 'unittest') {
    const pattern = new RegExp(`^${spec.pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.')}$`);
    return readdirSync(path.join(ROOT, 'python', 'tests'), { recursive: true }).map(String)
      .filter((f) => pattern.test(path.basename(f))).map((f) => `python/tests/${f.replaceAll('\\', '/')}`).sort();
  }
  return null;
}

const reportRoot = path.join(ROOT, 'docs', 'reports', 'task-validation');
const read = (file) => (existsSync(path.join(ROOT, file)) ? readFileSync(path.join(ROOT, file)) : null);
const history = !existsSync(reportRoot) ? [] : readdirSync(reportRoot).filter((d) => d.startsWith('batch-'))
  .map((d) => path.join(reportRoot, d, 'batch.json')).filter((f) => existsSync(f))
  .flatMap((f) => { const batch = JSON.parse(readFileSync(f, 'utf8')); return batch.matrix.filter((m) => !m.reused).map((m) => ({ m, at: batch.validatedAt })); })
  .flatMap(({ m, at }) => {
    const bytes = read(m.receipt);
    return bytes === null ? [] : [{ task_hash: JSON.parse(bytes).taskHash, result: m.qualification === 'PROVEN' ? 'PASS' : m.qualification,
      validated_at: at, receipt_path: m.receipt, receipt_sha256: m.receiptSha256 }];
  });

const plan = cohort.tasks.map((task) => {
  const ticket = tickets.find((t) => t.declaredId === task.declaredId);
  if (!ticket) throw new Error(`TASK_NOT_IN_SOURCE_RECEIPT:${task.declaredId}`);
  const block = taskBlock(readFileSync(path.join(ROOT, ticket.source.path), 'utf8').split(/\r?\n/), ticket.source.line - 1);
  if (!block[0].includes(task.declaredId)) throw new Error(`TASK_LINE_MOVED:${task.declaredId}`);
  const used = [...new Set(task.criteria.map((c) => c.command).filter(Boolean))];
  const files = used.map((u) => commandFiles(cohort.commands[u]));
  const testFiles = files.includes(null) ? [] : [...new Set(files.flat())];
  const fingerprint = sha(JSON.stringify({ criteria: task.criteria, implementation: task.implementation, commands: used.map((u) => [u, cohort.commands[u]]) }));
  const taskHash = blockHash(block);
  const reuse = rerun || files.includes(null) ? null : reusablePass(history, { taskHash, fingerprint }, read);
  return { task, ticket, used, testFiles, fingerprint, taskHash, reuse };
});

// A command is left out only when every task that uses it is reusing an earlier receipt.
const needed = (name) => { const users = plan.filter((p) => p.used.includes(name)); return !users.length || users.some((p) => !p.reuse); };
const results = Object.fromEntries(Object.entries(cohort.commands).filter(([name]) => needed(name)).map(([name, spec]) => [name, run(name, spec)]));
const validatedAt = new Date().toISOString();
const git = (args) => spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' }).stdout.trim();
const head = git(['rev-parse', 'HEAD']);
const outDir = path.join(ROOT, 'docs', 'reports', 'task-validation', `batch-${Date.now()}`);
mkdirSync(outDir, { recursive: true });

const matrix = plan.map(({ task, ticket, used, testFiles, fingerprint, taskHash, reuse }) => {
  if (reuse) {
    return { declaredId: task.declaredId, qualification: 'PROVEN', reused: true, receipt: reuse.receipt_path,
      receiptSha256: reuse.receipt_sha256, seconds: 0, notProven: [], rowProposal: null };
  }
  const criteria = task.criteria.map((c) => {
    const result = c.command ? results[c.command] : null;
    if (!result) return { ...c, status: 'NOT_CHECKED' };
    const named = c.tests.map((n) => result.tests.filter((t) => t.name.includes(n)));
    const namedOk = named.every((hits) => hits.length && hits.every((t) => t.status === 'passed'));
    const suiteOk = !c.wholeSuite || result.notRun === 0;
    const status = result.failed || (!result.ok) ? 'BLOCKED' : namedOk && suiteOk ? 'PROVEN' : 'NOT_CHECKED';
    return { ...c, status };
  });
  const qualification = criteria.some((c) => c.status === 'BLOCKED') ? 'BLOCKED'
    : criteria.every((c) => c.status === 'PROVEN') ? 'PROVEN' : criteria.some((c) => c.status === 'PROVEN') ? 'PARTIAL' : 'NOT_CHECKED';
  const receipt = {
    schema: 'atlas.task-validation-receipt-proposal.v1', canonicalAuthority: false, productionAdmission: false, persisted: false,
    declaredId: task.declaredId, taskId: ticket.currentTaskId, taskHash, fingerprint, sourceRef: `${ticket.source.path}#L${ticket.source.line}`,
    validatedAt, validator: 'validate-task-batch-v1 (command re-run; criteria mapped by Claude Code, not independently reviewed)',
    gitHead: head,
    implementation: task.implementation.map((file) => ({ path: file, sha256: fileSha(file), uncommitted: git(['status', '--porcelain', '--', file]) !== '' })),
    testInputs: testFiles.map((file) => ({ path: file, sha256: fileSha(file) })),
    criteria, commands: used.map((name) => ({ name, ...results[name], tests: undefined })), qualification,
  };
  const file = path.join(outDir, `${task.declaredId}.json`);
  const text = JSON.stringify(receipt, null, 2);
  writeFileSync(file, text, { flag: 'wx' });
  return {
    declaredId: task.declaredId, qualification, receipt: path.relative(ROOT, file).replaceAll('\\', '/'), receiptSha256: sha(text),
    seconds: Number((used.reduce((n, u) => n + results[u].durationMs, 0) / 1000).toFixed(1)),
    notProven: criteria.filter((c) => c.status !== 'PROVEN').map((c) => c.text),
    // Shaped for openspec_task_validation_receipt_v1. Only fully proven tasks are proposed; nothing is inserted.
    rowProposal: qualification === 'PROVEN' ? {
      task_hash: receipt.taskHash, receipt_sha256: sha(text), result: 'PASS', validated_at: validatedAt, validator: 'validate-task-batch-v1',
      validation_command: used.map((u) => results[u].command).join(' && '), source_ref: receipt.sourceRef, receipt_path: path.relative(ROOT, file).replaceAll('\\', '/'),
    } : null,
  };
});
writeFileSync(path.join(outDir, 'batch.json'), JSON.stringify({ schema: 'atlas.task-validation-batch.v1', databaseWrites: 0, validatedAt, matrix }, null, 2), { flag: 'wx' });
console.log(path.relative(ROOT, outDir));
for (const [n, r] of Object.entries(results)) console.log(`${n}: exit ${r.exitCode} ok=${r.ok} passed=${r.passed} failed=${r.failed} notRun=${r.notRun} ${r.durationMs}ms${r.matches?.length ? ` matches=${r.matches.join(' ; ')}` : ''}`);
for (const m of matrix) console.log(`${m.declaredId} ${m.qualification}${m.reused ? ' (reused, not re-run)' : ''} ${m.receiptSha256.slice(0, 23)}${m.notProven.length ? ` | not proven: ${m.notProven.join(' ; ')}` : ''}`);
