import { z } from 'zod';
import type { TaxonomyPreviewRecipeV1 } from './taxonomy-primitive-builders-v1.js';

const canonicalTaxonomyId = z.string().regex(/^pa:[a-z0-9][a-z0-9._-]{0,159}$/);
const catalogId = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,119}$/);
const colorHex = z.string().regex(/^#[0-9a-fA-F]{6}$/).transform((value) => value.toLowerCase());
const vec3 = z.tuple([z.number().finite().min(-1_000_000).max(1_000_000), z.number().finite().min(-1_000_000).max(1_000_000), z.number().finite().min(-1_000_000).max(1_000_000)]);
const safeArtifactRef = z.string().min(1).max(512).regex(/^[a-zA-Z0-9._/-]+$/).refine((value) => !value.startsWith('/') && !value.split('/').includes('..'), 'Artifact reference must be a relative path');

export const sceneAssetSpriteAtlasRepresentationV1Schema = z.object({
	kind: z.literal('SPRITE_ATLAS'),
	levelSize: z.number().int().min(1).max(64),
	artifactRef: safeArtifactRef,
	sha256: z.string().regex(/^[a-f0-9]{64}$/),
	byteLength: z.number().int().positive().max(1_000_000_000),
	width: z.number().int().positive().max(16_384),
	height: z.number().int().positive().max(16_384),
	columns: z.literal(8),
	lightingProfiles: z.array(z.enum(['dawn', 'day', 'dusk', 'night'])).min(1).max(4),
	azimuthsDeg: z.tuple([z.literal(0), z.literal(45), z.literal(90), z.literal(135), z.literal(180), z.literal(225), z.literal(270), z.literal(315)])
}).strict().superRefine((value, ctx) => {
	if (value.width !== value.levelSize * value.columns) ctx.addIssue({ code: 'custom', path: ['width'], message: 'Atlas width must match levelSize × columns' });
	if (value.height % value.levelSize !== 0) ctx.addIssue({ code: 'custom', path: ['height'], message: 'Atlas height must contain whole sprite rows' });
});

export const sceneAssetPartAuthoringV1Schema = z.object({
	partId: catalogId,
	taxonomyId: canonicalTaxonomyId,
	primitiveId: catalogId,
	parameters: vec3,
	colorHex,
	materialId: catalogId.nullable(),
	shaderId: catalogId.nullable(),
	transform: z.object({
		position: vec3,
		quaternion: z.tuple([z.number().finite(), z.number().finite(), z.number().finite(), z.number().finite()]),
		scale: vec3
	}).strict().optional()
}).strict();

export const sceneAssetAuthoringV1Schema = z.object({
	schema: z.literal('atlas.scene-asset-authoring.v1'),
	paletteId: catalogId.nullable(),
	parts: z.array(sceneAssetPartAuthoringV1Schema).max(128),
	logicalObjectId: catalogId.optional(),
	representations: z.array(sceneAssetSpriteAtlasRepresentationV1Schema).max(32).optional()
}).strict().superRefine((value, ctx) => {
	const ids = new Set<string>();
	value.parts.forEach((part, index) => {
		if (ids.has(part.partId)) ctx.addIssue({ code: 'custom', path: ['parts', index, 'partId'], message: 'Duplicate partId' });
		ids.add(part.partId);
	});
	const representationIds = new Set<string>();
	value.representations?.forEach((representation, index) => {
		const key = `${representation.kind}:${representation.levelSize}`;
		if (representationIds.has(key)) ctx.addIssue({ code: 'custom', path: ['representations', index], message: 'Duplicate representation level' });
		representationIds.add(key);
	});
});

export type SceneAssetAuthoringV1 = z.infer<typeof sceneAssetAuthoringV1Schema>;
export type SceneAssetPartAuthoringV1 = z.infer<typeof sceneAssetPartAuthoringV1Schema>;
export type SceneAssetSpriteAtlasRepresentationV1 = z.infer<typeof sceneAssetSpriteAtlasRepresentationV1Schema>;

const spriteMipManifestV1Schema = z.object({
	schema: z.literal('atlas.synthetic-sprite-mipmap-pyramid.v1'),
	canonicalAuthority: z.literal(false),
	sourceObjectId: catalogId,
	atlasLayout: z.object({ columns: z.literal(8), rows: z.number().int().min(1).max(4) }).passthrough(),
	atlasLevels: z.array(z.object({
		size: z.number().int().min(1).max(64), width: z.number().int().positive(), height: z.number().int().positive(),
		file: safeArtifactRef, byteLength: z.number().int().positive(), sha256: z.string().regex(/^[a-f0-9]{64}$/)
	}).passthrough()).min(1).max(7),
	frames: z.array(z.object({ profileId: z.enum(['dawn', 'day', 'dusk', 'night']), azimuthDeg: z.number().int().min(0).max(315), sourceObjectId: catalogId }).passthrough()).min(1).max(32)
}).passthrough();

/** Attach checked sprite atlas references to an existing logical scene object descriptor. */
export function attachSpriteMipManifestToSceneAssetAuthoringV1(
	authoring: SceneAssetAuthoringV1,
	manifestInput: unknown,
	logicalObjectId: string
): SceneAssetAuthoringV1 {
	const manifest = spriteMipManifestV1Schema.parse(manifestInput);
	const objectId = catalogId.parse(logicalObjectId);
	if (manifest.sourceObjectId !== objectId || manifest.frames.some((frame) => frame.sourceObjectId !== objectId)) {
		throw new Error('SPRITE_MANIFEST_OBJECT_ID_MISMATCH');
	}
	const lightingProfiles = [...new Set(manifest.frames.map((frame) => frame.profileId))] as Array<'dawn' | 'day' | 'dusk' | 'night'>;
	const representations = manifest.atlasLevels.map((level) => sceneAssetSpriteAtlasRepresentationV1Schema.parse({
		kind: 'SPRITE_ATLAS', levelSize: level.size, artifactRef: level.file, sha256: level.sha256, byteLength: level.byteLength,
		width: level.width, height: level.height, columns: manifest.atlasLayout.columns, lightingProfiles,
		azimuthsDeg: [0, 45, 90, 135, 180, 225, 270, 315]
	}));
	return sceneAssetAuthoringV1Schema.parse({ ...authoring, logicalObjectId: objectId, representations });
}

function eulerXyzToQuaternion([x, y, z]: readonly [number, number, number]): [number, number, number, number] {
	const [sx, cx] = [Math.sin(x / 2), Math.cos(x / 2)];
	const [sy, cy] = [Math.sin(y / 2), Math.cos(y / 2)];
	const [sz, cz] = [Math.sin(z / 2), Math.cos(z / 2)];
	return [sx * cy * cz + cx * sy * sz, cx * sy * cz - sx * cy * sz, cx * cy * sz + sx * sy * cz, cx * cy * cz - sx * sy * sz];
}

/** Convert an existing preview recipe into a searchable descriptor without changing its geometry. */
export function buildSceneAssetAuthoringFromTaxonomyRecipeV1(recipe: TaxonomyPreviewRecipeV1, paletteId: string | null = null): SceneAssetAuthoringV1 {
	return sceneAssetAuthoringV1Schema.parse({
		schema: 'atlas.scene-asset-authoring.v1',
		paletteId,
		parts: recipe.parts.map((part, index) => ({
			partId: `${recipe.id.slice(3).replaceAll('.', '-')}-${index}`,
			taxonomyId: recipe.id,
			primitiveId: part.shape,
			parameters: part.size,
			colorHex: part.color,
			materialId: null,
			shaderId: null,
			transform: { position: part.pos, quaternion: eulerXyzToQuaternion(part.rot ?? [0, 0, 0]), scale: [1, 1, 1] }
		}))
	});
}
