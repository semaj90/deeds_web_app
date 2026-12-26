/**
 * CASE-SCENE-E2E-02b: deterministic pre-admission audit of a SceneGenerationPlanV1.
 *
 * The plan contract (`$lib/reconstruction/scene-generation-plan-v1`) stays the only plan owner.
 * This adds what that schema does not check: registry membership, geometry/instance budgets,
 * cell layout, and an explicit source-backed / hypothesis / unknown / blockout partition.
 * It grants no authorization and does not replace server reference resolution. Pure module.
 */
import { SceneGenerationPlanV1Schema } from '$lib/reconstruction/scene-generation-plan-v1.js';
import {
	SCENE_PRIMITIVE_KINDS_V1,
	resolveScenePrimitiveV1,
	type PrimitiveDetailLevelV1
} from '$lib/splat/scene-primitive-registry-v1.js';

export const CASE_SCENE_PLAN_AUDIT_SCHEMA_V1 = 'atlas.case-scene-plan-audit.v1' as const;

/** Matches the runtime recipe's residency bound. Larger layouts stream; they are not rejected. */
const MAX_RESIDENT_CELLS = 64;

export interface CaseScenePlanAuditV1 {
	schema: typeof CASE_SCENE_PLAN_AUDIT_SCHEMA_V1;
	canonicalAuthority: false;
	planHash: string;
	/** Any blocker means the plan must not be queued. */
	blockers: string[];
	warnings: string[];
	budgets: {
		instances: number;
		maxInstances: number;
		/** Registry primitives only; actors, assets and environment geometry are not counted. */
		primitiveTriangles: number;
		maxTriangles: number;
		cellCount: number;
		maxResidentCells: number;
	};
	epistemic: {
		/** Cues bound to a canonical source event with accepted review. Still claims until the server resolves them. */
		sourceBackedEventIds: string[];
		citedHypothesisEventIds: string[];
		disputedEventIds: string[];
		unknownStatusEventIds: string[];
		/** Scene-clock cues and uncited actors: authored by the user, not observed. */
		userBlockoutEventIds: string[];
		userBlockoutActorIds: string[];
		userBlockoutObjectIds: string[];
		unknownNarrative: ('why' | 'how')[];
	};
}

const detailByProfile: Readonly<Record<'retro' | 'balanced' | 'high', PrimitiveDetailLevelV1>> = {
	retro: 'retro',
	balanced: 'balanced',
	high: 'detailed'
};

export function auditCaseScenePlanV1(input: unknown): CaseScenePlanAuditV1 {
	const plan = SceneGenerationPlanV1Schema.parse(input);
	const blockers: string[] = [];
	const warnings: string[] = [];

	let primitiveTriangles = 0;
	for (const primitive of plan.primitives) {
		const kind = SCENE_PRIMITIVE_KINDS_V1.find((candidate) => candidate === primitive.registryId);
		if (!kind) {
			blockers.push(`PRIMITIVE_REGISTRY_ENTRY_UNSUPPORTED:${primitive.objectId}:${primitive.registryId}`);
			continue;
		}
		primitiveTriangles += resolveScenePrimitiveV1(kind, detailByProfile[plan.quality.profile]).estimatedTriangles;
	}
	const instances = plan.actors.length + plan.primitives.length + plan.assets.length;
	if (instances > plan.quality.maxInstances) blockers.push('INSTANCE_BUDGET_EXCEEDED');
	if (primitiveTriangles > plan.quality.maxTriangles) blockers.push('TRIANGLE_BUDGET_EXCEEDED');

	const { extentMeters, cellSizeMeters } = plan.environment;
	const cellCount = Math.ceil(extentMeters.x / cellSizeMeters) * Math.ceil(extentMeters.z / cellSizeMeters);
	if (cellCount > MAX_RESIDENT_CELLS) warnings.push('LAYOUT_REQUIRES_CELL_STREAMING');
	if (plan.environment.kind === 'custom') warnings.push('CUSTOM_ENVIRONMENT_REQUIRES_RESOLVER');
	if (plan.assets.length) warnings.push('ASSETS_REQUIRE_AUTHORIZED_RESOLVER');

	const placed = new Set(plan.placements.map((placement) => `${placement.targetKind}:${placement.targetId}`));
	for (const actor of plan.actors) if (!placed.has(`actor:${actor.actorId}`)) warnings.push(`ACTOR_NOT_PLACED:${actor.actorId}`);
	for (const primitive of plan.primitives) {
		if (!placed.has(`primitive:${primitive.objectId}`)) warnings.push(`PRIMITIVE_NOT_PLACED:${primitive.objectId}`);
	}

	const epistemic: CaseScenePlanAuditV1['epistemic'] = {
		sourceBackedEventIds: [],
		citedHypothesisEventIds: [],
		disputedEventIds: [],
		unknownStatusEventIds: [],
		userBlockoutEventIds: [],
		userBlockoutActorIds: plan.actors.filter((actor) => !actor.evidenceIds.length).map((actor) => actor.actorId).sort(),
		// The plan has no per-object citation field, so every primitive is authored blockout.
		userBlockoutObjectIds: plan.primitives.map((primitive) => primitive.objectId).sort(),
		unknownNarrative: (['why', 'how'] as const).filter((key) => plan.narrative[key].status === 'unknown')
	};
	for (const event of plan.events) {
		const bucket =
			event.clock.evidenceId === null ? epistemic.userBlockoutEventIds
			: event.status === 'disputed' || event.reviewStatus === 'disputed' ? epistemic.disputedEventIds
			: event.status === 'unknown' || event.reviewStatus === 'unresolved' ? epistemic.unknownStatusEventIds
			: event.sourceEvent && event.reviewStatus === 'accepted' ? epistemic.sourceBackedEventIds
			: epistemic.citedHypothesisEventIds;
		bucket.push(event.eventId);
	}
	for (const bucket of Object.values(epistemic)) bucket.sort();

	return {
		schema: CASE_SCENE_PLAN_AUDIT_SCHEMA_V1,
		canonicalAuthority: false,
		planHash: plan.planHash,
		blockers: blockers.sort(),
		warnings: warnings.sort(),
		budgets: {
			instances,
			maxInstances: plan.quality.maxInstances,
			primitiveTriangles,
			maxTriangles: plan.quality.maxTriangles,
			cellCount,
			maxResidentCells: MAX_RESIDENT_CELLS
		},
		epistemic
	};
}
