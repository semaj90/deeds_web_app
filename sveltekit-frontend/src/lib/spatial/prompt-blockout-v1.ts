/**
 * Prompt -> object concept -> admitted recipe -> mesh in a scene_local frame.
 *
 * Words choose WHAT to build (exact words only, no similarity). Numbers come from the caller: the floor
 * point is never read from the prompt. Geometry is the existing taxonomy recipe, so it is an
 * illustrative blockout in scene units, not a measurement. Recipes and vertices are owned by
 * reconstruction/taxonomy-primitive-builders-v1.ts and procedural-world-primitives-v1.ts. Pure module.
 */
import { buildTaxonomyPrimitiveRecipeV1 } from '../reconstruction/taxonomy-primitive-builders-v1.js';
import { SOURCE_CLASS_SYNTHETIC_V1 } from './chr3d-world-tile-codec-v1.js';
import { generateBoxMeshV1 } from './procedural-world-primitives-v1.js';

const OBJECT_CONCEPTS: Readonly<Record<string, string>> = {
	table: 'pa:object.furniture.table',
	desk: 'pa:object.furniture.desk'
};
/** Both recipes are drawn in wood colors; another requested material is refused, not silently ignored. */
const OTHER_MATERIALS = ['metal', 'steel', 'glass', 'plastic', 'stone', 'concrete', 'brick', 'leather', 'fabric', 'marble'];

export type BlockoutRefusalV1 = 'NO_KNOWN_OBJECT' | 'SEVERAL_OBJECTS' | 'UNSUPPORTED_MATERIAL' | 'INVALID_POSITION' | 'UNSUPPORTED_RECIPE_PART';

export function buildBlockoutFromPromptV1(prompt: string, floorPoint: readonly [number, number, number]) {
	const refuse = (reason: BlockoutRefusalV1) => ({ status: 'UNRESOLVED' as const, reason });
	const words = prompt.toLowerCase().split(/[^a-z]+/);
	const objects = Object.keys(OBJECT_CONCEPTS).filter((name) => words.includes(name));
	if (objects.length === 0) return refuse('NO_KNOWN_OBJECT');
	if (objects.length > 1) return refuse('SEVERAL_OBJECTS');
	if (OTHER_MATERIALS.some((material) => words.includes(material))) return refuse('UNSUPPORTED_MATERIAL');
	if (floorPoint.length !== 3 || !floorPoint.every(Number.isFinite)) return refuse('INVALID_POSITION');

	const conceptId = OBJECT_CONCEPTS[objects[0]!]!;
	const recipe = buildTaxonomyPrimitiveRecipeV1(conceptId);
	if (recipe.status !== 'dedicated' || recipe.parts.some((p) => p.shape !== 'box' || p.rot)) return refuse('UNSUPPORTED_RECIPE_PART');

	const floorY = Math.min(...recipe.parts.map((p) => p.pos[1] - p.size[1] / 2));
	const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [], trianglePart: number[] = [];
	recipe.parts.forEach((part, partIndex) => {
		const box = generateBoxMeshV1(...part.size, SOURCE_CLASS_SYNTHETIC_V1);
		const base = positions.length / 3;
		const offset = [floorPoint[0] + part.pos[0], floorPoint[1] + part.pos[1] - floorY, floorPoint[2] + part.pos[2]];
		box.positions.forEach((value, i) => positions.push(value + offset[i % 3]!));
		normals.push(...box.normals);
		uvs.push(...box.uvs);
		box.indices.forEach((index) => indices.push(base + index));
		for (let t = 0; t < box.triangleCount; t++) trianglePart.push(partIndex);
	});

	return {
		status: 'RESOLVED' as const,
		conceptId,
		frame: 'scene_local' as const,
		units: 'scene_units_not_measured' as const,
		provenance: 'SYNTHETIC' as const,
		floorPoint: [...floorPoint] as [number, number, number],
		positions: new Float32Array(positions),
		normals: new Float32Array(normals),
		uvs: new Float32Array(uvs),
		indices: new Uint16Array(indices),
		/** triangle id -> recipe part index, for click-to-part picking */
		trianglePart: new Uint8Array(trianglePart),
		partColors: recipe.parts.map((p) => p.color)
	};
}
