import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { readFrozenTopologyDiagnosticV1, verifyFrozenTopologyArtifactV1 } from './frozen-topology-diagnostic-v1.js';

describe('frozen topology diagnostics', () => {
  it('rejects substituted bytes', () => {
    const bytes = Buffer.from('{"value":1}');
    const digest = createHash('sha256').update(bytes).digest('hex');
    expect(verifyFrozenTopologyArtifactV1(bytes, digest)).toEqual({ value: 1 });
    expect(() => verifyFrozenTopologyArtifactV1(Buffer.from('{}'), digest)).toThrow('DIGEST_MISMATCH');
  });
  it('reports missing artifacts explicitly', async () => {
    expect(await readFrozenTopologyDiagnosticV1('nonexistent-atlas-test-root')).toEqual({ status: 'UNAVAILABLE_OR_UNVERIFIED' });
  });
});
