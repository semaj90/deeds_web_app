import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { inspectEg2Fp32ArchiveV1 } from './lib/eg2-original-fp32-archive-v1.mjs';

const base = '.tmp/review/';
const read = name => readFileSync(base + name);
const json = name => JSON.parse(read(name).toString('utf8'));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const planBytes = read('wave35-eg2-fp32-recovery-plan-v1.json');
const receiptBytes = read('p3-mrl-tournament-10240-v1.json');
const idBytes = read('eg2-10240-ids.json');
const bytes = read('eg2-10240-fp32.f32');
const receipt = JSON.parse(receiptBytes);
const results = inspectEg2Fp32ArchiveV1({ bytes, ids: JSON.parse(idBytes), receipt,
  proposals: JSON.parse(planBytes).proposals });
const report = { schema: 'atlas.wave35.eg2-fp32-archive-audit.v1',
  inputs: { planSha256: sha(planBytes), receiptSha256: sha(receiptBytes), idsSha256: sha(idBytes),
    archiveSha256: sha(bytes), cohortSha256: receipt.cohortSha256 },
  results, writesToCanonicalStores: false, gpuExecuted: false, productionAdmission: false };
if (!process.argv[2]) throw Error('NEW_OUTPUT_PATH_REQUIRED');
writeFileSync(process.argv[2], JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(results.map(x => x.status)));
