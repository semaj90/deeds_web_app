import { createHash } from 'node:crypto';

export type ScoreStatusV1 = 'PRESENT' | 'PRESENT_ZERO' | 'MISSING';

export type BriefRejectionReasonV1 =
  | 'UNAUTHENTICATED_TASK_SCOPE'
  | 'MIXED_TASK_IDENTITY'
  | 'STALE_WORKSPACE_REVISION'
  | 'MISSING_REPRESENTATION'
  | 'STALE_REPRESENTATION_REVISION'
  | 'MISSING_SCORE'
  | 'INVALID_BYTE_RANGE'
  | 'INVALID_UTF8_SPAN'
  | 'SPAN_SHA_MISMATCH'
  | 'OVERLAPPING_SOURCE_SPANS';

export interface AuthenticatedTaskScopeV1 {
  taskId: string;
  actorId: string;
  authenticated: boolean;
  expectedWorkspaceRevision: string;
  expectedRepresentationRevision: string;
}

export interface EvidenceBriefCandidateInputV1 {
  packetKey: string;
  taskId: string;
  symbolId: string;
  sourceRef: string;
  workspaceRevision: string;
  representationRevision: string | null | undefined;
  sourceRevision: string;
  spanStartByte: number;
  spanEndByte: number;
  expectedSpanSha256: string;
  score: number | null | undefined;
  resolvedBytes: Uint8Array;
}

export interface VerifiedExtractiveBriefItemV1 {
  packetKey: string;
  symbolId: string;
  sourceRef: string;
  spanStartByte: number;
  spanEndByte: number;
  spanSha256: string;
  score: number;
  scoreStatus: Exclude<ScoreStatusV1, 'MISSING'>;
  mmrScore: number;
  sentence: string;
  preview: string;
  truncated: boolean;
}

export interface TaskEvidenceBriefResultV1 {
  schema: 'atlas.task-evidence-brief.v1';
  status: 'PROPOSAL_ONLY' | 'REJECTED';
  taskId: string;
  actorId: string;
  items: VerifiedExtractiveBriefItemV1[];
  rejections: Array<{ packetKey: string; reasons: BriefRejectionReasonV1[] }>;
  canonicalAuthority: false;
  writesPerformed: false;
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^\p{L}\p{N}_]+/u)
      .filter((t) => t.length > 1),
  );
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const item of a) if (b.has(item)) inter += 1;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

function pickVerbatimSentence(text: string, queryTokens: Set<string>): string {
  const sentences = text
    .split(/(?<=[.!?])\s+|\r?\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (sentences.length === 0) return text.trim();
  let best = sentences[0]!;
  let bestOverlap = -1;
  for (const sentence of sentences) {
    const tokens = tokenize(sentence);
    let overlap = 0;
    for (const q of queryTokens) if (tokens.has(q)) overlap += 1;
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      best = sentence;
    }
  }
  return best;
}

function truncateCodepoints(text: string, maxChars: number): { preview: string; truncated: boolean } {
  const chars = Array.from(text);
  if (chars.length <= maxChars) return { preview: text, truncated: false };
  return { preview: `${chars.slice(0, maxChars).join('')}…`, truncated: true };
}

export function buildTaskScopedEvidenceBriefV1(input: {
  taskScope: AuthenticatedTaskScopeV1;
  candidates: ReadonlyArray<EvidenceBriefCandidateInputV1>;
  query: string;
  lambda?: number;
  maxItems?: number;
  maxPreviewChars?: number;
}): TaskEvidenceBriefResultV1 {
  const { taskScope } = input;
  if (!taskScope.authenticated || !taskScope.taskId.trim() || !taskScope.actorId.trim()) {
    return {
      schema: 'atlas.task-evidence-brief.v1',
      status: 'REJECTED',
      taskId: taskScope.taskId,
      actorId: taskScope.actorId,
      items: [],
      rejections: [{ packetKey: '*', reasons: ['UNAUTHENTICATED_TASK_SCOPE'] }],
      canonicalAuthority: false,
      writesPerformed: false,
    };
  }

  const lambda = input.lambda ?? 0.7;
  const maxItems = input.maxItems ?? 5;
  const maxPreviewChars = input.maxPreviewChars ?? 120;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const queryTokens = tokenize(input.query);

  const rejections: Array<{ packetKey: string; reasons: BriefRejectionReasonV1[] }> = [];
  const verified: Array<{
    candidate: EvidenceBriefCandidateInputV1;
    text: string;
    spanSha256: string;
    score: number;
    scoreStatus: Exclude<ScoreStatusV1, 'MISSING'>;
    tokens: Set<string>;
  }> = [];

  const spansBySource = new Map<string, Array<{ packetKey: string; start: number; end: number }>>();

  for (const c of input.candidates) {
    const reasons: BriefRejectionReasonV1[] = [];
    if (c.taskId !== taskScope.taskId) reasons.push('MIXED_TASK_IDENTITY');
    if (c.workspaceRevision !== taskScope.expectedWorkspaceRevision) reasons.push('STALE_WORKSPACE_REVISION');
    if (!c.representationRevision || !c.representationRevision.trim()) {
      reasons.push('MISSING_REPRESENTATION');
    } else if (c.representationRevision !== taskScope.expectedRepresentationRevision) {
      reasons.push('STALE_REPRESENTATION_REVISION');
    }
    if (c.score === null || c.score === undefined || !Number.isFinite(c.score)) {
      reasons.push('MISSING_SCORE');
    }

    let decodedText = '';
    let actualSha = '';
    if (
      !Number.isInteger(c.spanStartByte) ||
      !Number.isInteger(c.spanEndByte) ||
      c.spanStartByte < 0 ||
      c.spanEndByte <= c.spanStartByte ||
      c.spanEndByte > c.resolvedBytes.byteLength
    ) {
      reasons.push('INVALID_BYTE_RANGE');
    } else {
      const slice = c.resolvedBytes.subarray(c.spanStartByte, c.spanEndByte);
      try {
        decodedText = decoder.decode(slice);
      } catch {
        reasons.push('INVALID_UTF8_SPAN');
      }
      actualSha = sha256Hex(slice);
      if (actualSha !== c.expectedSpanSha256.replace(/^sha256:/i, '').toLowerCase()) {
        reasons.push('SPAN_SHA_MISMATCH');
      }

      const existing = spansBySource.get(c.sourceRef) ?? [];
      if (existing.some((span) => c.spanStartByte < span.end && span.start < c.spanEndByte)) {
        reasons.push('OVERLAPPING_SOURCE_SPANS');
      }
      existing.push({ packetKey: c.packetKey, start: c.spanStartByte, end: c.spanEndByte });
      spansBySource.set(c.sourceRef, existing);
    }

    if (reasons.length > 0) {
      rejections.push({ packetKey: c.packetKey, reasons });
      continue;
    }

    const score = Number(c.score);
    verified.push({
      candidate: c,
      text: decodedText,
      spanSha256: actualSha,
      score,
      scoreStatus: score === 0 ? 'PRESENT_ZERO' : 'PRESENT',
      tokens: tokenize(decodedText),
    });
  }

  // MMR diversification over verified candidates only (never creates a second fusion owner)
  const remaining = [...verified];
  const selected: VerifiedExtractiveBriefItemV1[] = [];
  const selectedTokens: Set<string>[] = [];

  while (remaining.length > 0 && selected.length < maxItems) {
    let bestIdx = 0;
    let bestMmr = -Infinity;
    for (let i = 0; i < remaining.length; i += 1) {
      const cand = remaining[i]!;
      const maxSim =
        selectedTokens.length === 0
          ? 0
          : Math.max(...selectedTokens.map((t) => jaccard(cand.tokens, t)));
      const mmr = lambda * cand.score - (1 - lambda) * maxSim;
      if (mmr > bestMmr) {
        bestMmr = mmr;
        bestIdx = i;
      }
    }
    const [picked] = remaining.splice(bestIdx, 1);
    if (!picked) break;
    const sentence = pickVerbatimSentence(picked.text, queryTokens);
    const { preview, truncated } = truncateCodepoints(sentence, maxPreviewChars);
    selectedTokens.push(picked.tokens);
    selected.push({
      packetKey: picked.candidate.packetKey,
      symbolId: picked.candidate.symbolId,
      sourceRef: picked.candidate.sourceRef,
      spanStartByte: picked.candidate.spanStartByte,
      spanEndByte: picked.candidate.spanEndByte,
      spanSha256: picked.spanSha256,
      score: picked.score,
      scoreStatus: picked.scoreStatus,
      mmrScore: Number(bestMmr.toFixed(6)),
      sentence,
      preview,
      truncated,
    });
  }

  return {
    schema: 'atlas.task-evidence-brief.v1',
    status: selected.length > 0 ? 'PROPOSAL_ONLY' : 'REJECTED',
    taskId: taskScope.taskId,
    actorId: taskScope.actorId,
    items: selected,
    rejections,
    canonicalAuthority: false,
    writesPerformed: false,
  };
}
