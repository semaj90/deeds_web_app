export const ATLAS_SYSTEM_RECORD_KEY = '_atlas_system_record';

/** Adds the administrative-record exclusion to object-style Qdrant filters. */
export function buildAtlasQdrantFilter(filters: Record<string, unknown> = {}) {
  const clause = (value: unknown): unknown[] =>
    value == null ? [] : Array.isArray(value) ? value : [value];
  const isCondition = (value: unknown) => typeof value === 'object' && value !== null;
  const { must: rawMust, must_not: rawMustNot, should: rawShould, min_should: rawMinShould, ...rest } = filters;

  // Qdrant allows each clause to be one condition or an array of them. A payload field may
  // itself be called "must", so only object/array values select the filter shape.
  if ([rawMust, rawMustNot, rawShould, rawMinShould].some(isCondition)) {
    const stray = Object.keys(rest);
    if (stray.length > 0) throw new Error(`QDRANT_FILTER_MIXED_SHAPE:${stray.join(',')}`);
    return {
      ...(rawShould == null ? {} : { should: clause(rawShould) }),
      must: clause(rawMust),
      ...(rawMinShould == null ? {} : { min_should: rawMinShould }),
      must_not: [
        ...clause(rawMustNot),
        { key: ATLAS_SYSTEM_RECORD_KEY, match: { value: true } },
      ],
    };
  }

  const must = Object.entries(filters).map(([key, value]) => {
    if (value == null || value === '') throw new Error(`QDRANT_FILTER_VALUE_MISSING:${key}`);
    return { key, match: Array.isArray(value) ? { any: value } : { value } };
  });

  return {
    must,
    must_not: [{ key: ATLAS_SYSTEM_RECORD_KEY, match: { value: true } }],
  };
}

export type RetrievalScopeV1 =
  | { dataEnvironment: 'workstation'; workspaceId: string; workspaceRevision: string }
  | { dataEnvironment: 'legal-ai'; caseId: string };

/**
 * Builds a filter whose corpus scope comes from trusted server code. Caller filters may
 * narrow the search; they may not name a scope key or add `should` alternatives.
 */
export function buildScopedQdrantFilterV1(
  scope: RetrievalScopeV1,
  callerMust: Array<Record<string, unknown>> = [],
) {
  let required: Array<[string, string]>;
  if (scope.dataEnvironment === 'workstation') {
    if (!/^sha256:[0-9a-f]{64}$/.test(scope.workspaceRevision ?? '')) {
      throw new Error('QDRANT_SCOPE_WORKSPACE_REVISION_INVALID');
    }
    required = [['workspace_id', scope.workspaceId], ['workspace_revision', scope.workspaceRevision]];
  } else if (scope.dataEnvironment === 'legal-ai') {
    required = [['case_id', scope.caseId]];
  } else {
    throw new Error('QDRANT_SCOPE_DATA_ENVIRONMENT_INVALID');
  }
  for (const [key, value] of required) {
    if (typeof value !== 'string' || !value.trim()) throw new Error(`QDRANT_SCOPE_VALUE_MISSING:${key}`);
  }
  const reserved = new Set(['workspace_id', 'workspace_revision', 'case_id']);
  for (const condition of callerMust) {
    if (typeof condition.key !== 'string' || reserved.has(condition.key)) {
      throw new Error(`QDRANT_SCOPE_CALLER_CONDITION_REFUSED:${String(condition.key)}`);
    }
  }
  return buildAtlasQdrantFilter({
    must: [...required.map(([key, value]) => ({ key, match: { value } })), ...callerMust],
  });
}
