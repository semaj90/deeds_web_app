// @vitest-environment node
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { packetRead } = vi.hoisted(() => ({ packetRead: vi.fn() }));
vi.mock('$lib/server/db/client.js', () => ({
  db: { select: () => ({ from: () => ({ where: () => ({ limit: packetRead }) }) }) },
}));
vi.mock('./admitted-source-revision-resolver-v1.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('./admitted-source-revision-resolver-v1.js')>(),
  resolveAdmittedSourceRevisionV1: vi.fn(),
}));
vi.mock('./packet-identity-resolver.js', () => ({ resolvePacketKeyResolutionV2: vi.fn() }));
vi.mock('./packet-identity-registry-postgres-v1.js', () => ({ resolvePacketIdentityRegistryV1: vi.fn() }));

import {
  createObservationFeatureSourceReceiptVerifierV1,
  GroundedExtractionSourceBindingError,
  validateGroundedExtractionSourceBindingV1,
} from './grounded-extraction-source-binding-v1.js';
import { AdmittedSourceRevisionError, resolveAdmittedSourceRevisionV1 } from './admitted-source-revision-resolver-v1.js';
import { resolvePacketKeyResolutionV2 } from './packet-identity-resolver.js';
import { PacketIdentityRegistryErrorV1 } from './packet-identity-registry-v1.js';
import { resolvePacketIdentityRegistryV1 } from './packet-identity-registry-postgres-v1.js';

const text = 'export const answer = 42;';
const sourceRevision = `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
const workspaceRevision = `sha256:${'b'.repeat(64)}`;

const baseInput = () => ({
  packetKey: 'packet:legacy',
  sourceRef: 'src/example.ts',
  sourceRevision,
  workspaceRevision,
  submittedText: text,
  packetResolution: {
    canonicalPacketKey: 'packet:v2',
    storagePacketKey: 'packet:legacy',
    resolutionSource: 'LEGACY_ALIAS' as const,
    aliasEvidenceVersion: 'PACKET_KEY_V1_STORAGE_TO_V2@1' as const,
  },
  packetRows: [{ packetKey: 'packet:legacy', sourceRef: 'src/example.ts', sourceRevision }],
  admittedSource: {
    repoId: 'deeds-web-app',
    sourceRef: 'src/example.ts',
    sourceRevision,
    workspaceRevision,
    contentDigest: sourceRevision.slice('sha256:'.length),
    bindingChecksum: 'c'.repeat(64),
  },
});

describe('observation feature source receipt verification', () => {
  const base = baseInput();
  const retained = vi.fn();
  const verify = createObservationFeatureSourceReceiptVerifierV1({
    repositoryId: base.admittedSource.repoId,
    readRetainedSource: retained,
  });
  const receipt = validateGroundedExtractionSourceBindingV1(base);
  const registeredIdentity = {
    canonicalPacketKey: receipt.canonicalPacketKey,
    storagePacketKey: receipt.storagePacketKey,
    repositoryId: 'root-repository',
    sourceAuthorityRepoId: base.admittedSource.repoId,
    sourceRef: base.sourceRef,
    packetKind: 'SOURCE_FILE' as const,
    resolution: 'EXPLICIT_ALIAS' as const,
    identityRevisionQualified: false as const,
  };
  const input = {
    sourceVersionReceiptId: receipt.checksum,
    packetKey: base.packetKey,
    sourceRef: base.sourceRef,
    sourceRevision: base.sourceRevision,
    workspaceRevision: base.workspaceRevision,
  };

  beforeEach(() => {
    retained.mockReset().mockResolvedValue(Buffer.from(text));
    packetRead.mockReset().mockResolvedValue([{ ...base.packetRows[0], workspaceRevision }]);
    vi.mocked(resolveAdmittedSourceRevisionV1).mockReset().mockResolvedValue(base.admittedSource);
    vi.mocked(resolvePacketKeyResolutionV2).mockReset().mockResolvedValue(base.packetResolution);
    vi.mocked(resolvePacketIdentityRegistryV1).mockReset().mockResolvedValue(registeredIdentity);
  });

  it('reconstructs the receipt from independently read bytes and scoped packet evidence', async () => {
    await expect(verify(input)).resolves.toBe(true);
    expect(retained).toHaveBeenCalledWith({
      repositoryId: base.admittedSource.repoId, sourceRef: input.sourceRef, sourceRevision, workspaceRevision,
    });
    expect(packetRead).toHaveBeenCalledWith(2);
    expect(resolvePacketIdentityRegistryV1).toHaveBeenCalledWith(input.packetKey);
    expect(resolvePacketKeyResolutionV2).not.toHaveBeenCalled();
  });

  it('rejects a canonical alias as an ORF storage foreign identity', async () => {
    await expect(verify({ ...input, packetKey: receipt.canonicalPacketKey })).resolves.toBe(false);
  });

  it('rejects lookalike receipt IDs and changed admitted binding checksums', async () => {
    await expect(verify({ ...input, sourceVersionReceiptId: `sha256:${'f'.repeat(64)}` })).resolves.toBe(false);
    vi.mocked(resolveAdmittedSourceRevisionV1).mockResolvedValue({
      ...base.admittedSource, bindingChecksum: 'a'.repeat(64),
    });
    await expect(verify(input)).resolves.toBe(false);
  });

  it('rejects packets whose workspace is missing or stale', async () => {
    for (const stored of [null, `sha256:${'e'.repeat(64)}`]) {
      packetRead.mockResolvedValue([{ ...base.packetRows[0], workspaceRevision: stored }]);
      await expect(verify(input)).resolves.toBe(false);
    }
  });

  it('rejects unavailable, drifted, and non-UTF-8 bytes', async () => {
    for (const bytes of [null, Buffer.from(text + '\n'), Buffer.from([0xff])]) {
      retained.mockResolvedValue(bytes);
      await expect(verify(input)).resolves.toBe(false);
    }
  });

  it('refuses an ambiguous source binding and propagates unexpected read failures', async () => {
    vi.mocked(resolveAdmittedSourceRevisionV1).mockRejectedValue(
      new AdmittedSourceRevisionError('SOURCE_BINDING_AMBIGUOUS'),
    );
    await expect(verify(input)).resolves.toBe(false);
    vi.mocked(resolveAdmittedSourceRevisionV1).mockRejectedValue(new Error('database unavailable'));
    await expect(verify(input)).rejects.toThrow('database unavailable');
  });

  it('refuses a legacy key with no registered alias even if the compatibility resolver could resolve it', async () => {
    vi.mocked(resolvePacketIdentityRegistryV1).mockRejectedValue(
      new PacketIdentityRegistryErrorV1('ALIAS_NOT_REGISTERED', input.packetKey),
    );
    await expect(verify(input)).resolves.toBe(false);
    expect(resolvePacketKeyResolutionV2).not.toHaveBeenCalled();
  });

  it('refuses a registry identity governed by a different source authority', async () => {
    vi.mocked(resolvePacketIdentityRegistryV1).mockResolvedValue({
      ...registeredIdentity, sourceAuthorityRepoId: 'another-repo',
    });
    await expect(verify(input)).resolves.toBe(false);
    expect(packetRead).not.toHaveBeenCalled();
  });
});

describe('grounded extraction source binding', () => {
  it('emits a checksummed non-authoritative receipt for exact packet and source bindings', () => {
    const receipt = validateGroundedExtractionSourceBindingV1(baseInput());
    expect(receipt.status).toBe('VERIFIED_SOURCE_BINDING');
    expect(receipt.canonicalPacketKey).toBe('packet:v2');
    expect(receipt.packetResolutionSource).toBe('LEGACY_ALIAS');
    expect(receipt.submittedTextChecksum).toBe(sourceRevision);
    expect(receipt.canonicalAuthority).toBe(false);
    expect(receipt.writesPerformed).toBe(false);
    expect(receipt.checksum).toMatch(/^sha256:[a-f0-9]{64}$/);
  });

  it.each([
    ['ambiguous packet rows', { packetRows: [...baseInput().packetRows, ...baseInput().packetRows] }, 'PACKET_ROW_MISSING_OR_AMBIGUOUS'],
    ['wrong packet source ref', { packetRows: [{ ...baseInput().packetRows[0]!, sourceRef: 'src/other.ts' }] }, 'PACKET_SOURCE_REF_MISMATCH'],
    ['stale packet source revision', { packetRows: [{ ...baseInput().packetRows[0]!, sourceRevision: `sha256:${'d'.repeat(64)}` }] }, 'SOURCE_REVISION_BINDING_MISMATCH'],
    ['wrong workspace binding', { admittedSource: { ...baseInput().admittedSource, workspaceRevision: `sha256:${'e'.repeat(64)}` } }, 'WORKSPACE_REVISION_BINDING_MISMATCH'],
    ['wrong repository binding', { expectedRepositoryId: 'other-repository' }, 'SOURCE_BINDING_REPOSITORY_MISMATCH'],
    ['submitted bytes differ', { submittedText: `${text}\n` }, 'SOURCE_REVISION_BINDING_MISMATCH'],
  ])('rejects %s', (_label, override, code) => {
    expect(() => validateGroundedExtractionSourceBindingV1({ ...baseInput(), ...override }))
      .toThrow(new GroundedExtractionSourceBindingError(code));
  });
});
