import { createHash } from 'node:crypto';

/**
 * ACEPKT-12 — 4096-byte Valkey descriptor and centroid alignment contract.
 *
 * Operator-confirmed boundary (2026-12-23):
 *   - 4096 UTF-8 bytes per Valkey descriptor/centroid locator (`MAX_VALKEY_DESCRIPTOR_BYTES_V1`),
 *     strictly distinct from the 4096-token ACE prompt context budget (`ACE_PROMPT_TOKEN_BUDGET_V1`).
 *   - No KV cache, token state, hidden reasoning, device pointers, or raw vectors in Valkey.
 *   - Every Valkey cache write requires explicit authorization and independent readback verification.
 */
export const MAX_VALKEY_DESCRIPTOR_BYTES_V1 = 4096;
export const ACE_PROMPT_TOKEN_BUDGET_V1 = 4096;
export const MIN_RAW_VECTOR_ARRAY_LEN_V1 = 8;

export const FORBIDDEN_VALKEY_PAYLOAD_KEYS_V1 = new Set([
  'kv_cache',
  'kvCache',
  'token_state',
  'tokenState',
  'hiddenThoughts',
  'hidden_thoughts',
  'chainOfThought',
  'chain_of_thought',
  'tensor',
  'tensors',
  'vector',
  'vectors',
  'rawVector',
  'raw_vector',
  'embedding',
  'embeddings',
  'centroidVector',
  'centroid_vector',
  'float32Array',
  'devicePointer',
  'gpuPointer',
]);

export interface ValkeyDescriptorSizeMeasurementV1 {
  serialized: string;
  utf8Bytes: number;
  maxBytes: typeof MAX_VALKEY_DESCRIPTOR_BYTES_V1;
  headroomBytes: number;
  within4096Bytes: boolean;
  sha256: string;
}

export interface ValkeyWriteAuthorizationV1 {
  authorized: boolean;
  authorizedBy: string;
  scope: string;
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function inspectForbiddenValkeyPayloadV1(value: unknown, pathPrefix = '$'): void {
  if (value === null || value === undefined) return;
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
    throw new Error(`VALKEY_FORBIDDEN_BINARY_BUFFER:${pathPrefix}`);
  }
  if (Array.isArray(value)) {
    if (
      value.length >= MIN_RAW_VECTOR_ARRAY_LEN_V1 &&
      value.every((item) => typeof item === 'number' && Number.isFinite(item))
    ) {
      throw new Error(`VALKEY_FORBIDDEN_RAW_VECTOR_ARRAY:${pathPrefix}[len=${value.length}]`);
    }
    for (let i = 0; i < value.length; i += 1) {
      inspectForbiddenValkeyPayloadV1(value[i], `${pathPrefix}[${i}]`);
    }
    return;
  }
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_VALKEY_PAYLOAD_KEYS_V1.has(k)) {
        throw new Error(`VALKEY_FORBIDDEN_FIELD:${pathPrefix}.${k}`);
      }
      inspectForbiddenValkeyPayloadV1(v, `${pathPrefix}.${k}`);
    }
  }
}

export function measureAndValidateValkeyDescriptorV1(payload: unknown): ValkeyDescriptorSizeMeasurementV1 {
  if (typeof payload === 'string') {
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(payload);
    } catch {
      parsed = null;
    }
    if (parsed !== null) inspectForbiddenValkeyPayloadV1(parsed);
  } else {
    inspectForbiddenValkeyPayloadV1(payload);
  }

  const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload);
  if (!serialized || serialized.length === 0) {
    throw new Error('VALKEY_DESCRIPTOR_EMPTY');
  }
  const utf8Bytes = Buffer.byteLength(serialized, 'utf8');
  if (utf8Bytes > MAX_VALKEY_DESCRIPTOR_BYTES_V1) {
    throw new Error(`VALKEY_DESCRIPTOR_EXCEEDS_4096_BYTES:${utf8Bytes}`);
  }
  return {
    serialized,
    utf8Bytes,
    maxBytes: MAX_VALKEY_DESCRIPTOR_BYTES_V1,
    headroomBytes: MAX_VALKEY_DESCRIPTOR_BYTES_V1 - utf8Bytes,
    within4096Bytes: true,
    sha256: `sha256:${sha256Hex(serialized)}`,
  };
}

export function assertValkeyWriteAuthorizationV1(auth: ValkeyWriteAuthorizationV1 | null | undefined): ValkeyWriteAuthorizationV1 {
  if (
    !auth ||
    auth.authorized !== true ||
    typeof auth.authorizedBy !== 'string' ||
    auth.authorizedBy.trim().length === 0 ||
    typeof auth.scope !== 'string' ||
    auth.scope.trim().length === 0
  ) {
    throw new Error('VALKEY_WRITE_UNAUTHORIZED');
  }
  return {
    authorized: true,
    authorizedBy: auth.authorizedBy.trim(),
    scope: auth.scope.trim(),
  };
}

export async function writeAuthorizedValkeyDescriptorWithReadbackV1(input: {
  key: string;
  payload: unknown;
  ttlSeconds: number;
  authorization: ValkeyWriteAuthorizationV1;
  writeFn: (key: string, serialized: string, ttlSeconds: number) => Promise<'STORED' | 'ALREADY_EXISTS' | void>;
  readFn: (key: string) => Promise<string | null>;
}): Promise<{
  status: 'WRITTEN_AND_VERIFIED' | 'ALREADY_EXISTS_VERIFIED';
  key: string;
  utf8Bytes: number;
  maxBytes: typeof MAX_VALKEY_DESCRIPTOR_BYTES_V1;
  headroomBytes: number;
  sha256: string;
  readbackVerified: true;
  authorizedBy: string;
  scope: string;
}> {
  const auth = assertValkeyWriteAuthorizationV1(input.authorization);
  if (!input.key || input.key.trim().length === 0) {
    throw new Error('VALKEY_DESCRIPTOR_KEY_EMPTY');
  }
  if (!Number.isInteger(input.ttlSeconds) || input.ttlSeconds < 1) {
    throw new Error('VALKEY_DESCRIPTOR_TTL_INVALID');
  }
  const measured = measureAndValidateValkeyDescriptorV1(input.payload);
  const writeOutcome = await input.writeFn(input.key, measured.serialized, input.ttlSeconds);
  const readback = await input.readFn(input.key);
  if (typeof readback !== 'string') {
    throw new Error('VALKEY_READBACK_MISSING');
  }
  const readbackBytes = Buffer.byteLength(readback, 'utf8');
  if (readbackBytes > MAX_VALKEY_DESCRIPTOR_BYTES_V1) {
    throw new Error(`VALKEY_READBACK_EXCEEDS_4096_BYTES:${readbackBytes}`);
  }
  if (writeOutcome !== 'ALREADY_EXISTS') {
    const readbackSha = `sha256:${sha256Hex(readback)}`;
    if (readbackBytes !== measured.utf8Bytes || readbackSha !== measured.sha256) {
      throw new Error('VALKEY_READBACK_CHECKSUM_MISMATCH');
    }
  } else {
    measureAndValidateValkeyDescriptorV1(readback);
  }
  return {
    status: writeOutcome === 'ALREADY_EXISTS' ? 'ALREADY_EXISTS_VERIFIED' : 'WRITTEN_AND_VERIFIED',
    key: input.key,
    utf8Bytes: measured.utf8Bytes,
    maxBytes: MAX_VALKEY_DESCRIPTOR_BYTES_V1,
    headroomBytes: measured.headroomBytes,
    sha256: measured.sha256,
    readbackVerified: true,
    authorizedBy: auth.authorizedBy,
    scope: auth.scope,
  };
}
