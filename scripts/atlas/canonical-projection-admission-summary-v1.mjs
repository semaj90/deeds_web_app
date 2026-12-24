export const CANONICAL_PROJECTION_PREDICATES_V1 = Object.freeze([
	'IDENTITY_ALIGNED', 'REVISION_QUALIFIED', 'SYMBOLS_RESOLVED',
	'SEMANTIC_OWNER_PROVEN', 'LATENT_FAMILY_PROVEN', 'GRAPH_MANIFEST_SEALED',
	'ONTOLOGY_COHORT_NONEMPTY', 'ORDINAL_MAP_SEALED', 'PROJECTIONS_CHECKSUM_ALIGNED',
	'BITFROST_KEYS_DERIVABLE', 'ACE_EVIDENCE_GROUNDED',
]);

// Checks that need finished projection, cache or retrieval output, so they run after projection.
export const PROMOTION_GATE_PREDICATES_V1 = Object.freeze([
	'PROJECTIONS_CHECKSUM_ALIGNED', 'BITFROST_KEYS_DERIVABLE', 'ACE_EVIDENCE_GROUNDED',
]);
export const PROJECTION_GATE_PREDICATES_V1 = Object.freeze(
	CANONICAL_PROJECTION_PREDICATES_V1.filter((gateId) => !PROMOTION_GATE_PREDICATES_V1.includes(gateId)),
);

/**
 * Report the projection and promotion gates separately for one representation.
 * An open projection gate allows UNPROMOTED output only. Anything that writes to live
 * tables or collections must still use summarizeCanonicalProjectionAdmissionV1.
 * Undeclared lanes keep the latent check; an undeclared representation blocks.
 */
export function evaluateProjectionGatesV1(predicates, { representationId = null, lanes = null } = {}) {
	const verdictOf = (gateId) => {
		const predicate = predicates?.[gateId];
		if (gateId !== 'SEMANTIC_OWNER_PROVEN') return predicate?.verdict ?? 'MISSING';
		if (!representationId) return 'REPRESENTATION_NOT_DECLARED';
		const owners = predicate?.by_representation;
		return owners && Object.hasOwn(owners, representationId)
			? owners[representationId]?.verdict ?? 'MISSING'
			: 'REPRESENTATION_NOT_ASSESSED';
	};
	const latentRequired = !Array.isArray(lanes) || lanes.length === 0 || lanes.some((lane) => /latent/i.test(String(lane)));
	const gate = (gateIds) => {
		const blocking = gateIds.map((gateId) => ({ gateId, status: verdictOf(gateId) })).filter(({ status }) => status !== 'PASS');
		return { open: blocking.length === 0, blocking };
	};
	const projection = gate(PROJECTION_GATE_PREDICATES_V1.filter((gateId) => latentRequired || gateId !== 'LATENT_FAMILY_PROVEN'));
	const promotion = gate(PROMOTION_GATE_PREDICATES_V1);
	return {
		representationId, lanes, latentRequired, projection, promotion,
		mayProjectUnpromoted: projection.open,
		mayPromote: projection.open && promotion.open,
	};
}

export function summarizeCanonicalProjectionAuditPredicatesV1(predicates) {
	if (!predicates || typeof predicates !== 'object' || Array.isArray(predicates)) {
		throw new TypeError('CANONICAL_PROJECTION_PREDICATES_REQUIRED');
	}

	const entries = Object.entries(predicates);
	const passingPredicateIds = entries.filter(([, predicate]) => predicate?.verdict === 'PASS').map(([gateId]) => gateId);
	const belowPassPredicateIds = entries.filter(([, predicate]) => predicate?.verdict !== 'PASS').map(([gateId, predicate]) => `${gateId}=${predicate?.verdict ?? 'MISSING_VERDICT'}`);
	const belowPassCount = belowPassPredicateIds.length;

	return {
		totalPredicateCount: entries.length,
		passCount: passingPredicateIds.length,
		belowPassCount,
		verdict: belowPassCount === 0 ? 'SAFE_TO_PROJECT' : 'NOT_SAFE_TO_PROJECT',
		reason: belowPassCount === 0
			? `All ${entries.length} predicates PASS.`
			: `${belowPassCount}/${entries.length} predicates below PASS: ${belowPassPredicateIds.join(', ')}`,
	};
}

export function summarizeCanonicalProjectionAdmissionV1(report) {
	const predicates = report?.predicates;
	if (!predicates || typeof predicates !== 'object' || Array.isArray(predicates)) {
		return {
			verdict: report?.overall_verdict ?? 'MISSING_VERDICT',
			admitted: false,
			blockingPredicates: [{
				gateId: 'PREDICATE_REPORT',
				status: 'MISSING',
				blockingReason: 'Admission report has no valid predicate collection.',
				details: null,
			}],
		};
	}

	const blockingPredicates = Object.entries(predicates)
		.filter(([, predicate]) => predicate?.verdict !== 'PASS')
		.map(([gateId, predicate]) => ({
			gateId,
			status: predicate?.verdict ?? 'MISSING_VERDICT',
			blockingReason: predicate?.note ?? 'Predicate did not pass and no explanation was recorded.',
			details: predicate,
		}));
	for (const gateId of CANONICAL_PROJECTION_PREDICATES_V1) {
		if (!Object.hasOwn(predicates, gateId)) {
			blockingPredicates.push({
				gateId,
				status: 'MISSING',
				blockingReason: 'Required canonical projection predicate is missing.',
				details: null,
			});
		}
	}

	return {
		verdict: report?.overall_verdict ?? 'MISSING_VERDICT',
		admitted: report?.overall_verdict === 'SAFE_TO_PROJECT' && blockingPredicates.length === 0,
		blockingPredicates,
	};
}
