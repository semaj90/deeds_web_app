import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { createWave35ReadOnlyRepairToolV1 } from './lib/wave35-readonly-repair-tool-v1.mjs';

const requireOwner = createRequire(resolve('packages/atlas-orchestrator/package.json'));
const { createAgent, FakeToolCallingModel, tool } = requireOwner('langchain');
const { z } = requireOwner('zod');
const sha = b => createHash('sha256').update(b).digest('hex');
const raw = readFileSync('.tmp/atlas/wave35-openspec-triage-repair-v2/execution-readback.json');
const receipt = JSON.parse(raw);
let calls = 0;
const lookup = createWave35ReadOnlyRepairToolV1({ tool, z, expectedSha256: sha(raw), onRead: () => calls++ });
const agent = createAgent({ model: new FakeToolCallingModel({ toolCalls: [[
  { name: 'read_repair_receipt', args: {}, id: 'read-1' }], []] }), tools: [lookup] });
const result = await agent.invoke({ messages: [{ role: 'user', content: 'Read the pinned repair receipt.' }] },
  { recursionLimit: 8, signal: AbortSignal.timeout(15000) });
const toolMessages = result.messages.filter(m => m.type === 'tool' || m._getType?.() === 'tool');
if (calls !== 1 || toolMessages.length !== 1 || !String(toolMessages[0].content).includes(receipt.patchSha256))
  throw Error('LANGCHAIN_READBACK_MISMATCH');
const stale = createWave35ReadOnlyRepairToolV1({ tool, z, expectedSha256: '0'.repeat(64) });
let refused = false;
try { await stale.invoke({}); } catch (e) { refused = String(e).includes('REPAIR_RECEIPT_STALE'); }
if (!refused) throw Error('STALE_RECEIPT_ACCEPTED');
const report = { schema: 'atlas.wave35.langchain-repair-fixture.v1', taskKey: receipt.taskKey,
  receiptSha256: sha(raw), calls, toolMessages: toolMessages.length, staleRefused: refused,
  model: 'SCRIPTED_TEST_MODEL', canonicalAuthority: false, productionAdmission: false, writesPerformed: false };
const bytes = JSON.stringify(report, null, 2) + '\n';
writeFileSync('.tmp/review/wave35-langchain-repair-fixture-v1.json', bytes);
console.log(JSON.stringify({ calls, refused, sha256: sha(bytes) }));
