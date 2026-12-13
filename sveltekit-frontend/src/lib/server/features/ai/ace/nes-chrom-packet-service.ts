import { createHash } from 'node:crypto';
import { db } from '$lib/server/db/client.js';
import { nesChromPackets, nesChromKagDagHits } from '$lib/server/db/schema/nes-chrom-packets.js';

export const DEFAULT_NES_CHROM_MODEL = 'gemma4-legal-iq4xs-direct.gguf';

export interface NesChromPacketInput {
  queryHash: string;
  chunkId: string;
  sourceRef: string;
  sourceRefs?: string[];
  sourceRevision?: string | null;
  representationId?: string | null;
  packetGeneration?: number | null;
  featureId: string;
  summary?: string | null;
  payload?: Record<string, unknown>;
  embedding?: number[] | Float32Array | null;
  kagDagRunId?: string | null;
  kagNodeKey?: string | null;
  tokenBudget?: number | null;
  model?: string | null;
  lane?: string | null;
  qdrantPointId?: string | null;
}

export interface NesChromKagDagHitInput {
  runId?: string | null;
  chunkId: string;
  sourceRef: string;
  hitType?: string;
  score?: number | null;
  nodeKey?: string | null;
  evidence?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

type DbExecutor = Pick<typeof db, 'insert'>;

export function buildNesChromPacketKey(
  input: Pick<
    NesChromPacketInput,
    'queryHash' | 'featureId' | 'chunkId' | 'sourceRevision' | 'representationId' | 'model' | 'packetGeneration'
  >,
): string {
  const digest = createHash('sha256')
    .update(
      JSON.stringify([
        input.featureId,
        input.queryHash,
        input.chunkId,
        input.sourceRevision ?? null,
        input.representationId ?? null,
        input.model ?? DEFAULT_NES_CHROM_MODEL,
        input.packetGeneration ?? 1,
      ]),
    )
    .digest('hex')
    .slice(0, 24);
  return `nes:${input.featureId}:${digest}`;
}

export async function persistNesChromPacket(
  input: NesChromPacketInput,
  executor: DbExecutor = db,
): Promise<{ packetId: string; packetKey: string }> {
  const model = input.model ?? DEFAULT_NES_CHROM_MODEL;
  const packetKey = buildNesChromPacketKey({ ...input, model });
  const sourceRefs = Array.from(new Set([input.sourceRef, ...(input.sourceRefs ?? [])].map((value) => String(value).trim()).filter(Boolean)));
  const packet = {
    packetKey,
    queryHash: input.queryHash,
    chunkId: input.chunkId,
    sourceRef: input.sourceRef,
    sourceRefs,
    featureId: input.featureId,
    packetType: 'nes_chrom',
    lane: input.lane ?? 'semantic_packet',
    model,
    summary: input.summary ?? null,
    payload: {
      ...(input.payload ?? {}),
      sourceRefs,
      sourceRevision: input.sourceRevision ?? null,
      representationId: input.representationId ?? null,
      packetGeneration: input.packetGeneration ?? 1,
      queryHash: input.queryHash,
      featureId: input.featureId,
      chunkId: input.chunkId,
      qdrantPointId: input.qdrantPointId ?? null,
    },
    embedding: input.embedding ?? null,
    qdrantPointId: input.qdrantPointId ?? null,
    kagDagRunId: input.kagDagRunId ?? null,
    kagNodeKey: input.kagNodeKey ?? null,
    tokenBudget: input.tokenBudget ?? null,
  };

  const [row] = await executor
    .insert(nesChromPackets)
    .values(packet as any)
    .onConflictDoUpdate({
      target: nesChromPackets.packetKey,
      set: {
        summary: packet.summary,
        payload: packet.payload,
        sourceRefs: packet.sourceRefs,
        embedding: packet.embedding,
        model: packet.model,
        lane: packet.lane,
        qdrantPointId: packet.qdrantPointId,
        kagDagRunId: packet.kagDagRunId,
        kagNodeKey: packet.kagNodeKey,
        tokenBudget: packet.tokenBudget,
        updatedAt: new Date(),
      } as any,
    })
    .returning({ id: nesChromPackets.id, packetKey: nesChromPackets.packetKey });

  return {
    packetId: row.id,
    packetKey: row.packetKey,
  };
}

export async function persistNesChromKagDagHit(
  input: NesChromKagDagHitInput & { packetId: string },
  executor: DbExecutor = db,
): Promise<void> {
  await executor
    .insert(nesChromKagDagHits)
    .values({
      packetId: input.packetId as any,
      runId: input.runId ?? null,
      chunkId: input.chunkId,
      sourceRef: input.sourceRef,
      hitType: input.hitType ?? 'context',
      score: input.score ?? null,
      nodeKey: input.nodeKey ?? null,
      evidence: input.evidence ?? {},
      metadata: input.metadata ?? {},
    });
}

export async function persistNesChromPacketWithHits(
  input: NesChromPacketInput,
  hits: NesChromKagDagHitInput[] = [],
  executor: typeof db = db,
): Promise<{ packetId: string; packetKey: string; persistedHitCount: number }> {
  return executor.transaction(async (tx) => {
    const packet = await persistNesChromPacket(input, tx);
    for (const hit of hits) {
      await persistNesChromKagDagHit(
        {
          ...hit,
          packetId: packet.packetId,
        },
        tx,
      );
    }
    return { ...packet, persistedHitCount: hits.length };
  });
}
