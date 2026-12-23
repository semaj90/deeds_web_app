import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { McpServer } from '../../sveltekit-frontend/node_modules/@modelcontextprotocol/sdk/dist/esm/server/mcp.js';
import { registerDbInspectionTools } from '../../sveltekit-frontend/src/mcp/db-inspection-tools.js';
import { installTraceToolRegistrationV1, isTraceBatchAllowedV1, TRACE_BATCH_READ_ONLY_ALLOWLIST_V1, type TraceToolDescriptorV1 } from '../../sveltekit-frontend/src/mcp/trace-tool-registration-v1.js';
import { canonicalJsonStringify, sha256Hex } from '../../sveltekit-frontend/src/lib/server/retrieval/mcp-registry-checksum-v1.js';

const raw = readFileSync('.tmp/review/wave35-mcp-live-surface-v1.json');
const live = JSON.parse(raw.toString()).servers.trace;
assert.equal(live.status, 'REACHABLE');
const { toolSurfaceRevision, discoveredAt, ...body } = live.surface;
assert.equal(sha256Hex(canonicalJsonStringify(body)), toolSurfaceRevision);
const names = new Set<string>(body.tools.map((t: any) => t.ref.toolName));
assert.equal(names.size, body.toolCount);
const server = new McpServer({ name: 'wave35-registration-audit', version: '1' });
const descriptors = new Map<string, TraceToolDescriptorV1>();
installTraceToolRegistrationV1(server, (_name, handler) => handler, new Map(), new Map(), descriptors);
// Registration only. No handler is dispatched and the pool cannot be used.
registerDbInspectionTools(server, { connect: () => { throw new Error('DB access forbidden'); } }, { wrap: (handler: unknown) => handler } as any);
const checks = [...TRACE_BATCH_READ_ONLY_ALLOWLIST_V1].sort().map(name => {
  const descriptor = descriptors.get(name);
  assert.ok(names.has(name), `Missing live tool ${name}`);
  assert.ok(descriptor, `Missing source registration ${name}`);
  assert.equal(isTraceBatchAllowedV1(name, descriptor), true);
  assert.equal(isTraceBatchAllowedV1(name, undefined), false);
  assert.equal(isTraceBatchAllowedV1(name, { ...descriptor, destructiveHint: true }), false);
  assert.equal(isTraceBatchAllowedV1('tools.batch_call', descriptor), false);
  return { name, liveListed: true, sourceReadOnlyHint: descriptor.readOnlyHint, sourceDestructiveHint: descriptor.destructiveHint, sourceBatchAllowed: true };
});
assert.ok(checks.length > 0);
await server.close();
const result = {
  schema: 'atlas.wave35.mcp-registration-proof.v1',
  inventorySha256: createHash('sha256').update(raw).digest('hex'),
  traceSurfaceRevision: toolSurfaceRevision, liveTraceCount: body.toolCount,
  sourceRegistrationChecks: checks, runtimeAnnotationsVerified: false,
  toolCalls: 0, authorizationProven: false, canonicalAuthority: false, productionAdmission: false
};
writeFileSync('.tmp/review/wave35-mcp-registration-proof-v1.json', JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(result));
