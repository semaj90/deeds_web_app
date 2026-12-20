import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { summarizeMixedReplayV1 } from './lib/mixed-replay-ui-summary-v1.mjs';
const [input, pin, output] = process.argv.slice(2);
if (!input || !output || dirname(resolve(output)) !== resolve('.tmp/review')) throw Error('REVIEW_OUTPUT_REQUIRED');
const summary = summarizeMixedReplayV1(readFileSync(input), pin);
writeFileSync(output, JSON.stringify(summary) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ status: 'SUMMARY_WRITTEN', candidates: summary.candidates, inputSha256: pin }));
