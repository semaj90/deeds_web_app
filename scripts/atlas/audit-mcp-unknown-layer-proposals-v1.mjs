import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

const sha = b => createHash('sha256').update(b).digest('hex');
const raw = readFileSync('docs/reports/mcp-tool-registry-index.json');
const index = JSON.parse(raw);
const known = new Set(['identity', 'memory', 'cache', 'lexical', 'dense', 'graph', 'rerank', 'synthesis', 'ops', 'read']);
const seen = new Set();
const proposals = [];
for (const tool of index.by_layer?.unknown ?? []) {
  if (!tool.tool_name || seen.has(tool.tool_name)) throw Error('TOOL_IDENTITY_AMBIGUOUS');
  seen.add(tool.tool_name);
  const supported = [...new Set((tool.layers ?? []).filter(x => known.has(x)))];
  proposals.push({ toolName: tool.tool_name, sourceRef: tool.source_ref ?? null,
    declaredPermissions: tool.permissions ?? null, declaredWrites: tool.writes_to ?? [],
    originalPrimary: tool.primary_layer ?? null, proposedLayers: supported,
    disposition: supported.length ? 'REVIEW_EXISTING_LAYER_HINTS' : 'UNRESOLVED',
    executionAuthority: false });
}
const out = '.tmp/review/mcp-unknown-layer-proposals-v1.json';
mkdirSync('.tmp/review', { recursive: true });
const report = { schema: 'atlas.mcp-unknown-layer-proposals.v1', inputSha256: sha(raw),
  inputContentRevision: index.content_revision ?? null, scope: 'STATIC_INVENTORY_ONLY',
  unknownPrimary: proposals.length, withExistingLayerHints: proposals.filter(x => x.proposedLayers.length).length,
  unresolved: proposals.filter(x => !x.proposedLayers.length).length,
  permissionMetadataConflicts: proposals.filter(x => x.declaredPermissions === 'read_only' && x.declaredWrites.length).length,
  proposals, canonicalAuthority: false, dispatchAuthorized: false };
writeFileSync(out, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ unknownPrimary: report.unknownPrimary, withExistingLayerHints: report.withExistingLayerHints,
  unresolved: report.unresolved, permissionMetadataConflicts: report.permissionMetadataConflicts, output: out, sha256: sha(readFileSync(out)) }));
