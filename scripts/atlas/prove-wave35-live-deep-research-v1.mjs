import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { createWave35ReadOnlyRepairToolV1 } from './lib/wave35-readonly-repair-tool-v1.mjs';

const owner = createRequire(resolve('packages/atlas-orchestrator/package.json'));
const front = createRequire(resolve('sveltekit-frontend/package.json'));
const { createDeepAgent } = owner('deepagents');
const { createMiddleware, tool } = owner('langchain');
const { z } = owner('zod');
const { ChatOpenAI } = front('@langchain/openai');
const sha = b => createHash('sha256').update(b).digest('hex');
const endpoint = 'http://127.0.0.1:8090';
const bytes = readFileSync('.tmp/atlas/wave35-openspec-triage-repair-v2/execution-readback.json');
const pinned = sha(bytes);
const receipt = JSON.parse(bytes.toString('utf8'));
const aceBytes = readFileSync('.tmp/review/wave35-triage-import-ace-readback-v2.json');
const ace = JSON.parse(aceBytes.toString('utf8'));
const observations = { modelCalls: 0, toolCalls: 0, reads: 0 };
let status = 'NOT_RUN', failure = null, modelIdentity = null, outputVerified = false;
const start = Date.now();
try {
  const get = async p => {
    const response = await fetch(endpoint + p, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw Error('PREFLIGHT_HTTP_' + response.status);
    return response.json();
  };
  const props = await get('/props');
  const slots = await get('/slots');
  if (props.model_alias !== 'ornith-1.5-9b' || !props.build_info) throw Error('MODEL_UNQUALIFIED');
  if (!Array.isArray(slots) || !slots.length || slots.some(s => s.is_processing !== false)) throw Error('MODEL_BUSY');
  modelIdentity = { alias: props.model_alias, build: props.build_info, pathSha256: sha(String(props.model_path)) };
  const lookup = createWave35ReadOnlyRepairToolV1({ tool, z, expectedSha256: pinned,
    onRead: () => observations.reads++ });
  const guard = createMiddleware({ name: 'wave35_bounded_read_only',
    wrapModelCall: async (request, handler) => {
      if (++observations.modelCalls > 2) throw Error('MODEL_CALL_BUDGET_EXHAUSTED');
      return handler(request);
    },
    wrapToolCall: async (request, handler) => {
      if (request.tool?.name !== 'read_repair_receipt' || ++observations.toolCalls > 1)
        throw Error('TOOL_NOT_READ_AUTHORIZED');
      return handler(request);
    }
  });
  const model = new ChatOpenAI({ model: props.model_alias, apiKey: 'not-needed', temperature: 0,
    maxRetries: 0, maxTokens: 256, timeout: 45000,
    configuration: { baseURL: endpoint + '/v1' },
    modelKwargs: { chat_template_kwargs: { enable_thinking: false } } });
  const agent = createDeepAgent({ model, tools: [lookup], middleware: [guard],
    systemPrompt: 'Read the pinned repair receipt using read_repair_receipt exactly once. Return only the taskKey and receiptSha256 from the tool. No other tools are authorized.' });
  const result = await agent.invoke({ messages: [{ role: 'user', content: 'Verify the pinned diagnostic repair receipt and report its task key and SHA256.' }] },
    { recursionLimit: 6, signal: AbortSignal.timeout(60000) });
  const last = result.messages.at(-1);
  const content = typeof last?.content === 'string' ? last.content : '';
  outputVerified = observations.reads === 1 && observations.toolCalls === 1 && observations.modelCalls === 2 &&
    content.includes(receipt.taskKey) && content.includes(pinned);
  status = outputVerified ? 'LIVE_BOUNDED_READ_PROVEN' : 'LIVE_RESULT_UNVERIFIED';
} catch (error) {
  status = 'REFUSED_OR_FAILED';
  failure = String(error?.message ?? error).match(/MODEL_[A-Z_]+|TOOL_[A-Z_]+|PREFLIGHT_HTTP_\d+|TimeoutError|AbortError/)?.[0] ?? 'FRAMEWORK_OR_MODEL_ERROR';
}
const report = { schema: 'atlas.wave35.live-deep-research.v1', status, failure, modelIdentity,
  taskKey: receipt.taskKey, repairReceiptSha256: pinned, aceReadbackSha256: sha(aceBytes),
  observations, outputVerified, elapsedMs: Date.now() - start, limits: { modelCalls: 2, toolCalls: 1, maxTokensPerCall: 256, wallMs: 60000 },
  canonicalAuthority: false, productionAdmission: false, trainingEligible: false, writesPerformed: false };
const output = JSON.stringify(report, null, 2) + '\n';
writeFileSync('.tmp/review/wave35-live-deep-research-v1.json', output);
console.log(JSON.stringify({ status, failure, observations, sha256: sha(output) }));
