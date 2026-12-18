import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { createSvelteSemanticProjectV1, observeSvelteVirtualSymbolsV1 } from './lib/svelte-virtual-symbol-observations-v1.mjs';

const [filename, expectedDigest, config] = process.argv.slice(2);
if (!filename || !expectedDigest || !config) throw new Error('WORKER_ARGUMENTS_REQUIRED');
const bytes = fs.readFileSync(filename);
const digest = 'sha256:' + createHash('sha256').update(bytes).digest('hex');
if (digest !== expectedDigest) throw new Error('WORKER_SOURCE_CHANGED');
const project = createSvelteSemanticProjectV1(config);
const result = observeSvelteVirtualSymbolsV1(bytes.toString('utf8'), filename, { project });
process.stdout.write(JSON.stringify(result));
