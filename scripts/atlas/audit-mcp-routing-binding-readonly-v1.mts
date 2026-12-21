import { readFileSync, writeFileSync } from 'node:fs';
import { buildAdmittedMcpToolViterbiFramesV1 } from '../../sveltekit-frontend/src/lib/server/retrieval/mcp-tool-viterbi-frame-compiler-v1.js';
import { classifyMcpToolPolicyV1 } from '../../sveltekit-frontend/src/lib/server/retrieval/mcp-tool-policy-classifier-v1.js';
import { MCPToolSurfaceRevisionV1Schema } from '../../sveltekit-frontend/src/lib/server/retrieval/mcp-tool-registry-types-v1.js';
import { sha256OfValue } from '../../sveltekit-frontend/src/lib/server/retrieval/mcp-registry-checksum-v1.js';
import { resolveTrustedWorkspaceAuthorityV1 } from '../../sveltekit-frontend/src/lib/server/retrieval/trusted-workspace-authority-v1.js';

// Explicit paths keep this diagnostic away from canonical registry files.
const [surfacePath, admissionPath, outputPath] = process.argv.slice(2);
if (!surfacePath || !admissionPath || !outputPath?.startsWith('.tmp/review/')) {
  throw new Error('USAGE: surface.json admission.json .tmp/review/receipt.json');
}
const surfaceReport = JSON.parse(readFileSync(surfacePath, 'utf8'));
const admissions = JSON.parse(readFileSync(admissionPath, 'utf8')).admissions;
const results = [];
for (const [name, entry] of Object.entries(surfaceReport.servers) as [string, {status: string; surface?: unknown}][]) {
  if (entry.status !== 'REACHABLE' || !entry.surface) {
    results.push({ name, status: 'UNAVAILABLE' });
    continue;
  }
  const surface = MCPToolSurfaceRevisionV1Schema.parse(entry.surface);
  const policy = classifyMcpToolPolicyV1(surface);
  const tool = surface.tools.find(t => policy.entries.some(p =>
    p.ref.toolName === t.ref.toolName && p.permissionClass === 'READ' && !p.approvalRequired));
  if (!tool) { results.push({ name, status: 'NO_READ_PROFILE' }); continue; }
  const observation = { revision: 'diagnostic', workspaceRevision: 'unadmitted-diagnostic', producerRevision: 'diagnostic',
    policyRevision: policy.toolPolicyRevision, taxonomyRevision: 'diagnostic', evidenceChecksum: 'sha256:' + surface.toolSurfaceRevision,
    phase: 'DISCOVER' as const, intent: 'inspect', domain: 'retrieval', evidenceState: 'MISSING' as const, preferredCapabilities: [] };
  const profile = { ref: tool.ref, toolSchemaDigest: tool.inputSchemaDigest, domains: [], intents: [], capabilities: [],
    phases: ['DISCOVER' as const], readOnly: true, successRate: 0, latencyScore: 0, costScore: 0 };
  let refused = false;
  try {
    buildAdmittedMcpToolViterbiFramesV1({ surface, admission: admissions[name], observations: [observation],
      profiles: [profile], authorizedRefs: [], tenantId: 'diagnostic', operation: tool.ref.toolName });
  } catch (error) {
    if (!(error instanceof Error) || !error.message.startsWith('NO_ELIGIBLE_TOOL_CANDIDATES')) throw error;
    refused = true;
  }
  if (!refused) throw new Error('EMPTY_PERMISSION_GRANT_ACCEPTED');
  results.push({ name, status: 'SCHEMA_BINDING_VERIFIED_EMPTY_GRANT_REFUSED', toolCount: surface.toolCount,
    surfaceRevision: surface.toolSurfaceRevision, policyRevision: policy.toolPolicyRevision, testedTool: tool.ref.toolName });
}
const workspace = await resolveTrustedWorkspaceAuthorityV1();
const body = { schema: 'atlas.mcp-routing-binding-audit.v1', status: 'SNAPSHOT_ONLY', results,
  workspaceAuthority: workspace,
  liveAuthorizationVerified: false, toolsCalled: false, canonicalAuthority: false, writesPerformed: false };
writeFileSync(outputPath, JSON.stringify({ ...body, checksum: sha256OfValue(body) }, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ results, outputPath }));
