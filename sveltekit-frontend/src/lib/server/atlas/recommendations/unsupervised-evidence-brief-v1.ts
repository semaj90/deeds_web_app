/**
 * Downstream, task-scoped EXTRACTIVE evidence brief for already-fused SearchRuntime results.
 * Does not retrieve, fuse, learn, classify, authorize, seal, or apply repairs.
 * In particular: research ordinal rows and unverified source bytes are not admitted.
 */
import { createHash } from 'node:crypto';

const SHA = /^sha256:[a-f0-9]{64}$/;
const MAX_CANDIDATES = 64;
const MAX_TEXT_BYTES = 256 * 1024;
const MAX_SPAN_BYTES = 16 * 1024;
const MAX_QUOTES = 8;
const encoder = new TextEncoder();

export interface VerifiedSpanCandidateInputV1 {
  packetKey: string;
  candidateOrdinal: number;
  sourceRef: string;
  sourceRevision: string;
  workspaceRevision: string;
  sourceSpanStartByte: number;
  sourceSpanEndByte: number;
  sourceSpanSha256: string;
  /** Source-verified byte window; caller must establish original-file readback independently. */
  verifiedSpanText: string;
  /** SearchRuntime fused ranking position, not a new fusion vote. */
  fusedRank: number;
  /** Optional diagnostics, not used to promote source authority. */
  laneDiagnostics?: {
    bm25?: number;
    bm42?: number;
    mrl512?: number;
    mrl256?: number;
    mrl128?: number;
    dense768?: number;
    graph?: number;
  };
}

export interface TaskEvidenceBriefInputV1 {
  taskId: string;
  query: string;
  workspaceRevision: string;
  representationRevision: string;
  ordinalMapChecksum: string;
  retrievalReceiptSha256: string;
  candidates: readonly VerifiedSpanCandidateInputV1[];
  maxExcerpts?: number;
  maxExcerptBytes?: number;
}

function sha256(bytes: Uint8Array | string): string {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}
function validateRevision(value: string, field: string): void {
  if (!SHA.test(value)) throw new Error(`INVALID_${field}`);
}
function tokens(text: string): string[] {
  const matches: string[] = text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [];
  return matches.filter((t) => t.length >= 2 && t.length <= 80).slice(0, 256);
}
function sentences(text: string): Array<{ text: string; start: number }> {
  const output: Array<{ text: string; start: number }> = [];
  const rx = /[^.!?\n]+(?:[.!?]+|(?=\n|$))/gu;
  for (const match of text.matchAll(rx)) {
    const raw = match[0], trimmed = raw.trim();
    if (!trimmed) continue;
    const start = (match.index ?? 0) + raw.indexOf(trimmed);
    output.push({ text: trimmed, start });
    if (output.length >= 128) break;
  }
  // Identifiers and code may lack sentence punctuation.
  if (!output.length && text.trim()) output.push({ text: text.trim(), start: text.indexOf(text.trim()) });
  return output;
}
function overlap(queryTerms: Set<string>, excerpt: string): number {
  const unique = new Set(tokens(excerpt));
  let matches = 0;
  for (const term of unique) if (queryTerms.has(term)) matches++;
  return queryTerms.size ? matches / queryTerms.size : 0;
}
function byteOffset(text: string, charPos: number): number {
  return encoder.encode(text.slice(0, charPos)).byteLength;
}

/**
 * A proposal-only summary of a prequalified candidate set. This function checks supplied
 * bytes/digests but cannot prove that a caller actually fetched them under a current task grant.
 */
export function buildTaskEvidenceBriefV1(input: TaskEvidenceBriefInputV1) {
  if (!input.taskId || input.taskId.length > 512 || !input.query.trim() || input.query.length > 4096)
    throw new Error('TASK_OR_QUERY_INVALID');
  validateRevision(input.workspaceRevision, 'WORKSPACE_REVISION');
  validateRevision(input.retrievalReceiptSha256, 'RETRIEVAL_RECEIPT');
  if (!/^[a-f0-9]{64}$/.test(input.ordinalMapChecksum)) throw new Error('ORDINAL_MAP_CHECKSUM_INVALID');
  if (!input.representationRevision.trim() || input.representationRevision.length > 256)
    throw new Error('REPRESENTATION_REVISION_INVALID');
  if (!input.candidates.length || input.candidates.length > MAX_CANDIDATES)
    throw new Error('CANDIDATE_COUNT_OUT_OF_BOUNDS');
  const maxExcerpts = input.maxExcerpts ?? 5;
  const maxExcerptBytes = input.maxExcerptBytes ?? 400;
  if (!Number.isSafeInteger(maxExcerpts) || maxExcerpts < 1 || maxExcerpts > MAX_QUOTES ||
      !Number.isSafeInteger(maxExcerptBytes) || maxExcerptBytes < 32 || maxExcerptBytes > 1024)
    throw new Error('EXCERPT_BUDGET_OUT_OF_BOUNDS');
  const seenPacket = new Set<string>(), seenOrdinal = new Set<number>();
  let totalBytes = 0;
  const queryTerms = new Set(tokens(input.query));
  const examined: Array<{ packetKey: string; candidateOrdinal: number; sourceRef: string;
    sourceRevision: string; workspaceRevision: string; fusedRank: number;
    snippet: { text: string; startByte: number; endByte: number; sha256: string };
    lexicalCoverage: number; laneDiagnostics: VerifiedSpanCandidateInputV1['laneDiagnostics'] }> = [];

  for (const c of input.candidates) {
    if (!c.packetKey || !c.sourceRef || !Number.isSafeInteger(c.candidateOrdinal) || c.candidateOrdinal < 0 ||
        !Number.isSafeInteger(c.fusedRank) || c.fusedRank < 1)
      throw new Error('CANDIDATE_IDENTITY_INVALID');
    if (seenPacket.has(c.packetKey) || seenOrdinal.has(c.candidateOrdinal)) throw new Error('DUPLICATE_CANDIDATE');
    seenPacket.add(c.packetKey); seenOrdinal.add(c.candidateOrdinal);
    validateRevision(c.sourceRevision, 'SOURCE_REVISION');
    if (c.workspaceRevision !== input.workspaceRevision) throw new Error('WORKSPACE_REVISION_MISMATCH');
    validateRevision(c.sourceSpanSha256, 'SOURCE_SPAN_SHA256');
    const spanBytes = encoder.encode(c.verifiedSpanText);
    if (spanBytes.byteLength > MAX_SPAN_BYTES ||
        !Number.isSafeInteger(c.sourceSpanStartByte) || c.sourceSpanStartByte < 0 ||
        !Number.isSafeInteger(c.sourceSpanEndByte) || c.sourceSpanEndByte - c.sourceSpanStartByte !== spanBytes.byteLength)
      throw new Error('SOURCE_SPAN_RANGE_INVALID');
    if (sha256(spanBytes) !== c.sourceSpanSha256) throw new Error('SOURCE_SPAN_HASH_MISMATCH');
    totalBytes += spanBytes.byteLength;
    if (totalBytes > MAX_TEXT_BYTES) throw new Error('SOURCE_BYTES_BUDGET_EXCEEDED');
    for (const value of Object.values(c.laneDiagnostics ?? {}))
      if (!Number.isFinite(value) || value! < 0) throw new Error('LANE_DIAGNOSTIC_INVALID');
    const ranked = sentences(c.verifiedSpanText)
      .filter(s => encoder.encode(s.text).byteLength <= maxExcerptBytes)
      .map(s => ({ ...s, lexicalCoverage: overlap(queryTerms, s.text) }))
      .sort((a, b) => b.lexicalCoverage - a.lexicalCoverage || a.start - b.start);
    if (!ranked.length) continue;
    const best = ranked[0];
    const startByte = c.sourceSpanStartByte + byteOffset(c.verifiedSpanText, best.start);
    const endByte = startByte + encoder.encode(best.text).byteLength;
    examined.push({
      packetKey: c.packetKey, candidateOrdinal: c.candidateOrdinal,
      sourceRef: c.sourceRef, sourceRevision: c.sourceRevision,
      workspaceRevision: c.workspaceRevision, fusedRank: c.fusedRank,
      snippet: { text: best.text, startByte, endByte, sha256: sha256(best.text) },
      lexicalCoverage: Number(best.lexicalCoverage.toFixed(6)), laneDiagnostics: c.laneDiagnostics,
    });
  }
  // SearchRuntime fusion order owns relevance. Here we only choose diverse excerpts
  // after retrieval, and keep the original fusedRank visible for auditing.
  if (!examined.length) throw new Error('NO_BOUNDED_EXTRACTIVE_EVIDENCE');
  examined.sort((a, b) => a.fusedRank - b.fusedRank || a.candidateOrdinal - b.candidateOrdinal);
  const selected: typeof examined = [];
  const remaining = [...examined];
  while (remaining.length && selected.length < maxExcerpts) {
    let winner = 0, winnerScore = -Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const v = remaining[i];
      const currentTerms = new Set(tokens(v.snippet.text));
      let duplicate = 0;
      for (const prior of selected) {
        const other = new Set(tokens(prior.snippet.text));
        let common = 0; for (const word of currentTerms) if (other.has(word)) common++;
        duplicate = Math.max(duplicate, common / Math.max(1, new Set([...currentTerms, ...other]).size));
      }
      const score = 0.7 * (1 / v.fusedRank) + 0.3 * v.lexicalCoverage - 0.35 * duplicate;
      if (score > winnerScore + 1e-12 || (Math.abs(score - winnerScore) < 1e-12 && v.candidateOrdinal < remaining[winner].candidateOrdinal)) {
        winner = i; winnerScore = score;
      }
    }
    selected.push(remaining.splice(winner, 1)[0]);
  }
  const payload = {
    schema: 'atlas.unsupervised-task-evidence-brief.v1' as const,
    taskId: input.taskId,
    workspaceRevision: input.workspaceRevision,
    representationRevision: input.representationRevision,
    ordinalMapChecksum: input.ordinalMapChecksum,
    retrievalReceiptSha256: input.retrievalReceiptSha256,
    selectionMethod: 'downstream-extractive-diversity-v1' as const,
    sourceAuthority: 'CALLER_MUST_SEAL_WITH_ACE' as const,
    trainingEligible: false as const,
    mode: 'PROPOSAL_ONLY' as const,
    canonicalAuthority: false as const,
    writesPerformed: false as const,
    hiddenReasoningStored: false as const,
    excerpts: selected,
    nextActions: selected.slice(0, 3).map(row => ({
      action: 'INSPECT_SOURCE_AND_TARGETED_TEST' as const,
      packetKey: row.packetKey, sourceRef: row.sourceRef, sourceRevision: row.sourceRevision,
    })),
  };
  return { ...payload, contentSha256: sha256(JSON.stringify(payload)) };
}

/**
 * Narrow integration adapter for the existing qualified Top-K evidence owner.
 * This *never* substitutes for `validatePacketAssemblyPlanV1({sealing:true,...})`:
 * even admitted Top-K evidence still needs the ACE runtime's actual sealed bytes.
 */
export function buildTaskEvidenceBriefFromQualifiedTopKV1(input: {
  taskId: string;
  query: string;
  representationRevision: string;
  retrievalReceiptSha256: string;
  ordinalMap: import('../features/canonical-candidate-v1.js').CandidateOrdinalMapV1;
  executionResult: import('../execution/search-runtime-topk-caller-v1.js').SearchRuntimeTopKExecutionResultV1;
  maxExcerpts?: number;
}) {
  if (input.executionResult.status !== 'QUALIFIED_ADMITTED' ||
      input.executionResult.verification.status !== 'VERIFIED_PASS' ||
      input.executionResult.contextManifestAdmission.status !== 'ADMITTED') {
    throw new Error('TOPK_EVIDENCE_OR_CONTEXT_NOT_ADMITTED');
  }
  const candidates: VerifiedSpanCandidateInputV1[] = input.executionResult.evidence.qualified.map(e => {
    const canonical = input.ordinalMap.candidates[e.ordinal];
    if (!canonical || canonical.candidateOrdinal !== e.ordinal || canonical.packetKey === null ||
        canonical.degradedIdentity || canonical.sourceRef !== e.sourceRef ||
        canonical.sourceRevision !== e.sourceRevision ||
        canonical.workspaceRevision !== input.ordinalMap.workspaceRevision) {
      throw new Error('TOPK_CANDIDATE_CANONICAL_IDENTITY_MISMATCH');
    }
    return {
      packetKey: canonical.packetKey,
      candidateOrdinal: e.ordinal,
      sourceRef: e.sourceRef,
      sourceRevision: e.sourceRevision,
      workspaceRevision: canonical.workspaceRevision,
      sourceSpanStartByte: e.byteStart,
      sourceSpanEndByte: e.byteEnd,
      sourceSpanSha256: sha256(e.text),
      verifiedSpanText: e.text,
      fusedRank: e.rank,
    };
  });
  return buildTaskEvidenceBriefV1({
    taskId: input.taskId, query: input.query,
    workspaceRevision: input.ordinalMap.workspaceRevision,
    representationRevision: input.representationRevision,
    ordinalMapChecksum: input.ordinalMap.ordinalMapChecksum,
    retrievalReceiptSha256: input.retrievalReceiptSha256,
    candidates, maxExcerpts: input.maxExcerpts,
  });
}