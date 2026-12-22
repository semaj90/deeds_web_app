import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { createWave35ReadOnlyRepairToolV1 } from './lib/wave35-readonly-repair-tool-v1.mjs';

// The scripted model exercises framework tool dispatch without remote inference.
const requireOwner = createRequire(resolve('packages/atlas-orchestrator/package.json'));
const { createDeepAgent } = requireOwner('deepagents');
const { FakeToolCallingModel, createMiddleware, tool } = requireOwner('langchain');
const { z } = requireOwner('zod');
const sha = b => createHash('sha256').update(b).digest('hex');
const path = '.tmp/atlas/wave35-openspec-triage-repair-v2/execution-readback.json';
const bytes = readFileSync(path);
const receipt = JSON.parse(bytes.toString('utf8'));
const observations = [];
const lookup = createWave35ReadOnlyRepairToolV1({ tool, z, expectedSha256: sha(bytes),
  onRead: () => observations.push('read_repair_receipt') });
const guard = createMiddleware({ name: 'wave35_read_only_guard', wrapToolCall: async (request, handler) => {
  if (request.tool.name !== 'read_repair_receipt') throw Error('TOOL_NOT_READ_AUTHORIZED');
  return handler(request);
} });
async function invoke(name) {
  const model = new FakeToolCallingModel({ toolCalls: [[{ name, args: {}, id: 'wave35-tool' }], []] });
  const agent = createDeepAgent({ model, tools: [lookup], middleware: [guard],
    systemPrompt: 'Inspect the pinned repair receipt. All other tools are forbidden.' });
  return agent.invoke({ messages: [{ role: 'user', content: 'Read the pinned repair receipt.' }] },
    { recursionLimit: 8, signal: AbortSignal.timeout(15000) });
}
const result = await invoke('read_repair_receipt');
let denied = false;
try { await invoke('write_file'); } catch (error) { denied = String(error).includes('TOOL_NOT_READ_AUTHORIZED'); }
if (observations.length !== 1 || !denied) throw Error('TOOL_GUARD_PROOF_FAILED');
const report = { schema: 'atlas.wave35.deep-research-fixture.v1', taskKey: receipt.taskKey,
  receiptSha256: sha(bytes), observedReadCalls: observations.length, deniedWriteTool: denied,
  messages: result.messages.length, model: 'SCRIPTED_TEST_MODEL', liveResearchProven: false,
  canonicalAuthority: false, productionAdmission: false, writesPerformed: false };
const output = JSON.stringify(report, null, 2) + '\n';
writeFileSync('.tmp/review/wave35-deep-research-fixture-v1.json', output);
console.log(JSON.stringify({ readCalls: observations.length, denied, sha256: sha(output) }));
