#!/usr/bin/env node
/**
 * Produce the SEMANTIC_OWNER_PROVEN evidence receipt for semantic_768_eg2_trt_rtx_v1.
 *
 *   node scripts/atlas/produce-semantic-owner-evidence-v1.mjs            print only
 *   node scripts/atlas/produce-semantic-owner-evidence-v1.mjs --write    also write the receipt file
 *
 * PostgreSQL is read in one READ ONLY transaction. Every measured value is read live; there are no value
 * arguments. A receipt is returned only when the real evaluator already passes on the same live values.
 *
 * Two separate results are printed. `ownerQualification` is about rows that HAVE a vector, and is the only
 * thing the receipt covers. `coverage` is about the whole cohort and never changes the receipt (its schema
 * is strict and has no coverage field). Chunks without a vector are not a count of chunks to embed.
 * The writer hash is that of the writer file as it is now. Earlier versions of that file may have written
 * some rows, and nothing in the table records which one did.
 */
import { randomUUID } from 'node:crypto';
import { constants, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { register } from 'node:module';
import { basename, dirname, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { verifyAdmittedWorkspaceSnapshotV1 } from './lib/admitted-workspace-snapshot-v1.mjs';
import { readContainedSourceBytesV1, verifyEg2BindingDerivedChunkProvenanceV1 } from './lib/eg2-write-authority-guard-v1.mjs';
import {
  EG2_REPRESENTATION_ID_V1, GATE_EVIDENCE_SCHEMAS_V1, SEMANTIC_OWNERS_V1,
  evaluateSemanticOwnerEvidenceV1, gateEvidenceContentDigestV1, sha256TextV1,
} from './lib/projection-gate-evidence-v1.mjs';
import {
  EG2_ROWS_WITHOUT_FP32_SQL_V1, GATE_EVIDENCE_DIR_V1, fileSha256WithinRepoV1, semanticLedgerSqlV1,
} from './lib/projection-gate-live-evidence-v1.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const CHECK_ID = 'SEMANTIC_OWNER_PROVEN';
const REPRESENTATION_ID = EG2_REPRESENTATION_ID_V1;
export const EG2_WRITER_PATH_V1 = 'scripts/atlas/build-eg2-index-batch-v1.mts';
const PRODUCER_PATH = 'scripts/atlas/produce-semantic-owner-evidence-v1.mjs';

const refuse = (reason_code, extra = {}) => ({
  status: 'REFUSED', reason_code, receipt: null, ownerQualification: { status: 'NOT_QUALIFIED', reason_code }, ...extra,
});

/**
 * Count the qualified rows that the writer's own guard would refuse if they were written today.
 * Reported, not gating: the owner rule never included this check. Current disk bytes are used, as the writer does.
 */
export async function measureWriterGuardV1({ q, workspaceRevision, readBytes, formatInput, pageSize = 1000 }) {
  await q(`DECLARE semantic_owner_guard NO SCROLL CURSOR FOR
    SELECT c.id::text AS id, c.source_ref, c.relative_path, c.chunk_id, c.content, c.content_hash, c.file_content_hash,
      c.content_hash_scope, c.content_hash_algorithm, c.content_hash_length, c.content_hash_version, c.line_start, c.line_end,
      c.workspace_revision, c.source_revision, c.metadata->'source_span' AS source_span, e.input_sha256,
      b.canonical_source_ref, b.repo_id, b.source_revision AS b_source_revision, b.workspace_revision AS b_workspace_revision,
      b.content_digest, b.byte_length, b.producer_revision, b.binding_checksum
    FROM codebase_chunk_eg2_embeddings e JOIN codebase_chunk_index c ON c.id = e.source_id
    JOIN atlas_workspace_source_bindings b ON b.workspace_revision = $1 AND b.canonical_source_ref = c.source_ref AND b.source_revision = c.source_revision
    WHERE e.representation_id = '${REPRESENTATION_ID}' AND e.embedding_fp32 IS NOT NULL AND e.input_truncated IS FALSE AND e.content_hash = c.content_hash
    ORDER BY c.source_ref, c.id`, [workspaceRevision]);
  const result = { status: 'ASSESSED', gating: false, checked: 0, verified: 0, refused: 0, refusalReasons: {} };
  let file = { ref: null, bytes: null };
  for (;;) {
    const { rows } = await q(`FETCH ${pageSize} FROM semantic_owner_guard`);
    if (!rows.length) return result;
    for (const r of rows) {
      if (r.source_ref !== file.ref) {
        file = { ref: r.source_ref, bytes: null };
        try { file.bytes = readBytes(r.source_ref); } catch { /* the guard reports SOURCE_BYTES_MISSING */ }
      }
      let input = null;
      try { input = sha256TextV1(formatInput(r.content, r.source_ref)).slice('sha256:'.length); } catch { /* reported as an input mismatch */ }
      const proof = verifyEg2BindingDerivedChunkProvenanceV1({
        row: {
          relativePath: r.source_ref, sourceRef: r.source_ref, bindingSourceRef: r.canonical_source_ref, content: r.content,
          storedSourceSpan: r.source_span ?? null, chunkId: r.chunk_id, contentHash: r.content_hash, contentHashScope: r.content_hash_scope,
          contentHashAlgorithm: r.content_hash_algorithm, contentHashLength: r.content_hash_length, contentHashVersion: r.content_hash_version,
          fileContentHash: r.file_content_hash, lineStart: r.line_start, lineEnd: r.line_end, workspaceRevision: r.workspace_revision,
          sourceRevision: r.source_revision, bindingSourceRevision: r.b_source_revision, bindingWorkspaceRevision: r.b_workspace_revision,
          bindingContentDigest: r.content_digest, bindingByteLength: Number(r.byte_length), bindingRepoId: r.repo_id,
          bindingProducerRevision: r.producer_revision, bindingChecksum: r.binding_checksum, bindingPresent: true,
        },
        sourceBytes: file.bytes, trustedWorkspaceRevision: workspaceRevision, manifestSha256: `sha256:${'0'.repeat(64)}`, // no manifest here
        expectedInputSha256: r.input_sha256, actualInputSha256: input,
      });
      result.checked += 1;
      if (proof.verified) { result.verified += 1; continue; }
      result.refused += 1;
      for (const reason of new Set(proof.reasons)) result.refusalReasons[reason] = (result.refusalReasons[reason] ?? 0) + 1;
    }
  }
}

/** `q` must run inside a read-only transaction. `readAdmission` is called again at the end to catch a change. */
export async function buildSemanticOwnerEvidenceV1({
  q, readAdmission, hashFile = (path) => fileSha256WithinRepoV1(REPO_ROOT, path), now = () => Date.now(), readWriterGuard = null,
}) {
  const before = readAdmission();
  if (!before.verified) return refuse(`ADMISSION_NOT_VERIFIED:${before.error}`);
  const { workspaceRevision, snapshotRevision, generatedAt: admittedAt } = before.admission;
  const admission = { workspaceRevision, snapshotRevision, generatedAt: admittedAt };

  const { rows: registryRows } = await q('SELECT verification_status, artifact_digest, upstream_revision FROM atlas_representations WHERE representation_id = $1;', [REPRESENTATION_ID]);
  if (registryRows.length !== 1) return refuse('REPRESENTATION_REGISTRY_UNVERIFIED', { admission });
  const registry = { verificationStatus: registryRows[0].verification_status, artifactDigest: registryRows[0].artifact_digest, upstreamRevision: registryRows[0].upstream_revision ?? null };
  const { rows: [ledger] } = await q(semanticLedgerSqlV1(REPRESENTATION_ID), [workspaceRevision]);
  const { rows: [missing] } = await q(EG2_ROWS_WITHOUT_FP32_SQL_V1, [workspaceRevision]);
  const live = {
    rowCount: ledger.row_count, qualifiedRowCount: ledger.qualified_row_count, modelRevisions: ledger.model_revisions,
    ledgerDigest: ledger.ledger_digest, registry, writerSha256: hashFile(EG2_WRITER_PATH_V1),
  };
  const fullCoverage = ledger.cohort_chunk_count > 0 && live.rowCount === ledger.cohort_chunk_count;
  const coverage = {
    status: fullCoverage ? 'FULL' : 'PARTIAL',
    cohortChunkCount: ledger.cohort_chunk_count,
    chunksWithVector: live.rowCount,
    chunksWithoutVector: ledger.cohort_chunk_count - live.rowCount,
    coveragePercent: ledger.cohort_chunk_count ? Number(((100 * live.rowCount) / ledger.cohort_chunk_count).toFixed(2)) : 0,
    eg2RowsWithoutFp32: missing.row_count,
    fullCoverage,
    chunksNeedingEmbedding: null,
    note: 'PASS covers only rows that have a vector. chunksWithoutVector also counts chunks that must not be embedded as they are, so it is not an embedding backlog; that number is not assessed here.',
  };
  const writerGuard = readWriterGuard ? await readWriterGuard(workspaceRevision) : { status: 'NOT_ASSESSED', gating: false };
  const observed = { admission, live, coverage, writerGuard };

  const after = readAdmission();
  if (!after.verified || after.admission.workspaceRevision !== workspaceRevision || after.admission.snapshotRevision !== snapshotRevision
    || after.admission.generatedAt !== admittedAt) return refuse('ADMISSION_CHANGED_DURING_READ', observed);

  const receipt = {
    schema: GATE_EVIDENCE_SCHEMAS_V1[CHECK_ID], workspaceRevision, snapshotRevision,
    generatedAt: new Date(now()).toISOString(), producerRevision: `${basename(PRODUCER_PATH)}@${hashFile(PRODUCER_PATH)}`,
    representationId: REPRESENTATION_ID, owner: SEMANTIC_OWNERS_V1[REPRESENTATION_ID],
    writer: { path: EG2_WRITER_PATH_V1, sha256: live.writerSha256 },
    modelRevision: live.modelRevisions?.[0] ?? null,
    artifactDigest: /^[0-9a-f]{64}$/.test(registry.artifactDigest ?? '') ? `sha256:${registry.artifactDigest}` : registry.artifactDigest,
    rowCount: live.rowCount, qualifiedRowCount: live.qualifiedRowCount, ledgerDigest: live.ledgerDigest,
  };
  // Plain qualification reasons first: an unverified digest would otherwise only show as a malformed receipt.
  if (!live.rowCount) return refuse('LIVE_COHORT_EMPTY', observed);
  if (live.qualifiedRowCount !== live.rowCount) return refuse('LIVE_ROWS_UNQUALIFIED', observed);
  if (live.modelRevisions?.length !== 1) return refuse('MODEL_REVISION_MISMATCH', observed);
  if (!/^sha256:[0-9a-f]{64}$/.test(receipt.artifactDigest ?? '')) return refuse('REPRESENTATION_REGISTRY_UNVERIFIED', observed);
  if (!live.writerSha256) return refuse('WRITER_FILE_MISMATCH', observed);
  receipt.contentDigest = gateEvidenceContentDigestV1(receipt);
  const evaluation = evaluateSemanticOwnerEvidenceV1({ evidence: receipt, representationId: REPRESENTATION_ID, admission, live, now: now(), fallbackVerdict: 'NOT_PROVEN' });
  if (evaluation.verdict !== 'PASS') return refuse(evaluation.reason_code, observed);
  return {
    status: 'RECEIPT_READY', reason_code: null, receipt,
    ownerQualification: { status: 'QUALIFIED', reason_code: null, rowCount: live.rowCount, qualifiedRowCount: live.qualifiedRowCount },
    ...observed,
  };
}

/** Archive any existing receipt (verified copy, never overwritten), then replace it by rename. */
export function writeSemanticOwnerEvidenceV1({ repoRoot, receipt, now = Date.now() }) {
  const path = resolve(repoRoot, GATE_EVIDENCE_DIR_V1, `${CHECK_ID}.${REPRESENTATION_ID}.json`);
  mkdirSync(dirname(path), { recursive: true });
  let archivedTo = null;
  if (existsSync(path)) {
    const stamp = new Date(now).toISOString().replace(/[:.]/g, '-');
    archivedTo = resolve(repoRoot, 'docs/reports/archive', stamp, basename(path));
    mkdirSync(dirname(archivedTo), { recursive: true });
    copyFileSync(path, archivedTo, constants.COPYFILE_EXCL);
    if (sha256TextV1(readFileSync(archivedTo)) !== sha256TextV1(readFileSync(path))) throw new Error('EVIDENCE_ARCHIVE_COPY_MISMATCH');
  }
  const pending = `${path}.${randomUUID()}.pending`;
  writeFileSync(pending, `${JSON.stringify(receipt, null, 2)}\n`, { flag: 'wx' });
  renameSync(pending, path);
  return { path: relative(repoRoot, path).replaceAll('\\', '/'), archivedTo: archivedTo && relative(repoRoot, archivedTo).replaceAll('\\', '/') };
}

export function parseArgsV1(args) {
  if (args.some((arg) => arg !== '--write') || args.length > 1) throw new Error('USAGE: produce-semantic-owner-evidence-v1.mjs [--write]');
  return { write: args.length === 1 };
}

async function main() {
  const { write } = parseArgsV1(process.argv.slice(2));
  const [{ default: pg }, { loadAtlasEnv }] = await Promise.all([import('pg'), import('./load-atlas-env.mjs')]);
  loadAtlasEnv(REPO_ROOT);
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) throw new Error('DATABASE_URL_REQUIRED');
  register(pathToFileURL(resolve(REPO_ROOT, 'sveltekit-frontend/scripts/node-ts-loader.mjs')).href);
  const { encodeRetrievalDocument } = await import(pathToFileURL(resolve(REPO_ROOT, 'sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.ts')).href);
  const client = new pg.Client({ connectionString });
  await client.connect();
  let result;
  try {
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query("SET LOCAL statement_timeout = '180s'");
    const q = (sql, params) => client.query(sql, params);
    result = await buildSemanticOwnerEvidenceV1({
      q, readAdmission: () => verifyAdmittedWorkspaceSnapshotV1(REPO_ROOT),
      readWriterGuard: (workspaceRevision) => measureWriterGuardV1({
        q, workspaceRevision, readBytes: (path) => readContainedSourceBytesV1(REPO_ROOT, path),
        formatInput: (content, title) => encodeRetrievalDocument(content, title).formattedText,
      }),
    });
    await client.query('ROLLBACK');
  } finally { await client.end(); }
  const written = write && result.receipt ? writeSemanticOwnerEvidenceV1({ repoRoot: REPO_ROOT, receipt: result.receipt }) : null;
  console.log(JSON.stringify({ ...result, mode: write ? 'WRITE' : 'PRINT_ONLY', written, databaseWritesPerformed: false }, null, 2));
  if (!result.receipt) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(`semantic-owner-evidence failed: ${error?.message ?? error}`); process.exitCode = 1; });
}
