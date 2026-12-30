#!/usr/bin/env node
/**
 * Dry-run-only bridge adapting existing inline evidence logs (evidence-receipt-v1.mjs JSONL),
 * executed task validation receipts (PROVEN JSON), and patch-tournament reports into the
 * <batch.json> contract consumed by scripts/atlas/insert-task-validation-receipts-v1.mjs,
 * plus dry-run proposal rows shaped for public.execution_runs and public.proposed_tool_calls.
 *
 * Safety invariants:
 * - Never writes to PostgreSQL, Qdrant, Valkey, or tasks.md.
 * - Never upgrades citation-only inline evidence ([x]/[~]) into qualification="PROVEN".
 * - Never persists hiddenThoughts, chainOfThought, reasoning_content, kv_cache, or tensor.
 * - Keeps canonical_authority = false on every emitted proposal.
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluate } from './evidence-receipt-v1.mjs';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FORBIDDEN_KEYS = new Set(['hiddenThoughts', 'chainOfThought', 'reasoning_content', 'kv_cache', 'tensor']);
const sha256 = (buf) => `sha256:${createHash('sha256').update(buf).digest('hex')}`;

export function assertNoForbiddenRuntimeState(value, label = 'input') {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    value.forEach((item, i) => assertNoForbiddenRuntimeState(item, `${label}[${i}]`));
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_KEYS.has(key)) throw new Error(`FORBIDDEN_RUNTIME_STATE_FIELD:${label}.${key}`);
    assertNoForbiddenRuntimeState(child, `${label}.${key}`);
  }
}

export function deriveChangeAndDeclaredId(sourceRef, receiptPath = '') {
  const changeMatch = String(sourceRef ?? '').match(/^openspec\/changes\/([^/]+)\/tasks\.md#L\d+$/);
  const base = path.posix.basename(String(receiptPath ?? '').replaceAll('\\', '/'));
  const declaredMatch = base.match(/^([A-Za-z0-9._-]+)\.json$/);
  return {
    change_id: changeMatch ? changeMatch[1] : null,
    declared_id: declaredMatch ? declaredMatch[1] : null,
  };
}

function readJsonFile(absPath) {
  const bytes = readFileSync(absPath);
  return { bytes, json: JSON.parse(bytes.toString('utf8')) };
}

function verifyDiskImplementation(root, implementation) {
  if (!Array.isArray(implementation) || implementation.length === 0) {
    return { ok: false, reason: 'IMPLEMENTATION_LIST_MISSING' };
  }
  for (const f of implementation) {
    if (!f?.path || !/^sha256:[a-f0-9]{64}$/i.test(String(f.sha256 ?? ''))) {
      return { ok: false, reason: `IMPLEMENTATION_ENTRY_INVALID:${f?.path ?? 'unknown'}` };
    }
    const abs = path.join(root, f.path);
    if (!existsSync(abs)) return { ok: false, reason: `IMPLEMENTATION_FILE_MISSING:${f.path}` };
    const actual = sha256(readFileSync(abs));
    if (actual !== String(f.sha256).toLowerCase()) {
      return { ok: false, reason: `IMPLEMENTATION_CHANGED_SINCE_VALIDATION:${f.path}` };
    }
  }
  return { ok: true, reason: null };
}

export function buildBatchBridgePacket(options) {
  const root = path.resolve(options.root ?? DEFAULT_ROOT);
  const receiptPaths = options.taskValidationReceipts ?? [];
  const inlineJsonlPaths = options.inlineJsonlPaths ?? [];
  const tournamentPath = options.tournamentReportPath ?? null;

  const matrix = [];
  const rejectedReceipts = [];
  const inlineEvidenceOnly = [];
  const executionRunProposals = [];
  const proposedToolCallProposals = [];

  for (const rawPath of receiptPaths) {
    const abs = path.resolve(root, rawPath);
    const rel = path.relative(root, abs).replaceAll('\\', '/');
    const { bytes, json } = readJsonFile(abs);
    assertNoForbiddenRuntimeState(json, rel);
    const receiptDigest = sha256(bytes);

    if (json.qualification !== 'PROVEN') {
      rejectedReceipts.push({ receipt_path: rel, reason: `QUALIFICATION_NOT_PROVEN:${json.qualification ?? 'MISSING'}` });
      continue;
    }
    const implCheck = verifyDiskImplementation(root, json.implementation);
    if (!implCheck.ok) {
      rejectedReceipts.push({ receipt_path: rel, reason: implCheck.reason });
      continue;
    }
    if (!/^sha256:[a-f0-9]{64}$/i.test(String(json.taskHash ?? json.task_hash ?? '')) || !json.sourceRef && !json.source_ref) {
      rejectedReceipts.push({ receipt_path: rel, reason: 'TASK_HASH_OR_SOURCE_REF_MISSING' });
      continue;
    }
    const sourceRef = String(json.sourceRef ?? json.source_ref);
    const taskHash = String(json.taskHash ?? json.task_hash).toLowerCase();
    const { change_id, declared_id } = deriveChangeAndDeclaredId(sourceRef, rel);
    const cmdText = Array.isArray(json.commands)
      ? json.commands.map((c) => `${c.name}:${c.exitCode}`).join(';')
      : String(json.validationCommand ?? json.validation_command ?? 'verified-receipt');

    matrix.push({
      receipt_path: rel,
      qualification: 'PROVEN',
      change_id,
      declared_id,
      rowProposal: {
        task_hash: taskHash,
        receipt_sha256: receiptDigest,
        result: 'PASS',
        validated_at: String(json.validatedAt ?? json.validated_at ?? new Date().toISOString()),
        validator: String(json.validator ?? 'atlas-inline-receipt-bridge-v1'),
        validation_command: cmdText,
        source_ref: sourceRef,
        receipt_path: rel,
        change_id,
        declared_id,
        canonical_authority: false,
      },
    });
  }

  for (const rawPath of inlineJsonlPaths) {
    const abs = path.resolve(root, rawPath);
    const rel = path.relative(root, abs).replaceAll('\\', '/');
    const lines = readFileSync(abs, 'utf8').split(/\r?\n/).filter(Boolean);
    const latestByClaim = new Map();
    for (const line of lines) {
      const rec = JSON.parse(line);
      assertNoForbiddenRuntimeState(rec, rel);
      latestByClaim.set(`${rec.taskId}::${rec.claimId}`, rec);
    }
    for (const rec of latestByClaim.values()) {
      const evalRes = evaluate(root, rec);
      inlineEvidenceOnly.push({
        sourceJsonl: rel,
        taskId: rec.taskId,
        claimId: rec.claimId,
        eventId: rec.eventId ?? null,
        marker: evalRes.marker,
        citationStatus: evalRes.status,
        qualification: 'EVIDENCE_ONLY_NOT_PROVEN',
        missingNeeds: evalRes.missing,
        staleRefs: evalRes.stale,
        verifiedRefCount: evalRes.verified.length,
        canonicalAuthority: false,
        admittedToRowProposal: false,
      });
    }
  }

  if (tournamentPath) {
    const abs = path.resolve(root, tournamentPath);
    const rel = path.relative(root, abs).replaceAll('\\', '/');
    const { bytes, json } = readJsonFile(abs);
    assertNoForbiddenRuntimeState(json, rel);
    const reportSha = sha256(bytes);
    const runId = String(json.runId ?? json.candidates?.[0]?.runId ?? `tournament-${reportSha.slice(7, 19)}`);
    const targetObj = json.target && typeof json.target === 'object' ? json.target : null;
    const targetPath = String(targetObj?.file ?? json.targetPath ?? json.file ?? (typeof json.target === 'string' ? json.target : 'unknown'));
    const baselineHashBefore = targetObj?.originalFileSha256Before ?? json.originalHashBefore ?? json.baseFileDigest ?? null;
    const originalFileUnchanged = targetObj?.originalUntouched ?? json.originalUnchanged ?? json.originalHashUnchanged ?? null;
    const modelId = String(json.ornith?.model ?? json.modelId ?? (typeof json.model === 'string' ? json.model : 'ornith-local'));
    const candidates = Array.isArray(json.candidates) ? json.candidates : [];
    const ranked = Array.isArray(json.ranking ?? json.ranked) ? (json.ranking ?? json.ranked) : [];
    const outcomeReceipts = Array.isArray(json.outcomeReceipts) ? json.outcomeReceipts : [];
    const failedOutcomeIds = new Set(
      outcomeReceipts
        .filter((o) => o && (o.outcome === 'CHECK_FAILED' || o.outcome === 'BLOCKED' || o.outcome === 'ERROR'))
        .map((o) => String(o.candidateId ?? '')),
    );
    const topEligible = ranked.find((r) => {
      if (!r?.candidateId) return false;
      if (r.reviewStatus === 'blocked') return false;
      if (failedOutcomeIds.has(String(r.candidateId))) return false;
      return true;
    }) ?? null;
    const winnerId = json.winnerCandidateId ?? topEligible?.candidateId ?? null;
    const status = winnerId ? 'COMPLETED_PROPOSAL_ONLY' : 'COMPLETED_NO_WINNER';

    executionRunProposals.push({
      run_id: runId,
      task_id: String(json.taskId ?? `patch-tournament:${targetPath}`),
      agent: modelId,
      status,
      input: {
        sourceReport: rel,
        sourceReportSha256: reportSha,
        targetPath,
        baselineHashBefore,
        canonicalAuthority: false,
      },
      output: {
        candidateCount: candidates.length,
        winnerCandidateId: winnerId,
        topRankReviewStatus: ranked[0]?.reviewStatus ?? null,
        originalFileUnchanged,
        rehearsedDb: json.dbRehearsal ?? json.rehearseDb ?? null,
        canonicalAuthority: false,
      },
    });

    const traceId = options.traceId ?? randomUUID();
    proposedToolCallProposals.push({
      trace_id: traceId,
      decision_id: `bridge:${runId}:patch-tournament`,
      query: `Repair TypeScript compile error in ${targetPath}`,
      previous_state: 'ERROR_DETECTED',
      selected_tool_name: 'run-patch-tournament-real-error-v1',
      selected_tool_namespace: 'atlas.repair',
      candidate_tools: ['run-patch-tournament-real-error-v1', 'evidence-receipt-v1', 'insert-task-validation-receipts-v1'],
      confidence_score: winnerId ? 0.5 : 0.0,
    });
  }

  return {
    schema: 'atlas.inline-receipt-batch-bridge.v1',
    generatedAt: new Date().toISOString(),
    mode: 'DRY_RUN_PROPOSAL_ONLY',
    writesPerformed: false,
    canonicalAuthority: false,
    summary: {
      provenRowProposals: matrix.length,
      rejectedReceipts: rejectedReceipts.length,
      inlineEvidenceOnlyCount: inlineEvidenceOnly.length,
      executionRunProposals: executionRunProposals.length,
      proposedToolCallProposals: proposedToolCallProposals.length,
    },
    matrix,
    rejectedReceipts,
    inlineEvidenceOnly,
    executionRunProposals,
    proposedToolCallProposals,
  };
}

function parseCli(argv) {
  const out = { taskValidationReceipts: [], inlineJsonlPaths: [], tournamentReportPath: null, outPath: null };
  for (const arg of argv) {
    if (arg.startsWith('--task-validation-receipt=')) out.taskValidationReceipts.push(arg.slice('--task-validation-receipt='.length));
    else if (arg.startsWith('--inline-jsonl=')) out.inlineJsonlPaths.push(arg.slice('--inline-jsonl='.length));
    else if (arg.startsWith('--tournament-report=')) out.tournamentReportPath = arg.slice('--tournament-report='.length);
    else if (arg.startsWith('--out=')) out.outPath = arg.slice('--out='.length);
    else if (arg === '--apply') throw new Error('REFUSED: bridge-inline-receipts-to-batch-v1.mjs is dry-run only; use insert-task-validation-receipts-v1.mjs separately after review.');
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseCli(process.argv.slice(2));
  const packet = buildBatchBridgePacket(opts);
  const text = `${JSON.stringify(packet, null, 2)}\n`;
  if (opts.outPath) {
    const absOut = path.resolve(DEFAULT_ROOT, opts.outPath);
    mkdirSync(path.dirname(absOut), { recursive: true });
    writeFileSync(absOut, text, 'utf8');
    console.log(JSON.stringify({ ...packet.summary, outPath: path.relative(DEFAULT_ROOT, absOut).replaceAll('\\', '/'), writesPerformed: false }, null, 2));
  } else {
    process.stdout.write(text);
  }
}
