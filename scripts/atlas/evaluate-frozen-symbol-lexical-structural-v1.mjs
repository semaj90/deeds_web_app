#!/usr/bin/env node
import { evaluateFrozenSymbolLexicalStructuralV1 } from './lib/frozen-symbol-lexical-structural-eval-v1.mjs';
import { writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const releaseArg = process.argv.find((arg) => arg.startsWith('--release='));
if (!releaseArg) throw new Error('USAGE: node evaluate-frozen-symbol-lexical-structural-v1.mjs --release=<frozen-release-directory>');
const result = await evaluateFrozenSymbolLexicalStructuralV1(releaseArg.slice('--release='.length));
const reportArg = process.argv.find(arg => arg.startsWith('--report='));
if (reportArg) {
  const output = reportArg.slice('--report='.length);
  if (!/^\.tmp\/review\/[\w.-]+\.json$/.test(output)) throw Error('SCRATCH_OUTPUT_REQUIRED');
  const report = { schema: 'atlas.frozen-paired-ranking-report.v1', releaseId: result.releaseId,
    releaseManifestSha256: result.releaseManifestSha256, workspaceRevision: result.workspaceRevision,
    ordinalMapChecksum: result.csr.ordinalMapChecksum, metrics: result.metrics, queries: result.queries,
    ...(process.argv.includes('--include-chunking') ? { chunkingAblations: result.chunkingAblations } : {}),
    exactSymbolStratumBasis: 'STRUCTURAL_HIT_OBSERVED_POST_RETRIEVAL', authority: result.authority };
  const bytes = Buffer.from(JSON.stringify(report, null, 2) + '\n');
  await writeFile(output, bytes, { flag: 'wx' });
  console.log(JSON.stringify({ output, sha256: createHash('sha256').update(bytes).digest('hex'),
    queryCount: result.metrics.answerQueryCount }));
} else console.log(JSON.stringify(result, null, 2));
