/**
 * CASE-06 — tenant/case authorization for recommendation retrieval and readback. Pure.
 *
 * The check is injected and fails closed: only a literal `true` authorizes. A denial carries no
 * titles, snippets, citations or counts, and excluded sources are never counted.
 *
 * Note: the current case owner rule (`getAuthorizedCase`) has no tenant dimension; the caller's
 * check must supply tenant membership as well.
 */

export type CaseResearchScopeV1 = { actorId: number; tenantId: string; caseId: string };

export type CheckCaseResearchScopeV1 = (scope: CaseResearchScopeV1) => Promise<boolean>;

/** `tenantId: null` marks the shared public legal corpus; anything else is private to that tenant. */
export type ScopedSourceV1 = { tenantId: string | null; caseId: string | null };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function isCaseResearchAuthorizedV1(
	scope: CaseResearchScopeV1,
	check: CheckCaseResearchScopeV1 | undefined,
): Promise<boolean> {
	if (!check || !scope || !Number.isSafeInteger(scope.actorId) || scope.actorId <= 0) return false;
	if (typeof scope.tenantId !== 'string' || !scope.tenantId.trim() || !UUID_RE.test(scope.caseId)) return false;
	try {
		return (await check({ ...scope })) === true;
	} catch {
		return false;
	}
}

export function isSourceInScopeV1(scope: CaseResearchScopeV1, source: ScopedSourceV1): boolean {
	// Undefined is not null: a source with unstated ownership is excluded.
	if (source.tenantId === null) return source.caseId === null;
	return source.tenantId === scope.tenantId && (source.caseId === null || source.caseId === scope.caseId);
}

/** Apply before ranking. */
export function filterSourcesToScopeV1<T extends ScopedSourceV1>(scope: CaseResearchScopeV1, sources: readonly T[]): T[] {
	return sources.filter((source) => isSourceInScopeV1(scope, source));
}
