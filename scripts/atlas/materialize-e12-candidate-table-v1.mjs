#!/usr/bin/env node
/**
 * E12 Candidate-Level JSONL Normalizer (v1, Read-Only Derived Artifact)
 *
 * Reads `.tmp/atlas/golden-relevance-review-pool-bound-v1.ndjson` without modifying it
 * and materializes a flat 2,433-row candidate-level NDJSON table for Polars / PyTorch / evaluation,
 * flagging legacy summary-prompt queries (`query_quarantined: true`) without altering original text.
 */
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const inputPath = path.resolve(root, process.argv[2] ?? '.tmp/atlas/golden-relevance-review-pool-bound-v1.ndjson');
const outputPath = path.resolve(root, '.tmp/atlas/e12-candidate-table-v1.ndjson');
const summaryPath = path.resolve(root, '.tmp/atlas/e12-candidate-table-summary-v1.json');

const SUMMARY_PROMPT_RE = /^(the request is to summarize|summarize the content|you are summarizing)/i;

const lines = fs.readFileSync(inputPath, 'utf8').split(/\r?\n/).filter(Boolean);
const outRows = [];
let quarantinedQueries = 0;
let unboundSnapshotQueries = 0;

for (const line of lines) {
  const q = JSON.parse(line);
  const queryQuarantined = SUMMARY_PROMPT_RE.test(String(q.queryText ?? '').trim());
  if (queryQuarantined) quarantinedQueries += 1;
  if (!q.candidateSnapshotRevision || !q.ordinalMapChecksum) unboundSnapshotQueries += 1;

  for (const c of q.candidates ?? []) {
    // Explicit availability mask: semantic/lexical/ast/pagerank/ontology are null here until joined,
    // so their mask bits are 0 (never imputed as 0.0).
    const availabilityMask = {
      semantic_score: false,
      lexical_score: false,
      ast_score: false,
      pagerank_score: false,
      ontology_prior: false,
    };

    outRows.push({
      evaluation_query_id: q.evaluationQueryId ?? null,
      candidate_id: c.candidateId,
      query_text: q.queryText,
      source_id: c.sourceRef ?? null,
      source_revision: c.contentHash ?? null,
      representation_id: q.representation ?? 'semantic_768',
      representation_revision: q.embeddingModel ?? 'embeddinggemma:latest',
      candidate_snapshot_revision: q.candidateSnapshotRevision ?? null,
      ordinal_map_checksum: q.ordinalMapChecksum ?? null,
      semantic_score: null,
      lexical_score: null,
      ast_score: null,
      pagerank_score: null,
      ontology_prior: null,
      availability_mask: availabilityMask,
      relevance_grade: c.relevanceGrade ?? null,
      reviewer_id: c.reviewerId ?? null,
      confidence: c.confidence ?? null,
      rank: c.rank ?? null,
      summary_source: c.summarySource ?? null,
      proxy_relevant_hint: c.proxyRelevantHint ?? null,
      query_quarantined: queryQuarantined,
    });
  }
}

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, outRows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');

const summary = {
  schema: 'atlas.e12-candidate-table-summary.v1',
  canonicalAuthority: false,
  writesPerformed: false,
  inputPath: path.relative(root, inputPath),
  outputPath: path.relative(root, outputPath),
  queryCount: lines.length,
  candidateRowCount: outRows.length,
  quarantinedSummaryPromptQueries: quarantinedQueries,
  unboundSnapshotQueries,
  gradedCandidateCount: outRows.filter((r) => r.relevance_grade !== null).length,
};
fs.writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
console.log(JSON.stringify(summary, null, 2));
