import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AtlasKernelSessionV1Schema,
  assertKernelResponseIsNomination,
  defaultAtlasKernelAccessPolicy,
} from './atlas-kernel-session.js';
import { AtlasKernelWorkerHost } from './atlas-kernel-worker-host.js';
import { ContextToolDagV1Schema } from '../workflow/context-tool-dag-contracts.js';
import {
  buildPrefillArtifactIdentityV1,
  buildPrefillContentIdentityV1,
  buildPrefillReceiptV1,
} from '../prefill/prefill-contracts-v1.js';
import { buildDecoderQualifiedPrefillIdentityV1 } from '../prefill/decoder-qualified-prefill-identity-v1.js';
import { OrnithCacheCapabilityV1Schema } from '../prefill/ornith-cache-capability-v1.js';
import { canonicalSha256V1 } from '../prefill/canonical-hash-v1.js';

const REPO_ROOT = path.resolve(process.cwd(), '..');

const session = AtlasKernelSessionV1Schema.parse({
  schema: 'atlas.kernel-session.v1',
  sessionId: 'kernel-prefill-1',
  kernelRevision: 'kernel-r1',
  pythonVersion: '3.13',
  environmentRevision: 'env-r1',
  workspaceRevision: 'ws-1',
  graphRevision: 'g-1',
  persistent: true,
  modelFacingLanguage: 'PYTHON',
  authoritativeHostLanguage: 'TYPESCRIPT',
  securitySandbox: false,
  capabilities: ['COMPILE_PREFILL'],
  accessPolicy: defaultAtlasKernelAccessPolicy(),
  loadedSkills: [],
  artifactHandles: [],
  canonicalWritesAllowed: false,
  producerRevision: 'test-prefill-v1',
});

const dag = ContextToolDagV1Schema.parse({
  schema: 'atlas.context-tool-dag.v1',
  workflowId: 'wf-prefill-1',
  workflowRevision: 1,
  requestId: 'req-prefill-1',
  workspaceRevision: 'ws-1',
  graphRevision: 'g-1',
  canonicalWritesAllowed: false,
  producerRevision: 'test-prefill-v1',
  nodes: [{
    nodeId: 'compile_prefill',
    kind: 'RETRIEVAL',
    dependsOn: [],
    canonicalIds: [],
    toolName: null,
    readOnly: true,
    requiresExactPromotion: false,
    requiresValidation: false,
    maxAttempts: 1,
  }],
});

describe('Section 15: Prefill, Model Runtime & Cache Nominations (15.1–15.5)', () => {
  it('nominates prefill via Python COMPILE_PREFILL, binds ContextManifest + runtime backend, and separates Ornith recurrent vs KV residency (15.1–15.4)', async () => {
    const baseInput = {
      contextManifestChecksum: 'a'.repeat(64),
      promptPlanChecksum: 'b'.repeat(64),
      canonicalPacketSetHash: 'c'.repeat(64),
      modelRevision: 'ornith-1.5-9b',
      adapterRevision: 'lora-v1',
      tokenizerRevision: 'tok-v1',
      promptTemplateRevision: 'tpl-v1',
      instructionRevision: 'inst-v1',
      evidenceRevisionSetHash: 'd'.repeat(64),
      acePolicyRevision: 'ace-v1',
      bitfrostRevision: 'bf-v1',
      residencyPlanChecksum: 'e'.repeat(64),
      gpuExecutionIdentity: 'llama-server:8090',
    };
    const contentId = buildPrefillContentIdentityV1(baseInput);
    const physicalArtifact = buildPrefillArtifactIdentityV1({
      contentIdentityChecksum: contentId.checksumSha256,
      backendRevision: 'llama-server:b4900',
      kvLayoutRevision: 'hybrid-kv-v1',
      kvDtype: 'Q8_0',
      quantizationRevision: 'q8_0',
      ropeConfigRevision: 'rope-v1',
      tensorArtifactChecksums: ['f'.repeat(64)],
    });

    const host = AtlasKernelWorkerHost.spawn({
      session,
      dag,
      repoRoot: REPO_ROOT,
      skillAdmissions: [],
      onHostRequest: (req) => {
        const nomination = assertKernelResponseIsNomination({
          schema: 'atlas.prefill-compilation-nomination.v1',
          requestId: req.requestId,
          contextManifestChecksum: contentId.contextManifestChecksum,
          modelRevision: contentId.modelRevision,
          adapterRevision: contentId.adapterRevision,
          promptTemplateRevision: contentId.promptTemplateRevision,
          evidenceRevisions: ['ev-r1'],
          cacheIdentity: contentId.checksumSha256,
          canonicalWrites: false,
        });
        const receipt = buildPrefillReceiptV1({
          requestId: req.requestId,
          workflowId: req.workflowId,
          dagNodeId: req.dagNodeId,
          contentIdentity: contentId,
          physicalArtifact,
          selectedPacketKeys: ['packet:1'],
          evidenceRefs: ['ev-r1'],
          ordinalRegistryChecksum: '9'.repeat(64),
          promptTokenCount: 256,
          cacheStatus: 'MISS_COMPILED',
          deterministicContextConstruction: true,
          numericalParityMode: 'EXACT_SAME_ENV',
          emittedAt: '2026-12-13T19:00:00.000Z',
          producerRevision: 'test-prefill-v1',
        });
        return {
          schema: 'atlas.kernel-host-response.v1',
          requestId: req.requestId,
          sessionId: req.sessionId,
          status: 'COMPLETED',
          outputArtifactIds: [],
          evidenceRefs: ['ev-r1'],
          receiptRefs: [receipt.checksumSha256],
          childHandleId: null,
          errorCode: null,
          canonicalAuthority: false,
          graphHops: 0,
          payload: {
            nominationSchema: nomination.schema,
            selectedBackend: 'llama-server',
            receiptChecksum: receipt.checksumSha256,
          },
        };
      },
    });

    try {
      const res = await host.execute(
        'host.request(kind="COMPILE_PREFILL", dag_node_id="compile_prefill", evidence_refs=["ev-r1"])',
      );
      expect(res.ok).toBe(true);
      expect(res.resultRepr).toContain("'selectedBackend': 'llama-server'");
    } finally {
      await host.dispose();
    }

    // 15.4: Hybrid Ornith model separates recurrent checkpoint vs KV shift capability
    const capPayload = {
      schema: 'atlas.ornith-cache-capability.v1' as const,
      capabilityRevision: 'ornith-cap-v1',
      runtimeRevision: 'llama-server:b4900',
      modelRevision: 'ornith-1.5-9b',
      modelSha256: '1'.repeat(64),
      checkedAt: '2026-12-13T19:00:00.000Z',
      probeMode: 'STATIC_CONFIG' as const,
      capabilities: {
        promptCacheSupported: 'PROVEN_TRUE' as const,
        cacheReuseKvShiftSupported: 'PROVEN_FALSE' as const,
        recurrentCheckpointSupported: 'PROVEN_TRUE' as const,
        hostRamPromptCacheSupported: 'PROVEN_TRUE' as const,
        idleSlotCacheSupported: 'UNPROVEN' as const,
        slotPersistenceSupported: 'UNPROVEN' as const,
      },
      observedSettings: {
        cachePrompt: true,
        cacheReuseMinChunk: null,
        checkpointCount: 4,
        checkpointMinStep: 64,
        cacheRamMiB: 2048,
        cacheIdleSlots: null,
        slotPersistenceConfigured: null,
      },
      evidenceRefs: ['config:ornith'],
    };
    const cap = OrnithCacheCapabilityV1Schema.parse({
      ...capPayload,
      checksumSha256: canonicalSha256V1(capPayload),
    });
    expect(cap.capabilities.recurrentCheckpointSupported).toBe('PROVEN_TRUE');
    expect(cap.capabilities.cacheReuseKvShiftSupported).toBe('PROVEN_FALSE');
  }, 20_000);

  it('invalidates prefill cache identity when model, adapter, prompt template, evidence, or representation revision changes (15.5)', () => {
    const base = {
      contextManifestChecksum: 'a'.repeat(64),
      promptPlanChecksum: 'b'.repeat(64),
      canonicalPacketSetHash: 'c'.repeat(64),
      modelRevision: 'ornith-1.5-9b',
      adapterRevision: 'lora-v1',
      tokenizerRevision: 'tok-v1',
      promptTemplateRevision: 'tpl-v1',
      instructionRevision: 'inst-v1',
      evidenceRevisionSetHash: 'd'.repeat(64),
      acePolicyRevision: 'ace-v1',
      bitfrostRevision: 'bf-v1',
      residencyPlanChecksum: 'e'.repeat(64),
      gpuExecutionIdentity: 'llama-server:8090',
    };
    const baseId = buildPrefillContentIdentityV1(base);
    expect(buildPrefillContentIdentityV1({ ...base, modelRevision: 'qwen-4' }).checksumSha256).not.toBe(baseId.checksumSha256);
    expect(buildPrefillContentIdentityV1({ ...base, adapterRevision: 'lora-v2' }).checksumSha256).not.toBe(baseId.checksumSha256);
    expect(buildPrefillContentIdentityV1({ ...base, promptTemplateRevision: 'tpl-v2' }).checksumSha256).not.toBe(baseId.checksumSha256);
    expect(buildPrefillContentIdentityV1({ ...base, evidenceRevisionSetHash: '9'.repeat(64) }).checksumSha256).not.toBe(baseId.checksumSha256);

    const dec1 = buildDecoderQualifiedPrefillIdentityV1({
      basePrefillIdentityChecksum: baseId.checksumSha256,
      decoderContractRevision: 'dec-v1',
      representationId: 'latent_256',
      representationRevision: 'rep-v1',
      checkpointRevision: 'ckpt-v1',
      checkpointSha256: '1'.repeat(64),
      latentInputChecksum: '2'.repeat(64),
      decoderPolicyRevision: 'pol-v1',
    });
    const dec2 = buildDecoderQualifiedPrefillIdentityV1({
      basePrefillIdentityChecksum: baseId.checksumSha256,
      decoderContractRevision: 'dec-v1',
      representationId: 'latent_256',
      representationRevision: 'rep-v2',
      checkpointRevision: 'ckpt-v1',
      checkpointSha256: '1'.repeat(64),
      latentInputChecksum: '2'.repeat(64),
      decoderPolicyRevision: 'pol-v1',
    });
    expect(dec2.checksumSha256).not.toBe(dec1.checksumSha256);
  });
});
