export function summarizeRf6PreconditionsV1(checks) {
	const failedChecks = Object.entries(checks)
		.filter(([, passed]) => passed !== true)
		.map(([name]) => name);
	return {
		status: failedChecks.length === 0 ? 'RF6_SEMANTIC_VOTE_PRECONDITIONS_READY' : 'RF6_SEMANTIC_VOTE_PRECONDITIONS_INCOMPLETE',
		failedChecks,
		ready: failedChecks.length === 0,
	};
}
