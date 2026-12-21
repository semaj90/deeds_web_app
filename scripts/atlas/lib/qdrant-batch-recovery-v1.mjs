import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, writeSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleepDefault } from 'node:timers/promises';

export const CHECKPOINT_STATES_V1 = Object.freeze([
  'PREPARED',
  'SUBMITTED',
  'ACKNOWLEDGED',
  'COMPLETED',
  'READBACK_VERIFIED',
  'CHECKPOINT_SEALED',
]);

export const ALLOWED_EG2_PROJECTION_COLLECTIONS_V1 = new Set([
  'atlas_codebase_eg2_mrl_v1',
  'codebase_chunks_eg2_mrl512_turbo8',
  'codebase_chunks_eg2_768_turbo8',
]);

export const RETRYABLE_HTTP_STATUSES_V1 = new Set([408, 429, 502, 503, 504]);

export const TRANSIENT_ERROR_CODES_V1 = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT',
]);

export function assertAllowedCollectionV1(name) {
  const normalized = String(name ?? '').trim();
  if (!ALLOWED_EG2_PROJECTION_COLLECTIONS_V1.has(normalized)) {
    throw new Error(`EG2_PROJECTION_COLLECTION_NOT_ALLOWED:${normalized}`);
  }
  return normalized;
}

export function parseBatchSizeV1(raw, defaultSize = 128) {
  if (raw === undefined || raw === null || raw === '') return defaultSize;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 256) {
    throw new Error(`EG2_PROJECTION_BATCH_SIZE_INVALID:${raw}`);
  }
  return n;
}

export function parseRetryAfterMsV1(value, nowMs = Date.now(), capMs = 30_000) {
  if (!value || typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) {
    return Math.min(capMs, Math.max(0, Number(trimmed) * 1000));
  }
  const parsed = Date.parse(trimmed);
  if (Number.isFinite(parsed)) {
    return Math.min(capMs, Math.max(0, parsed - nowMs));
  }
  return null;
}

export async function fetchWithRetryV1(
  url,
  options = {},
  {
    maxAttempts = 5,
    timeoutMs = 60_000,
    replaySafe = false,
    fetchImpl = fetch,
    sleepImpl = sleepDefault,
    randomFn = Math.random,
    capDelayMs = 30_000,
  } = {},
) {
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new Error('FETCH_RETRY_MAX_ATTEMPTS_INVALID');
  }
  const callerSignal = options.signal;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    callerSignal?.throwIfAborted?.();
    // Fresh timeout signal per attempt so a timeout on attempt N never poisons attempt N+1.
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const signal = callerSignal ? AbortSignal.any([callerSignal, timeoutSignal]) : timeoutSignal;
    let retryAfterMs = null;
    try {
      const response = await fetchImpl(url, { ...options, signal });
      if (response.ok) return response;
      retryAfterMs = parseRetryAfterMsV1(response.headers?.get?.('retry-after'));
      const err = new Error(`HTTP_${response.status}`);
      err.status = response.status;
      err.retryable = RETRYABLE_HTTP_STATUSES_V1.has(response.status);
      try {
        await response.body?.cancel?.();
      } catch {
        // Ignore cancel errors while surfacing the HTTP failure.
      }
      throw err;
    } catch (err) {
      const code = err?.cause?.code ?? err?.code;
      const transient =
        err?.retryable === true ||
        err?.name === 'TimeoutError' ||
        TRANSIENT_ERROR_CODES_V1.has(code);
      if (!replaySafe || !transient || callerSignal?.aborted || attempt === maxAttempts) {
        throw err;
      }
      const backoff = Math.min(capDelayMs, 1000 * 2 ** (attempt - 1) + Math.floor(randomFn() * 500));
      const delay = retryAfterMs !== null ? Math.max(retryAfterMs, Math.min(backoff, capDelayMs)) : backoff;
      await sleepImpl(delay, undefined, { signal: callerSignal });
    }
  }
  throw new Error('FETCH_RETRY_EXHAUSTED');
}

export function writeCheckpointAtomicV1(filePath, checkpoint) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  const data = Buffer.from(JSON.stringify(checkpoint, null, 2), 'utf8');
  const fd = openSync(tmpPath, 'w');
  try {
    writeSync(fd, data);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmpPath, filePath);
}

export function assertCheckpointResumeCompatibleV1(checkpoint, expected) {
  if (!checkpoint || checkpoint.schema !== 'atlas.eg2-projection-checkpoint.v1') {
    throw new Error('CHECKPOINT_SCHEMA_INVALID');
  }
  if (checkpoint.manifestSha256 && expected.manifestSha256 && checkpoint.manifestSha256 !== expected.manifestSha256) {
    throw new Error('CHECKPOINT_MANIFEST_CHECKSUM_MISMATCH');
  }
  if (checkpoint.workspaceRevision && expected.workspaceRevision && checkpoint.workspaceRevision !== expected.workspaceRevision) {
    throw new Error('CHECKPOINT_WORKSPACE_REVISION_MISMATCH');
  }
  if (checkpoint.collection !== expected.collection) {
    throw new Error('CHECKPOINT_COLLECTION_MISMATCH');
  }
  return checkpoint.status === 'CHECKPOINT_SEALED' || checkpoint.status === 'READBACK_VERIFIED' || checkpoint.status === 'VERIFIED';
}

export function verifyDenseVectorReadbackV1(expectedVector, actualVector, tolerance = 1e-4) {
  if (!expectedVector || !actualVector) return { ok: false, reason: 'VECTOR_MISSING' };
  for (const key of ['eg2_256', 'eg2_768']) {
    const exp = expectedVector[key];
    const act = actualVector[key];
    if (!Array.isArray(exp) || !Array.isArray(act) || exp.length !== act.length) {
      return { ok: false, reason: `VECTOR_DIM_MISMATCH:${key}` };
    }
    let maxErr = 0;
    for (let i = 0; i < exp.length; i++) {
      const a = act[i];
      if (typeof a !== 'number' || !Number.isFinite(a)) {
        return { ok: false, reason: `VECTOR_NONFINITE:${key}:${i}` };
      }
      const d = Math.abs(exp[i] - a);
      if (d > maxErr) maxErr = d;
    }
    if (maxErr > tolerance) {
      return { ok: false, reason: `VECTOR_DRIFT:${key}:${maxErr.toFixed(6)}` };
    }
  }
  return { ok: true, reason: null };
}
