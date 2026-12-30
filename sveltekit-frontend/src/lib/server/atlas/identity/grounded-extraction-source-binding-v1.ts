import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db } from '$lib/server/db/client.js';
import { atlasPackets } from '$lib/server/db/schema/atlas-packets.js';
import {
  AdmittedSourceRevisionError,
  resolveAdmittedSourceRevisionV1,
} from './admitted-source-revision-resolver-v1.js';
import { resolvePacketKeyResolutionV2 } from './packet-identity-resolver.js';
import { PACKET_KEY_ALIAS_EVIDENCE_VERSION, PacketKeyResolutionError, type PacketKeyResolutionV2 } from './packet-key-resolution-v2.js';
import { PacketIdentityRegistryErrorV1 } from './packet-identity-registry-v1.js';
import { resolvePacketIdentityRegistryV1 } from './packet-identity-registry-postgres-v1.js';
import type { AdmittedSourceRevisionV1 } from './admitted-source-revision-resolver-v1.js';

export type GroundedExtractionSourceBindingReceiptV1 = {
  schema: 'atlas.grounded-extraction-source-binding-receipt.v1';
  status: 'VERIFIED_SOURCE_BINDING';
  canonicalPacketKey: string;
  storagePacketKey: string;
  packetResolutionSource: PacketKeyResolutionV2['resolutionSource'];
  sourceRef: string;
  sourceRevision: string;
  workspaceRevision: string;
  sourceBindingChecksum: string;
  submittedTextChecksum: string;
  byteLength: number;
  checksum: string;
  canonicalAuthority: false;
  writesPerformed: false;
};

export function assertGroundedExtractionSourceBindingReceiptV1(
  receipt: GroundedExtractionSourceBindingReceiptV1,
  expected: { packetKey: string; sourceRef: string; sourceRevision: string; workspaceRevision: string; byteLength: number },
): void {
  const payload = {
    schema: receipt.schema,
    status: receipt.status,
    canonicalPacketKey: receipt.canonicalPacketKey,
    storagePacketKey: receipt.storagePacketKey,
    packetResolutionSource: receipt.packetResolutionSource,
    sourceRef: receipt.sourceRef,
    sourceRevision: receipt.sourceRevision,
    workspaceRevision: receipt.workspaceRevision,
    sourceBindingChecksum: receipt.sourceBindingChecksum,
    submittedTextChecksum: receipt.submittedTextChecksum,
    byteLength: receipt.byteLength,
    canonicalAuthority: receipt.canonicalAuthority,
    writesPerformed: receipt.writesPerformed,
  };
  const expectedChecksum = `sha256:${createHash('sha256').update(JSON.stringify(payload), 'utf8').digest('hex')}`;
  if (receipt.schema !== 'atlas.grounded-extraction-source-binding-receipt.v1'
    || receipt.status !== 'VERIFIED_SOURCE_BINDING'
    || receipt.canonicalAuthority !== false
    || receipt.writesPerformed !== false
    || receipt.checksum !== expectedChecksum
    || !/^sha256:[a-f0-9]{64}$/.test(receipt.sourceBindingChecksum)
    || (receipt.canonicalPacketKey !== expected.packetKey && receipt.storagePacketKey !== expected.packetKey)
    || receipt.sourceRef !== expected.sourceRef
    || receipt.sourceRevision !== expected.sourceRevision
    || receipt.workspaceRevision !== expected.workspaceRevision
    || receipt.submittedTextChecksum !== expected.sourceRevision
    || receipt.byteLength !== expected.byteLength) {
    throw new GroundedExtractionSourceBindingError('SOURCE_BINDING_RECEIPT_MISMATCH');
  }
}

export class GroundedExtractionSourceBindingError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'GroundedExtractionSourceBindingError';
  }
}

export function validateGroundedExtractionSourceBindingV1(input: {
  packetKey: string;
  sourceRef: string;
  sourceRevision: string;
  workspaceRevision: string;
  submittedText: string;
  packetResolution: PacketKeyResolutionV2;
  packetRows: Array<{
    packetKey: string | null;
    sourceRef: string;
    sourceRevision: string | null;
    workspaceRevision?: string | null;
  }>;
  admittedSource: AdmittedSourceRevisionV1;
  expectedRepositoryId?: string;
  requirePacketWorkspaceMatch?: boolean;
}): GroundedExtractionSourceBindingReceiptV1 {
  const submittedBytes = Buffer.from(input.submittedText, 'utf8');
  const submittedTextChecksum = `sha256:${createHash('sha256').update(submittedBytes).digest('hex')}`;
  if (input.packetRows.length !== 1) throw new GroundedExtractionSourceBindingError('PACKET_ROW_MISSING_OR_AMBIGUOUS');
  const packet = input.packetRows[0]!;
  if (packet.packetKey !== input.packetResolution.storagePacketKey) {
    throw new GroundedExtractionSourceBindingError('PACKET_STORAGE_IDENTITY_MISMATCH');
  }
  if (packet.sourceRef !== input.sourceRef || input.admittedSource.sourceRef !== input.sourceRef) {
    throw new GroundedExtractionSourceBindingError('PACKET_SOURCE_REF_MISMATCH');
  }
  if (input.expectedRepositoryId !== undefined && input.admittedSource.repoId !== input.expectedRepositoryId) {
    throw new GroundedExtractionSourceBindingError('SOURCE_BINDING_REPOSITORY_MISMATCH');
  }
  if (
    !input.sourceRevision
    || input.sourceRevision !== submittedTextChecksum
    || packet.sourceRevision !== input.sourceRevision
    || input.admittedSource.sourceRevision !== input.sourceRevision
  ) {
    throw new GroundedExtractionSourceBindingError('SOURCE_REVISION_BINDING_MISMATCH');
  }
  if (input.admittedSource.workspaceRevision !== input.workspaceRevision) {
    throw new GroundedExtractionSourceBindingError('WORKSPACE_REVISION_BINDING_MISMATCH');
  }
  if (input.requirePacketWorkspaceMatch && packet.workspaceRevision !== input.workspaceRevision) {
    throw new GroundedExtractionSourceBindingError('PACKET_WORKSPACE_REVISION_MISMATCH');
  }

  const content = {
    schema: 'atlas.grounded-extraction-source-binding-receipt.v1' as const,
    status: 'VERIFIED_SOURCE_BINDING' as const,
    canonicalPacketKey: input.packetResolution.canonicalPacketKey,
    storagePacketKey: input.packetResolution.storagePacketKey,
    packetResolutionSource: input.packetResolution.resolutionSource,
    sourceRef: input.sourceRef,
    sourceRevision: input.sourceRevision,
    workspaceRevision: input.workspaceRevision,
    sourceBindingChecksum: input.admittedSource.bindingChecksum,
    submittedTextChecksum,
    byteLength: submittedBytes.byteLength,
    canonicalAuthority: false as const,
    writesPerformed: false as const,
  };
  return {
    ...content,
    checksum: `sha256:${createHash('sha256').update(JSON.stringify(content), 'utf8').digest('hex')}`,
  };
}

export async function resolveGroundedExtractionSourceBindingV1(input: {
  packetKey: string;
  sourceRef: string;
  sourceRevision: string;
  workspaceRevision: string;
  submittedText: string;
  expectedRepositoryId?: string;
  requirePacketWorkspaceMatch?: boolean;
}): Promise<GroundedExtractionSourceBindingReceiptV1> {
  const [packetResolution, admittedSource] = await Promise.all([
    input.requirePacketWorkspaceMatch
      ? resolveRegisteredReceiptPacketV1(input)
      : resolvePacketKeyResolutionV2(input.packetKey),
    resolveAdmittedSourceRevisionV1({
      sourceRef: input.sourceRef,
      workspaceRevision: input.workspaceRevision,
    }),
  ]);
  const packetRows = await db.select({
    packetKey: atlasPackets.packetKey,
    sourceRef: atlasPackets.sourceRef,
    sourceRevision: atlasPackets.sourceRevision,
    workspaceRevision: atlasPackets.workspaceRevisionKey,
  }).from(atlasPackets).where(eq(atlasPackets.packetKey, packetResolution.storagePacketKey)).limit(2);

  return validateGroundedExtractionSourceBindingV1({
    ...input,
    packetResolution,
    packetRows,
    admittedSource,
  });
}

async function resolveRegisteredReceiptPacketV1(input: {
  packetKey: string;
  sourceRef: string;
  expectedRepositoryId?: string;
}): Promise<PacketKeyResolutionV2> {
  const identity = await resolvePacketIdentityRegistryV1(input.packetKey);
  if (identity.sourceRef !== input.sourceRef) {
    throw new GroundedExtractionSourceBindingError('PACKET_SOURCE_REF_MISMATCH');
  }
  if (!input.expectedRepositoryId || identity.sourceAuthorityRepoId !== input.expectedRepositoryId) {
    throw new GroundedExtractionSourceBindingError('SOURCE_BINDING_REPOSITORY_MISMATCH');
  }
  const storagePacketKey = identity.storagePacketKey ?? identity.canonicalPacketKey;
  const viaAlias = storagePacketKey !== identity.canonicalPacketKey;
  return {
    canonicalPacketKey: identity.canonicalPacketKey,
    storagePacketKey,
    resolutionSource: viaAlias ? 'LEGACY_ALIAS' : 'V2_DIRECT',
    aliasEvidenceVersion: viaAlias ? PACKET_KEY_ALIAS_EVIDENCE_VERSION : null,
  };
}

/**
 * Adapt the existing grounded source receipt to the ORF writer callback.
 * The checksum of that receipt is the supported sourceVersionReceiptId.
 * Callers supply exact retained bytes and an independently selected repository.
 */
export function createObservationFeatureSourceReceiptVerifierV1(options: {
  repositoryId: string;
  readRetainedSource: (scope: {
    repositoryId: string;
    sourceRef: string;
    sourceRevision: string;
    workspaceRevision: string;
  }) => Promise<Uint8Array | null>;
}) {
  if (!options.repositoryId.trim()) {
    throw new GroundedExtractionSourceBindingError('SOURCE_BINDING_REPOSITORY_REQUIRED');
  }

  return async (input: {
    sourceVersionReceiptId: string;
    packetKey: string;
    sourceRef: string;
    sourceRevision: string;
    workspaceRevision: string;
  }): Promise<boolean> => {
    const digest = /^sha256:[a-f0-9]{64}$/;
    if (!digest.test(input.sourceVersionReceiptId) || !digest.test(input.sourceRevision) ||
      !digest.test(input.workspaceRevision) || !input.sourceRef.trim() || !input.packetKey.trim()) {
      return false;
    }

    const { sourceRef, sourceRevision, workspaceRevision } = input;
    const retainedBytes = await options.readRetainedSource({
      repositoryId: options.repositoryId, sourceRef, sourceRevision, workspaceRevision,
    });
    if (!retainedBytes) return false;
    const bytes = Buffer.from(retainedBytes);
    const submittedText = bytes.toString('utf8');
    if (!Buffer.from(submittedText, 'utf8').equals(bytes)) return false;

    try {
      const receipt = await resolveGroundedExtractionSourceBindingV1({
        ...input,
        submittedText,
        expectedRepositoryId: options.repositoryId,
        requirePacketWorkspaceMatch: true,
      });
      return receipt.storagePacketKey === input.packetKey && receipt.checksum === input.sourceVersionReceiptId;
    } catch (error) {
      if (error instanceof GroundedExtractionSourceBindingError ||
        error instanceof AdmittedSourceRevisionError || error instanceof PacketKeyResolutionError ||
        error instanceof PacketIdentityRegistryErrorV1) {
        return false;
      }
      throw error;
    }
  };
}
