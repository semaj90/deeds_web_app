#!/usr/bin/env node
/** Read-only PG18 crosswalk for EG2 inventory and existing source/symbol/AST owners. */
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import {
  EG2_DEFAULT_SOURCE_AUTHORITY_REPO_ID_V1,
  EG2_DEFAULT_TARGET_REPRESENTATION_V1,
  reviewEg2InventoryAlignmentV1,
} from './lib/eg2-inventory-alignment-v1.mjs';

const args = new Map(process.argv.slice(2).map((arg) => {
  const [key, ...rest] = arg.replace(/^--/, '').split('=');
  return [key, rest.join('=') || true];
}));
for (const key of args.keys()) if (key !== 'output') throw new Error(`UNSUPPORTED_ARGUMENT:${key}`);

const defaultName = `eg2-inventory-alignment-v2-${new Date().toISOString().replaceAll(':', '-')}.json`;
const requestedOutput = String(args.get('output') ?? path.join('.tmp/review', defaultName));
const outputPath = path.resolve(REPO_ROOT, requestedOutput);
const reviewRoot = path.resolve(REPO_ROOT, '.tmp/review');
const relativeOutput = path.relative(reviewRoot, outputPath);
if (!relativeOutput || relativeOutput.startsWith('..') || path.isAbsolute(relativeOutput)) {
  throw new Error('OUTPUT_MUST_BE_UNDER_TMP_REVIEW');
}
if (fs.existsSync(outputPath)) throw new Error('OUTPUT_ALREADY_EXISTS');

const client = new pg.Client({
  connectionString: resolveDatabaseUrl(loadRepoEnv()),
  connectionTimeoutMillis: 5000,
  statement_timeout: 60000,
  query_timeout: 65000,
  application_name: 'atlas-eg2-inventory-alignment-v2-readonly',
});
let transactionOpen = false;
try {
  await client.connect();
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  transactionOpen = true;
  await client.query("SET LOCAL statement_timeout = '60000ms'");
  const alignment = await reviewEg2InventoryAlignmentV1(client, {
    representationId: EG2_DEFAULT_TARGET_REPRESENTATION_V1,
    sourceAuthorityRepoId: EG2_DEFAULT_SOURCE_AUTHORITY_REPO_ID_V1,
  });
  await client.query('ROLLBACK');
  transactionOpen = false;

  const report = {
    ...alignment,
    generatedAt: new Date().toISOString(),
    transaction: 'REPEATABLE READ READ ONLY / ROLLBACK',
    sourceBytesIndependentlyRead: false,
    currentWorkspaceAdmissionProven: false,
    writesPerformedToPg18: false,
    reportPath: path.relative(REPO_ROOT, outputPath).replaceAll('\\', '/'),
  };
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
  console.log(JSON.stringify(report, null, 2));
} finally {
  if (transactionOpen) await client.query('ROLLBACK').catch(() => {});
  await client.end().catch(() => {});
}
