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

export interface CompressionAwareContextCandidateV1 {
  readonly id: string;
  readonly text: string;
  /** Semantic + lexical relevance R_i from SearchRuntime. */
  readonly relevanceScore: number;
  /** Graph neighborhood relevance G_i. */
  readonly graphScore: number;
  /** Evidence verification quality E_i. */
  readonly evidenceQuality: number;
  /** Mandatory evidence is never dropped regardless of token cost T_i. */
  readonly mandatory?: boolean;
}

export interface CompressionAwareContextSelectionV1<T extends CompressionAwareContextCandidateV1> {
  schema: 'atlas.compression-aware-context-selection.v1';
  selected: Array<{
    item: T;
    originalRank: number;
    tokenCost: number;
    utility: number;
    mandatory: boolean;
  }>;
  droppedIds: string[];
  totalTokensUsed: number;
  tokenBudget: number;
  canonicalAuthority: false;
  writesPerformed: false;
}

/**
 * Downstream compression-aware context selector:
 *   U_i = (R_i + lambda * G_i + mu * E_i) / (1 + T_i)
 * Uses an explicit tokenizer callback (`countTokens`) rather than 4-chars/token heuristics.
 * Mandatory evidence is always retained first; selected items are restored to upstream SearchRuntime order.
 */
export function selectCompressionAwareContextItemsV1<T extends CompressionAwareContextCandidateV1>(input: {
  items: readonly T[];
  tokenBudget: number;
  countTokens: (text: string) => number;
  lambdaGraph?: number;
  muEvidence?: number;
}): CompressionAwareContextSelectionV1<T> {
  if (!Number.isSafeInteger(input.tokenBudget) || input.tokenBudget < 0 ||
      new Set(input.items.map(item => item.id)).size !== input.items.length) throw new Error('CONTEXT_SELECTION_INPUT_INVALID');
  const lambda = input.lambdaGraph ?? 0.35;
  const mu = input.muEvidence ?? 0.25;
  const budget = Math.max(0, Math.floor(input.tokenBudget));

  const scored = input.items.map((item, originalRank) => {
    const tokenCost = input.countTokens(item.text);
    if (!Number.isSafeInteger(tokenCost) || tokenCost < 0 ||
        ![item.relevanceScore, item.graphScore, item.evidenceQuality, lambda, mu].every(Number.isFinite))
      throw new Error('CONTEXT_SELECTION_MEASUREMENT_INVALID');
    const utility = (item.relevanceScore + lambda * item.graphScore + mu * item.evidenceQuality) / (1 + tokenCost);
    return {
      item,
      originalRank,
      tokenCost,
      utility: Number(utility.toFixed(6)),
      mandatory: Boolean(item.mandatory),
    };
  });

  const picked: typeof scored = [];
  const droppedIds: string[] = [];
  let totalTokensUsed = 0;

  for (const entry of scored) {
    if (entry.mandatory) {
      picked.push(entry);
      totalTokensUsed += entry.tokenCost;
    }
  }
  if (totalTokensUsed > budget) throw new Error('CONTEXT_MANDATORY_EVIDENCE_EXCEEDS_BUDGET');

  const optional = scored
    .filter((entry) => !entry.mandatory)
    .sort((a, b) => b.utility - a.utility || a.originalRank - b.originalRank);

  for (const entry of optional) {
    if (totalTokensUsed + entry.tokenCost <= budget) {
      picked.push(entry);
      totalTokensUsed += entry.tokenCost;
    } else {
      droppedIds.push(entry.item.id);
    }
  }

  // Restore upstream SearchRuntime retrieval ordering.
  picked.sort((a, b) => a.originalRank - b.originalRank);

  return {
    schema: 'atlas.compression-aware-context-selection.v1',
    selected: picked,
    droppedIds,
    totalTokensUsed,
    tokenBudget: budget,
    canonicalAuthority: false,
    writesPerformed: false,
  };
}

export interface ModelTokenizerDispatchResultV1<T extends CompressionAwareContextCandidateV1> {
  schema: 'atlas.g8-tokenizer-dispatch-check.v1';
  modelId: string;
  contextWindow: number;
  generationReserve: number;
  effectivePromptBudget: number;
  wholePromptTokens: number;
  selection: CompressionAwareContextSelectionV1<T>;
  canonicalAuthority: false;
  writesPerformed: false;
}

/**
 * G8 Model-Tokenizer Adapter for llama-server `:8090/tokenize`:
 *  - Keys token cache by exact `modelId + sha256(text)`
 *  - Enforces explicit timeout & malformed response rejection
 *  - Precomputes exact token counts asynchronously before calling synchronous
 *    `selectCompressionAwareContextItemsV1` (never passes an unresolved Promise)
 *  - Performs final whole-prompt token validation against `contextWindow - generationReserve`
 *  - Fails closed if `:8090/tokenize` is unavailable or whole prompt overflows.
 */
export async function countLlama8090TokensV1(input: {
  text: string;
  modelId: string;
  endpoint?: string;
  timeoutMs?: number;
  cache?: Map<string, number>;
  fetchImpl?: typeof fetch;
}): Promise<number> {
  if (!input.modelId.trim()) throw new Error('TOKENIZER_MODEL_ID_REQUIRED');
  const cacheKey = `${input.modelId}:${createHash('sha256').update(input.text, 'utf8').digest('hex')}`;
  const cached = input.cache?.get(cacheKey);
  if (cached !== undefined) return cached;

  const endpoint = (input.endpoint ?? 'http://127.0.0.1:8090').replace(/\/+$/, '');
  const fetchFn = input.fetchImpl ?? fetch;
  const timeoutMs = input.timeoutMs ?? 2000;
  const deadline = Date.now() + timeoutMs;
  try {
    let res: Response | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error('TOKENIZER_TIMEOUT');
      try {
        res = await fetchFn(`${endpoint}/tokenize`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ content: input.text }),
          signal: AbortSignal.timeout(remaining),
        });
        break;
      } catch (error) {
        if (attempt || !(error instanceof TypeError)) throw error;
        await new Promise(resolve => setTimeout(resolve, Math.min(50, remaining)));
      }
    }
    if (!res) throw new Error('TOKENIZER_UNAVAILABLE');
    if (!res.ok) throw new Error(`TOKENIZER_HTTP_${res.status}`);
    const payload = (await res.json()) as { tokens?: unknown };
    if (!Array.isArray(payload?.tokens) || payload.tokens.some((t) => typeof t !== 'number')) {
      throw new Error('TOKENIZER_MALFORMED_RESPONSE');
    }
    const count = payload.tokens.length;
    input.cache?.set(cacheKey, count);
    return count;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('TOKENIZER_TIMEOUT');
    }
    throw err;
  }
}

export async function selectAndValidatePromptWithTokenizerV1<T extends CompressionAwareContextCandidateV1>(input: {
  items: readonly T[];
  promptPrefix: string;
  modelId: string;
  contextWindow: number;
  generationReserve: number;
  endpoint?: string;
  timeoutMs?: number;
  cache?: Map<string, number>;
  fetchImpl?: typeof fetch;
  lambdaGraph?: number;
  muEvidence?: number;
  /** Render the exact text passed to inference, including separators and wrappers. */
  serializePrompt?: (prefix: string, items: readonly T[]) => string;
}): Promise<ModelTokenizerDispatchResultV1<T>> {
  if (!Number.isSafeInteger(input.contextWindow) || !Number.isSafeInteger(input.generationReserve) || input.generationReserve < 0)
    throw new Error('TOKENIZER_BUDGET_INVALID');
  const effectivePromptBudget = input.contextWindow - input.generationReserve;
  if (effectivePromptBudget <= 0) throw new Error('TOKENIZER_GENERATION_RESERVE_EXCEEDS_WINDOW');

  const cache = input.cache ?? new Map<string, number>();
  const prefixTokens = await countLlama8090TokensV1({
    text: input.promptPrefix,
    modelId: input.modelId,
    endpoint: input.endpoint,
    timeoutMs: input.timeoutMs,
    cache,
    fetchImpl: input.fetchImpl,
  });
  const itemBudget = effectivePromptBudget - prefixTokens;
  if (itemBudget <= 0) throw new Error('TOKENIZER_PREFIX_EXCEEDS_BUDGET');

  const counts = new Map<string, number>();
  // Keep requests bounded on the single local tokenizer slot.
  let nextItem = 0;
  await Promise.all(
    Array.from({ length: Math.min(2, input.items.length) }, async () => {
      for (;;) {
        const item = input.items[nextItem++];
        if (!item) return;
        const n = await countLlama8090TokensV1({
          text: item.text,
          modelId: input.modelId,
          endpoint: input.endpoint,
          timeoutMs: input.timeoutMs,
          cache,
          fetchImpl: input.fetchImpl,
        });
        counts.set(item.id, n);
      }
    }),
  );

  const selection = selectCompressionAwareContextItemsV1({
    items: input.items,
    tokenBudget: itemBudget,
    countTokens: (text) => {
      const hit = input.items.find((it) => it.text === text);
      if (!hit || !counts.has(hit.id)) throw new Error('TOKENIZER_PRECOMPUTE_MISSING');
      return counts.get(hit.id)!;
    },
    lambdaGraph: input.lambdaGraph,
    muEvidence: input.muEvidence,
  });

  let wholePromptTokens: number;
  for (;;) {
    const items = selection.selected.map(s => s.item);
    const serializedPrompt = input.serializePrompt?.(input.promptPrefix, items) ??
      [input.promptPrefix, ...items.map(item => item.text)].join('\n');
    wholePromptTokens = await countLlama8090TokensV1({ text: serializedPrompt, modelId: input.modelId,
      endpoint: input.endpoint, timeoutMs: input.timeoutMs, cache, fetchImpl: input.fetchImpl });
    if (wholePromptTokens <= effectivePromptBudget) break;
    // Tokenization across boundaries can exceed the sum of individual token counts.
    const removable = selection.selected.filter(s => !s.mandatory)
      .sort((a, b) => a.utility - b.utility || b.originalRank - a.originalRank)[0];
    if (!removable) throw new Error(`TOKENIZER_WHOLE_PROMPT_OVERFLOW:${wholePromptTokens}>${effectivePromptBudget}`);
    selection.selected = selection.selected.filter(s => s.item.id !== removable.item.id);
    selection.droppedIds.push(removable.item.id);
    selection.totalTokensUsed -= removable.tokenCost;
  }

  return {
    schema: 'atlas.g8-tokenizer-dispatch-check.v1',
    modelId: input.modelId,
    contextWindow: input.contextWindow,
    generationReserve: input.generationReserve,
    effectivePromptBudget,
    wholePromptTokens,
    selection,
    canonicalAuthority: false,
    writesPerformed: false,
  };
}
