import { z } from 'zod';
import { canonicalSha256V1 } from '../prefill/canonical-hash-v1.js';

const sha256Revision = z.string().regex(/^sha256:[a-f0-9]{64}$/);

export const RepresentationFamilyV1Schema = z.enum([
  'SEMANTIC_EMBEDDING',
  'AUTOENCODER_LATENT',
  'LINEAR_PROJECTION',
  'CLUSTER_ASSIGNMENT',
  'TOPOLOGY_COORDINATE',
]);

export type RepresentationFamilyV1 = z.infer<typeof RepresentationFamilyV1Schema>;

export const PcaSvdProvenanceSchema = z
  .object({
    basisRevision: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    trainingCohortRevision: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    meanDigest: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    componentsDigest: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  })
  .strict();

export const ManifoldPca4V1Schema = z.object({
  schema: z.literal('atlas.manifold-pca4.v1'),
  representationId: z.literal('manifold_pca_4'),
  representationRevision: sha256Revision,
  canonicalCandidateId: z.string().min(1),
  workspaceRevision: sha256Revision,
  candidateRevision: sha256Revision,
  inputArtifactRef: z.string().min(1),
  inputArtifactRevision: sha256Revision,
  pcaProvenance: PcaSvdProvenanceSchema,
  pcaCoordinates: z.tuple([z.number().finite(), z.number().finite(), z.number().finite(), z.number().finite()]),
  outputChecksum: sha256Revision,
  canonicalAuthority: z.literal(false),
}).strict();

export const SOMAssignmentV1Schema = z.object({
  schema: z.literal('atlas.som-assignment.v1'),
  canonicalCandidateId: z.string().min(1),
  candidateOrdinal: z.number().int().nonnegative(),
  candidateSnapshotRevision: z.string().min(1),
  ordinalMapChecksum: sha256Revision,
  workspaceRevision: sha256Revision,
  sourceRevision: sha256Revision,
  inputArtifactRef: z.string().min(1),
  inputArtifactChecksum: sha256Revision,
  inputRepresentationId: z.string().min(1),
  inputRepresentationRevision: sha256Revision,
  somModelRevision: sha256Revision,
  cell: z.object({
    row: z.number().int().nonnegative(),
    column: z.number().int().nonnegative(),
  }).strict(),
  assignmentChecksum: sha256Revision,
  canonicalAuthority: z.literal(false),
}).strict();

export const KMeansAssignmentV1Schema = z.object({
  schema: z.literal('atlas.kmeans-assignment.v1'),
  canonicalCandidateId: z.string().min(1),
  candidateOrdinal: z.number().int().nonnegative(),
  candidateCount: z.number().int().positive(),
  candidateSnapshotRevision: z.string().min(1),
  ordinalMapChecksum: sha256Revision,
  workspaceRevision: sha256Revision,
  sourceRevision: sha256Revision,
  inputArtifactRef: z.string().min(1),
  inputArtifactChecksum: sha256Revision,
  inputRepresentationId: z.string().min(1),
  inputRepresentationRevision: sha256Revision,
  algorithmRevision: sha256Revision,
  parametersChecksum: sha256Revision,
  centroidId: z.string().min(1),
  centroidChecksum: sha256Revision,
  clusterOrdinal: z.number().int().nonnegative(),
  assignmentChecksum: sha256Revision,
  canonicalAuthority: z.literal(false),
}).strict();

export const MlpProvenanceSchema = z
  .object({
    modelRevision: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    trainingCohortRevision: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    featureSchemaRevision: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    optimizerReceipt: z.string().min(1),
  })
  .strict();

export const ClusterCodebookSchema = z
  .object({
    clusterOrdinal: z.number().int().min(0).max(511),
    clusteringMethod: z.enum(['KMEANS', 'SOM', 'VQ']),
    clusteringRevision: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    isSemanticTruth: z.literal(false),
  })
  .strict();

export type PcaSvdProvenance = z.infer<typeof PcaSvdProvenanceSchema>;
export type ManifoldPca4V1 = z.infer<typeof ManifoldPca4V1Schema>;
export type SOMAssignmentV1 = z.infer<typeof SOMAssignmentV1Schema>;
export type KMeansAssignmentV1 = z.infer<typeof KMeansAssignmentV1Schema>;
export type MlpProvenance = z.infer<typeof MlpProvenanceSchema>;
export type ClusterCodebook = z.infer<typeof ClusterCodebookSchema>;

type ManifoldPca4V1BuildInput = Omit<
  ManifoldPca4V1,
  'schema' | 'representationId' | 'representationRevision' | 'outputChecksum' | 'canonicalAuthority'
>;

function manifoldPca4RepresentationRevisionV1(pcaProvenance: PcaSvdProvenance): string {
  return `sha256:${canonicalSha256V1({ representationId: 'manifold_pca_4', pcaProvenance })}`;
}

function manifoldPca4OutputChecksumV1(
  body: Omit<ManifoldPca4V1, 'outputChecksum'>,
): string {
  return `sha256:${canonicalSha256V1(body)}`;
}

/** Build a candidate-bound PCA4 result; caller must supply every canonical lineage binding. */
export function buildManifoldPca4V1(input: ManifoldPca4V1BuildInput): ManifoldPca4V1 {
  const body = ManifoldPca4V1Schema.omit({ representationRevision: true, outputChecksum: true }).parse({
    schema: 'atlas.manifold-pca4.v1',
    representationId: 'manifold_pca_4',
    canonicalCandidateId: input.canonicalCandidateId,
    workspaceRevision: input.workspaceRevision,
    candidateRevision: input.candidateRevision,
    inputArtifactRef: input.inputArtifactRef,
    inputArtifactRevision: input.inputArtifactRevision,
    pcaProvenance: input.pcaProvenance,
    pcaCoordinates: input.pcaCoordinates,
    canonicalAuthority: false,
  });
  const representationRevision = manifoldPca4RepresentationRevisionV1(body.pcaProvenance);
  const checksumBody = { ...body, representationRevision };
  return ManifoldPca4V1Schema.parse({
    ...checksumBody,
    representationRevision,
    outputChecksum: manifoldPca4OutputChecksumV1(checksumBody),
  });
}

export function assertManifoldPca4V1(value: ManifoldPca4V1): ManifoldPca4V1 {
  const record = ManifoldPca4V1Schema.parse(value);
  if (record.representationRevision !== manifoldPca4RepresentationRevisionV1(record.pcaProvenance)) {
    throw new Error('MANIFOLD_PCA4_REPRESENTATION_REVISION_MISMATCH');
  }
  const { outputChecksum, ...body } = record;
  if (outputChecksum !== manifoldPca4OutputChecksumV1(body)) {
    throw new Error('MANIFOLD_PCA4_OUTPUT_CHECKSUM_MISMATCH');
  }
  return record;
}

export function buildKMeansAssignmentV1(
  input: Omit<KMeansAssignmentV1, 'schema' | 'assignmentChecksum' | 'canonicalAuthority'>,
): KMeansAssignmentV1 {
  if (input.candidateOrdinal >= input.candidateCount) {
    throw new Error('KMEANS_ASSIGNMENT_ORDINAL_OUT_OF_RANGE');
  }
  const body = {
    schema: 'atlas.kmeans-assignment.v1' as const,
    canonicalCandidateId: input.canonicalCandidateId,
    candidateOrdinal: input.candidateOrdinal,
    candidateCount: input.candidateCount,
    candidateSnapshotRevision: input.candidateSnapshotRevision,
    ordinalMapChecksum: input.ordinalMapChecksum,
    workspaceRevision: input.workspaceRevision,
    sourceRevision: input.sourceRevision,
    inputArtifactRef: input.inputArtifactRef,
    inputArtifactChecksum: input.inputArtifactChecksum,
    inputRepresentationId: input.inputRepresentationId,
    inputRepresentationRevision: input.inputRepresentationRevision,
    algorithmRevision: input.algorithmRevision,
    parametersChecksum: input.parametersChecksum,
    centroidId: input.centroidId,
    centroidChecksum: input.centroidChecksum,
    clusterOrdinal: input.clusterOrdinal,
    canonicalAuthority: false as const,
  };
  return KMeansAssignmentV1Schema.parse({
    ...body,
    assignmentChecksum: `sha256:${canonicalSha256V1(body)}`,
  });
}

export function assertKMeansAssignmentV1(value: KMeansAssignmentV1): KMeansAssignmentV1 {
  const assignment = KMeansAssignmentV1Schema.parse(value);
  if (assignment.candidateOrdinal >= assignment.candidateCount) {
    throw new Error('KMEANS_ASSIGNMENT_ORDINAL_OUT_OF_RANGE');
  }
  const { assignmentChecksum, ...body } = assignment;
  if (`sha256:${canonicalSha256V1(body)}` !== assignmentChecksum) {
    throw new Error('KMEANS_ASSIGNMENT_CHECKSUM_MISMATCH');
  }
  return assignment;
}
