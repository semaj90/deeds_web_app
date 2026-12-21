import { createHash } from 'node:crypto';
import { z } from 'zod';

/**
 * HEADROOM-V2-01: Fail-closed, UTF-8 byte-budgeted LangGraph bridge adapter.
 *
 * Replaces character-length truncation assumptions from legacy `langgraph-bridge.ts`
 * with strict UTF-8 byte budgets, pinned identity/DAG/evidence refs, and forbidden-key
 * rejection. Never mutates canonical truth or silently drops pinned provenance.
 */

const FORBIDDEN_KEYS = new Set([
  'hiddenthoughts',
  'chainofthought',
  'kv_cache',
  'kvcache',
  'tensor',
  'reasoning_content',
]);

function assertNoForbiddenKeys(value: unknown, path = '$'): void {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    value.forEach((item, idx) => assertNoForbiddenKeys(item, `${path}[${idx}]`));
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    const normalized = key.toLowerCase().replace(/[-_]/g, '');
    if (FORBIDDEN_KEYS.has(normalized)) {
      throw new Error(`HEADROOM_V2_FORBIDDEN_KEY:${path}.${key}`);
    }
    assertNoForbiddenKeys(child, `${path}.${key}`);
  }
}

function truncateUtf8Safe(text: string, maxBytes: number): { text: string; truncated: boolean } {
  const full = Buffer.from(text, 'utf8');
  if (full.byteLength <= maxBytes) {
    return { text, truncated: false };
  }
  // Slice at UTF-8 codepoint boundary (never emit lone replacement bytes).
  let end = maxBytes;
  while (end > 0 && (full[end]! & 0b1100_0000) === 0b1000_0000) {
    end -= 1;
  }
  return { text: full.subarray(0, end).toString('utf8'), truncated: true };
}

export const HeadroomV2ConfigSchema = z.object({
  maxStateBytes: z.number().int().min(256).max(1_048_576).default(32_768),
  maxResultBytes: z.number().int().min(128).max(524_288).default(12_288),
  overflowMode: z.enum(['error', 'truncate_excerpt_only']).default('error'),
}).strict();

export type HeadroomV2Config = z.infer<typeof HeadroomV2ConfigSchema>;

export const HeadroomV2IdentityPinSchema = z.object({
  runId: z.string().trim().min(1).max(128),
  workspaceRevision: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  dagNodeId: z.string().trim().min(1).max(128),
  sourceRevision: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  evidenceRefs: z.array(z.string().trim().min(1)).min(1).max(64),
}).strict();

export type HeadroomV2IdentityPin = z.infer<typeof HeadroomV2IdentityPinSchema>;

export interface HeadroomV2AdmittedEnvelope {
  readonly schema: 'atlas.headroom-v2-envelope.v1';
  readonly identity: HeadroomV2IdentityPin;
  readonly toolName: string;
  readonly excerpt: string;
  readonly excerptUtf8Bytes: number;
  readonly truncated: boolean;
  readonly envelopeUtf8Bytes: number;
  readonly envelopeChecksum: string;
  readonly canonicalAuthority: false;
  readonly writesPerformed: false;
}

export function admitToolResultHeadroomV2(input: {
  identity: HeadroomV2IdentityPin;
  toolName: string;
  excerpt: string;
  metadata?: Record<string, unknown>;
  config?: Partial<HeadroomV2Config>;
}): HeadroomV2AdmittedEnvelope {
  const cfg = HeadroomV2ConfigSchema.parse(input.config ?? {});
  const identity = HeadroomV2IdentityPinSchema.parse(input.identity);
  const toolName = input.toolName.trim();
  if (!toolName) throw new Error('HEADROOM_V2_TOOL_NAME_REQUIRED');
  if (typeof input.excerpt !== 'string') throw new Error('HEADROOM_V2_EXCERPT_INVALID');
  if (input.metadata) assertNoForbiddenKeys(input.metadata, '$.metadata');

  const excerptBytes = Buffer.byteLength(input.excerpt, 'utf8');
  let excerpt = input.excerpt;
  let truncated = false;

  if (excerptBytes > cfg.maxResultBytes) {
    if (cfg.overflowMode === 'error') {
      throw new Error(`HEADROOM_V2_RESULT_BYTE_BUDGET_EXCEEDED:${excerptBytes}>${cfg.maxResultBytes}`);
    }
    const sliced = truncateUtf8Safe(input.excerpt, cfg.maxResultBytes);
    excerpt = sliced.text;
    truncated = sliced.truncated;
  }

  const core = {
    schema: 'atlas.headroom-v2-envelope.v1' as const,
    identity,
    toolName,
    excerpt,
    excerptUtf8Bytes: Buffer.byteLength(excerpt, 'utf8'),
    truncated,
    canonicalAuthority: false as const,
    writesPerformed: false as const,
  };
  const envelopeChecksum = `sha256:${createHash('sha256').update(JSON.stringify(core), 'utf8').digest('hex')}`;
  const fullBytes = Buffer.byteLength(JSON.stringify({ ...core, envelopeChecksum }), 'utf8');
  if (fullBytes > cfg.maxStateBytes) {
    throw new Error(`HEADROOM_V2_STATE_BYTE_BUDGET_EXCEEDED:${fullBytes}>${cfg.maxStateBytes}`);
  }

  return {
    ...core,
    envelopeUtf8Bytes: fullBytes,
    envelopeChecksum,
  };
}
