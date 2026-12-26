#!/usr/bin/env node
/**
 * ACEPKT-10 — Bounded per-symbol summary helper (derived-only, never identity).
 *
 * Reuses `emitAcePkt09CstAstTuplesV1` (`scripts/atlas/emit-acepkt09-cst-ast-tuples-v1.mts`)
 * so there is no second parser owner. Each parsed symbol summary is strictly bounded
 * (`<= 280` chars) and stamped with `source_revision`, `model`, `prompt_revision`,
 * `input_digest`, and `utf8_byte_span`.
 *
 * Zero database writes (`canonicalAuthority: false`, `derivedOnly: true`, `isIdentity: false`).
 *
 * Usage:
 *   cd sveltekit-frontend && npx tsx ../scripts/atlas/summarize-acepkt10-symbols-v1.mts \
 *     --file scripts/atlas/lib/kanban-params-v1.mjs [--skip-sidecar] [--out ../.tmp/review/acepkt10-symbol-summaries-v1.json]
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  emitAcePkt09CstAstTuplesV1,
  type AcePkt09TupleProposalV1,
} from './emit-acepkt09-cst-ast-tuples-v1.mts';
import { findRepoRoot } from '../../sveltekit-frontend/src/lib/server/atlas/indexing/symbol-ace-align-v1';

export const ACEPKT10_PROMPT_REVISION_V1 = 'atlas.acepkt10-symbol-summary-prompt.v1' as const;
export const ACEPKT10_MAX_SUMMARY_CHARS = 280;

const SECRET_PATTERNS = [
  /(?<=\bBearer\s+)[A-Za-z0-9._~+/-]{16,}=*/g,
  /(?<=:\/\/[^\s/:@'"]+:)[^\s@'"]+(?=@)/g,
  /\b(sk|ghp|gho|github_pat|xox[abpr])[-_][A-Za-z0-9_-]{20,}/g,
];

export interface AcePkt10SymbolSummaryV1 {
  summaryId: string;
  admission: 'PROPOSAL_ONLY';
  derivedOnly: true;
  isIdentity: false;
  canonicalAuthority: false;
  source_ref: string;
  source_revision: string;
  symbol_name: string;
  cst_kind: string | null;
  ast_kind: string | null;
  grammar_version: string;
  utf8_byte_span: AcePkt09TupleProposalV1['utf8_byte_span'];
  model: string;
  modelKind: 'live_llm' | 'injected_llm' | 'extractive_fallback';
  prompt_revision: typeof ACEPKT10_PROMPT_REVISION_V1;
  input_digest: string;
  summary_digest: string;
  summary: string;
}

export interface AcePkt10ReceiptV1 {
  schema: 'atlas.acepkt10-symbol-summaries.v1';
  taskId: 'ACEPKT-10';
  admission: 'PROPOSAL_ONLY';
  derivedOnly: true;
  isIdentity: false;
  canonicalAuthority: false;
  writesPerformed: false;
  source_ref: string;
  source_revision: string;
  grammar_version: string;
  prompt_revision: typeof ACEPKT10_PROMPT_REVISION_V1;
  model: string;
  modelKind: 'live_llm' | 'injected_llm' | 'extractive_fallback';
  symbolCount: number;
  summaries: AcePkt10SymbolSummaryV1[];
  outputSha256: string;
}

function sha256Hex(text: string): string {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

export function redactAndBoundSummaryV1(raw: string, maxChars = ACEPKT10_MAX_SUMMARY_CHARS): string {
  let clean = raw.replace(/\s+/g, ' ').trim();
  for (const re of SECRET_PATTERNS) {
    clean = clean.replace(re, '[REDACTED]');
  }
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

function buildExtractiveSymbolSummaryV1(
  tuple: AcePkt09TupleProposalV1,
  spanText: string,
): string {
  const firstLine = spanText.split(/\r?\n/).find((l) => l.trim().length > 0)?.trim() ?? tuple.symbol_name;
  const kind = tuple.ast_kind ?? tuple.cst_kind ?? 'symbol';
  return redactAndBoundSummaryV1(
    `${kind} ${tuple.symbol_name} in ${tuple.source_ref}: ${firstLine}`,
  );
}

export type SymbolSummarizerFn = (input: {
  symbolName: string;
  sourceRef: string;
  sourceRevision: string;
  spanText: string;
  promptRevision: string;
}) => Promise<{ model: string; summary: string }>;

export async function summarizeAcePkt10SymbolsV1(
  input: {
    file: string;
    maxSymbols?: number;
    skipSidecar?: boolean;
    sidecarUrl?: string | null;
  },
  deps?: {
    root?: string;
    summarizer?: SymbolSummarizerFn;
    fetchImpl?: typeof fetch;
  },
): Promise<AcePkt10ReceiptV1> {
  const root = deps?.root ?? findRepoRoot(path.dirname(fileURLToPath(import.meta.url)));
  const acepkt09 = await emitAcePkt09CstAstTuplesV1(
    {
      file: input.file,
      maxSymbols: input.maxSymbols ?? 50,
      skipSidecar: input.skipSidecar ?? true,
      sidecarUrl: input.sidecarUrl,
    },
    { root, fetchImpl: deps?.fetchImpl },
  );

  const rawBytes = fs.readFileSync(path.resolve(root, acepkt09.source_ref));
  const symbolTuples = acepkt09.tuples.filter((t) => t.relation === 'DECLARES_SYMBOL');

  const summaries: AcePkt10SymbolSummaryV1[] = [];
  let modelUsed = 'deterministic-extractive-v1';
  let modelKind: AcePkt10ReceiptV1['modelKind'] = 'extractive_fallback';

  for (const tuple of symbolTuples) {
    const sliceText = rawBytes
      .subarray(tuple.utf8_byte_span.startByte, tuple.utf8_byte_span.endByte)
      .toString('utf8');
    const redactedInput = redactAndBoundSummaryV1(sliceText, 2000);
    const inputDigest = sha256Hex(redactedInput);

    let summaryText: string;
    let itemModel = 'deterministic-extractive-v1';
    let itemModelKind: AcePkt10SymbolSummaryV1['modelKind'] = 'extractive_fallback';

    if (deps?.summarizer) {
      const llmOut = await deps.summarizer({
        symbolName: tuple.symbol_name,
        sourceRef: tuple.source_ref,
        sourceRevision: tuple.source_revision,
        spanText: redactedInput,
        promptRevision: ACEPKT10_PROMPT_REVISION_V1,
      });
      summaryText = redactAndBoundSummaryV1(llmOut.summary);
      itemModel = llmOut.model;
      itemModelKind = 'injected_llm';
      modelUsed = itemModel;
      modelKind = itemModelKind;
    } else {
      summaryText = buildExtractiveSymbolSummaryV1(tuple, redactedInput);
    }

    const summaryDigest = sha256Hex(summaryText);
    const summaryId = sha256Hex(
      `${tuple.source_ref}|${tuple.source_revision}|${tuple.symbol_name}|${itemModel}|${ACEPKT10_PROMPT_REVISION_V1}`,
    );

    summaries.push({
      summaryId,
      admission: 'PROPOSAL_ONLY',
      derivedOnly: true,
      isIdentity: false,
      canonicalAuthority: false,
      source_ref: tuple.source_ref,
      source_revision: tuple.source_revision,
      symbol_name: tuple.symbol_name,
      cst_kind: tuple.cst_kind,
      ast_kind: tuple.ast_kind,
      grammar_version: tuple.grammar_version,
      utf8_byte_span: tuple.utf8_byte_span,
      model: itemModel,
      modelKind: itemModelKind,
      prompt_revision: ACEPKT10_PROMPT_REVISION_V1,
      input_digest: inputDigest,
      summary_digest: summaryDigest,
      summary: summaryText,
    });
  }

  const base = {
    schema: 'atlas.acepkt10-symbol-summaries.v1' as const,
    taskId: 'ACEPKT-10' as const,
    admission: 'PROPOSAL_ONLY' as const,
    derivedOnly: true as const,
    isIdentity: false as const,
    canonicalAuthority: false as const,
    writesPerformed: false as const,
    source_ref: acepkt09.source_ref,
    source_revision: acepkt09.source_revision,
    grammar_version: acepkt09.grammar_version,
    prompt_revision: ACEPKT10_PROMPT_REVISION_V1,
    model: modelUsed,
    modelKind,
    symbolCount: summaries.length,
    summaries,
  };
  return {
    ...base,
    outputSha256: sha256Hex(JSON.stringify(base)),
  };
}

async function main() {
  const args = process.argv.slice(2);
  const fileIdx = args.indexOf('--file');
  const file = fileIdx >= 0 ? args[fileIdx + 1] : '';
  if (!file) {
    console.error('Usage: summarize-acepkt10-symbols-v1.mts --file <repo-relative-path> [--out <path>]');
    process.exit(2);
  }
  const outIdx = args.indexOf('--out');
  const outPath = outIdx >= 0 ? args[outIdx + 1] : null;
  const receipt = await summarizeAcePkt10SymbolsV1({ file, skipSidecar: true });
  if (outPath) {
    const absOut = path.resolve(process.cwd(), outPath);
    fs.mkdirSync(path.dirname(absOut), { recursive: true });
    fs.writeFileSync(absOut, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
  }
  console.log(
    JSON.stringify(
      {
        schema: receipt.schema,
        taskId: receipt.taskId,
        source_ref: receipt.source_ref,
        source_revision: receipt.source_revision,
        prompt_revision: receipt.prompt_revision,
        model: receipt.model,
        modelKind: receipt.modelKind,
        symbolCount: receipt.symbolCount,
        derivedOnly: receipt.derivedOnly,
        isIdentity: receipt.isIdentity,
        outputSha256: receipt.outputSha256,
        writesPerformed: receipt.writesPerformed,
      },
      null,
      2,
    ),
  );
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isEntrypoint) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
