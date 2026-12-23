import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const output = process.argv[2];
if (!/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('SCRATCH_OUTPUT_REQUIRED');
const names = [
  'wave48-workboard-audit-v1', 'wave48-task-function-integrity-v4', 'wave48-independent-readback-v1',
  'wave48-schema-ownership-v1', 'wave48-canonical-lineage-census-v1', 'wave48-lineage-cas-proposal-v1',
  'wave48-doc-source-coverage-v1', 'wave48-doc-root-proposal-v1', 'wave48-top10-aligned-v1',
  'wave48-parameter-proposals-v1', 'wave48-go-authenticated-readback-v1', 'wave48-same-model-features-v1',
  'wave48-same-model-readback-v1', 'wave48-retrieval-comparison-v1', 'wave48-13d-projection-diagnostic-v1',
  'wave48-emeans-diagnostic-v1', 'wave48-token-spans-v1', 'wave48-ace-diagnostic-v1',
  'wave48-top10-pinned-v5', 'wave48-live-mcp-inventory-v1', 'wave48-graph-directions-v1',
  'wave48-feature-provenance-v2', 'wave48-task-symbol-registry-v3',
  'wave48-task-function-tuple-readback-v2', 'wave48-grouped-review-v1',
  'wave48-disjoint-review-v1', 'wave48-query-graph-readback-v1', 'wave48-query-graph-comparison-v4',
  'wave48-doc-capture-readback-v2', 'wave48-trusted-workspace-probe-v1', 'wave48-lineage-review-runtime-v2',
  'wave48-dspy-ingestion-readback-v1', 'wave48-multilingual-signatures-v1', 'wave48-clang-signature-canary-v1'
];
const receipts = names.map(name => {
  const path = '.tmp/review/' + name + '.json';
  const bytes = readFileSync(path);
  const data = JSON.parse(bytes);
  return { path, schema: data.schema, sha256: createHash('sha256').update(bytes).digest('hex') };
});
writeFileSync(output, JSON.stringify({ schema: 'atlas.wave48.convergence-receipts.v1', receipts,
  status: 'PARTIAL', blockers: ['CURRENT_WORKSPACE_AUTHORITY', 'REVIEWED_RELEVANCE_LABELS',
    'CURRENT_ADMITTED_GRAPH', 'LIVE_MCP_OPTIONAL_TOOL_DEPLOYMENT', 'AUTHORIZED_REAL_TASK_EXECUTION',
    'DOCUMENT_CAPTURE_AND_INGESTION_ADMISSION'], canonicalAuthority: false,
  productionAdmission: false, trainingEligible: false, persistentWrites: false }, null, 2) + '\n', { flag: 'wx' });
console.log(output);
