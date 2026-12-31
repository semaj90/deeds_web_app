/**
 * Browser-safe draft builder for click-to-place demonstrative primitives (COMP-03b).
 * Produces `geometryRecipes` + `authoredSceneObjects` entries validated by
 * `scene-object-contract-v1.ts`. Local until explicitly saved; never attaches
 * evidence `sourceBinding`.
 */
import { createGeometryRecipeV1 } from './scene-object-registry-v1.js';
import {
	sceneGeometryRecipeV1Schema,
	sceneObjectInstanceV1Schema,
	type SceneGeometryRecipeV1,
	type SceneObjectInstanceV1
} from './scene-object-contract-v1.js';

export const PLACEABLE_PRIMITIVE_KINDS_V1 = ['box', 'sphere', 'cylinder', 'cone'] as const;
export type PlaceablePrimitiveKindV1 = (typeof PLACEABLE_PRIMITIVE_KINDS_V1)[number];

const DEFAULT_PRIMITIVE_SPECS_V1: Record<PlaceablePrimitiveKindV1, {
	recipeId: string;
	name: string;
	label: string;
	ontologyConceptId: string;
	dimensions: SceneGeometryRecipeV1['dimensions'];
	halfHeight: number;
	materialKey: string;
}> = {
	box: {
		recipeId: 'primitive:box:1m',
		name: 'Box (1 m)',
		label: 'Box',
		ontologyConceptId: 'pa:primitive:box',
		dimensions: { width: 1, height: 1, depth: 1 },
		halfHeight: 0.5,
		materialKey: 'ivory'
	},
	sphere: {
		recipeId: 'primitive:sphere:0.5m',
		name: 'Sphere (0.5 m radius)',
		label: 'Sphere',
		ontologyConceptId: 'pa:primitive:sphere',
		dimensions: { radius: 0.5 },
		halfHeight: 0.5,
		materialKey: 'ivory'
	},
	cylinder: {
		recipeId: 'primitive:cylinder:0.4x1.2m',
		name: 'Cylinder (0.4 m × 1.2 m)',
		label: 'Cylinder',
		ontologyConceptId: 'pa:primitive:cylinder',
		dimensions: { radius: 0.4, height: 1.2 },
		halfHeight: 0.6,
		materialKey: 'steel'
	},
	cone: {
		recipeId: 'primitive:cone:0.5x1.2m',
		name: 'Cone (0.5 m × 1.2 m)',
		label: 'Cone',
		ontologyConceptId: 'pa:primitive:cone',
		dimensions: { radius: 0.5, height: 1.2 },
		halfHeight: 0.6,
		materialKey: 'brass'
	}
};

export interface PlacePrimitiveInputV1 {
	kind: PlaceablePrimitiveKindV1;
	authoredObjects: readonly SceneObjectInstanceV1[];
	geometryRecipes: readonly SceneGeometryRecipeV1[];
	/** Optional explicit world position; defaults to a staggered floor-plane slot. */
	position?: readonly [number, number, number];
	/** Optional UUID generator for deterministic unit tests. */
	createObjectId?: () => string;
}

export interface PlacePrimitiveResultV1 {
	geometryRecipes: SceneGeometryRecipeV1[];
	authoredObjects: SceneObjectInstanceV1[];
	placed: SceneObjectInstanceV1;
	recipe: SceneGeometryRecipeV1;
	reusedRecipe: boolean;
}

/** First grid slot with no placed object on it, so placing after a delete does not stack shapes. */
function defaultStaggeredPosition(objects: readonly SceneObjectInstanceV1[], halfHeight: number): [number, number, number] {
	for (let slot = 0; ; slot += 1) {
		const x = Number(((slot % 4) * 1.6 - 2.4).toFixed(3));
		const z = Number((Math.floor(slot / 4) * 1.6).toFixed(3));
		if (!objects.some(({ transform: { position } }) => Math.abs(position[0] - x) < 0.8 && Math.abs(position[2] - z) < 0.8)) {
			return [x, halfHeight, z];
		}
	}
}

/**
 * World position for a shape resting on the floor plane (y = 0) where a picking ray meets it.
 * Returns null when the ray does not point down onto the floor within `maxDistance`.
 */
export function floorPlacementPositionV1(input: {
	kind: PlaceablePrimitiveKindV1;
	origin: { x: number; y: number; z: number };
	direction: { x: number; y: number; z: number };
	maxDistance?: number;
}): [number, number, number] | null {
	const { origin, direction } = input;
	const distance = -origin.y / direction.y;
	if (!(distance > 0) || distance > (input.maxDistance ?? 500)) return null;
	const x = origin.x + direction.x * distance;
	const z = origin.z + direction.z * distance;
	if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
	return [Number(x.toFixed(3)), DEFAULT_PRIMITIVE_SPECS_V1[input.kind].halfHeight, Number(z.toFixed(3))];
}

/**
 * Adds one demonstrative primitive instance to the local draft arrays.
 * Reuses the canonical recipe when already present so placing 10 boxes creates
 * 1 recipe and 10 instanced references (zero mesh bytes stored in the manifest).
 */
export function placePrimitiveObjectV1(input: PlacePrimitiveInputV1): PlacePrimitiveResultV1 {
	const spec = DEFAULT_PRIMITIVE_SPECS_V1[input.kind];
	const existingRecipe = input.geometryRecipes.find((item) => item.recipeId === spec.recipeId);
	const recipe = existingRecipe ?? sceneGeometryRecipeV1Schema.parse(
		createGeometryRecipeV1({
			recipeId: spec.recipeId,
			name: spec.name,
			primitiveKind: input.kind,
			dimensions: spec.dimensions,
			materialKey: spec.materialKey,
			detailLevel: 'balanced'
		})
	);
	const geometryRecipes = existingRecipe ? [...input.geometryRecipes] : [...input.geometryRecipes, recipe];
	// One past the highest index in use, so names and indices stay unique after a delete.
	const nextIndex = input.authoredObjects
		.filter((item) => item.recipeId === recipe.recipeId)
		.reduce((next, item) => Math.max(next, (item.instanceIndex ?? 0) + 1), 0);
	const objectId = input.createObjectId?.() ?? crypto.randomUUID();
	const position: [number, number, number] = input.position
		? [input.position[0], input.position[1], input.position[2]]
		: defaultStaggeredPosition(input.authoredObjects, spec.halfHeight);
	const placed = sceneObjectInstanceV1Schema.parse({
		objectId,
		name: `${spec.label} ${nextIndex + 1}`,
		recipeId: recipe.recipeId,
		ontologyConceptId: spec.ontologyConceptId,
		transform: {
			position,
			rotationXyzw: [0, 0, 0, 1],
			scale: [1, 1, 1]
		},
		isInstanced: true,
		instancedMeshKey: recipe.recipeId,
		instanceIndex: nextIndex
	});
	return {
		geometryRecipes,
		authoredObjects: [...input.authoredObjects, placed],
		placed,
		recipe,
		reusedRecipe: Boolean(existingRecipe)
	};
}

/**
 * COMP-03c: updates position, rotation, or scale on one locally placed object.
 * Returns a new validated array; leaves unrelated objects untouched.
 */
export function updatePlacedObjectTransformV1(input: {
	authoredObjects: readonly SceneObjectInstanceV1[];
	objectId: string;
	position?: readonly [number, number, number];
	rotationXyzw?: readonly [number, number, number, number];
	scale?: readonly [number, number, number];
}): SceneObjectInstanceV1[] {
	return input.authoredObjects.map((item) => {
		if (item.objectId !== input.objectId) return item;
		return sceneObjectInstanceV1Schema.parse({
			...item,
			transform: {
				position: input.position ? [input.position[0], input.position[1], input.position[2]] : item.transform.position,
				rotationXyzw: input.rotationXyzw
					? [input.rotationXyzw[0], input.rotationXyzw[1], input.rotationXyzw[2], input.rotationXyzw[3]]
					: item.transform.rotationXyzw,
				scale: input.scale ? [input.scale[0], input.scale[1], input.scale[2]] : item.transform.scale
			}
		});
	});
}

/**
 * Writes the draft arrays into a manifest. An empty array removes the key, so objects
 * deleted from a saved scene are not carried forward by spreading the previous manifest.
 */
export function withPlacedObjectsV1<T extends object>(
	manifest: T,
	authoredObjects: readonly SceneObjectInstanceV1[],
	geometryRecipes: readonly SceneGeometryRecipeV1[]
): T & { authoredSceneObjects?: SceneObjectInstanceV1[]; geometryRecipes?: SceneGeometryRecipeV1[] } {
	const next: T & { authoredSceneObjects?: SceneObjectInstanceV1[]; geometryRecipes?: SceneGeometryRecipeV1[] } = { ...manifest };
	delete next.authoredSceneObjects;
	delete next.geometryRecipes;
	if (authoredObjects.length) next.authoredSceneObjects = [...authoredObjects];
	if (geometryRecipes.length) next.geometryRecipes = [...geometryRecipes];
	return next;
}

/**
 * COMP-03c: removes a locally placed object and prunes its recipe only when no
 * remaining instance references that `recipeId`. Other recipes are left alone.
 */
export function removePlacedObjectV1(input: {
	authoredObjects: readonly SceneObjectInstanceV1[];
	geometryRecipes: readonly SceneGeometryRecipeV1[];
	objectId: string;
}): { authoredObjects: SceneObjectInstanceV1[]; geometryRecipes: SceneGeometryRecipeV1[] } {
	const removed = input.authoredObjects.find((item) => item.objectId === input.objectId);
	const authoredObjects = input.authoredObjects.filter((item) => item.objectId !== input.objectId);
	const orphaned = removed && !authoredObjects.some((item) => item.recipeId === removed.recipeId) ? removed.recipeId : null;
	const geometryRecipes = input.geometryRecipes.filter((recipe) => recipe.recipeId !== orphaned);
	return { authoredObjects, geometryRecipes };
}
