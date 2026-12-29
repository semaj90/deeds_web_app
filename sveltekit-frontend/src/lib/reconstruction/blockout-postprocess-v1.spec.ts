// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { parsePromptBlockoutV1 } from './prompt-blockout-v1.js';
import {
	BLOCKOUT_GROUND_SLAB_Y_V1,
	BLOCKOUT_GROUND_SNAP_Y_V1,
	BLOCKOUT_MAX_POINT_LIGHTS_V1,
	planBlockoutPostProcessV1
} from './blockout-postprocess-v1.js';

// Static 12-item "Night gas station" fixture with adversarial order: canopy_roof appears BEFORE
// two stubbed 1.5m pillars so single-pass snapping would bury the roof inside the clamped pillars.
const NIGHT_GAS_STATION_RAW = JSON.stringify({
	summary: 'Night gas station with concrete canopy on 2 pillars, 2 fuel pumps, 1 red sedan, 2 figures, 1 streetlight, 3 hedges',
	groundColor: '#111214',
	skyColor: '#0b1020',
	items: [
		{ id: 'canopy_roof', label: 'Concrete canopy', kind: 'box', material: 'steel', position: [0, 2.0, 0], size: [12, 0.6, 8], anchor: 'bottom', layer: 'structure', illustrative: false },
		{ id: 'pillar_left', label: 'Left pillar', kind: 'cylinder', material: 'steel', position: [-4, 0, 0], size: [0.2, 1.5, 0.2], anchor: 'bottom', layer: 'structure', illustrative: false },
		{ id: 'pillar_right', label: 'Right pillar', kind: 'cylinder', material: 'steel', position: [4, 0, 0], size: [0.2, 1.5, 0.2], anchor: 'bottom', layer: 'structure', illustrative: false },
		{ id: 'fuel_pump_1', label: 'Fuel pump 1', kind: 'box', material: 'ivory', position: [-1.5, 0, 0], size: [0.9, 1.8, 0.6], anchor: 'bottom', layer: 'prop', illustrative: false },
		{ id: 'fuel_pump_2', label: 'Fuel pump 2', kind: 'box', material: 'ivory', position: [1.5, 0, 0], size: [0.9, 1.8, 0.6], anchor: 'bottom', layer: 'prop', illustrative: false },
		{ id: 'red_sedan', label: 'Red sedan', kind: 'box', material: 'dark-leather', color: '#cc2929', position: [0, 0, 3.2], size: [1.9, 1.4, 4.4], anchor: 'bottom', layer: 'vehicle', illustrative: false },
		{ id: 'figure_1', label: 'Block figure 1', kind: 'box', material: 'ivory', position: [5.5, 0, -2], size: [0.5, 1.75, 0.4], anchor: 'bottom', layer: 'figure', illustrative: false },
		{ id: 'figure_2', label: 'Block figure 2', kind: 'box', material: 'ivory', position: [6.4, 0, -1.8], size: [0.5, 1.75, 0.4], anchor: 'bottom', layer: 'figure', illustrative: false },
		{ id: 'streetlight_1', label: 'Streetlight lamp', kind: 'cylinder', material: 'ivory', position: [-7, 0, 4], size: [0.25, 3.0, 0.25], anchor: 'bottom', layer: 'prop', illustrative: false },
		{ id: 'hedge_1', label: 'Hedge 1', kind: 'box', material: 'dark-leather', color: '#3b6b35', position: [-8, 0, -5], size: [2, 1, 1], anchor: 'bottom', layer: 'scenery', illustrative: false },
		{ id: 'hedge_2', label: 'Hedge 2', kind: 'box', material: 'dark-leather', color: '#3b6b35', position: [-5, 0, -5], size: [2, 1, 1], anchor: 'bottom', layer: 'scenery', illustrative: false },
		{ id: 'hedge_3', label: 'Hedge 3', kind: 'box', material: 'dark-leather', color: '#3b6b35', position: [-2, 0, -5], size: [2, 1, 1], anchor: 'bottom', layer: 'scenery', illustrative: false }
	]
});

describe('blockout-postprocess-v1 (Night gas station fixture)', () => {
	it('snaps canopy_roof onto clamped 4.0m pillars in Pass 2 and clears ground slab Z-fighting', () => {
		const plan = parsePromptBlockoutV1(NIGHT_GAS_STATION_RAW, {
			modelId: 'static-fixture',
			prompt: 'Night gas station: concrete canopy on 2 pillars, 2 fuel pumps, 1 red parked sedan, 2 block figures near the door, 1 streetlight, 3 hedges'
		});
		expect(plan.items).toHaveLength(12);

		const result = planBlockoutPostProcessV1(plan, true);
		expect(result.groundSnapY).toBeGreaterThan(result.groundSlabY);
		expect(result.groundSlabY).toBe(BLOCKOUT_GROUND_SLAB_Y_V1);
		expect(result.groundSnapY).toBe(BLOCKOUT_GROUND_SNAP_Y_V1);
		expect(result.pillarTopY).toBeCloseTo(4.02, 5);

		const byId = new Map(result.placedItems.map((p) => [p.item.id, p]));
		expect(byId.get('pillar_left')?.scaledSize).toEqual([0.35, 4.0, 0.35]);
		expect(byId.get('canopy_roof')?.targetBottomY).toBeCloseTo(4.02, 5);
		expect(result.placedItems.at(-1)?.item.id).toBe('canopy_roof'); // elevated placed in Pass 2

		expect(byId.get('canopy_roof')?.motionClass).toBe('STATIC');
		expect(byId.get('fuel_pump_1')?.motionClass).toBe('STATIC');
		expect(byId.get('red_sedan')?.motionClass).toBe('MOVING');
		expect(byId.get('figure_1')?.motionClass).toBe('MOVING');
		expect(byId.get('hedge_1')?.motionClass).toBe('ILLUSTRATIVE');
		expect(byId.get('hedge_1')?.item.illustrative).toBe(true);

		expect(result.pointLightCount).toBe(2); // canopy + streetlight_1
		expect(result.lightsCapped).toBe(false);
		expect(byId.get('streetlight_1')?.emissiveLens).toBe(true);
	});

	it('caps night PointLights at BLOCKOUT_MAX_POINT_LIGHTS_V1 while keeping all lamp heads emissive', () => {
		const lamps = Array.from({ length: 10 }, (_, idx) => ({
			id: `lamp_${idx + 1}`,
			label: `Streetlight lamp ${idx + 1}`,
			kind: 'cylinder',
			material: 'ivory',
			position: [idx * 2 - 9, 0, 2],
			size: [0.3, 4.5, 0.3],
			anchor: 'bottom',
			layer: 'prop',
			illustrative: false
		}));
		const plan = parsePromptBlockoutV1(
			JSON.stringify({ summary: 'Ten streetlights', groundColor: '#222222', skyColor: '#050814', items: lamps }),
			{ modelId: 'static-fixture', prompt: 'Ten night streetlights' }
		);

		const night = planBlockoutPostProcessV1(plan, true);
		expect(night.pointLightCount).toBe(BLOCKOUT_MAX_POINT_LIGHTS_V1);
		expect(night.lightsCapped).toBe(true);
		expect(night.placedItems.every((p) => p.emissiveLens)).toBe(true);

		const day = planBlockoutPostProcessV1(plan, false);
		expect(day.pointLightCount).toBe(0);
		expect(day.lightsCapped).toBe(false);
		expect(day.placedItems.every((p) => !p.emissiveLens)).toBe(true);
	});
});
