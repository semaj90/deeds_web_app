import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

export const KPARAM_TYPED_SCHEMA_VERSION_V1 = 'atlas.kparam-typed-params.v1';

const DECLARED_PARAM_SPECS_V1 = Object.freeze({
  site: (raw) => {
    const trimmed = raw.trim();
    if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(trimmed)) {
      throw new Error(`KPARAM_INVALID_VALUE:site:${raw}`);
    }
    return trimmed;
  },
  maxPages: (raw) => {
    const trimmed = raw.trim();
    if (!/^[1-9]\d{0,5}$/.test(trimmed)) {
      throw new Error(`KPARAM_INVALID_VALUE:maxPages:${raw}`);
    }
    const n = Number(trimmed);
    if (!Number.isSafeInteger(n) || n < 1 || n > 100000) {
      throw new Error(`KPARAM_OUT_OF_RANGE:maxPages:${raw}`);
    }
    return n;
  },
});

/**
 * Strict boolean string parser — never uses z.coerce.boolean() semantics (where "false" -> true).
 * Ready for future declared boolean task params.
 */
export function parseStrictBooleanParamV1(raw) {
  if (typeof raw !== 'string') throw new Error('KPARAM_BOOLEAN_MUST_BE_STRING');
  const trimmed = raw.trim();
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  throw new Error(`KPARAM_INVALID_BOOLEAN:${raw}`);
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * KPARAM-03: Resolve raw string task params against the versioned declared-param schema.
 * Raw `params` stays strings; unknown keys are rejected; output carries a deterministic SHA-256.
 * Never grants write or GPU permissions.
 */
export function resolveTypedKanbanParamsV1(rawParams) {
  if (!rawParams || typeof rawParams !== 'object' || Array.isArray(rawParams)) {
    throw new Error('KPARAM_PARAMS_OBJECT_REQUIRED');
  }
  const resolved = {};
  for (const key of Object.keys(rawParams).sort()) {
    const rawVal = rawParams[key];
    if (typeof rawVal !== 'string') {
      throw new Error(`KPARAM_RAW_VALUE_MUST_BE_STRING:${key}`);
    }
    const parser = DECLARED_PARAM_SPECS_V1[key];
    if (!parser) {
      throw new Error(`KPARAM_UNKNOWN_KEY:${key}`);
    }
    resolved[key] = parser(rawVal);
  }
  const canonicalPayload = canonicalJson({
    schemaVersion: KPARAM_TYPED_SCHEMA_VERSION_V1,
    resolved,
  });
  const resolvedSha256 = `sha256:${createHash('sha256').update(canonicalPayload, 'utf8').digest('hex')}`;
  return {
    schemaVersion: KPARAM_TYPED_SCHEMA_VERSION_V1,
    raw: { ...rawParams },
    resolved,
    resolvedSha256,
    grantsWritePermission: false,
    grantsGpuPermission: false,
  };
}

/**
 * Rows to copy from the workboard into kanban_tasks.params. A task that declares no parameters is left out, so
 * stored values are never cleared by silence. A task with an invalid, repeated or malformed entry is rejected
 * whole, not stored in part. The same task id declared twice with different values is refused.
 * There is no syntax for "clear the stored parameters".
 */
export function declaredParamRows(taskInventory) {
  const seen = new Map();
  const conflicts = new Set();
  const invalid = new Map();
  for (const t of taskInventory) {
    const params = t.declared?.params;
    const bad = (t.declared?.warnings ?? []).filter((w) => /^(PARAM_|MALFORMED:\s*p\.)/.test(w));
    if (t.stableKey && bad.length) invalid.set(t.stableKey, bad);
    if (!t.stableKey || bad.length || !params || !Object.keys(params).length) continue;
    const prior = seen.get(t.stableKey);
    if (prior && !isDeepStrictEqual(prior, params)) conflicts.add(t.stableKey);
    seen.set(t.stableKey, params);
  }
  if (conflicts.size) throw new Error(`KANBAN_PARAMS_CONFLICTING_DECLARATIONS:${[...conflicts].sort().join(',')}`);
  const rows = [];
  for (const [task_id, params] of seen) {
    if (invalid.has(task_id)) continue;
    try {
      const typed = resolveTypedKanbanParamsV1(params);
      rows.push({
        task_id,
        params: typed.raw,
        resolvedParams: typed.resolved,
        resolvedSha256: typed.resolvedSha256,
        schemaVersion: typed.schemaVersion,
      });
    } catch (err) {
      invalid.set(task_id, [err instanceof Error ? err.message : String(err)]);
    }
  }
  return {
    rows,
    invalid: [...invalid].map(([task_id, warnings]) => ({ task_id, warnings })),
  };
}
