import { afterEach, describe, expect, it, vi } from 'vitest';

describe('TURBOVEC_HEALTH_URL', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('prefers the explicit health URL and trims whitespace', async () => {
    vi.stubEnv('TURBOVEC_HEALTH_URL', ' http://health.test ');
    vi.stubEnv('TURBOVEC_SIDECAR', 'http://sidecar.test');

    const { ENV } = await import('./env.server.js');

    expect(ENV.TURBOVEC_HEALTH_URL).toBe('http://health.test');
  });

  it('falls back to the configured TurboVec sidecar URL', async () => {
    vi.stubEnv('TURBOVEC_HEALTH_URL', ' ');
    vi.stubEnv('TURBOVEC_SIDECAR', 'http://sidecar.test');

    const { ENV } = await import('./env.server.js');

    expect(ENV.TURBOVEC_HEALTH_URL).toBe('http://sidecar.test');
  });

  it('uses the existing local TurboVec default when neither URL is configured', async () => {
    vi.stubEnv('TURBOVEC_HEALTH_URL', '');
    vi.stubEnv('TURBOVEC_SIDECAR', '');

    const { ENV } = await import('./env.server.js');

    expect(ENV.TURBOVEC_HEALTH_URL).toBe('http://127.0.0.1:8791');
  });

  it('rejects DEV_BYPASS_AUTH in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('DEV_BYPASS_AUTH', 'true');

    await expect(import('./env.server.js')).rejects.toThrow(
      'DEV_BYPASS_AUTH_FORBIDDEN_IN_PRODUCTION'
    );
  });

  it('does not route artifacts through the legacy shared bucket setting', async () => {
    vi.stubEnv('SEAWEED_S3_BUCKET', 'legal-evidence');
    vi.stubEnv('SEAWEED_ARTIFACTS_BUCKET', '');
    vi.stubEnv('SEAWEED_EVIDENCE_BUCKET', '');

    const { ENV } = await import('./env.server.js');

    expect(ENV.SEAWEED_ARTIFACTS_BUCKET).toBe('atlas-artifacts');
    expect(ENV.SEAWEED_EVIDENCE_BUCKET).toBe('legal-evidence');
  });
});

describe('Redis and Valkey protocol configuration', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('uses VALKEY_URL and VALKEY_PASSWORD for Redis-protocol clients when REDIS aliases are absent', async () => {
    vi.stubEnv('REDIS_URL', ' ');
    vi.stubEnv('REDIS_PASSWORD', '');
    vi.stubEnv('VALKEY_URL', 'redis://valkey.test:6379/0');
    vi.stubEnv('VALKEY_PASSWORD', 'valkey-test-secret');

    const { ENV } = await import('./env.server.js');

    expect(ENV.REDIS_URL).toBe('redis://valkey.test:6379/0');
    expect(ENV.VALKEY_URL).toBe('redis://valkey.test:6379/0');
    expect(ENV.REDIS_PASSWORD).toBe('valkey-test-secret');
    expect(ENV.VALKEY_PASSWORD).toBe('valkey-test-secret');
  });
});

describe('Atlas runtime database profile isolation', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('selects only the explicit Workstation DSN when Workstation is requested', async () => {
    vi.stubEnv('ATLAS_DATA_ENVIRONMENT', 'workstation');
    vi.stubEnv('ATLAS_WORKSTATION_DATABASE_URL', 'postgresql://workstation.test/atlas');
    vi.stubEnv('LEGAL_AI_DATABASE_URL', 'postgresql://legal.test/legal');
    vi.stubEnv('DATABASE_URL', 'postgresql://legacy.test/default');

    const { ENV } = await import('./env.server.js');
    expect(ENV.ATLAS_DATA_ENVIRONMENT).toBe('workstation');
    expect(ENV.DATABASE_URL).toBe('postgresql://workstation.test/atlas');
  });

  it('refuses Workstation when its DSN is absent even if Legal-AI and legacy DSNs exist', async () => {
    vi.stubEnv('ATLAS_DATA_ENVIRONMENT', 'workstation');
    vi.stubEnv('ATLAS_WORKSTATION_DATABASE_URL', '');
    vi.stubEnv('LEGAL_AI_DATABASE_URL', 'postgresql://legal.test/legal');
    vi.stubEnv('DATABASE_URL', 'postgresql://legacy.test/default');

    await expect(import('./env.server.js')).rejects.toThrow(
      'ATLAS_DATABASE_PROFILE_NOT_CONFIGURED:workstation',
    );
  });

  it('requires the Legal-AI DSN when the Legal-AI profile is selected', async () => {
    vi.stubEnv('ATLAS_DATA_ENVIRONMENT', 'legal-ai');
    vi.stubEnv('LEGAL_AI_DATABASE_URL', 'postgresql://legal.test/legal');
    vi.stubEnv('ATLAS_WORKSTATION_DATABASE_URL', 'postgresql://workstation.test/atlas');

    const { ENV } = await import('./env.server.js');
    expect(ENV.ATLAS_DATA_ENVIRONMENT).toBe('legal-ai');
    expect(ENV.DATABASE_URL).toBe('postgresql://legal.test/legal');
  });

  it('rejects unknown runtime profiles', async () => {
    vi.stubEnv('ATLAS_DATA_ENVIRONMENT', 'legal');
    await expect(import('./env.server.js')).rejects.toThrow('ATLAS_DATA_ENVIRONMENT_INVALID');
  });
});
