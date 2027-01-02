/**
 * Backend-neutral facial material contract (`atlas.facial-material.v1`).
 * Separates geometry, lighting/surface properties, and deformation ownership across
 * WebGL2 (`CPU_MORPH` / `SKINNED_MESH`) and WebGPU/TSL (`GPU_MORPH` after parity proof).
 */
import { z } from 'zod';

export const ATLAS_FACIAL_MATERIAL_SCHEMA_V1 = 'atlas.facial-material.v1' as const;

export const atlasFacialMaterialSchemaV1 = z
	.object({
		schema: z.literal(ATLAS_FACIAL_MATERIAL_SCHEMA_V1),
		assetId: z.string().min(1).max(128),
		topologyRevision: z.string().min(1).max(128),
		representationRevision: z.string().min(1).max(128),
		baseColor: z.tuple([
			z.number().finite().min(0).max(1),
			z.number().finite().min(0).max(1),
			z.number().finite().min(0).max(1)
		]),
		roughness: z.number().finite().min(0).max(1),
		metallic: z.number().finite().min(0).max(1),
		lipMaskTextureId: z.string().min(1).max(128),
		normalTextureId: z.string().min(1).max(128).optional(),
		paletteTextureId: z.string().min(1).max(128).optional(),
		deformationOwner: z.enum(['CPU_MORPH', 'GPU_MORPH', 'SKINNED_MESH']),
		provenance: z.literal('DEMONSTRATIVE_ONLY'),
		canonicalAuthority: z.literal(false)
	})
	.strict();

export type AtlasFacialMaterialV1 = z.infer<typeof atlasFacialMaterialSchemaV1>;
