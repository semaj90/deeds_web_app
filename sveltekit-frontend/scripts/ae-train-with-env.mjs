#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import dotenv from 'dotenv';

const frontendRoot = process.cwd();

// Match the local app's environment source without printing secrets. Existing
// process variables win; then .env.local wins over .env.
dotenv.config({
  path: [resolve(frontendRoot, '.env.local'), resolve(frontendRoot, '.env')],
  quiet: true,
});

const trainerPath = resolve(frontendRoot, '../python/train_latent_autoencoder.py');
const child = spawnSync('py', ['-3.13', trainerPath, ...process.argv.slice(2)], {
  cwd: frontendRoot,
  env: process.env,
  stdio: 'inherit',
  windowsHide: true,
});

if (child.error) {
  process.stderr.write(`AE_TRAINER_LAUNCH_FAILED: ${child.error.message}\n`);
  process.exit(1);
}
if (child.signal) {
  process.stderr.write(`AE_TRAINER_TERMINATED: ${child.signal}\n`);
  process.exit(1);
}
process.exit(child.status ?? 1);
