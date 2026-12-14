import { z } from 'zod';
import { sha256HexSchema } from '../prefill/canonical-hash-v1.js';

const PREFIXED_SHA256_RE = /^sha256:[a-f0-9]{64}$/i;

export const AtlasBufferDescriptorV1Schema = z.object({
  schema: z.literal('atlas.buffer-descriptor.v1'),
  bufferId: z.string().regex(/^[a-z0-9][a-z0-9._-]*$/),
  generation: z.number().int().nonnegative(),
  device: z.enum(['cpu_host', 'cpu_pinned', 'cuda:0']),
  dtype: z.enum(['float32', 'float16', 'bfloat16', 'int8', 'uint32', 'uint16']),
  shape: z.array(z.number().int().positive()).min(1).max(4),
  layout: z.enum(['row-major', 'column-major', 'csr']),
  byteLength: z.number().int().positive(),
  normalized: z.boolean(),
  readOnly: z.boolean(),
  representationId: z.string().min(1),
  corpusRevision: z.string().regex(PREFIXED_SHA256_RE),
  ordinalDictionaryRevision: z.string().regex(PREFIXED_SHA256_RE),
  contentSha256: z.union([sha256HexSchema, z.string().regex(PREFIXED_SHA256_RE)]),
  leaseGeneration: z.number().int().nonnegative(),
  ownership: z.literal('GOVERNED_COMPUTE_CONTEXT'),
}).strict();
export type AtlasBufferDescriptorV1 = z.infer<typeof AtlasBufferDescriptorV1Schema>;

export class AtlasBufferRegistryV1 {
  private readonly entries = new Map<string, { descriptor: AtlasBufferDescriptorV1; refCount: number }>();

  register(raw: AtlasBufferDescriptorV1): AtlasBufferDescriptorV1 {
    const desc = AtlasBufferDescriptorV1Schema.parse(raw);
    const existing = this.entries.get(desc.bufferId);
    if (existing && desc.generation <= existing.descriptor.generation && desc.contentSha256 !== existing.descriptor.contentSha256) {
      throw new Error(`BUFFER_STALE_GENERATION:${desc.bufferId}`);
    }
    this.entries.set(desc.bufferId, { descriptor: desc, refCount: existing?.refCount ?? 0 });
    return desc;
  }

  acquire(input: {
    bufferId: string;
    expectedGeneration: number;
    expectedContentSha256: string;
    expectedCorpusRevision: string;
    expectedLeaseGeneration: number;
  }): AtlasBufferDescriptorV1 {
    const entry = this.entries.get(input.bufferId);
    if (!entry) throw new Error(`BUFFER_NOT_REGISTERED:${input.bufferId}`);
    const d = entry.descriptor;
    if (d.generation !== input.expectedGeneration) {
      throw new Error(`BUFFER_GENERATION_MISMATCH:${d.generation}!=${input.expectedGeneration}`);
    }
    if (d.contentSha256 !== input.expectedContentSha256) {
      throw new Error(`BUFFER_CONTENT_DIGEST_MISMATCH:${input.bufferId}`);
    }
    if (d.corpusRevision !== input.expectedCorpusRevision) {
      throw new Error(`BUFFER_CORPUS_REVISION_DRIFT:${input.bufferId}`);
    }
    if (d.leaseGeneration !== input.expectedLeaseGeneration) {
      throw new Error(`BUFFER_LEASE_GENERATION_EXPIRED:${input.bufferId}`);
    }
    entry.refCount += 1;
    return d;
  }

  release(bufferId: string): number {
    const entry = this.entries.get(bufferId);
    if (!entry) throw new Error(`BUFFER_NOT_REGISTERED:${bufferId}`);
    if (entry.refCount > 0) entry.refCount -= 1;
    return entry.refCount;
  }

  evict(bufferId: string): void {
    const entry = this.entries.get(bufferId);
    if (!entry) return;
    if (entry.refCount > 0) {
      throw new Error(`BUFFER_IN_FLIGHT_CANNOT_EVICT:${bufferId}:refs=${entry.refCount}`);
    }
    this.entries.delete(bufferId);
  }
}
