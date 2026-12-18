import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { MCPToolSurfaceRevisionV1Schema, MCPRegistryAdmissionV1Schema } from '../../sveltekit-frontend/src/lib/server/retrieval/mcp-tool-registry-types-v1.js';
import { classifyMcpToolPolicyV1 } from '../../sveltekit-frontend/src/lib/server/retrieval/mcp-tool-policy-classifier-v1.js';
import { sha256OfValue, sha256Hex } from '../../sveltekit-frontend/src/lib/server/retrieval/mcp-registry-checksum-v1.js';

const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const surfaceReport = read(process.env.ATLAS_MCP_TOOL_SURFACE_INPUT ?? 'docs/reports/mcp-tool-surface-live-v1.json');
const admissionReport = read(process.env.ATLAS_MCP_REGISTRY_ADMISSION_INPUT ?? 'docs/reports/mcp-registry-admission-v1.json');
const inventory = read('docs/reports/mcp-tool-registry-index.json');
const servers = Object.entries(surfaceReport.servers).map(([name, raw]: [string, any]) => {
  if (raw.status !== 'REACHABLE' || !raw.surface) return { name, status: 'UNAVAILABLE' };
  const surface = MCPToolSurfaceRevisionV1Schema.parse(raw.surface);
  const { discoveredAt: _time, toolSurfaceRevision, ...surfaceBody } = surface;
  if (sha256OfValue(surfaceBody) !== toolSurfaceRevision) throw new Error('MCP_SURFACE_CHECKSUM_MISMATCH:' + name);
  const policy = classifyMcpToolPolicyV1(surface);
  const admission = MCPRegistryAdmissionV1Schema.parse(admissionReport.admissions[name]);
  const mismatches = [
    ...(admission.serverAuthorityId !== surface.serverAuthorityId ? ['SERVER_AUTHORITY'] : []),
    ...(admission.toolSurfaceRevision !== toolSurfaceRevision ? ['SURFACE_REVISION'] : []),
    ...(admission.toolPolicyRevision !== policy.toolPolicyRevision ? ['POLICY_REVISION'] : []),
    ...(admission.registryRevision !== sha256Hex(toolSurfaceRevision + policy.toolPolicyRevision) ? ['REGISTRY_REVISION'] : []),
  ];
  const { toolPolicyRevision, ...policyBody } = policy;
  if (sha256OfValue(policyBody) !== toolPolicyRevision) throw new Error('MCP_POLICY_CHECKSUM_MISMATCH:' + name);
  const classes: Record<string, number> = {};
  for (const entry of policy.entries) classes[entry.permissionClass] = (classes[entry.permissionClass] ?? 0) + 1;
  return { name, status: mismatches.length ? 'ADMISSION_STALE' : 'SNAPSHOT_BINDING_VERIFIED', mismatches,
    recordedPolicyRevision: admission.toolPolicyRevision, serverAuthorityId: surface.serverAuthorityId,
    toolCount: surface.toolCount, discoveredAt: surface.discoveredAt, toolSurfaceRevision, toolPolicyRevision,
    registryRevision: admission.registryRevision, policySourceStatus: policy.policySourceStatus, permissionClasses: classes };
});
const report = { schema: 'atlas.mcp-registry-snapshot-audit.v1', status: 'SNAPSHOT_ONLY',
  staticInventoryCount: inventory.total_tools, staticInventoryAuthority: false,
  servers, liveDiscoveryPerformed: false, toolExecutionAuthorized: false, writesPerformed: false };
const checksum = createHash('sha256').update(JSON.stringify(report)).digest('hex');
mkdirSync('.tmp/review', { recursive: true });
writeFileSync(process.env.ATLAS_MCP_REGISTRY_AUDIT_OUTPUT ?? '.tmp/review/goal-mcp-registry-snapshot-v1.json', JSON.stringify({ ...report, checksum }, null, 2));
console.log(JSON.stringify({ ...report, checksum }, null, 2));
