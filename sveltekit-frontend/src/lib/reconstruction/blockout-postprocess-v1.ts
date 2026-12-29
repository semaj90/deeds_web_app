/**
 * Pure deterministic post-processor for LLM prompt-driven blockout layouts.
 * Zero Three.js / WebGL / DOM dependency so two-pass snapping, stub clamping,
 * light capping, Z-fighting clearance, and FRE 107 motion tags are unit-testable in Node.
 */
import type { PromptBlockoutItemV1, PromptBlockoutPlanV1 } from './prompt-blockout-v1.js';

export const BLOCKOUT_MAX_POINT_LIGHTS_V1 = 6 as const;
export const BLOCKOUT_GROUND_SLAB_Y_V1 = 0.01 as const;
export const BLOCKOUT_GROUND_SNAP_Y_V1 = 0.02 as const;

export type BlockoutMotionClassV1 = 'STATIC' | 'MOVING' | 'ILLUSTRATIVE';

export function isElevatedBlockoutItemV1(id: string, label: string): boolean {
	return /canopy|roof|awning|cloud|moon|sign_top|fixture|bulb|beam|overhang/i.test(`${id} ${label}`);
}

export function isBlockoutLightEmitterV1(id: string, label: string): boolean {
	return /streetlight|street_light|lamp|light|canopy|awning/i.test(`${id} ${label}`);
}

export function isBlockoutLampHeadV1(id: string, label: string): boolean {
	return /lamp|light|bulb/i.test(`${id} ${label}`) && !/pole/i.test(`${id} ${label}`);
}

export function isBlockoutPillarOrPoleV1(id: string, label: string): boolean {
	return /pillar|column|pole/i.test(`${id} ${label}`);
}

export function isBlockoutSupportPillarV1(id: string, label: string): boolean {
	return /pillar|column|post/i.test(`${id} ${label}`);
}

export function isBlockoutCanopyV1(id: string, label: string): boolean {
	return /canopy|awning/i.test(`${id} ${label}`);
}

export function computeBlockoutMotionClassV1(
	item: Pick<PromptBlockoutItemV1, 'layer' | 'illustrative'>
): BlockoutMotionClassV1 {
	if (item.illustrative || item.layer === 'scenery') return 'ILLUSTRATIVE';
	if (item.layer === 'vehicle' || item.layer === 'figure') return 'MOVING';
	return 'STATIC';
}

export function clampBlockoutItemSizeV1(
	item: Pick<PromptBlockoutItemV1, 'id' | 'label' | 'size'>
): [number, number, number] {
	const scaled: [number, number, number] = [item.size[0], item.size[1], item.size[2]];
	if (isBlockoutPillarOrPoleV1(item.id, item.label)) {
		scaled[0] = Math.max(scaled[0], 0.35);
		scaled[2] = Math.max(scaled[2], 0.35);
		scaled[1] = Math.max(scaled[1], 4.0);
	}
	return scaled;
}

/** Order ground-resting items (Pass 1) ahead of elevated structures (Pass 2). */
export function orderBlockoutTwoPassV1(
	items: readonly PromptBlockoutItemV1[]
): PromptBlockoutItemV1[] {
	return [
		...items.filter((item) => !isElevatedBlockoutItemV1(item.id, item.label)),
		...items.filter((item) => isElevatedBlockoutItemV1(item.id, item.label))
	];
}

export interface PlannedBlockoutItemV1 {
	readonly item: PromptBlockoutItemV1;
	readonly elevated: boolean;
	readonly scaledSize: readonly [number, number, number];
	readonly targetBottomY: number;
	readonly estimatedTopY: number;
	readonly motionClass: BlockoutMotionClassV1;
	readonly isEmitter: boolean;
	readonly emissiveLens: boolean;
	readonly attachPointLight: boolean;
}

export interface BlockoutPostProcessPlanV1 {
	readonly groundSlabY: number;
	readonly groundSnapY: number;
	readonly pillarTopY: number;
	readonly pointLightCount: number;
	readonly lightsCapped: boolean;
	readonly placedItems: readonly PlannedBlockoutItemV1[];
}

export function planBlockoutPostProcessV1(
	plan: Pick<PromptBlockoutPlanV1, 'items'>,
	isNight: boolean
): BlockoutPostProcessPlanV1 {
	const ordered = orderBlockoutTwoPassV1(plan.items);
	const placedItems: PlannedBlockoutItemV1[] = [];
	let pillarTopY = 0;
	let pointLightCount = 0;
	let emitterEligibleCount = 0;

	for (const item of ordered) {
		const elevated = isElevatedBlockoutItemV1(item.id, item.label);
		const scaledSize = clampBlockoutItemSizeV1(item);
		let targetBottomY: number = BLOCKOUT_GROUND_SNAP_Y_V1;
		if (elevated) {
			if (isBlockoutCanopyV1(item.id, item.label) && pillarTopY > 0) {
				targetBottomY = pillarTopY;
			} else if (item.anchor === 'bottom') {
				targetBottomY = Math.max(BLOCKOUT_GROUND_SNAP_Y_V1, item.position[1]);
			} else {
				targetBottomY = Math.max(BLOCKOUT_GROUND_SNAP_Y_V1, item.position[1] - scaledSize[1] / 2);
			}
		}
		const estimatedTopY = targetBottomY + scaledSize[1];
		if (!elevated && isBlockoutSupportPillarV1(item.id, item.label)) {
			pillarTopY = Math.max(pillarTopY, estimatedTopY);
		}
		const isEmitter = isBlockoutLightEmitterV1(item.id, item.label);
		const emissiveLens = isNight && isBlockoutLampHeadV1(item.id, item.label);
		let attachPointLight = false;
		if (isNight && isEmitter) {
			emitterEligibleCount += 1;
			if (pointLightCount < BLOCKOUT_MAX_POINT_LIGHTS_V1) {
				attachPointLight = true;
				pointLightCount += 1;
			}
		}
		placedItems.push({
			item,
			elevated,
			scaledSize,
			targetBottomY,
			estimatedTopY,
			motionClass: computeBlockoutMotionClassV1(item),
			isEmitter,
			emissiveLens,
			attachPointLight
		});
	}

	return {
		groundSlabY: BLOCKOUT_GROUND_SLAB_Y_V1,
		groundSnapY: BLOCKOUT_GROUND_SNAP_Y_V1,
		pillarTopY,
		pointLightCount,
		lightsCapped: emitterEligibleCount > BLOCKOUT_MAX_POINT_LIGHTS_V1,
		placedItems
	};
}
