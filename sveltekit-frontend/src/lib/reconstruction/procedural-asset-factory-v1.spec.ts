// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
	PARAMETRIC_PRIMITIVES_V1,
	STARTER_ASSET_BLUEPRINTS_V1,
	buildProceduralAssetFactoryPromptV1,
	compileAssetBlueprintV1,
	computePrimitiveTrianglesV1,
	emitBlenderBpyScriptV1,
	emitThreeJsGeneratorSnippetV1
} from './procedural-asset-factory-v1.js';

describe('procedural-asset-factory-v1', () => {
	it('computes exact closed-form triangle counts for all 10 parametric primitives', () => {
		expect(Object.keys(PARAMETRIC_PRIMITIVES_V1)).toHaveLength(10);

		expect(computePrimitiveTrianglesV1('quad_card', { doubleSided: false })).toBe(2);
		expect(computePrimitiveTrianglesV1('quad_card', { doubleSided: true })).toBe(4);
		expect(computePrimitiveTrianglesV1('crossed_cards', { doubleSided: false })).toBe(4);
		expect(computePrimitiveTrianglesV1('crossed_cards', { doubleSided: true })).toBe(8);

		expect(computePrimitiveTrianglesV1('tapered_prism', { n: 5 }, ['cull_bottom_cap', 'cull_top_cap'])).toBe(10);
		expect(computePrimitiveTrianglesV1('tapered_prism', { n: 5 }, [])).toBe(16); // 4*5 - 4
		expect(computePrimitiveTrianglesV1('tapered_prism', { n: 5 }, ['cull_bottom_cap'])).toBe(13);

		expect(computePrimitiveTrianglesV1('deformed_box', {}, [])).toBe(12);
		expect(computePrimitiveTrianglesV1('deformed_box', {}, ['cull_bottom_cap'])).toBe(10);

		expect(computePrimitiveTrianglesV1('lofted_tube', { n: 4, k: 7 }, ['cull_start_cap', 'cull_end_cap'])).toBe(48);
		expect(computePrimitiveTrianglesV1('wheel_disc', { n: 6, flatDisc: false }, [])).toBe(24);
		expect(computePrimitiveTrianglesV1('wheel_disc', { n: 6, flatDisc: false }, ['cull_inner_cap'])).toBe(18);
		expect(computePrimitiveTrianglesV1('wheel_disc', { n: 6, flatDisc: true }, [])).toBe(12);

		expect(computePrimitiveTrianglesV1('wedge_ramp', {}, [])).toBe(8);
		expect(computePrimitiveTrianglesV1('wedge_ramp', {}, ['cull_bottom_cap'])).toBe(6);
		expect(computePrimitiveTrianglesV1('icosphere_low', { subdivisions: 0 }, [])).toBe(20);
		expect(computePrimitiveTrianglesV1('icosphere_low', { subdivisions: 1 }, [])).toBe(80);
		expect(computePrimitiveTrianglesV1('lathe_revolve', { n: 6, k: 4 }, ['cull_start_cap', 'cull_end_cap'])).toBe(36);
		expect(computePrimitiveTrianglesV1('lathe_revolve', { n: 6, k: 4 }, [])).toBe(44);
		expect(computePrimitiveTrianglesV1('arch_ring', { segments: 8, arcDeg: 180 }, [])).toBe(68);
		expect(computePrimitiveTrianglesV1('arch_ring', { segments: 8, arcDeg: 180 }, ['cull_start_cap', 'cull_end_cap'])).toBe(64);
		expect(computePrimitiveTrianglesV1('arch_ring', { segments: 8, arcDeg: 360 }, [])).toBe(64);
	});

	it('compiles oak_tree_ultra_low, sedan_140t, and fox_low_poly within budget and 40-50% focal share', () => {
		const tree = compileAssetBlueprintV1(STARTER_ASSET_BLUEPRINTS_V1.oak_tree_ultra_low);
		expect(tree.estimatedTris).toBe(42);
		expect(tree.estimatedTris).toBeLessThanOrEqual(48);
		expect(tree.focalShare).toBeGreaterThanOrEqual(0.4);
		expect(tree.focalShare).toBeLessThanOrEqual(0.5);
		expect(tree.warnings).toHaveLength(0);
		expect(tree.bsp.tier).toBe('L1D_FIT');
		expect(tree.jointPivots.length).toBeGreaterThanOrEqual(3);

		const sedan = compileAssetBlueprintV1(STARTER_ASSET_BLUEPRINTS_V1.sedan_140t);
		expect(sedan.estimatedTris).toBe(136);
		expect(sedan.estimatedTris).toBeLessThanOrEqual(140);
		expect(sedan.focalShare).toBeGreaterThanOrEqual(0.4);
		expect(sedan.focalShare).toBeLessThanOrEqual(0.5);
		expect(sedan.warnings).toHaveLength(0);
		expect(sedan.jointPivots.map((p) => p.name)).toEqual(['axle_fl', 'axle_fr', 'axle_rl', 'axle_rr']);

		const fox = compileAssetBlueprintV1(STARTER_ASSET_BLUEPRINTS_V1.fox_low_poly);
		expect(fox.estimatedTris).toBe(126);
		expect(fox.estimatedTris).toBeLessThanOrEqual(160);
		expect(fox.focalShare).toBeGreaterThanOrEqual(0.4);
		expect(fox.focalShare).toBeLessThanOrEqual(0.5);
		expect(fox.warnings).toHaveLength(0);
		expect(fox.blueprintHash).toMatch(/^[0-9a-f]{64}$/);
	});

	it('fails closed when estimated_tris exceeds triBudget or duplicate part IDs exist', () => {
		expect(() =>
			compileAssetBlueprintV1({
				...STARTER_ASSET_BLUEPRINTS_V1.oak_tree_ultra_low,
				triBudget: 30
			})
		).toThrow(/ASSET_TRI_BUDGET_EXCEEDED/);

		expect(() =>
			compileAssetBlueprintV1({
				name: 'dup_parts',
				domain: 'prop',
				triBudget: 100,
				parts: [
					{ partId: 'p1', label: 'A', primitiveSlug: 'quad_card', params: {}, cullingRules: [], position: [0, 0, 0], rotationDeg: [0, 0, 0], boundsSize: [1, 1, 1], materialKey: 'ivory', focalSilhouette: false },
					{ partId: 'p1', label: 'B', primitiveSlug: 'quad_card', params: {}, cullingRules: [], position: [1, 0, 0], rotationDeg: [0, 0, 0], boundsSize: [1, 1, 1], materialKey: 'ivory', focalSilhouette: false }
				]
			})
		).toThrow(/ASSET_DUPLICATE_PART_ID/);
	});

	it('emits strict LLM prompt contracts, Blender bpy scripts, and Three.js snippets with budget assertions', () => {
		const prompt = buildProceduralAssetFactoryPromptV1({
			domain: 'car',
			triBudget: 140,
			targetRuntime: 'blender_bpy'
		});
		expect(prompt).toContain('Hard triangle budget: 140 tris');
		expect(prompt).toContain('40-50% of the triangle budget');
		expect(prompt).toContain('assert total_tris <= 140');
		expect(prompt).toContain('sedan_140t');

		const compiled = compileAssetBlueprintV1(STARTER_ASSET_BLUEPRINTS_V1.sedan_140t);
		const bpy = emitBlenderBpyScriptV1(compiled);
		expect(bpy).toContain('assert total_tris <= SPEC["tri_budget"]');
		expect(bpy).toContain('build_alpha_cutout_image');
		expect(bpy).toContain('UVMap');
		expect(bpy).not.toContain('mat.use_nodes = True');
		const authored = {
			schema: 'atlas.scene-asset-authoring.v1' as const,
			paletteId: 'street-day',
			parts: compiled.blueprint.parts.map((part, index) => ({
				partId: part.partId,
				taxonomyId: 'pa:object.vehicle.car',
				primitiveId: part.primitiveSlug,
				parameters: part.boundsSize,
				colorHex: (part.colorHex ?? '#d8d3c6').toLowerCase(),
				materialId: null,
				shaderId: null,
				...(index === 0 ? { transform: { position: [0, 0, 0] as [number, number, number], quaternion: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] } } : {})
			}))
		};
		const authoredBpy = emitBlenderBpyScriptV1(compiled, '.tmp/asset-authoring-test', authored);
		expect(authoredBpy).toContain('atlas_scene_asset_authoring_v1');
		expect(authoredBpy).toContain('atlas_scene_asset_part_v1');
		expect(authoredBpy).toContain('scene_authoring_sha256');
		expect(() => emitBlenderBpyScriptV1(compiled, '.tmp/asset-authoring-test', {
			...authored,
			parts: authored.parts.map((part, index) => index === 0 ? { ...part, primitiveId: 'wrong-primitive' } : part)
		})).toThrow(/ASSET_AUTHORING_PRIMITIVE_MISMATCH/);

		const three = emitThreeJsGeneratorSnippetV1(compiled);
		expect(three).toContain('ASSET_TRI_BUDGET = 140');
		expect(three).toContain('totalTris > ASSET_TRI_BUDGET');
	});
});
