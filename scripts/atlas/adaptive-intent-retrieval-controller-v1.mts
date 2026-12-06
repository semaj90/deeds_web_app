#!/usr/bin/env node
/**
 * Parent Atlas — Adaptive Intent & Retrieval Controller (v1, PROPOSAL_ONLY)
 *
 * Sits above the deterministic evidence foundation (BM25, EG2 HNSW, AST/CST/LSP,
 * .okf/OAKLib, Graph/PPR, Engram history). Decides what evidence to prioritize
 * per prompt without modifying canonical identity, authorization, or model weights.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { taskTerms } from './task-okf-recommendations-v1.mjs';
import { classifyOpenCodeIntent } from '../../sveltekit-frontend/src/lib/server/opencode/intent-router.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const sha256Bytes = (bytes: Uint8Array) => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;

export const RETRIEVAL_LANES_V1 = [
  'lexical_bm25',
  'eg2_semantic',
  'ast_cst_lsp',
  'okf_docs',
  'graph_ppr',
  'engram_history',
] as const;

export type RetrievalLaneV1 = (typeof RETRIEVAL_LANES_V1)[number];

export type AdaptiveIntentClassV1 =
  | 'CODE_IMPLEMENTATION'
  | 'RESEARCH_API_DOCS'
  | 'CONTEXT_RECOVERY'
  | 'GRAPH_NUMERICAL_ANALYSIS'
  | 'VERIFICATION_FIX_ERRORS';

export const INTENT_PRESET_WEIGHTS_V1: Record<AdaptiveIntentClassV1, Record<RetrievalLaneV1, number>> = {
  CODE_IMPLEMENTATION: {
    lexical_bm25: 0.25,
    eg2_semantic: 0.20,
    ast_cst_lsp: 0.30,
    okf_docs: 0.10,
    graph_ppr: 0.10,
    engram_history: 0.05,
  },
  RESEARCH_API_DOCS: {
    lexical_bm25: 0.15,
    eg2_semantic: 0.25,
    ast_cst_lsp: 0.10,
    okf_docs: 0.35,
    graph_ppr: 0.10,
    engram_history: 0.05,
  },
  CONTEXT_RECOVERY: {
    lexical_bm25: 0.15,
    eg2_semantic: 0.20,
    ast_cst_lsp: 0.15,
    okf_docs: 0.10,
    graph_ppr: 0.10,
    engram_history: 0.30,
  },
  GRAPH_NUMERICAL_ANALYSIS: {
    lexical_bm25: 0.15,
    eg2_semantic: 0.20,
    ast_cst_lsp: 0.20,
    okf_docs: 0.10,
    graph_ppr: 0.30,
    engram_history: 0.05,
  },
  VERIFICATION_FIX_ERRORS: {
    lexical_bm25: 0.25,
    eg2_semantic: 0.15,
    ast_cst_lsp: 0.30,
    okf_docs: 0.10,
    graph_ppr: 0.05,
    engram_history: 0.15,
  },
};

export interface PersistentPreferenceV1 {
  readonly id: string;
  readonly instruction: string;
  readonly boostLanes?: Partial<Record<RetrievalLaneV1, number>>;
  readonly nonDecaying: true;
}

export interface EngramEpisodeV1 {
  readonly episodeType: string;
  readonly domain: string;
  readonly relatedDomains: readonly string[];
  readonly observation: Record<string, unknown>;
  readonly recommendedBehavior: readonly string[];
  readonly confirmationReliability: number; // C_j in [0, 1]
  readonly ageDays: number; // Delta t_j >= 0
  readonly canonicalAuthority: false;
}

export interface VerifiedLaneFeedbackReceiptV1 {
  readonly schema: 'atlas.adaptive-lane-feedback-receipt.v1';
  readonly receiptId: string;
  readonly receiptSha256: string;
  readonly verifiedBy: string;
  readonly verificationStatus: 'VERIFIED_PASS' | 'VERIFIED_FAIL';
  readonly laneRewards: Partial<Record<RetrievalLaneV1, number>>;
}

export interface ExplicitIdentifierSignalsV1 {
  readonly hasExplicitIdentifier: boolean;
  readonly errorCodes: string[];
  readonly dottedIdentifiers: string[];
  readonly symbolIdentifiers: string[];
  readonly cliFlags: string[];
}

/**
 * Detects explicit technical identifiers (error codes, dotted API params,
 * camelCase/snake_case symbols, CLI flags) in a prompt.
 * Advisory retrieval signal only: never establishes canonical identity or permission.
 */
export function detectExplicitIdentifiersV1(prompt: string): ExplicitIdentifierSignalsV1 {
  const uniq = (matches: readonly string[] | null) =>
    Array.from(new Set((matches ?? []).map((m) => m.trim()).filter(Boolean)));

  const errorCodes = uniq(prompt.match(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g));
  const dottedIdentifiers = uniq(prompt.match(/\b[a-zA-Z_][a-zA-Z0-9_]*\.[a-zA-Z_][a-zA-Z0-9_.]*\b/g));
  const symbolIdentifiers = uniq(
    prompt.match(/\b(?:[a-z]+[A-Z][a-zA-Z0-9]*|[a-z]+_[a-z0-9_]+)\b/g),
  );
  const cliFlags = uniq(
    Array.from(prompt.matchAll(/(?:^|\s)(--[a-z0-9-]+)\b/gi), (m) => m[1]),
  );

  return {
    hasExplicitIdentifier:
      errorCodes.length > 0 ||
      dottedIdentifiers.length > 0 ||
      symbolIdentifiers.length > 0 ||
      cliFlags.length > 0,
    errorCodes,
    dottedIdentifiers,
    symbolIdentifiers,
    cliFlags,
  };
}

export function classifyAdaptiveIntentV1(prompt: string): {
  intentClass: AdaptiveIntentClassV1;
  opencodeRoute: ReturnType<typeof classifyOpenCodeIntent>;
  extractedConcepts: string[];
  explicitIdentifiers: ExplicitIdentifierSignalsV1;
} {
  const lower = prompt.toLowerCase();
  const opencodeRoute = classifyOpenCodeIntent(prompt);
  let intentClass: AdaptiveIntentClassV1 = 'CODE_IMPLEMENTATION';

  if (/\b(audit|verify|fix|error|fail|mismatch|stale|bug|regression)\b/.test(lower)) {
    intentClass = 'VERIFICATION_FIX_ERRORS';
  } else if (/\b(previous|continue|remember|earlier|history|episode|missing task|identity)\b/.test(lower)) {
    intentClass = 'CONTEXT_RECOVERY';
  } else if (/\b(graph|ppr|pagerank|cheirank|svd|kmeans|som|145d|hmm|tensor|mlp)\b/.test(lower)) {
    intentClass = 'GRAPH_NUMERICAL_ANALYSIS';
  } else if (/\b(research|docs|api|documentation|spec|okf|oaklib|taxonomy)\b/.test(lower)) {
    intentClass = 'RESEARCH_API_DOCS';
  }

  return {
    intentClass,
    opencodeRoute,
    extractedConcepts: taskTerms(prompt).slice(0, 16),
    explicitIdentifiers: detectExplicitIdentifiersV1(prompt),
  };
}

/**
 * Computes contextual retrieval lane weights w_t from intent preset + non-decaying
 * user preferences + optional identifier boost, normalized to sum to 1.0 over available lanes a_t.
 */
export function computeAdaptiveLaneWeightsV1(input: {
  intentClass: AdaptiveIntentClassV1;
  preferences?: readonly PersistentPreferenceV1[];
  availableLanes?: Partial<Record<RetrievalLaneV1, boolean>>;
  explicitIdentifierBoost?: boolean;
}): Record<RetrievalLaneV1, number> {
  const base = { ...INTENT_PRESET_WEIGHTS_V1[input.intentClass] };
  if (input.explicitIdentifierBoost) {
    // Advisory boost for exact diagnostic/symbol queries; never grants canonical authority.
    base.lexical_bm25 = Math.max(0, base.lexical_bm25 + 0.10);
    base.ast_cst_lsp = Math.max(0, base.ast_cst_lsp + 0.05);
  }
  for (const pref of input.preferences ?? []) {
    for (const [lane, delta] of Object.entries(pref.boostLanes ?? {})) {
      const k = lane as RetrievalLaneV1;
      base[k] = Math.max(0, (base[k] ?? 0) + (delta ?? 0));
    }
  }
  let sum = 0;
  for (const lane of RETRIEVAL_LANES_V1) {
    const avail = input.availableLanes?.[lane] ?? true;
    if (!avail) base[lane] = 0;
    sum += base[lane];
  }
  if (sum <= 0) {
    return Object.fromEntries(RETRIEVAL_LANES_V1.map((l) => [l, 0])) as Record<RetrievalLaneV1, number>;
  }
  return Object.fromEntries(
    RETRIEVAL_LANES_V1.map((l) => [l, Number((base[l] / sum).toFixed(6))]),
  ) as Record<RetrievalLaneV1, number>;
}

/**
 * Normalize intent weights over lanes that returned at least one finite score.
 * A measured zero is available; null, missing, NaN, and infinity are not.
 */
export function normalizeWeightsForUsableScoresV1(
  baseWeights: Record<RetrievalLaneV1, number>,
  laneScores: Partial<Record<RetrievalLaneV1, number | null>>,
): Record<RetrievalLaneV1, number> | null {
  const active = RETRIEVAL_LANES_V1.filter((lane) =>
    typeof laneScores[lane] === 'number' && Number.isFinite(laneScores[lane]));
  const denominator = active.reduce((sum, lane) => sum + Math.max(0, baseWeights[lane] ?? 0), 0);
  if (active.length === 0 || denominator <= 0) return null;
  return Object.fromEntries(RETRIEVAL_LANES_V1.map((lane) => [
    lane,
    active.includes(lane) ? Number((Math.max(0, baseWeights[lane] ?? 0) / denominator).toFixed(6)) : 0,
  ])) as Record<RetrievalLaneV1, number>;
}

function intentClassFromWorkflowStateV1(state: unknown): AdaptiveIntentClassV1 {
  switch (state) {
    case 'VERIFICATION': return 'VERIFICATION_FIX_ERRORS';
    case 'RESEARCH': return 'RESEARCH_API_DOCS';
    case 'CONTEXT_RECOVERY': return 'CONTEXT_RECOVERY';
    case 'STRUCTURAL_ANALYSIS':
    case 'GRAPH_NUMERICAL_ANALYSIS': return 'GRAPH_NUMERICAL_ANALYSIS';
    case 'IMPLEMENTATION_REQUEST':
    case 'CODE_IMPLEMENTATION': return 'CODE_IMPLEMENTATION';
    default: throw new Error('PROPOSAL_WORKFLOW_STATE_INVALID');
  }
}

async function loadByteVerifiedProposalTaskV1(reportArg: string) {
  const reportPath = path.resolve(ROOT, reportArg);
  const reportRelative = path.relative(ROOT, reportPath);
  if (reportRelative === '..' || reportRelative.startsWith(`..${path.sep}`) || path.isAbsolute(reportRelative)) {
    throw new Error('PROPOSAL_REPORT_PATH_OUTSIDE_REPOSITORY');
  }
  const report = JSON.parse(await readFile(reportPath, 'utf8')) as Record<string, any>;
  if (report.schema !== 'atlas.openspec-task-okf-evidence-proposal-batch.v1'
      || report.canonicalAuthority !== false) {
    throw new Error('PROPOSAL_REPORT_SCHEMA_OR_AUTHORITY_INVALID');
  }
  const proposal = Array.isArray(report.proposals) ? report.proposals[0] : null;
  const taskRef = proposal?.taskRef;
  const taskSource = proposal?.taskSource;
  const context = proposal?.multiDocumentAceProposal?.queryContext;
  if (proposal?.authority !== 'PROPOSAL_ONLY' || proposal.canonicalAuthority !== false
      || proposal.dispatchAuthorized !== false || proposal.completionAllowed !== false
      || !taskRef?.taskId || !taskRef?.taskRevision || !taskSource?.sourceRef
      || !context || context.taskRef !== taskRef.taskId) {
    throw new Error('PROPOSAL_TASK_BINDING_REQUIRED');
  }
  const sourcePath = path.resolve(ROOT, String(taskSource.sourceRef));
  const sourceRelative = path.relative(ROOT, sourcePath);
  if (sourceRelative === '..' || sourceRelative.startsWith(`..${path.sep}`) || path.isAbsolute(sourceRelative)) {
    throw new Error('TASK_SOURCE_PATH_OUTSIDE_REPOSITORY');
  }
  const bytes = await readFile(sourcePath);
  if (sha256Bytes(bytes) !== taskSource.fileSha256) throw new Error('TASK_SOURCE_FILE_HASH_STALE');
  const start = taskSource.utf8ByteStart;
  const end = taskSource.utf8ByteEnd;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > bytes.byteLength) {
    throw new Error('TASK_SOURCE_SPAN_INVALID');
  }
  const lineBytes = bytes.subarray(start, end);
  if (sha256Bytes(lineBytes) !== taskSource.lineSha256) throw new Error('TASK_SOURCE_LINE_HASH_STALE');
  const taskText = new TextDecoder('utf-8', { fatal: true }).decode(lineBytes);
  return { report, proposal, taskRef, taskSource, context, taskText };
}

function getUsableScoresFromProposalV1(proposal: Record<string, any>, context: Record<string, any>) {
  const reportedWeights = context.laneWeights ?? {};
  const scores: Partial<Record<RetrievalLaneV1, number | null>> = {};
  const lexical = (proposal.evidenceCandidates ?? []).find((row: any) =>
    typeof row?.rankPercent === 'number' && Number.isFinite(row.rankPercent));
  if ((reportedWeights.lexical ?? 0) > 0 && lexical) scores.lexical_bm25 = lexical.rankPercent;

  for (const [reportedLane, lane] of [['ast', 'ast_cst_lsp'], ['okf', 'okf_docs']] as const) {
    const value = proposal.laneScores?.[reportedLane];
    if ((reportedWeights[reportedLane] ?? 0) > 0 && typeof value === 'number' && Number.isFinite(value)) {
      scores[lane] = value;
    }
  }

  // The proposal contract currently does not carry EG2, PPR, or episodic numeric results.
  // Do not infer those lanes from gaps, taxonomy matches, byte spans, or clustering metadata.
  return scores;
}

/**
 * Masked weighted candidate scoring:
 *   S_t(c) = sum_i(m_i(c) * w_{t,i} * s_i(c)) / sum_i(m_i(c) * w_{t,i})
 * Abstains (score: null, abstained: true) when denominator == 0.
 */
export function scoreCandidateMaskedV1(
  weights: Record<RetrievalLaneV1, number>,
  laneScores: Partial<Record<RetrievalLaneV1, number | null>>,
): { score: number | null; abstained: boolean; availableWeightSum: number; availabilityMask: Record<RetrievalLaneV1, 0 | 1> } {
  let num = 0;
  let den = 0;
  const mask = {} as Record<RetrievalLaneV1, 0 | 1>;
  for (const lane of RETRIEVAL_LANES_V1) {
    const s = laneScores[lane];
    const m = typeof s === 'number' && Number.isFinite(s) ? 1 : 0;
    mask[lane] = m as 0 | 1;
    if (m === 1) {
      const w = weights[lane] ?? 0;
      num += w * (s as number);
      den += w;
    }
  }
  if (den <= 0) {
    return { score: null, abstained: true, availableWeightSum: 0, availabilityMask: mask };
  }
  return {
    score: Number((num / den).toFixed(6)),
    abstained: false,
    availableWeightSum: Number(den.toFixed(6)),
    availabilityMask: mask,
  };
}

/**
 * Time-decayed episodic memory weight:
 *   H_j = R(q_t, h_j) * C_j * exp(-lambda * Delta t_j)
 */
export function scoreEpisodicMemoryV1(
  queryTerms: readonly string[],
  episode: EngramEpisodeV1,
  lambdaPerDay = 0.05,
): number {
  const epText = JSON.stringify([episode.episodeType, episode.domain, episode.relatedDomains, episode.observation, episode.recommendedBehavior]).toLowerCase();
  const epTerms = new Set(taskTerms(epText));
  const overlap = queryTerms.filter((t) => epTerms.has(t)).length;
  const relevance = queryTerms.length > 0 ? Math.min(1, overlap / Math.max(1, Math.min(6, queryTerms.length))) : 0;
  const decay = Math.exp(-Math.max(0, lambdaPerDay) * Math.max(0, episode.ageDays));
  return Number((relevance * Math.max(0, Math.min(1, episode.confirmationReliability)) * decay).toFixed(6));
}

/**
 * Multiplicative-weights offline lane update:
 *   w_i(t+1) = w_i(t) * exp(eta * r_i), normalized.
 */
function applyOfflineLaneWeightUpdateV1(
  weights: Record<RetrievalLaneV1, number>,
  laneFeedback: Partial<Record<RetrievalLaneV1, number>>,
  learningRate = 0.2,
): Record<RetrievalLaneV1, number> {
  const updated: Record<string, number> = {};
  let sum = 0;
  for (const lane of RETRIEVAL_LANES_V1) {
    const r = laneFeedback[lane] ?? 0;
    const next = (weights[lane] ?? 0) * Math.exp(learningRate * r);
    updated[lane] = next;
    sum += next;
  }
  if (sum <= 0) return { ...weights };
  return Object.fromEntries(
    RETRIEVAL_LANES_V1.map((l) => [l, Number((updated[l] / sum).toFixed(6))]),
  ) as Record<RetrievalLaneV1, number>;
}

/**
 * Offline policy updates require an independently verified receipt. This validates the
 * receipt envelope; callers must obtain it from the independent outcome verifier.
 */
export function updateOfflineLaneWeightsV1(
  weights: Record<RetrievalLaneV1, number>,
  receipt: VerifiedLaneFeedbackReceiptV1 | null | undefined,
  learningRate = 0.2,
): { status: 'UPDATED_FROM_VERIFIED_RECEIPT' | 'BLOCKED_NO_VERIFIED_RECEIPT' | 'BLOCKED_INVALID_VERIFIED_RECEIPT'; weights: Record<RetrievalLaneV1, number> } {
  if (!receipt) return { status: 'BLOCKED_NO_VERIFIED_RECEIPT', weights: { ...weights } };
  const validReceipt = receipt.schema === 'atlas.adaptive-lane-feedback-receipt.v1' &&
    typeof receipt.receiptId === 'string' &&
    receipt.receiptId.trim().length > 0 &&
    typeof receipt.receiptSha256 === 'string' &&
    /^[a-f0-9]{64}$/i.test(receipt.receiptSha256.replace(/^sha256:/i, '')) &&
    typeof receipt.verifiedBy === 'string' &&
    receipt.verifiedBy.trim().length > 0 &&
    (receipt.verificationStatus === 'VERIFIED_PASS' || receipt.verificationStatus === 'VERIFIED_FAIL') &&
    Number.isFinite(learningRate) && learningRate > 0 && learningRate <= 1 &&
    !!receipt.laneRewards && typeof receipt.laneRewards === 'object' && !Array.isArray(receipt.laneRewards) &&
    Object.entries(receipt.laneRewards).every(([lane, reward]) =>
      RETRIEVAL_LANES_V1.includes(lane as RetrievalLaneV1) &&
      typeof reward === 'number' && Number.isFinite(reward) && reward >= -1 && reward <= 1,
    );
  if (!validReceipt) return { status: 'BLOCKED_INVALID_VERIFIED_RECEIPT', weights: { ...weights } };
  return {
    status: 'UPDATED_FROM_VERIFIED_RECEIPT',
    weights: applyOfflineLaneWeightUpdateV1(weights, receipt.laneRewards, learningRate),
  };
}

/**
 * Builds the separate 16-feature routing vector x_t (kept distinct from X_145 / PFB1).
 */
export function build16DRoutingVectorV1(flags: {
  exactTaskIdentityPresent: boolean;
  requestsResearch: boolean;
  requestsImplementation: boolean;
  requestsVerification: boolean;
  referencesPreviousWork: boolean;
  explicitCodeSymbolPresent: boolean;
  apiDocsRefPresent: boolean;
  graphTerminologyPresent: boolean;
  relevantMemoryAvailable: boolean;
  reviewedPreferenceAvailable: boolean;
  priorRecommendationRejected: boolean;
  currentSourceIdentityQualified: boolean;
  compatibleEg2Available: boolean;
  structuralEvidenceAvailable: boolean;
  applicableGraphEvidenceAvailable: boolean;
  remainingRetrievalBudgetNorm: number;
}): number[] {
  return [
    flags.exactTaskIdentityPresent ? 1 : 0,
    flags.requestsResearch ? 1 : 0,
    flags.requestsImplementation ? 1 : 0,
    flags.requestsVerification ? 1 : 0,
    flags.referencesPreviousWork ? 1 : 0,
    flags.explicitCodeSymbolPresent ? 1 : 0,
    flags.apiDocsRefPresent ? 1 : 0,
    flags.graphTerminologyPresent ? 1 : 0,
    flags.relevantMemoryAvailable ? 1 : 0,
    flags.reviewedPreferenceAvailable ? 1 : 0,
    flags.priorRecommendationRejected ? 1 : 0,
    flags.currentSourceIdentityQualified ? 1 : 0,
    flags.compatibleEg2Available ? 1 : 0,
    flags.structuralEvidenceAvailable ? 1 : 0,
    flags.applicableGraphEvidenceAvailable ? 1 : 0,
    Math.max(0, Math.min(1, Number(flags.remainingRetrievalBudgetNorm.toFixed(4)))),
  ];
}

async function main() {
  const reportArg = process.argv.find((arg) => arg.startsWith('--proposal-report='))?.slice('--proposal-report='.length);
  if (!reportArg) throw new Error('PROPOSAL_REPORT_ARGUMENT_REQUIRED');
  const { report: proposalReport, proposal, taskRef, taskSource, context, taskText } = await loadByteVerifiedProposalTaskV1(reportArg);
  const intent = classifyAdaptiveIntentV1(taskText);
  const intentClass = intentClassFromWorkflowStateV1(context.intentState);
  const baseWeights = computeAdaptiveLaneWeightsV1({ intentClass });
  const laneScores = getUsableScoresFromProposalV1(proposal, context);
  const weights = normalizeWeightsForUsableScoresV1(baseWeights, laneScores);
  const usableLanes = weights
    ? RETRIEVAL_LANES_V1.filter((lane) => weights[lane] > 0)
    : [];
  const laneStatus = weights ? 'NORMALIZED_OVER_USABLE_QUERIED_LANES' : 'ABSTAIN_NO_USABLE_QUERY_LANE';
  const offlineWeightUpdate = weights
    ? updateOfflineLaneWeightsV1(weights, null)
    : { status: 'BLOCKED_NO_USABLE_LANE_SCORES' as const, weights: null };
  const routingVector16D = build16DRoutingVectorV1({
    exactTaskIdentityPresent: typeof taskRef.taskId === 'string' && taskRef.taskIdentityBasis === 'DECLARED_ID',
    requestsResearch: context.intentState === 'RESEARCH',
    requestsImplementation: context.intentState === 'IMPLEMENTATION_REQUEST',
    requestsVerification: context.intentState === 'VERIFICATION',
    referencesPreviousWork: context.intentState === 'CONTEXT_RECOVERY',
    explicitCodeSymbolPresent: (proposal.moduleRecommendations ?? []).some((row: any) => row.symbol_id !== null),
    apiDocsRefPresent: (proposal.okfTopicProposals ?? []).length > 0,
    graphTerminologyPresent: intent.extractedConcepts.some((term) => /graph|ppr|pagerank|neo4j/.test(term)),
    relevantMemoryAvailable: Array.isArray(context.episodicPriors) && context.episodicPriors.length > 0,
    reviewedPreferenceAvailable: false,
    priorRecommendationRejected: false,
    currentSourceIdentityQualified: proposalReport.workspaceAdmissionStatus === 'TRUSTED',
    compatibleEg2Available: typeof laneScores.eg2_semantic === 'number',
    structuralEvidenceAvailable: typeof laneScores.ast_cst_lsp === 'number',
    applicableGraphEvidenceAvailable: typeof laneScores.graph_ppr === 'number',
    remainingRetrievalBudgetNorm: 1.0,
  });
  const outputArg = process.argv.find((arg) => arg.startsWith('--out='))?.slice('--out='.length)
    ?? '.tmp/atlas/adaptive-intent-retrieval-controller-v1.json';
  const controllerPath = path.resolve(ROOT, outputArg);
  const outputRelative = path.relative(path.resolve(ROOT, '.tmp/atlas'), controllerPath);
  if (outputRelative === '..' || outputRelative.startsWith(`..${path.sep}`) || path.isAbsolute(outputRelative)) {
    throw new Error('CONTROLLER_OUTPUT_MUST_STAY_UNDER_ATLAS_SCRATCH');
  }
  await mkdir(path.dirname(controllerPath), { recursive: true });
  const report = {
    schema: 'atlas.adaptive-intent-retrieval-controller.v1',
    generatedAt: new Date().toISOString(),
    authority: 'PROPOSAL_ONLY',
    canonicalAuthority: false,
    writesPerformed: false,
    task: {
      taskId: taskRef.taskId,
      taskRevision: taskRef.taskRevision,
      taskSourceRef: taskSource.sourceRef,
      taskSourceLine: taskSource.lineNumber,
      taskSourceSha256: taskSource.fileSha256,
      taskSourceLineSha256: taskSource.lineSha256,
      currentByteReadback: 'VERIFIED_EXACT',
      workspaceAdmissionStatus: proposalReport.workspaceAdmissionStatus ?? 'UNKNOWN',
    },
    intent: {
      workflowState: context.intentState,
      intentClass,
      route: intent.opencodeRoute,
      extractedConcepts: intent.extractedConcepts,
      classificationSource: 'BYTE_VERIFIED_TASK_PROPOSAL_CONTEXT',
    },
    queriedLaneScores: laneScores,
    queriedLaneScoreSemantics: 'INPUT_AVAILABILITY_ONLY; LEXICAL VALUE IS RELATIVE_RANK_PERCENT_NOT_RAW_BM25',
    queriedLanes: usableLanes,
    queriedLaneWeights: weights,
    queriedLaneWeightStatus: laneStatus,
    candidateScore: null,
    candidateScoreStatus: 'NOT_CALCULATED_NO_CANDIDATE_ALIGNED_RAW_LANE_SCORES',
    episodicMemoryWeight: null,
    episodicMemoryStatus: 'NO_REVISION_QUALIFIED_EPISODES_IN_PROPOSAL_INPUT',
    routingVector16D,
    offlineUpdatedWeights: null,
    offlineWeightUpdateStatus: offlineWeightUpdate.status,
    learningOutcomeRewardStatus: 'BLOCKED_NO_INDEPENDENT_OUTCOME_RECEIPT',
    proposalAuthority: proposal.authority,
    dispatchAuthorized: proposal.dispatchAuthorized,
    completionAllowed: proposal.completionAllowed,
  };
  await writeFile(controllerPath, `${JSON.stringify(report, null, 2)}\n`, { encoding: 'utf8', flag: 'w' });
  console.log(JSON.stringify(report, null, 2));
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main().catch((err) => { console.error(err); process.exitCode = 1; });
}
