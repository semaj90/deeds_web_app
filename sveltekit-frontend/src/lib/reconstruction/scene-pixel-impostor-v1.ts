import { z } from 'zod';
import type * as THREE from 'three';

const hexSha = z.string().regex(/^[0-9a-f]{64}$/);
const frameSchema = z.object({
	file: z.string().regex(/^sprites\/(dawn|day|night)_(000|045|090|135|180|225|270|315)\.png$/),
	profileId: z.enum(['dawn', 'day', 'night']),
	azimuthDeg: z.number().int().min(0).max(315).multipleOf(45),
	row: z.number().int().min(0).max(2),
	column: z.number().int().min(0).max(7),
	sourceObjectId: z.string().min(1).max(64),
	sha256: hexSha
}).strict();

export const pixelBakeManifestV1Schema = z.object({
	schema: z.literal('atlas.synthetic-pixel-bake.draft.v1'),
	canonicalAuthority: z.literal(false),
	sourceClass: z.literal('SYNTHETIC_FIXTURE'),
	sourceBlendSHA256: hexSha,
	sourceObjectId: z.string().min(1).max(64),
	conceptId: z.string().regex(/^pa:[a-z0-9][a-z0-9._-]{0,159}$/),
	blenderVersion: z.string().min(1).max(32),
	cellPixels: z.tuple([z.literal(64), z.literal(64)]),
	cameraProjection: z.literal('orthographic'),
	elevationDeg: z.number().finite().min(-90).max(90),
	frames: z.array(frameSchema).length(24)
}).passthrough().superRefine((manifest, ctx) => {
	const keys = new Set<string>();
	manifest.frames.forEach((frame, i) => {
		const expectedRow = frame.profileId === 'dawn' ? 0 : frame.profileId === 'day' ? 1 : 2;
		const key = `${frame.profileId}:${frame.azimuthDeg}`;
		if (frame.sourceObjectId !== manifest.sourceObjectId || frame.row !== expectedRow || frame.column !== frame.azimuthDeg / 45 || keys.has(key)) {
			ctx.addIssue({ code: 'custom', path: ['frames', i], message: 'Inconsistent or duplicate pixel frame binding' });
		}
		keys.add(key);
	});
});

export type PixelLightingProfileV1 = 'dawn' | 'day' | 'night';
export type PixelRepresentationModeV1 = 'mesh' | 'sprite';
export type PixelBakeManifestV1 = z.infer<typeof pixelBakeManifestV1Schema>;

export const SCENE_ENCODER_PIXEL_FIXTURE_V1 = Object.freeze({
	objectId: 'car-red',
	conceptId: 'pa:object.transport.car',
	basePath: '/demos/scene-encoder/pixel-fixture',
	glbPath: '/demos/scene-encoder/pixel-fixture/street_fixture.glb',
	atlasPath: '/demos/scene-encoder/pixel-fixture/sprite_atlas_rgba.png',
	manifestPath: '/demos/scene-encoder/pixel-fixture/pixel_bake_manifest.json',
	glbSha256: 'd1c5d2de40b89da0307045ad061b18f2f72c9d9b2aa1dab0b510475e66d3b9d4',
	atlasSha256: 'e9ec2ad36e901576a5b1be9d635963ce7823ea7ea5c0fb722b2f409d4df8a59b'
} as const);

export async function sha256HexV1(bytes: ArrayBuffer | Uint8Array): Promise<string> {
	const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
	const digest = await crypto.subtle.digest('SHA-256', data.slice().buffer as ArrayBuffer);
	return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Blender bake azimuth is +X toward +Y; in Three.js Y-up that direction is +X toward -Z. */
export function selectPixelBakeCellV1(input: {
	profile: PixelLightingProfileV1;
	cameraPosition: readonly [number, number, number];
	objectPosition: readonly [number, number, number];
	objectRotationY: number;
}): { row: number; column: number; azimuthDeg: number; profile: PixelLightingProfileV1 } {
	const dx = input.cameraPosition[0] - input.objectPosition[0];
	const dz = input.cameraPosition[2] - input.objectPosition[2];
	const c = Math.cos(input.objectRotationY);
	const s = Math.sin(input.objectRotationY);
	// Invert the object's Y rotation so a world-space camera vector maps back to bake-local axes.
	const localX = c * dx - s * dz;
	const localZ = s * dx + c * dz;
	const raw = ((Math.atan2(-localZ, localX) * 180 / Math.PI) % 360 + 360) % 360;
	const column = Math.round(raw / 45) % 8;
	return { row: input.profile === 'dawn' ? 0 : input.profile === 'day' ? 1 : 2, column, azimuthDeg: column * 45, profile: input.profile };
}

export function applyPixelBakeCellToTextureV1(texture: THREE.Texture, cell: { row: number; column: number }): void {
	texture.repeat.set(1 / 8, 1 / 3);
	texture.offset.set(cell.column / 8, 1 - (cell.row + 1) / 3);
	texture.needsUpdate = true;
	texture.updateMatrix();
}

/** Build the pixel sprite shader as a Three.js TSL node material for WebGPU and WebGL2 backends. */
export function createPixelSpriteTslMaterialV1(three: any, texture: THREE.Texture): THREE.Material {
	const tsl = three?.TSL;
	const SpriteNodeMaterial = three?.SpriteNodeMaterial;
	if (!tsl || !SpriteNodeMaterial) throw new Error('PIXEL_SPRITE_TSL_UNAVAILABLE');
	const sample = tsl.texture(texture);
	const material = new SpriteNodeMaterial();
	material.colorNode = sample.rgb;
	material.opacityNode = sample.a;
	material.transparent = true;
	material.alphaTest = 0.5;
	material.depthWrite = false;
	material.name = 'Parent Atlas pixel sprite · TSL v1';
	material.userData = { shaderRevision: 'atlas.pixel-sprite-tsl.v1', sourceTexture: texture.name || 'pixel-sprite-atlas' };
	return material;
}

/** Switch only the visible representation; the stable logical anchor and its transform are untouched. */
export function setPixelRepresentationV1(input: {
	anchor: THREE.Object3D;
	mesh: THREE.Object3D;
	sprite: THREE.Object3D;
	mode: PixelRepresentationModeV1;
}): void {
	input.mesh.visible = input.mode === 'mesh';
	input.sprite.visible = input.mode === 'sprite';
	input.anchor.userData.representationMode = input.mode;
}
