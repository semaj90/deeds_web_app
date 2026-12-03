import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const hook = fileURLToPath(new URL('./gan-validation-stop.mjs', import.meta.url));

function runHook(event) {
  const result = spawnSync(process.execPath, [hook], {
    input: JSON.stringify(event),
    encoding: 'utf8',
    windowsHide: true,
    timeout: 10000
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test('completion claim gets an advisory read-only GAN audit', () => {
  const output = runHook({
    hook_event_name: 'Stop',
    last_assistant_message: 'The task is complete and production-ready.'
  });
  assert.match(output.systemMessage, /GAN completion audit is advisory/);
  assert.match(output.systemMessage, /never changes task state or authorizes writes/);
  assert.equal('decision' in output, false);
});

test('100 percent claims also trigger the advisory audit', () => {
  const output = runHook({
    hook_event_name: 'Stop',
    last_assistant_message: 'This workstream is 100% complete.'
  });
  assert.match(output.systemMessage, /GAN completion audit is advisory/);
});

test('ordinary response does not trigger completion audit', () => {
  assert.deepEqual(runHook({
    hook_event_name: 'Stop',
    last_assistant_message: 'The next step is to inspect the owner.'
  }), {});
});

test('malformed input exits cleanly without an authority claim', () => {
  const result = spawnSync(process.execPath, [hook], {
    input: '{', encoding: 'utf8', windowsHide: true, timeout: 10000
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {});
});
