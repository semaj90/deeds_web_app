import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { buildPhase8StepPlan, runPhase8Fanout } from './run-atlas-phase8-fanout.mjs';

const HELD = ['atlas:bitfrost-semantic-cache:warm:apply', 'atlas:centroids:cache:warm'];

async function run(options = {}) {
  const started = [];
  const events = [];
  const spawnImpl = (command, args) => {
    started.push([command, ...(args ?? [])].join(' '));
    const child = new EventEmitter();
    Object.assign(child, { stdout: new EventEmitter(), stderr: new EventEmitter(), pid: 1, kill() {} });
    setImmediate(() => { child.emit('exit', 0, null); child.emit('close', 0, null); });
    return child;
  };
  const tracker = { writeEvent: (event) => events.push(event), calculateWeightedProgress: () => ({ percent: 0, description: '' }) };
  const result = await runPhase8Fanout({ runId: 'test', spawnImpl, tracker, logger() {}, ...options });
  return { started, events, result };
}

test('held steps are never started, are reported, and later steps still run', async () => {
  const { started, events, result } = await run({ dryRun: false });
  assert.equal(result.ok, true);
  assert.deepEqual(result.heldSteps.map((step) => step.script), HELD);
  assert.ok(result.heldSteps.every((step) => /ACE-BITFROST-CALLER-01|DAILY-PASS-05/.test(step.reason)));
  assert.deepEqual(result.optionalFailures, []);
  assert.equal(started.length, buildPhase8StepPlan(false).length - HELD.length);
  for (const script of HELD) assert.ok(!started.some((line) => line.includes(script)), script);
  assert.ok(started.at(-1).includes('atlas:graphify-draft:apply'));
  assert.match(events.at(-1).phase_detail, /held, not run/);
});

test('holding does not change criticality, and the dry plan holds nothing', async () => {
  const optional = buildPhase8StepPlan(false).filter(([, , critical = true]) => critical === false).map(([script]) => script);
  assert.deepEqual(optional, ['atlas:phase16:latent:apply']);
  const { result } = await run({ dryRun: true });
  assert.deepEqual(result.heldSteps, []);
});
