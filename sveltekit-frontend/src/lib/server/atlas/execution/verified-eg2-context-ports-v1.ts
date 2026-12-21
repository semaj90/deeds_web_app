import { createHash } from 'node:crypto';
import { createVerifiedContextServiceV1, type VerifiedContextServicePortsV1 } from './verified-context-service-v1.js';
import { resolveVerifiedEg2QueryV1, type VerifiedEg2QueryConfigV1 } from './verified-eg2-query-provider-v1.js';
import { scoreQualifiedEg2CandidatesV1 } from '../openspec-board/qualified-eg2-candidate-scores-v1.js';
import type { CanonicalEg2EvidenceV1, ProvenChunkReadbackV1 } from '../openspec-board/task-to-ace-vertical-slice-v1.js';
import { compileCandidateOrdinalBitsetGateV1, composeCandidateOrdinalEligibilityV1 } from '../features/candidate-ordinal-bitset-selection-v1.js';

type Ports = VerifiedContextServicePortsV1;
type TopKInput = NonNullable<Awaited<ReturnType<Ports['retrieveTopKInput']>>>;
type QueryResult = NonNullable<Awaited<ReturnType<typeof resolveVerifiedEg2QueryV1>>>;

/**
 * Request-local composition. The retrieval producer receives the exact vector
 * whose digest is admitted by the context service. It must return its own
 * queryRepresentationBinding after actually using that vector for features.
 */
export function createVerifiedEg2ContextServiceV1(input: {
  ports: Omit<Ports, 'resolveQueryRepresentation' | 'retrieveTopKInput'>;
  queryConfig: VerifiedEg2QueryConfigV1;
  retrieve: (args: Parameters<Ports['retrieveTopKInput']>[0] & { queryVector: readonly number[]; expectedQueryVectorSha256: string }) => Promise<TopKInput | null>;
  /** Independently read the selected canonical chunks under the same authorized scope. */
  readDocuments: (args: { scope: Parameters<Ports['retrieveTopKInput']>[0]['scope']; ordinalMap: TopKInput['ordinalMap']; signal?: AbortSignal }) => Promise<{
    chunks: readonly ProvenChunkReadbackV1[];
    proofs: ReadonlyMap<string, CanonicalEg2EvidenceV1>;
    representationRevision: string;
    modelArtifactSha256: string;
    tokenizerSha256: string;
  } | null>;
  /** Optional server-owned, freshly authorized prefill masks for this exact snapshot. */
  resolvePrefillEligibility?: (args: {
    scope: Parameters<Ports['retrieveTopKInput']>[0]['scope']; search: TopKInput; signal?: AbortSignal;
  }) => Promise<Omit<Parameters<typeof composeCandidateOrdinalEligibilityV1>[0], 'ordinalMap'> | null>;
  resolveQuery?: typeof resolveVerifiedEg2QueryV1;
}) {
  return {
    async execute(actorId: string | null, request: unknown, signal?: AbortSignal) {
      let bound: QueryResult | null = null;
      const service = createVerifiedContextServiceV1({
        ...input.ports,
        resolveQueryRepresentation: async ({ request, signal }) => {
          const resolved = await (input.resolveQuery ?? resolveVerifiedEg2QueryV1)(request.query, input.queryConfig, undefined, signal);
          if (resolved) {
            if (resolved.vector.length !== 768 || resolved.vector.some(v => !Number.isFinite(v))) {
              bound = null;
              return null;
            }
            // Own the bytes and identity before yielding to any retrieval provider.
            // Providers must never be able to change the vector used for scoring.
            bound = { representation: Object.freeze({ ...resolved.representation }),
              vector: Object.freeze([...resolved.vector]) as unknown as number[] };
            const bytes = Buffer.alloc(768 * 4);
            bound.vector.forEach((v, i) => bytes.writeFloatLE(v, i * 4));
            let normSquared = 0;
            for (let i = 0; i < 768; i++) {
              const value = bytes.readFloatLE(i * 4);
              normSquared += value * value;
            }
            if (!Number.isFinite(normSquared) || Math.abs(normSquared - 1) > 0.002
              || createHash('sha256').update(bytes).digest('hex') !== bound.representation.vectorDigest) {
              bound = null;
              return null;
            }
          }
          return bound?.representation ?? null;
        },
        retrieveTopKInput: async args => {
          if (!bound || bound.representation.queryDigest !== args.queryRepresentation.queryDigest
            || bound.representation.vectorDigest !== args.queryRepresentation.vectorDigest) return null;
          const retrieved = await input.retrieve({ ...args, queryVector: bound.vector,
            expectedQueryVectorSha256: `sha256:${bound.representation.vectorDigest}` });
          if (!retrieved) return null;
          if (args.signal?.aborted) return null;
          const documents = await input.readDocuments({ scope: args.scope, ordinalMap: retrieved.ordinalMap, signal: args.signal });
          if (!documents || documents.representationRevision !== retrieved.representationRevision) return null;
          // The final evidence fetch must use the independently verified spans.
          // A retrieval adapter may otherwise substitute a different valid span
          // from the same source after the document lineage check.
          const verifiedSpans = new Map(documents.chunks.map(chunk => [chunk.canonicalChunkId, chunk]));
          const sourceRevisions = new Map<string, string>();
          for (const chunk of documents.chunks) {
            if (!chunk.sourceSpan || chunk.sourceSpan.unit !== 'bytes' || !chunk.diskSha256Matched
              || (sourceRevisions.has(chunk.sourceRef) && sourceRevisions.get(chunk.sourceRef) !== chunk.sourceRevision)) return null;
            sourceRevisions.set(chunk.sourceRef, chunk.sourceRevision);
          }
          const sourcePort = retrieved.sourceFetchPort;
          const candidates = new Map(retrieved.ordinalMap.candidates.map(c => [c.canonicalId, c]));
          if (documents.chunks.length !== candidates.size || documents.chunks.some(chunk => {
            const candidate = candidates.get(chunk.canonicalChunkId);
            return !candidate || candidate.packetKey !== chunk.packetKey || candidate.sourceRef !== chunk.sourceRef
              || candidate.sourceRevision !== chunk.sourceRevision || !args.scope.allowedSourceRefs.includes(chunk.sourceRef);
          })) return null;
          const scores = scoreQualifiedEg2CandidatesV1({ query: {
            query: args.request.query, vector: bound.vector, representation: bound.representation,
            documentModelArtifactSha256: documents.modelArtifactSha256, documentTokenizerSha256: documents.tokenizerSha256,
            documentRepresentationRevision: documents.representationRevision,
          }, workspaceRevision: args.scope.workspaceRevision, representationRevision: documents.representationRevision,
          chunks: documents.chunks, proofs: documents.proofs });
          if (retrieved.snapshot.rows.length !== scores.size || retrieved.snapshot.rows.some(row => {
            const score = scores.get(row.canonicalId);
            return score === undefined || row.semanticRelevance === null || !Number.isFinite(row.semanticRelevance)
              || Math.abs(row.semanticRelevance - score) > 1e-6 || !row.laneMask.includes('semantic');
          })) return null;
          let candidateOrdinals = retrieved.candidateOrdinals;
          if (input.resolvePrefillEligibility) {
            const masks = await input.resolvePrefillEligibility({ scope: args.scope, search: retrieved, signal: args.signal });
            if (!masks || args.signal?.aborted) return null;
            const selection = composeCandidateOrdinalEligibilityV1({ ...masks, ordinalMap: retrieved.ordinalMap });
            const gate = compileCandidateOrdinalBitsetGateV1({ ordinalMap: retrieved.ordinalMap, selection });
            const requested = candidateOrdinals ?? retrieved.ordinalMap.candidates.map(c => c.candidateOrdinal);
            candidateOrdinals = gate.filterTileOrdinals(requested, requested.length);
            if (!candidateOrdinals.length) return null;
          }
          return { ...retrieved, ...(candidateOrdinals ? { candidateOrdinals } : {}), sourceFetchPort: {
            readBytes(sourceRef) {
              const revision = sourceRevisions.get(sourceRef);
              if (!revision || args.signal?.aborted) return null;
              const bytes = sourcePort.readBytes(sourceRef);
              if (!bytes || `sha256:${createHash('sha256').update(bytes).digest('hex')}` !== revision) return null;
              return bytes;
            },
            lookupSpan(candidate) {
              const chunk = verifiedSpans.get(candidate.canonicalId);
              const ordinal = retrieved.ordinalMap.candidates[candidate.ordinal];
              if (!chunk?.sourceSpan || !ordinal || ordinal.canonicalId !== candidate.canonicalId
                || ordinal.packetKey !== candidate.packetKey || ordinal.treeNodeId !== candidate.treeNodeId
                || ordinal.symbolVersionId !== candidate.symbolVersionId || chunk.packetKey !== candidate.packetKey
                || chunk.sourceRef !== ordinal.sourceRef || chunk.sourceRevision !== ordinal.sourceRevision) return null;
              return { sourceRef: chunk.sourceRef, ...chunk.sourceSpan };
            },
          } };
        },
      });
      return service.execute(actorId, request, signal);
    },
  };
}
