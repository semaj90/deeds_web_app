import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { proposeSymbolRechunkV1 } from './lib/symbol-rechunk-proposal-v1.mjs';

const [input, output] = process.argv.slice(2);
if (!input || !output || !path.resolve(output).startsWith(path.resolve('.tmp/review') + path.sep)) {
  throw new Error('REVIEW_OUTPUT_PATH_REQUIRED');
}
const receipt = JSON.parse(fs.readFileSync(input, 'utf8'));
const ref = receipt.sourceRef;
if (typeof ref !== 'string' || path.isAbsolute(ref) || ref.split(/[\\/]/).includes('..') ||
    receipt.status !== 'PROPOSAL_ONLY' || receipt.coverage?.space !== 'raw' ||
    receipt.coverage.sourceRevision !== receipt.sourceRevision) throw new Error('COVERAGE_RECEIPT_SCOPE_INVALID');
const sourceBytes = fs.readFileSync(ref);
const proposal = proposeSymbolRechunkV1({ sourceBytes, sourceRef: ref, sourceRevision: receipt.sourceRevision,
  symbolVersionId: receipt.symbolVersionId, symbolSpan: { ...receipt.coverage.symbolSpan, space: receipt.coverage.space },
  symbolSpanDigest: receipt.coverage.symbolSpanDigest });
const payload = { ...proposal, priorCoveredBytes: receipt.coverage.coveredBytes,
  priorMissingBytes: proposal.byteLength - receipt.coverage.coveredBytes,
  workspaceRevision: receipt.workspaceRevision ?? null };
const checksum = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, JSON.stringify({ ...payload, checksum }, null, 2) + '\n', { flag: 'wx' });
const saved = JSON.parse(fs.readFileSync(output, 'utf8'));
const { checksum: actual, ...body } = saved;
if (createHash('sha256').update(JSON.stringify(body)).digest('hex') !== actual) throw new Error('RECEIPT_READBACK_FAILED');
console.log(JSON.stringify({ status: saved.status, byteLength: saved.byteLength, sourceCoverage: saved.sourceCoverage,
  priorMissingBytes: saved.priorMissingBytes, checksum: actual, output }));
