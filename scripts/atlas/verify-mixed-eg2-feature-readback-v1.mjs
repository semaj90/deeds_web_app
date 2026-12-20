import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { verifyMixedEg2FeatureReadbackV1 } from './lib/mixed-eg2-feature-readback-v1.mjs';

const [file, expected, query] = process.argv.slice(2);
const sha = b => createHash('sha256').update(b).digest('hex');
if (!file || !/^[a-f0-9]{64}$/.test(expected ?? '') || !query) throw Error('INPUT_PIN_REQUIRED');
const bytes = fs.readFileSync(file);
if (sha(bytes) !== expected) throw Error('REPORT_DIGEST_MISMATCH');
const root = process.cwd();
const result = verifyMixedEg2FeatureReadbackV1(JSON.parse(bytes), query, ref => {
  const real = fs.realpathSync(path.resolve(root, ref));
  if (!real.startsWith(root + path.sep)) throw Error('SOURCE_OUTSIDE_WORKSPACE');
  return fs.readFileSync(real);
});
console.log(JSON.stringify({ ...result, inputSha256: expected }));
