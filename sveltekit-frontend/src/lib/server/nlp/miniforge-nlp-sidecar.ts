/**
 * Miniforge NLP sidecar client.
 *
 * This wraps the Python FastAPI sidecar that combines:
 * - LangExtract-compatible text extraction
 * - spaCy/regex entity extraction
 * - Consiliency treesitter-chunker structural evidence
 * - ast-grep structural observations
 * - optional PyTorch feature summaries
 */

import { ENV } from '$lib/server/env.server.js';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import {
  AnalysisPassResultSchema,
  compileExperimentFeatureMatrix,
  type AnalysisPassResult,
  type Control5,
  type ExperimentFeatureMatrix,
} from '$lib/server/analysis/nlp-feature-compiler.js';

export type NlpSourceType =
  | 'plain_text'
  | 'docling_markdown'
  | 'docling_json'
  | 'ocr_text'
  | 'transcript'
  | 'codebase'
  | 'general';

export type NlpExtractionMode = 'entities' | 'relationships' | 'concepts' | 'full';

export interface NlpEntity {
  text: string;
  label: string;
  start?: number;
  end?: number;
  confidence?: number;
  source?: string;
}

export interface NlpRelationship {
  subject: string;
  predicate: string;
  object: string;
  confidence?: number;
  source?: string;
}

export interface NlpChunk {
  kind: string;
  text: string;
  start: number;
  end: number;
  symbol?: string;
  language?: string;
}

/**
 * `upstream_*` fields are Consiliency provenance when the Python 8095 sidecar
 * exposes them. They are never Atlas canonical IDs by themselves.
 *
 * During the migration window only `upstream_chunk_id` is guaranteed by the
 * currently deployed sidecar. Parent Atlas records compatibility provenance
 * when richer native IDs are absent and must not promote those compatibility
 * values to canonical symbol identity.
 */
export interface AtlasStructuralEvidenceChunk {
  upstream_chunk_id?: string;
  upstream_node_id?: string;
  upstream_file_id?: string;
  upstream_symbol_id?: string;
  node_type: string;
  kind: string;
  name?: string | null;
  parent_route?: string[];
  parent_context?: string | null;
  signature_text?: string | null;
  syntax_ancestry?: Array<{ node_type: string; start_byte: number; end_byte: number }>;
  cst_token_spans?: Array<{
    node_type: string;
    byte_start: number;
    byte_end: number;
    is_named: boolean;
    text_sha256: string;
  }>;
  cst_token_span_status?: 'COMPLETE' | 'TRUNCATED' | 'UNAVAILABLE';
  cst_parser_engine?: string | null;
  cst_parser_version?: string | null;
  start_byte: number;
  end_byte: number;
  start_line: number;
  start_column: number;
  end_line: number;
  end_column: number;
  calls: string[];
  imports: string[];
  exports: string[];
}

export interface AtlasAstChunkProvenanceBindingV1 {
  schema: 'atlas.ast-chunk-provenance-binding.v1';
  status: 'BOUND_OBSERVATION' | 'INCOMPLETE_BINDING';
  source_ref?: string | null;
  source_revision: string;
  source_sha256: string;
  workspace_revision?: string | null;
  workspace_revision_status: 'CALLER_SUPPLIED_NOT_ADMITTED' | 'MISSING';
  node_id?: string | null;
  parser_engine: string;
  parser_version: string;
  byte_start: number;
  byte_end: number;
  node_type: string;
  provenance_digest?: string | null;
  cst_parser_engine?: string | null;
  cst_parser_version?: string | null;
  missing_fields: string[];
}

export interface AtlasStructuralEvidenceEdge {
  from_evidence_key: string;
  to_evidence_key: string;
  type: 'DEFINES' | 'IMPORTS' | 'EXPORTS' | 'CALLS' | 'REFERENCES';
  evidence_start_line: number;
  evidence_start_column: number;
  evidence_end_line: number;
  evidence_end_column: number;
  resolved: boolean;
  resolution?: string | null;
  occurrence_positions?: Array<[line1Based: number, utf8ByteColumn0Based: number]> | null;
  occurrence_byte_spans?: Array<[startByte: number, endByte: number]> | null;
}

function parseOccurrencePositions(value: unknown): Array<[number, number]> | null {
  if (value == null) return null;
  if (!Array.isArray(value)) throw new Error('[miniforge-nlp] ast/chunk returned invalid occurrence_positions');
  return value.map((position) => {
    if (!Array.isArray(position) || position.length !== 2
      || !Number.isInteger(position[0]) || position[0] < 1
      || !Number.isInteger(position[1]) || position[1] < 0) {
      throw new Error('[miniforge-nlp] ast/chunk returned invalid occurrence_positions');
    }
    return [position[0] as number, position[1] as number];
  });
}

function parseOccurrenceByteSpans(value: unknown, source: string): Array<[number, number]> | null {
  if (value == null) return null;
  if (!Array.isArray(value)) throw new Error('[miniforge-nlp] ast/chunk returned invalid occurrence_byte_spans');
  const sourceBytes = new TextEncoder().encode(source);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  return value.map((span) => {
    if (!Array.isArray(span) || span.length !== 2
      || !Number.isInteger(span[0]) || span[0] < 0
      || !Number.isInteger(span[1]) || span[1] <= span[0]
      || span[1] > sourceBytes.length) {
      throw new Error('[miniforge-nlp] ast/chunk returned invalid occurrence_byte_spans');
    }
    try {
      decoder.decode(sourceBytes.subarray(span[0], span[1]));
    } catch {
      throw new Error('[miniforge-nlp] ast/chunk returned non-UTF-8-aligned occurrence_byte_spans');
    }
    return [span[0] as number, span[1] as number];
  });
}

const AstParserObservationSchema = z.object({
  schema: z.literal('atlas.ast.parser-observation.v1'),
  source_sha256: z.string().regex(/^[a-f0-9]{64}$/),
  utf8_byte_length: z.number().int().nonnegative().safe(),
  root_has_error: z.boolean(),
  error_node_count: z.number().int().nonnegative().safe(),
  missing_node_count: z.number().int().nonnegative().safe(),
}).strict();

const CstConcreteTokenSpanSchema = z.object({
  node_type: z.string().min(1),
  byte_start: z.number().int().nonnegative().safe(),
  byte_end: z.number().int().positive().safe(),
  is_named: z.boolean(),
  text_sha256: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();

const AstChunkProvenanceBindingSchema = z.object({
  schema: z.literal('atlas.ast-chunk-provenance-binding.v1'),
  status: z.enum(['BOUND_OBSERVATION', 'INCOMPLETE_BINDING']),
  source_ref: z.string().nullable().optional(),
  source_revision: z.string().min(1),
  source_sha256: z.string().regex(/^[a-f0-9]{64}$/),
  workspace_revision: z.string().nullable().optional(),
  workspace_revision_status: z.enum(['CALLER_SUPPLIED_NOT_ADMITTED', 'MISSING']),
  node_id: z.string().nullable().optional(),
  parser_engine: z.string().min(1),
  parser_version: z.string().min(1),
  byte_start: z.number().int().nonnegative().safe(),
  byte_end: z.number().int().positive().safe(),
  node_type: z.string().min(1),
  provenance_digest: z.string().regex(/^[a-f0-9]{64}$/).nullable().optional(),
  cst_parser_engine: z.string().nullable().optional(),
  cst_parser_version: z.string().nullable().optional(),
  missing_fields: z.array(z.string()),
}).strict();

export interface AtlasStructuralEvidence {
  schema: 'atlas.ast.evidence.v1';
  engine: string;
  engine_version: string;
  language: string;
  file_path: string;
  source_revision: string;
  source_ref?: string | null;
  workspace_revision?: string | null;
  chunks: AtlasStructuralEvidenceChunk[];
  provenance_bindings?: AtlasAstChunkProvenanceBindingV1[];
  edges: AtlasStructuralEvidenceEdge[];
  diagnostics: string[];
  error_tag?: 'ChunkingError' | 'UnsupportedLanguageError' | null;
  syntax_status?: 'CLEAN' | 'RECOVERED_WITH_ERRORS';
  scan_completeness?: 'COMPLETE' | 'PARTIAL_AST_FAILED';
  parser_observation?: z.infer<typeof AstParserObservationSchema>;
}

export interface NlpFeature {
  kind: string;
  name: string;
  description: string;
  source: 'tree-sitter' | 'ast-grep' | 'langextract' | 'regex' | 'spacy' | 'torch';
  lineNumber?: number;
  byteStart?: number;
  byteEnd?: number;
  ruleId?: string;
  captures?: Record<string, string>;
  confidence?: number;
  rawText?: string;
  sourceRef?: string;
  sourceRevision?: string;
  providerRevision?: string;
  evidenceKey?: string;
}

export interface NlpAnalyzeRequest {
  text: string;
  sourceType?: NlpSourceType;
  extractionMode?: NlpExtractionMode;
  documentId?: string;
  sourceRef?: string;
  sourceRevision?: string;
  workspaceRevision?: string;
  sourceNamespace?: string;
  treeNodeId?: string;
  packetKey?: string;
  language?: string;
  modelId?: string;
  maxChars?: number;
  passes?: Array<'structural' | 'lexical' | 'linguistic' | 'semantic' | 'sequence' | 'rerank' | 'grounded' | 'classify'>;
  groundedExtractionRequired?: boolean;
}

// Mirrors the sidecar's MAX_TEXT_CHARS default (NLP_SIDEcar_MAX_CHARS, 50000) for the /pos route,
// which does not receive a max_chars parameter.
const POS_MAX_CHARS = 50_000;

export interface SizeLimitReceipt {
  reason: 'SIZE_LIMIT_EXCEEDED' | null;
  maxChars: number;
  originalChars: number;
}

// Length is compared in characters, the same unit the sidecar truncates by (Python str slicing).
export function sizeLimitReceipt(text: string, maxChars: number): SizeLimitReceipt {
  const originalChars = Array.from(text).length;
  return {
    reason: originalChars > maxChars ? 'SIZE_LIMIT_EXCEEDED' : null,
    maxChars,
    originalChars,
  };
}

export interface NlpAnalyzeResponse {
  document_id: string;
  provider_revision?: string;
  source_type: NlpSourceType;
  extraction_mode: NlpExtractionMode;
  entities: NlpEntity[];
  relationships: NlpRelationship[];
  concepts: string[];
  chunks: NlpChunk[];
  features: NlpFeature[];
  metadata: Record<string, unknown>;
  groundedExecutionObservation?: GroundedExecutionObservationV1 | null;
  // Additive (P9-03). The sidecar truncates text silently at max_chars; this records that it happened.
  sizeLimit?: SizeLimitReceipt;
  capabilities: {
    spacy: boolean;
    langextract: boolean;
    tree_sitter: boolean;
    treesitter_chunker?: boolean;
    ast_grep: boolean;
    torch: boolean;
    classification_helper?: boolean;
  };
  classification_proposal?: Record<string, unknown> | null;
  pass_results?: AnalysisPassResult[];
  control5?: Control5 | null;
  experiment_feature_matrix?: ExperimentFeatureMatrix | null;
  event_hypergraph?: Record<string, unknown> | null;
  processing_time_ms: number;
}

export interface GroundedExecutionObservationV1 {
  requested: boolean;
  requestBinding: {
    sourceRef: string | null;
    sourceRevision: string | null;
    workspaceRevision: string | null;
    packetKey: string | null;
    status: 'SUPPLIED' | 'INCOMPLETE';
  };
  executorAttempted?: boolean;
  executorCompleted?: boolean;
  resultCount?: number;
  inputChecksum?: string;
  providerRevision?: string;
  requestBindingMatchesRequest: boolean;
}

const groundedExecutionObservationSchema = z.object({
  requested: z.boolean(),
  requestBinding: z.object({
    sourceRef: z.string().nullable(),
    sourceRevision: z.string().nullable(),
    workspaceRevision: z.string().nullable(),
    packetKey: z.string().nullable(),
    status: z.enum(['SUPPLIED', 'INCOMPLETE']),
  }).strict(),
  executorAttempted: z.boolean().optional(),
  executorCompleted: z.boolean().optional(),
  resultCount: z.number().int().nonnegative().optional(),
  inputChecksum: z.string().optional(),
  providerRevision: z.string().optional(),
}).passthrough();

function normalizeGroundedExecutionObservation(
  metadata: Record<string, unknown>,
  request: NlpAnalyzeRequest,
): GroundedExecutionObservationV1 | null {
  const parsed = groundedExecutionObservationSchema.safeParse(metadata.grounded_execution);
  if (!parsed.success) return null;
  const binding = parsed.data.requestBinding;
  const requestBindingMatchesRequest = binding.sourceRef === (request.sourceRef ?? null)
    && binding.sourceRevision === (request.sourceRevision ?? null)
    && binding.workspaceRevision === (request.workspaceRevision ?? null)
    && binding.packetKey === (request.packetKey ?? null);
  return {
    ...parsed.data,
    requestBinding: {
      sourceRef: binding.sourceRef ?? null,
      sourceRevision: binding.sourceRevision ?? null,
      workspaceRevision: binding.workspaceRevision ?? null,
      packetKey: binding.packetKey ?? null,
      status: binding.status,
    },
    requestBindingMatchesRequest,
  };
}

export interface NlpExtractResponse {
  document_id: string;
  structure: Record<string, unknown>;
  entities: NlpEntity[];
  metadata: Record<string, unknown>;
  processing_time: number;
}

export interface NlpPosResponse {
  source: 'spacy' | 'unavailable';
  coordinate_basis: 'UTF8_BYTES';
  sizeLimit?: SizeLimitReceipt;
  token_assertions: Array<{
    text: string;
    lemma: string;
    pos: string;
    tag: string;
    dependency: string;
    start_byte: number;
    end_byte: number;
  }>;
  noun_phrase_spans: Array<{ text: string; start_byte: number; end_byte: number }>;
  dependency_edges: Array<Record<string, string | number>>;
}

export interface NlpHealthResponse {
  status: string;
  model?: string;
  contract?: string;
  runtimeSourceBindings?: {
    modules?: Record<string, string>;
    groundedExtractionAdapter?: {
      acceptsSpanDiagnostics?: boolean;
      acceptsExecutionReceipt?: boolean;
    };
  };
  capabilities?: {
    spacy?: boolean;
    spacy_pos?: boolean;
    langextract?: boolean;
    tree_sitter?: boolean;
    treesitter_chunker?: boolean;
    ast_grep?: boolean;
    torch?: boolean;
  };
  capabilityDetails?: {
    spacy_model?: {
      package?: string;
      installed?: boolean;
      loaded?: boolean;
      pos_ready?: boolean;
    };
    [key: string]: unknown;
  };
  resolvedUrl?: string;
  latencyMs?: number;
}

export interface MiniforgeNlpSidecarClient {
  health(): Promise<{
    ready: boolean;
    status?: string;
    model?: string;
    contract?: string;
    runtimeSourceBindings?: NlpHealthResponse['runtimeSourceBindings'];
    capabilities?: NlpHealthResponse['capabilities'];
    capabilityDetails?: NlpHealthResponse['capabilityDetails'];
  }>;
  analyze(req: NlpAnalyzeRequest): Promise<NlpAnalyzeResponse>;
  extract(req: NlpAnalyzeRequest): Promise<NlpExtractResponse>;
  pos(text: string): Promise<NlpPosResponse>;
  astChunk(req: {
    source: string;
    language: string;
    filePath: string;
    sourceRevision: string;
    sourceRef?: string;
    workspaceRevision?: string;
  }): Promise<AtlasStructuralEvidence>;
}

export class MiniforgeNlpRuntimeBindingUnavailableError extends Error {
  readonly code = 'GROUNDED_SIDECAR_RUNTIME_BINDING_UNAVAILABLE';

  constructor() {
    super('Grounded extraction requires a verified provenance-v2 sidecar runtime binding');
    this.name = 'MiniforgeNlpRuntimeBindingUnavailableError';
  }
}

const HEALTH_CACHE_TTL = 30_000;
let cachedHealthy: boolean | null = null;
let healthCacheTs = 0;

function resolveBaseUrl(baseUrl?: string): string {
  return (
    baseUrl?.trim()
    || process.env.MINIFORGE_SIDECAR_URL?.trim()
    || ENV.MINIFORGE_SIDECAR_URL?.trim()
    || ENV.LANGEXTRACT_URL?.trim()
    || 'http://127.0.0.1:8095'
  ).replace(/\/+$/, '');
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

async function requireGroundedRuntimeBinding(url: string): Promise<void> {
  try {
    const response = await fetch(`${url}/health`, { signal: AbortSignal.timeout(3000) });
    if (!response.ok) throw new MiniforgeNlpRuntimeBindingUnavailableError();
    const health = asRecord(await readJson(response));
    const bindings = asRecord(health?.runtimeSourceBindings);
    const modules = asRecord(bindings?.modules);
    const adapter = asRecord(bindings?.groundedExtractionAdapter);
    const digestPattern = /^sha256:[a-f0-9]{64}$/;
    if (health?.contract !== 'provenance-v2'
      || typeof modules?.miniforge_nlp_sidecar_v2 !== 'string'
      || !digestPattern.test(modules.miniforge_nlp_sidecar_v2)
      || typeof modules?.miniforge_nlp_sidecar !== 'string'
      || !digestPattern.test(modules.miniforge_nlp_sidecar)
      || adapter?.acceptsSpanDiagnostics !== true
      || adapter?.acceptsExecutionReceipt !== true) {
      throw new MiniforgeNlpRuntimeBindingUnavailableError();
    }
  } catch (error) {
    if (error instanceof MiniforgeNlpRuntimeBindingUnavailableError) throw error;
    throw new MiniforgeNlpRuntimeBindingUnavailableError();
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function field(record: Record<string, unknown>, snake: string, camel: string): unknown {
  return record[camel] ?? record[snake];
}

function normalizePassResult(value: unknown): AnalysisPassResult | null {
  const raw = asRecord(value);
  if (!raw) return null;
  const evidence = Array.isArray(raw.evidence)
    ? raw.evidence.map((item) => {
        const span = asRecord(item);
        if (!span) return item;
        return {
          sourceRef: field(span, 'source_ref', 'sourceRef'),
          sourceRevision: field(span, 'source_revision', 'sourceRevision'),
          packetKey: field(span, 'packet_key', 'packetKey'),
          startByte: field(span, 'start_byte', 'startByte'),
          endByte: field(span, 'end_byte', 'endByte'),
          startLine: field(span, 'start_line', 'startLine'),
          endLine: field(span, 'end_line', 'endLine'),
          confidence: span.confidence,
          excerpt: span.excerpt,
          kind: span.kind,
        };
      })
    : [];
  const parsed = AnalysisPassResultSchema.safeParse({
    requestId: field(raw, 'request_id', 'requestId'),
    packetKey: field(raw, 'packet_key', 'packetKey'),
    sourceRef: field(raw, 'source_ref', 'sourceRef'),
    sourceRevision: field(raw, 'source_revision', 'sourceRevision'),
    workspaceRevision: field(raw, 'workspace_revision', 'workspaceRevision'),
    family: raw.family,
    passName: field(raw, 'pass_name', 'passName'),
    passRevision: field(raw, 'pass_revision', 'passRevision'),
    backend: raw.backend,
    backendVersion: field(raw, 'backend_version', 'backendVersion'),
    device: raw.device,
    inputHash: field(raw, 'input_hash', 'inputHash'),
    outputHash: field(raw, 'output_hash', 'outputHash'),
    startedAt: field(raw, 'started_at', 'startedAt'),
    completedAt: field(raw, 'completed_at', 'completedAt'),
    status: raw.status,
    features: raw.features,
    artifacts: raw.artifacts,
    evidence,
    warnings: raw.warnings,
  });
  return parsed.success ? parsed.data : null;
}

function isUsableRevision(value: string | undefined): value is string {
  const normalized = value?.trim();
  return Boolean(normalized && !['unknown', 'workspace:0'].includes(normalized.toLowerCase()));
}

export function createMiniforgeNlpSidecarClient(baseUrl?: string): MiniforgeNlpSidecarClient {
  const url = resolveBaseUrl(baseUrl);

  return {
    async health() {
      const now = Date.now();
      if (cachedHealthy !== null && now - healthCacheTs < HEALTH_CACHE_TTL) {
        return { ready: cachedHealthy };
      }

      try {
        const response = await fetch(`${url}/health`, {
          signal: AbortSignal.timeout(3000),
        });
        if (!response.ok) {
          cachedHealthy = false;
          healthCacheTs = now;
          return { ready: false };
        }
        const data = (await readJson(response)) as NlpHealthResponse;
        cachedHealthy = true;
        healthCacheTs = now;
        return {
          ready: true,
          status: data.status,
          model: data.model,
          contract: data.contract,
          runtimeSourceBindings: data.runtimeSourceBindings,
          capabilities: data.capabilities,
          capabilityDetails: data.capabilityDetails,
        };
      } catch {
        cachedHealthy = false;
        healthCacheTs = now;
        return { ready: false };
      }
    },

    async analyze(req) {
      if (req.groundedExtractionRequired === true) await requireGroundedRuntimeBinding(url);
      const start = Date.now();
      const response = await fetch(`${url}/analyze`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          text: req.text,
          source_type: req.sourceType ?? 'plain_text',
          extraction_mode: req.extractionMode ?? 'full',
          document_id: req.documentId ?? req.packetKey ?? `doc-${Date.now()}`,
          source_ref: req.sourceRef,
          source_revision: req.sourceRevision,
          workspace_revision: req.workspaceRevision,
          source_namespace: req.sourceNamespace,
          tree_node_id: req.treeNodeId,
          packet_key: req.packetKey,
          language: req.language,
          model_id: req.modelId,
          max_chars: req.maxChars ?? 50_000,
          passes: req.passes ?? [],
          grounded_extraction_required: req.groundedExtractionRequired ?? false,
        }),
        signal: AbortSignal.timeout(30_000),
      });

      if (!response.ok) {
        cachedHealthy = false;
        healthCacheTs = Date.now();
        throw new Error(`[miniforge-nlp] analyze failed: ${response.status} ${response.statusText}`);
      }

      const raw = (await readJson(response)) as Partial<NlpAnalyzeResponse> & {
        capabilities?: Partial<NlpAnalyzeResponse['capabilities']>;
      };

      const rawPassResults = Array.isArray(raw.pass_results) ? raw.pass_results : [];
      const normalizedPassResults = rawPassResults.map(normalizePassResult);
      const passResultsValid = normalizedPassResults.every(
        (passResult): passResult is AnalysisPassResult => passResult !== null,
      );
      const passResults = passResultsValid ? normalizedPassResults : [];
      const hasExplicitLineage = Boolean(
        req.packetKey && req.sourceRef && isUsableRevision(req.sourceRevision) &&
        isUsableRevision(req.workspaceRevision),
      );
      let compiled: ReturnType<typeof compileExperimentFeatureMatrix> | null = null;
      let featureMatrixStatus:
        | 'COMPILED'
        | 'NO_PASS_RESULTS'
        | 'SKIPPED_MISSING_EXPLICIT_LINEAGE'
        | 'SKIPPED_INVALID_PASS_RESULTS'
        | 'SKIPPED_LINEAGE_MISMATCH' = 'NO_PASS_RESULTS';

      if (rawPassResults.length > 0 && !passResultsValid) {
        featureMatrixStatus = 'SKIPPED_INVALID_PASS_RESULTS';
      } else if (passResults.length > 0 && !hasExplicitLineage) {
        featureMatrixStatus = 'SKIPPED_MISSING_EXPLICIT_LINEAGE';
      } else if (passResults.length > 0) {
        try {
          compiled = compileExperimentFeatureMatrix({
            requestId: req.documentId ?? req.packetKey,
            packetKey: req.packetKey,
            sourceRef: req.sourceRef!,
            sourceRevision: req.sourceRevision!,
            workspaceRevision: req.workspaceRevision,
            passResults,
          });
          featureMatrixStatus = 'COMPILED';
        } catch {
          featureMatrixStatus = 'SKIPPED_LINEAGE_MISMATCH';
        }
      }
      const metadata = (raw.metadata ?? {}) as Record<string, unknown>;
      metadata.experiment_feature_matrix_status = featureMatrixStatus;

      return {
        document_id: raw.document_id ?? req.documentId ?? req.packetKey ?? `doc-${Date.now()}`,
        provider_revision: typeof raw.provider_revision === 'string' ? raw.provider_revision : undefined,
        source_type: (raw.source_type ?? req.sourceType ?? 'plain_text') as NlpSourceType,
        extraction_mode: (raw.extraction_mode ?? req.extractionMode ?? 'full') as NlpExtractionMode,
        sizeLimit: sizeLimitReceipt(req.text, req.maxChars ?? 50_000),
        entities: Array.isArray(raw.entities) ? raw.entities : [],
        relationships: Array.isArray(raw.relationships) ? raw.relationships : [],
        concepts: Array.isArray(raw.concepts) ? raw.concepts : [],
        chunks: Array.isArray(raw.chunks) ? raw.chunks : [],
        features: Array.isArray(raw.features) ? raw.features : [],
        metadata: (raw.metadata ?? {}) as Record<string, unknown>,
        groundedExecutionObservation: normalizeGroundedExecutionObservation(
          (raw.metadata ?? {}) as Record<string, unknown>,
          req,
        ),
        capabilities: {
          spacy: Boolean(raw.capabilities?.spacy),
          langextract: Boolean(raw.capabilities?.langextract),
          tree_sitter: Boolean(raw.capabilities?.tree_sitter),
          treesitter_chunker: Boolean(raw.capabilities?.treesitter_chunker),
          ast_grep: Boolean(raw.capabilities?.ast_grep),
          torch: Boolean(raw.capabilities?.torch),
          classification_helper: Boolean(raw.capabilities?.classification_helper),
        },
        classification_proposal: (raw.classification_proposal ?? null) as Record<string, unknown> | null,
        pass_results: passResults,
        control5: compiled?.control5 ?? null,
        experiment_feature_matrix: compiled?.matrix ?? null,
        event_hypergraph: (raw.event_hypergraph ?? null) as Record<string, unknown> | null,
        processing_time_ms: Number(raw.processing_time_ms ?? Date.now() - start),
      };
    },

    async pos(text) {
      const response = await fetch(`${url}/pos`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) throw new Error(`[miniforge-nlp] pos failed: ${response.status} ${response.statusText}`);
      const raw = asRecord(await readJson(response));
      if (!raw || (raw.source !== 'spacy' && raw.source !== 'unavailable')
        || raw.coordinate_basis !== 'UTF8_BYTES' || !Array.isArray(raw.token_assertions)
        || !Array.isArray(raw.noun_phrase_spans) || !Array.isArray(raw.dependency_edges)) {
        throw new Error('[miniforge-nlp] pos returned invalid response shape');
      }
      const tokenAssertions = raw.token_assertions.map((value) => {
        const token = asRecord(value);
        if (!token || typeof token.text !== 'string' || typeof token.lemma !== 'string'
          || typeof token.pos !== 'string' || typeof token.tag !== 'string'
          || typeof token.dependency !== 'string' || !Number.isInteger(token.start_byte)
          || !Number.isInteger(token.end_byte) || Number(token.end_byte) < Number(token.start_byte)) {
          throw new Error('[miniforge-nlp] pos returned invalid token assertion');
        }
        return token as NlpPosResponse['token_assertions'][number];
      });
      return {
        source: raw.source,
        coordinate_basis: 'UTF8_BYTES',
        sizeLimit: sizeLimitReceipt(text, POS_MAX_CHARS),
        token_assertions: tokenAssertions,
        noun_phrase_spans: raw.noun_phrase_spans as NlpPosResponse['noun_phrase_spans'],
        dependency_edges: raw.dependency_edges as NlpPosResponse['dependency_edges'],
      };
    },

    async extract(req) {
      if (req.groundedExtractionRequired === true) await requireGroundedRuntimeBinding(url);
      const response = await fetch(`${url}/extract`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          text: req.text,
          source_type: req.sourceType ?? 'plain_text',
          extraction_mode: req.extractionMode ?? 'full',
          document_id: req.documentId ?? req.packetKey ?? `doc-${Date.now()}`,
          source_ref: req.sourceRef,
          packet_key: req.packetKey,
          language: req.language,
          model_id: req.modelId,
          max_chars: req.maxChars ?? 50_000,
          passes: req.passes ?? [],
          grounded_extraction_required: req.groundedExtractionRequired ?? false,
        }),
        signal: AbortSignal.timeout(30_000),
      });

      if (!response.ok) {
        cachedHealthy = false;
        healthCacheTs = Date.now();
        throw new Error(`[miniforge-nlp] extract failed: ${response.status} ${response.statusText}`);
      }

      const raw = (await readJson(response)) as Partial<NlpExtractResponse>;
      return {
        document_id: raw.document_id ?? req.documentId ?? req.packetKey ?? `doc-${Date.now()}`,
        structure: (raw.structure ?? {}) as Record<string, unknown>,
        entities: Array.isArray(raw.entities) ? raw.entities : [],
        metadata: (raw.metadata ?? {}) as Record<string, unknown>,
        processing_time: Number(raw.processing_time ?? 0),
      };
    },

    async astChunk(req) {
      const response = await fetch(`${url}/ast/chunk`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(req),
        signal: AbortSignal.timeout(15_000),
      });
      const raw = (await readJson(response)) as Partial<AtlasStructuralEvidence>;
      if (!response.ok) {
        // Surface the actual FastAPI error body (e.g. Pydantic validation
        // detail like `source` exceeding max_length) rather than just the
        // status line -- the body was already parsed above, don't discard it.
        const detail = JSON.stringify(raw).slice(0, 500);
        throw new Error(`[miniforge-nlp] ast/chunk failed: ${response.status} ${response.statusText} ${detail}`);
      }
      if (raw.schema !== 'atlas.ast.evidence.v1' || !Array.isArray(raw.chunks)) {
        throw new Error('[miniforge-nlp] ast/chunk returned an invalid atlas.ast.evidence.v1 payload');
      }
      if (raw.source_revision !== req.sourceRevision) {
        throw new Error('[miniforge-nlp] ast/chunk source_revision does not match the request correlation token');
      }
      if (raw.file_path !== req.filePath) {
        throw new Error('[miniforge-nlp] ast/chunk file_path does not match the requested source reference');
      }
      if (req.sourceRef !== undefined && raw.source_ref !== req.sourceRef) {
        throw new Error('[miniforge-nlp] ast/chunk source_ref does not match the canonical source binding');
      }
      if (req.workspaceRevision !== undefined && raw.workspace_revision !== req.workspaceRevision) {
        throw new Error('[miniforge-nlp] ast/chunk workspace_revision does not match the request correlation identity');
      }
      // Fail closed: a partial AST scan is never returned as complete evidence.
      // A missing receipt (older sidecar) is treated as incomplete.
      const scanCompleteness = (raw as { scan_completeness?: string }).scan_completeness;
      if (scanCompleteness !== 'COMPLETE') {
        const scanFailure = (raw as { scan_failure?: string | null }).scan_failure;
        throw new Error(
          `[miniforge-nlp] ast/chunk scan incomplete: ${scanCompleteness ?? 'MISSING_RECEIPT'}${scanFailure ? ` — ${scanFailure}` : ''}`,
        );
      }
      const parserObservation = raw.parser_observation == null
        ? undefined : AstParserObservationSchema.parse(raw.parser_observation);
      if (parserObservation && (
        parserObservation.utf8_byte_length !== new TextEncoder().encode(req.source).byteLength
        || parserObservation.source_sha256 !== createHash('sha256').update(req.source, 'utf8').digest('hex')
      )) {
        throw new Error('[miniforge-nlp] ast/chunk parser observation source bytes mismatch');
      }
      const provenanceBindings = raw.provenance_bindings == null
        ? undefined : z.array(AstChunkProvenanceBindingSchema).parse(raw.provenance_bindings);
      const chunks: AtlasStructuralEvidenceChunk[] = raw.chunks.map((chunk) => ({
        upstream_chunk_id: chunk.upstream_chunk_id,
        upstream_node_id: chunk.upstream_node_id,
        upstream_file_id: chunk.upstream_file_id,
        upstream_symbol_id: chunk.upstream_symbol_id,
        node_type: String(chunk.node_type),
        kind: String(chunk.kind),
        name: chunk.name ?? null,
        parent_route: Array.isArray(chunk.parent_route) ? chunk.parent_route.map(String) : undefined,
        parent_context: chunk.parent_context ?? null,
        signature_text: typeof chunk.signature_text === 'string' ? chunk.signature_text : null,
        syntax_ancestry: Array.isArray(chunk.syntax_ancestry) ? chunk.syntax_ancestry.map((node) => ({
          node_type: String(node.node_type ?? ''),
          start_byte: Number(node.start_byte),
          end_byte: Number(node.end_byte),
        })) : [],
        cst_token_spans: Array.isArray(chunk.cst_token_spans)
          ? chunk.cst_token_spans.map((token) => CstConcreteTokenSpanSchema.parse(token)) : undefined,
        cst_token_span_status: chunk.cst_token_span_status === 'COMPLETE'
          || chunk.cst_token_span_status === 'TRUNCATED'
          || chunk.cst_token_span_status === 'UNAVAILABLE' ? chunk.cst_token_span_status : undefined,
        cst_parser_engine: chunk.cst_parser_engine ?? null,
        cst_parser_version: chunk.cst_parser_version ?? null,
        start_byte: Number(chunk.start_byte),
        end_byte: Number(chunk.end_byte),
        start_line: Number(chunk.start_line),
        start_column: Number(chunk.start_column),
        end_line: Number(chunk.end_line),
        end_column: Number(chunk.end_column),
        calls: Array.isArray(chunk.calls) ? chunk.calls.map(String) : [],
        imports: Array.isArray(chunk.imports) ? chunk.imports.map(String) : [],
        exports: Array.isArray(chunk.exports) ? chunk.exports.map(String) : [],
      }));
      if (provenanceBindings && provenanceBindings.length !== chunks.length) {
        throw new Error('[miniforge-nlp] ast/chunk provenance binding count does not match chunks');
      }
      const sourceBytes = new TextEncoder().encode(req.source);
      chunks.forEach((chunk, index) => {
        if (chunk.cst_token_span_status === 'COMPLETE' || chunk.cst_token_span_status === 'TRUNCATED') {
          if (!chunk.cst_parser_engine || !chunk.cst_parser_version || !chunk.cst_token_spans?.length) {
            throw new Error(`[miniforge-nlp] ast/chunk CST token identity is incomplete at chunk ${index}`);
          }
          for (const token of chunk.cst_token_spans) {
            if (token.byte_start < chunk.start_byte || token.byte_end <= token.byte_start || token.byte_end > chunk.end_byte) {
              throw new Error(`[miniforge-nlp] ast/chunk CST token span is outside chunk ${index}`);
            }
            const tokenDigest = createHash('sha256').update(sourceBytes.subarray(token.byte_start, token.byte_end)).digest('hex');
            if (tokenDigest !== token.text_sha256) {
              throw new Error(`[miniforge-nlp] ast/chunk CST token digest mismatch at chunk ${index}`);
            }
          }
        }
        const binding = provenanceBindings?.[index];
        if (binding && (
          binding.source_ref !== (raw.source_ref ?? null)
          || binding.source_revision !== raw.source_revision
          || binding.workspace_revision !== (raw.workspace_revision ?? null)
          || binding.node_id !== (chunk.upstream_node_id ?? null)
          || binding.parser_engine !== String(raw.engine ?? 'unknown')
          || binding.parser_version !== String(raw.engine_version ?? 'unknown')
          || binding.byte_start !== chunk.start_byte
          || binding.byte_end !== chunk.end_byte
          || binding.cst_parser_engine !== (chunk.cst_parser_engine ?? null)
          || binding.cst_parser_version !== (chunk.cst_parser_version ?? null)
        )) {
          throw new Error(`[miniforge-nlp] ast/chunk provenance binding identity mismatch at chunk ${index}`);
        }
        if ((chunk.cst_token_span_status === 'COMPLETE' || chunk.cst_token_span_status === 'TRUNCATED') && !binding) {
          throw new Error(`[miniforge-nlp] ast/chunk CST tokens lack provenance binding at chunk ${index}`);
        }
      });
      return {
        schema: raw.schema,
        engine: String(raw.engine ?? 'unknown'),
        engine_version: String(raw.engine_version ?? 'unknown'),
        language: String(raw.language ?? req.language),
        file_path: raw.file_path,
        source_revision: raw.source_revision,
        source_ref: raw.source_ref ?? null,
        workspace_revision: raw.workspace_revision ?? null,
        chunks,
        provenance_bindings: provenanceBindings,
        edges: Array.isArray(raw.edges) ? raw.edges.map((edge) => ({
          from_evidence_key: String(edge.from_evidence_key ?? ''),
          to_evidence_key: String(edge.to_evidence_key ?? ''),
          type: edge.type as AtlasStructuralEvidenceEdge['type'],
          evidence_start_line: Number(edge.evidence_start_line ?? 1),
          evidence_start_column: Number(edge.evidence_start_column ?? 0),
          evidence_end_line: Number(edge.evidence_end_line ?? edge.evidence_start_line ?? 1),
          evidence_end_column: Number(edge.evidence_end_column ?? 0),
          resolved: Boolean(edge.resolved),
          resolution: edge.resolution ?? null,
          occurrence_positions: parseOccurrencePositions(edge.occurrence_positions),
          occurrence_byte_spans: parseOccurrenceByteSpans(edge.occurrence_byte_spans, req.source),
        })) : [],
        diagnostics: Array.isArray(raw.diagnostics) ? raw.diagnostics.map(String) : [],
        error_tag: raw.error_tag === 'ChunkingError' || raw.error_tag === 'UnsupportedLanguageError' ? raw.error_tag : null,
        syntax_status: raw.syntax_status === 'RECOVERED_WITH_ERRORS'
          || parserObservation?.root_has_error || (parserObservation?.error_node_count ?? 0) > 0
          || (parserObservation?.missing_node_count ?? 0) > 0 ? 'RECOVERED_WITH_ERRORS' : 'CLEAN',
        scan_completeness: 'COMPLETE',
        ...(parserObservation ? { parser_observation: parserObservation } : {}),
      };
    },
  };
}
