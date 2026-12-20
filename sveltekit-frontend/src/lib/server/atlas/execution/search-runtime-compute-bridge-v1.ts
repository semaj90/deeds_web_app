import { createHash } from 'node:crypto';
import {
  composeCandidateOrdinalEligibilityV1,
  selectCandidateFeatureRowsWithOrdinalBitsetV1,
  type CandidateOrdinalBitsetSelectionArtifactV1,
} from '../features/candidate-ordinal-bitset-selection-v1.js';
import { selectCandidateFacetEligibilityV1 } from '../features/candidate-facet-bitsets-v1.js';
import {
  assembleParameterPlanV1,
  type ParameterAssemblyPlanV1,
} from '../parameter-assembly-plan-v1.js';
import {
  validatePacketAssemblyPlanV1,
  type PacketValidationOptionsV1,
  type PacketValidationResultV1,
} from '../packet-validator-v1.js';
import {
  buildTaskScopedEvidenceBriefV1,
  type AuthenticatedTaskScopeV1,
  type TaskEvidenceBriefResultV1,
} from '../context/task-evidence-brief-v1.js';
import {
  buildComputeDescriptorV1,
  encodeComputeDescriptorV1,
  type ComputeDescriptorV1,
} from './compute-descriptor-v1.js';
import type { MessagePackEnvelope } from '../transport/messagepack-transport-v1.js';
import type { TensorArtifactManifestV1 } from '../tensors/tensor-artifact-manifest-v1.js';
import {
  executeSearchRuntimeTopKV1,
  type SearchRuntimeTopKCallerInputV1,
  type SearchRuntimeTopKExecutionResultV1,
} from './search-runtime-topk-caller-v1.js';

export interface SearchRuntimeComputeBridgeResultV1 {
  schema: 'atlas.search-runtime-compute-bridge-result.v1';
  status:
    | 'DESCRIPTOR_VALIDATED'
    | 'BLOCKED_TOPK_VERIFICATION'
    | 'BLOCKED_CONTEXT_ADMISSION'
    | 'BLOCKED_PACKET_VALIDATION';
  executionResult: SearchRuntimeTopKExecutionResultV1;
  descriptors: readonly ComputeDescriptorV1[];
  descriptorEnvelopes: readonly MessagePackEnvelope[];
  assemblyPlan?: ParameterAssemblyPlanV1;
  packetValidation?: PacketValidationResultV1;
  writesPerformed: false;
  canonicalAuthority: false;
}

function buildSealedEnvelopeAssemblyPlanV1(
  descriptors: readonly ComputeDescriptorV1[],
  envelopes: readonly MessagePackEnvelope[],
  expectedRevisions: Record<string, string>,
): { plan: ParameterAssemblyPlanV1; resolvedBuffer: Uint8Array } {
  const alignmentBytes = 16;
  const packetKeys = descriptors.map((d) => d.packetKey);
  const plan = assembleParameterPlanV1({
    planId: `bridge-plan:${descriptors[0]?.requestId ?? 'empty'}`,
    packetKeys,
    revisions: expectedRevisions,
    alignmentBytes,
    sections: envelopes.map((envelope, index) => ({
      kind: 'FEATURE_COLUMN',
      name: `descriptorEnvelope:${descriptors[index]?.packetKey ?? index}`,
      byteLength: envelope.payloadBytes.byteLength,
      checksum: createHash('sha256').update(envelope.payloadBytes).digest('hex'),
    })),
  });
  const resolvedBuffer = new Uint8Array(plan.totalByteLength);
  plan.sections.forEach((section, index) => {
    const bytes = envelopes[index]?.payloadBytes;
    if (bytes) resolvedBuffer.set(bytes, section.offset);
  });
  return { plan, resolvedBuffer };
}

export function executeSearchRuntimeWithComputeBridgeV1(input: {
  search: SearchRuntimeTopKCallerInputV1;
  selection: CandidateOrdinalBitsetSelectionArtifactV1;
  /** Optional server-resolved facet filters and fresh eligibility masks. */
  facetEligibility?: Parameters<typeof selectCandidateFacetEligibilityV1>[0];
  inputArtifactManifest: TensorArtifactManifestV1;
  operation: ComputeDescriptorV1['operation'];
  executorHint: ComputeDescriptorV1['executorHint'];
  assemblyPlan?: {
    plan: ParameterAssemblyPlanV1;
    validation?: PacketValidationOptionsV1;
  };
}): SearchRuntimeComputeBridgeResultV1 {
  const selection = input.facetEligibility
    ? composeCandidateOrdinalEligibilityV1({ ordinalMap: input.search.ordinalMap,
      qualified: input.selection, current: input.facetEligibility.current, authorized: input.facetEligibility.authorized,
      requestedFilters: [selectCandidateFacetEligibilityV1({ ...input.facetEligibility, ordinalMap: input.search.ordinalMap })],
      alternativeLanes: [] })
    : input.selection;
  const eligibleRows = selectCandidateFeatureRowsWithOrdinalBitsetV1({
    ordinalMap: input.search.ordinalMap,
    featureSnapshot: input.search.snapshot,
    selection,
  });
  const eligibleOrdinals = new Set(eligibleRows.map((row) => row.candidateOrdinal));
  const requestedOrdinals = input.search.candidateOrdinals
    ?? input.search.ordinalMap.candidates.map((candidate) => candidate.candidateOrdinal);
  const candidateOrdinals = requestedOrdinals.filter((ordinal) => eligibleOrdinals.has(ordinal));
  if (candidateOrdinals.length === 0) throw new Error('COMPUTE_BRIDGE_NO_ELIGIBLE_TOPK_CANDIDATES');

  const executionResult = executeSearchRuntimeTopKV1({
    ...input.search,
    candidateOrdinals,
  });
  if (executionResult.verification.status !== 'VERIFIED_PASS') {
    return {
      schema: 'atlas.search-runtime-compute-bridge-result.v1',
      status: 'BLOCKED_TOPK_VERIFICATION',
      executionResult,
      descriptors: [],
      descriptorEnvelopes: [],
      writesPerformed: false,
      canonicalAuthority: false,
    };
  }
  if (executionResult.contextManifestAdmission.status !== 'ADMITTED') {
    return {
      schema: 'atlas.search-runtime-compute-bridge-result.v1',
      status: 'BLOCKED_CONTEXT_ADMISSION',
      executionResult,
      descriptors: [],
      descriptorEnvelopes: [],
      writesPerformed: false,
      canonicalAuthority: false,
    };
  }

  const descriptors = executionResult.execution.selected.map((selected) => {
    const candidate = input.search.ordinalMap.candidates[selected.ordinal];
    if (!candidate) throw new Error(`COMPUTE_BRIDGE_TOPK_ORDINAL_NOT_IN_MAP:${selected.ordinal}`);
    if (candidate.canonicalId !== selected.canonicalId || candidate.packetKey === null) {
      throw new Error(`COMPUTE_BRIDGE_TOPK_IDENTITY_MISMATCH:${selected.ordinal}`);
    }
    return buildComputeDescriptorV1({
      packetKey: candidate.packetKey,
      operation: input.operation,
      executorHint: input.executorHint,
      ordinalMap: input.search.ordinalMap,
      featureSnapshot: input.search.snapshot,
      selection,
      inputArtifactManifest: input.inputArtifactManifest,
      topKExecution: executionResult.execution,
    });
  });
  const descriptorEnvelopes = descriptors.map(encodeComputeDescriptorV1);
  const expectedRevisions = Object.fromEntries(
    descriptors.map((descriptor) => [descriptor.packetKey, input.search.snapshot.featureRevision]),
  );
  const expectedOrdinalMap = executionResult.execution.selected.map((selected) => selected.ordinal);
  const actualOrdinalMap = descriptors.map((descriptor) => descriptor.candidateOrdinal);

  const { plan, validationOpts } = input.assemblyPlan
    ? {
        plan: input.assemblyPlan.plan,
        validationOpts: {
          ...input.assemblyPlan.validation,
          sealing: true,
          expectedRevisions,
          expectedOrdinalMap,
          actualOrdinalMap,
        },
      }
    : (() => {
        const sealed = buildSealedEnvelopeAssemblyPlanV1(descriptors, descriptorEnvelopes, expectedRevisions);
        return {
          plan: sealed.plan,
          validationOpts: {
            sealing: true,
            resolvedBuffer: sealed.resolvedBuffer,
            expectedRevisions,
            expectedOrdinalMap,
            actualOrdinalMap,
            requiredRepresentations: sealed.plan.sections.map((section) => section.name),
          },
        };
      })();

  const packetValidation = validatePacketAssemblyPlanV1(plan, validationOpts);
  if (!packetValidation.valid) {
    return {
      schema: 'atlas.search-runtime-compute-bridge-result.v1',
      status: 'BLOCKED_PACKET_VALIDATION',
      executionResult,
      descriptors: [],
      descriptorEnvelopes: [],
      assemblyPlan: plan,
      packetValidation,
      writesPerformed: false,
      canonicalAuthority: false,
    };
  }

  return {
    schema: 'atlas.search-runtime-compute-bridge-result.v1',
    status: 'DESCRIPTOR_VALIDATED',
    executionResult,
    descriptors,
    descriptorEnvelopes,
    assemblyPlan: plan,
    packetValidation,
    writesPerformed: false,
    canonicalAuthority: false,
  };
}

export function buildComputeBridgeEvidenceBriefV1(input: {
  bridgeResult: SearchRuntimeComputeBridgeResultV1;
  taskScope: AuthenticatedTaskScopeV1;
  query: string;
  spansByPacketKey: Readonly<
    Record<
      string,
      {
        symbolId: string;
        spanStartByte: number;
        spanEndByte: number;
        expectedSpanSha256: string;
        resolvedBytes: Uint8Array;
      }
    >
  >;
}): TaskEvidenceBriefResultV1 {
  if (
    input.bridgeResult.status !== 'DESCRIPTOR_VALIDATED' ||
    !input.bridgeResult.packetValidation?.valid
  ) {
    return {
      schema: 'atlas.task-evidence-brief.v1',
      status: 'REJECTED',
      taskId: input.taskScope.taskId,
      actorId: input.taskScope.actorId,
      items: [],
      rejections: [{ packetKey: '*', reasons: ['UNAUTHENTICATED_TASK_SCOPE'] }],
      canonicalAuthority: false,
      writesPerformed: false,
    };
  }

  const scoreByCanonicalId = new Map(
    input.bridgeResult.executionResult.execution.selected.map((s) => [s.canonicalId, s.score]),
  );

  return buildTaskScopedEvidenceBriefV1({
    taskScope: input.taskScope,
    query: input.query,
    candidates: input.bridgeResult.descriptors.map((descriptor) => {
      const span = input.spansByPacketKey[descriptor.packetKey];
      return {
        packetKey: descriptor.packetKey,
        taskId: input.taskScope.taskId,
        symbolId: span?.symbolId ?? descriptor.canonicalId,
        sourceRef: descriptor.sourceRef,
        workspaceRevision: descriptor.workspaceRevision,
        representationRevision: input.taskScope.expectedRepresentationRevision,
        sourceRevision: descriptor.sourceRevision,
        spanStartByte: span?.spanStartByte ?? 0,
        spanEndByte: span?.spanEndByte ?? 0,
        expectedSpanSha256: span?.expectedSpanSha256 ?? '',
        score: scoreByCanonicalId.get(descriptor.canonicalId) ?? null,
        resolvedBytes: span?.resolvedBytes ?? new Uint8Array(0),
      };
    }),
  });
}
