/**
 * Turns the LOD GLBs written by `python/atlas_spatial/masked_relief_glb_v1.py` into entries for the
 * existing `scene-catalog-pack-v1` owner, so generated meshes can be packed and queried.
 *
 * Label, taxonomy code and feature codes come from the caller; nothing is inferred from the mesh.
 * Entries are derived, illustrative geometry: never evidence, never a case authorization.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { deriveUUID } from '$lib/utils/uuid.js';
import { encodeFeatureMask, type ScenePackEntryInputV1 } from './scene-catalog-pack-v1.js';

/** PASC allows LOD 0..2, so the full-resolution `source` variant stays out of the pack. */
const PACK_LOD: Record<string, number> = { near: 0, mid: 1, far: 2 };

const Manifest = z.object({
	schema: z.literal('atlas.masked-relief-glb-variants.v1'),
	canonicalAuthority: z.literal(false),
	variants: z
		.array(
			z.object({
				name: z.enum(['source', 'near', 'mid', 'far']),
				triangles: z.number().int().positive(),
				vertices: z.number().int().positive(),
				glbBytes: z.number().int().positive(),
				glbPath: z.string().min(1),
				glbSha256: z.string().regex(/^sha256:[0-9a-f]{64}$/)
			})
		)
		.min(1)
});

export interface MeshCatalogMetaV1 {
	label: string;
	lodName: string;
	triangles: number;
	glbPath: string;
}

export interface MeshCatalogEntryV1 {
	entry: ScenePackEntryInputV1;
	meta: MeshCatalogMetaV1;
}

export async function meshVariantsToCatalogEntriesV1(input: {
	manifest: unknown;
	label: string;
	taxonomyCode: number;
	featureCodes?: readonly number[];
	readGlb: (glbPath: string) => Promise<Uint8Array>;
}): Promise<MeshCatalogEntryV1[]> {
	const manifest = Manifest.parse(input.manifest);
	const label = input.label.trim();
	if (!label) throw new Error('MESH_CATALOG_LABEL_REQUIRED');
	const features = encodeFeatureMask(input.featureCodes ?? []);
	const result: MeshCatalogEntryV1[] = [];
	for (const variant of manifest.variants) {
		const lod = PACK_LOD[variant.name];
		if (lod === undefined) continue;
		const bytes = await input.readGlb(variant.glbPath);
		const sha = createHash('sha256').update(bytes).digest('hex');
		if (bytes.byteLength !== variant.glbBytes || `sha256:${sha}` !== variant.glbSha256 || !isGlbHeader(bytes)) {
			throw new Error(`MESH_CATALOG_GLB_MISMATCH: ${variant.name}`);
		}
		const id = await deriveUUID('mesh-catalog-v1', { glbSha256: sha, label });
		result.push({
			entry: { id, assetSha256: sha, taxonomyCode: input.taxonomyCode, lod, features },
			meta: { label, lodName: variant.name, triangles: variant.triangles, glbPath: variant.glbPath }
		});
	}
	return result;
}

/** `glTF` magic, version 2, declared length equal to the file length. */
function isGlbHeader(bytes: Uint8Array): boolean {
	if (bytes.byteLength < 20) return false;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	return view.getUint32(0, true) === 0x46546c67 && view.getUint32(4, true) === 2 && view.getUint32(8, true) === bytes.byteLength;
}

/** Most detailed LOD of each label that fits the triangle budget. */
export function pickMeshLodV1<T extends { meta: { label: string; triangles: number } }>(entries: readonly T[], maxTriangles: number): T[] {
	const best = new Map<string, T>();
	for (const item of entries) {
		if (item.meta.triangles > maxTriangles) continue;
		const current = best.get(item.meta.label);
		if (!current || item.meta.triangles > current.meta.triangles) best.set(item.meta.label, item);
	}
	return [...best.values()];
}
