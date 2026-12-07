#!/usr/bin/env node
/**
 * Parent Atlas — Fail-Closed EG2 Phase 16 Latent Gate (v1)
 *
 * Safely prepares the Phase 16 latent pipeline for EG2 (`semantic_768_eg2_trt_rtx_v1`)
 * without ever feeding EG2 vectors into EG1-trained AE checkpoints (`legacy_v3_768_384_256`).
 *
 * Usage:
 *   npx tsx scripts/atlas/eg2-phase16-latent-gate-v1.mts [--receipt=docs/reports/...] [--canary-subset]
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.resolve(ROOT, 'sveltekit-frontend/package.json'));
const { Client } = require('pg');

export const EG2_TARGET_REPRESENTATION_ID = 'semantic_768_eg2_trt_rtx_v1';
export const EG2_FULL_CORPUS_MIN_ROWS = 274_428;

export interface Eg2AeReceiptValidationResult {
  readonly ok: boolean;
  readonly code:
    | 'EG2_AE_RECEIPT_VALID'
    | 'EG2_AE_RECEIPT_MISSING'
    | 'EG2_AE_CHECKPOINT_FAMILY_MISMATCH'
    | 'EG2_AE_CHECKSUM_INVALID';
  readonly reason: string;
  readonly architectureId: string | null;
  readonly inputRepresentationRevision: string | null;
  readonly modelChecksum: string | null;
}

export function validateEg2AeReceiptV1(receiptPath: string | null): Eg2AeReceiptValidationResult {
  if (!receiptPath || !existsSync(receiptPath)) {
    return {
      ok: false,
      code: 'EG2_AE_RECEIPT_MISSING',
      reason: 'No EG2-trained autoencoder receipt found; train an EG2 AE checkpoint before running Phase 16 on EG2.',
      architectureId: null,
      inputRepresentationRevision: null,
      modelChecksum: null,
    };
  }

  const raw = JSON.parse(readFileSync(receiptPath, 'utf8'));
  const arch = typeof raw.architecture_id === 'string' ? raw.architecture_id : (typeof raw.architectureId === 'string' ? raw.architectureId : null);
  const inputRep = typeof raw.input_representation_revision === 'string'
    ? raw.input_representation_revision
    : (typeof raw.inputRepresentationRevision === 'string' ? raw.inputRepresentationRevision : null);
  const checksum = typeof raw.model_checksum === 'string'
    ? raw.model_checksum.toLowerCase()
    : (typeof raw.modelChecksum === 'string' ? raw.modelChecksum.toLowerCase() : null);

  if (!inputRep || !inputRep.includes(EG2_TARGET_REPRESENTATION_ID) || (arch && arch.startsWith('legacy_'))) {
    return {
      ok: false,
      code: 'EG2_AE_CHECKPOINT_FAMILY_MISMATCH',
      reason: `Refusing to cross-mix EG2 inputs into non-EG2 AE checkpoint (arch=${arch}, inputRep=${inputRep}).`,
      architectureId: arch,
      inputRepresentationRevision: inputRep,
      modelChecksum: checksum,
    };
  }

  if (!checksum || !/^[a-f0-9]{64}$/.test(checksum)) {
    return {
      ok: false,
      code: 'EG2_AE_CHECKSUM_INVALID',
      reason: `Invalid or missing 64-hex model_checksum in EG2 AE receipt: ${checksum}`,
      architectureId: arch,
      inputRepresentationRevision: inputRep,
      modelChecksum: checksum,
    };
  }

  return {
    ok: true,
    code: 'EG2_AE_RECEIPT_VALID',
    reason: 'EG2 AE receipt matches semantic_768_eg2_trt_rtx_v1.',
    architectureId: arch,
    inputRepresentationRevision: inputRep,
    modelChecksum: checksum,
  };
}

export function evaluateEg2Phase16ReadinessV1(input: {
  eg2RowCount: number;
  receipt: Eg2AeReceiptValidationResult;
  canarySubset?: boolean;
}) {
  const blockers: string[] = [];
  if (!input.receipt.ok) blockers.push(input.receipt.code);
  if (!input.canarySubset && input.eg2RowCount < EG2_FULL_CORPUS_MIN_ROWS) {
    blockers.push(`EG2_CORPUS_INCOMPLETE:${input.eg2RowCount}/${EG2_FULL_CORPUS_MIN_ROWS}`);
  } else if (input.eg2RowCount <= 0) {
    blockers.push('EG2_CORPUS_EMPTY');
  }

  return {
    schema: 'atlas.eg2-phase16-latent-gate.v1',
    canonicalAuthority: false,
    writesPerformed: false,
    targetRepresentationId: EG2_TARGET_REPRESENTATION_ID,
    eg2RowCount: input.eg2RowCount,
    canarySubset: Boolean(input.canarySubset),
    receiptValidation: input.receipt,
    status: blockers.length === 0 ? 'EG2_PHASE16_READY' : 'BLOCKED_UNTIL_EG2_BACKFILL_AND_AE_TRAIN',
    blockers,
  };
}

function loadDatabaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const envPath = existsSync(path.join(ROOT, 'sveltekit-frontend/.env'))
    ? path.join(ROOT, 'sveltekit-frontend/.env')
    : path.join(ROOT, '.env');
  const line = readFileSync(envPath, 'utf8').split(/\r?\n/).find((l) => /^\s*DATABASE_URL\s*=/.test(l));
  const url = line?.slice(line.indexOf('=') + 1).trim().replace(/^(["'])(.*)\1$/, '$2');
  if (!url) throw new Error('DATABASE_URL missing');
  return url;
}

async function main() {
  const args = process.argv.slice(2);
  const receiptFlag = args.find((a) => a.startsWith('--receipt='))?.slice('--receipt='.length) ?? null;
  const canarySubset = args.includes('--canary-subset');
  const receiptPath = receiptFlag ? path.resolve(ROOT, receiptFlag) : null;

  const client = new Client({ connectionString: loadDatabaseUrl() });
  await client.connect();
  let eg2RowCount = 0;
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const res = await client.query(
      `SELECT count(*)::int AS cnt FROM public.codebase_chunk_eg2_embeddings WHERE representation_id = $1 AND embedding IS NOT NULL`,
      [EG2_TARGET_REPRESENTATION_ID],
    );
    eg2RowCount = Number(res.rows[0]?.cnt ?? 0);
    await client.query('COMMIT');
  } finally {
    await client.end();
  }

  const receipt = validateEg2AeReceiptV1(receiptPath);
  const report = evaluateEg2Phase16ReadinessV1({ eg2RowCount, receipt, canarySubset });
  console.log(JSON.stringify(report, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
