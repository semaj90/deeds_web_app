#!/usr/bin/env node

/** Convert one read-only Atlas top-K ranking receipt into compiler input. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

const root = path.resolve(import.meta.dirname, '../..');
const args = new Map();
for (const arg of process.argv.slice(2)) {
  const match = arg.match(/^--([^=]+)=(.*)$/);
  if (match) args.set(match[1], match[2]);
}
const input = path.resolve(root, args.get('input') ?? 'docs/reports/atlas-file-topk-ranking-v1.json');
const output = path.resolve(root, args.get('out') ?? 'docs/reports/atlas-reranker-retrieval-input-v1.jsonl');

const reportBytes = await fs.readFile(input);
const report = JSON.parse(reportBytes.toString('utf8'));
if (report.schema !== 'atlas.embedding-ranking-diagnostic.v1') throw new Error('ATLAS_RERANKER_RANKING_RECEIPT_REQUIRED');
const requiredText = (value, code) => {
  if (typeof value !== 'string' || !value.trim()) throw new Error(code);
  return value.trim();
};
const workspaceRevision = requiredText(report.workspaceRevision, 'RERANKER_INPUT_WORKSPACE_REVISION_REQUIRED');
const candidateSnapshotRevision = requiredText(report.candidateSnapshotRevision, 'RERANKER_INPUT_CANDIDATE_SNAPSHOT_REQUIRED');
const featureRevision = requiredText(report.featureRevision, 'RERANKER_INPUT_FEATURE_REVISION_REQUIRED');
const representationRevision = requiredText(report.representationRevision, 'RERANKER_INPUT_REPRESENTATION_REVISION_REQUIRED');
const queryText = requiredText(report.query, 'RERANKER_INPUT_QUERY_REQUIRED');
const rows = report.ranking?.candidates;
if (!Array.isArray(rows) || rows.length === 0) throw new Error('RERANKER_INPUT_CANDIDATES_REQUIRED');
const candidates = rows.map((row, index) => {
  const sourceRevision = requiredText(row.sourceRevision, `RERANKER_INPUT_SOURCE_REVISION_REQUIRED:${index}`);
  const candidateRevision = requiredText(row.candidateSnapshotRevision, `RERANKER_INPUT_CANDIDATE_REVISION_REQUIRED:${index}`);
  if (sourceRevision !== candidateRevision) throw new Error(`RERANKER_INPUT_STALE_CANDIDATE:${index}`);
  const contentSha256 = requiredText(row.contentSha256, `RERANKER_INPUT_CONTENT_DIGEST_REQUIRED:${index}`);
  if (!/^(?:sha256:)?[a-f0-9]{64}$/i.test(contentSha256)) throw new Error(`RERANKER_INPUT_CONTENT_DIGEST_INVALID:${index}`);
  return {
  candidateOrdinal: index,
  packetKey: requiredText(row.packetKey, `RERANKER_INPUT_PACKET_KEY_REQUIRED:${index}`),
  sourceRef: requiredText(row.sourceRef, `RERANKER_INPUT_SOURCE_REF_REQUIRED:${index}`),
  sourceRevision,
  candidateSnapshotRevision: candidateRevision,
  workspaceRevision,
  representationRevision,
  contentSha256,
  featureRevision,
  candidateText: row.candidateText,
  retrievalRank: index,
  teacherScore: null,
  semanticScore: row.semanticScore,
  lexicalScore: row.lexicalScore,
  astMatch: row.astScore,
  identityQuality: row.integrityScore,
  evidenceFreshness: row.versionStatus === 'VERIFIED_METADATA_PRESENT' ? 1 : 0,
  evidenceKinds: row.integrityStatus === 'INTEGRITY_VERIFIED' ? ['SOURCE'] : ['DERIVED_SYNTHESIS'],
  isHardNegative: false,
  };
});
const queryDigest = createHash('sha256').update(queryText, 'utf8').digest('hex');
const envelope = {
  queryId: `sha256:${queryDigest}`,
  queryRevision: `sha256:${queryDigest}`,
  workspaceRevision,
  candidateSnapshotRevision,
  representationRevision,
  featureRevision,
  inputReportSha256: createHash('sha256').update(reportBytes).digest('hex'),
  queryText,
  labelRevision: 'labels-unreviewed',
  trainingEligible: false,
  canonicalAuthority: false,
  candidates,
};
await fs.mkdir(path.dirname(output), { recursive: true });
await fs.writeFile(output, `${JSON.stringify(envelope)}\n`, 'utf8');
console.log(JSON.stringify({ schema: 'atlas.reranker-input-adapter-receipt.v1', input, output, candidateCount: candidates.length, readOnly: true, promotion: 'BLOCKED_UNTIL_LABELS' }, null, 2));

