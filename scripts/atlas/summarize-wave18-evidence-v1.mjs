import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const output = process.argv[2];
if (!/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('NEW_SCRATCH_OUTPUT_REQUIRED');
const read = path => {
  const bytes = fs.readFileSync(path);
  return { data: JSON.parse(bytes), path, sha256: createHash('sha256').update(bytes).digest('hex') };
};
const inventory = read('.tmp/review/wave18-eg2-inventory-20261221-v1.json');
const registry = read('.tmp/review/wave18-turbo8-registry-20261221-v1.json');
const native = read('.tmp/review/wave18-native-build-20261221-v1.json');
const symbols = read('.tmp/review/wave18-symbol-backfill-readback-20261221-v1.json');
const lease = read('.tmp/atlas/gpu-vram-lease.json');
const i = inventory.data;
const report = {
  schema: 'atlas.wave18-evidence-summary.v1',
  observedAt: new Date().toISOString(),
  head: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  workspaceRevision: null,
  workspaceRevisionReason: 'Current working tree has uncommitted changes; no fresh admitted snapshot was established here.',
  eg2: { representation: i.representationId, inventory: i.inventory, sourceBinding: i.sourceBinding,
    vectorless: i.nonemptyWithoutCanonicalSemanticVector.count, sourceBytesIndependentlyRead: i.sourceBytesIndependentlyRead },
  registry: { fieldQualified: registry.data.servingPair.qualified, pointAdmissionProven: false,
    requestedWorkspaceRevision: registry.data.requestedWorkspaceRevision,
    mappings: registry.data.results.map(r => ({ collection: r.collection, workspaceRevision: r.workspaceRevision, qualified: r.qualified })) },
  native: { compileAndLink: native.data.compileAndLink, cpuReference: native.data.cpuReference,
    gpuExecution: native.data.gpuExecution, warnings: native.data.warnings },
  symbols: { reviewOnly: symbols.data.reviewable, writeAuthorized: false },
  gpuLease: { owner: lease.data.owner, generation: lease.data.generation, expiresAt: lease.data.expiresAt,
    expired: !Number.isFinite(Date.parse(lease.data.expiresAt)) || Date.parse(lease.data.expiresAt) <= Date.now(),
    executionProven: false },
  inputs: [inventory, registry, native, symbols, lease].map(({ path, sha256 }) => ({ path, sha256 })),
  canonicalWrites: false, productionAdmission: false,
  nextBlocker: 'Current workspace admission and point-level source qualification for authenticated retrieval and ACE.',
};
fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ output, head: report.head, inventory: i.inventory, fieldQualified: report.registry.fieldQualified }));
