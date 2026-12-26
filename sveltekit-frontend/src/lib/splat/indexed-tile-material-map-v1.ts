import { INDEXED_TILE_SIZE_V1 } from './indexed-tile-summary-v1.js';

export const INDEXED_TILE_MATERIAL_MAP_REVISION_V1 = 'atlas-indexed-tile-material-map-v1' as const;
/** Bounds the work and the size of one map. */
export const TILE_MATERIAL_MAP_MAX_TRIANGLES_V1 = 200_000;

export interface TileMaterialEntryV1 {
	/** Child-index path from the scene root, so the reference survives a reload of the same asset. */
	readonly meshRef: string;
	readonly materialSlot: number;
	/** Sorted tile indices (row * columns + column) touched by the UV bounds of this mesh's triangles. */
	readonly tiles: readonly number[];
}

export interface TileMaterialMapV1 {
	readonly revision: typeof INDEXED_TILE_MATERIAL_MAP_REVISION_V1;
	readonly assetSha256: string;
	readonly textureSha256: string;
	readonly width: number;
	readonly height: number;
	readonly columns: number;
	readonly entries: readonly TileMaterialEntryV1[];
	/** Meshes with no UVs. They are reported instead of given a guessed mapping. */
	readonly unmappedMeshRefs: readonly string[];
}

/**
 * Lists which 8x8 texture tiles each loaded mesh uses. It reads geometry only. A tile index says where a
 * surface samples the texture; it is not a material identity, an evidence label or a location.
 */
export function mapIndexedTilesToMaterialsV1(root: any, input: {
	assetSha256: string; textureSha256: string; width: number; height: number;
}): TileMaterialMapV1 {
	const { assetSha256, textureSha256, width, height } = input;
	if (![assetSha256, textureSha256].every((hash) => /^[0-9a-f]{64}$/.test(hash))) throw new TypeError('TILE_MAP_REVISION_INVALID');
	if (![width, height].every((side) => Number.isInteger(side) && side > 0 && side <= 4096)) throw new RangeError('TILE_MAP_DIMENSIONS_INVALID');
	const columns = Math.ceil(width / INDEXED_TILE_SIZE_V1);
	const rows = Math.ceil(height / INDEXED_TILE_SIZE_V1);
	const entries: TileMaterialEntryV1[] = [];
	const unmappedMeshRefs: string[] = [];
	let triangles = 0;

	const visit = (object: any, path: string) => {
		if (object.isMesh) {
			const uv = object.geometry?.attributes?.uv;
			if (!uv) unmappedMeshRefs.push(path);
			else {
				const index = object.geometry.index;
				const count: number = index ? index.count : uv.count;
				const groups = Array.isArray(object.material) && object.geometry.groups.length
					? object.geometry.groups : [{ start: 0, count, materialIndex: 0 }];
				const slots = new Map<number, Set<number>>();
				for (const group of groups) {
					const slot = group.materialIndex ?? 0;
					const tiles = slots.get(slot) ?? new Set<number>();
					slots.set(slot, tiles);
					for (let at = group.start; at + 2 < Math.min(count, group.start + group.count); at += 3) {
						if (++triangles > TILE_MATERIAL_MAP_MAX_TRIANGLES_V1) throw new RangeError('TILE_MAP_TRIANGLE_LIMIT');
						const corners = [at, at + 1, at + 2].map((corner) => (index ? index.getX(corner) : corner));
						addTriangleTiles(tiles, corners.map((corner) => uv.getX(corner)), corners.map((corner) => uv.getY(corner)));
					}
				}
				for (const [materialSlot, tiles] of [...slots].sort(([a], [b]) => a - b)) {
					entries.push({ meshRef: path, materialSlot, tiles: [...tiles].sort((a, b) => a - b) });
				}
			}
		}
		object.children.forEach((child: any, position: number) => visit(child, `${path}/${position}`));
	};

	/** Repeat wrapping, V measured from the top row. A span over one repeat covers the whole axis. */
	function axisTiles(values: number[], size: number, count: number): number[] {
		const low = Math.min(...values);
		const high = Math.max(...values);
		if (!Number.isFinite(low) || !Number.isFinite(high)) throw new RangeError('TILE_MAP_UV_INVALID');
		if (high - low >= 1) return Array.from({ length: count }, (_, tile) => tile);
		const first = Math.floor(low * size);
		const last = Math.max(first, Math.ceil(high * size) - 1);
		const found = new Set<number>();
		for (let pixel = first; pixel <= last; pixel += 1) found.add(Math.floor((((pixel % size) + size) % size) / INDEXED_TILE_SIZE_V1));
		return [...found];
	}
	function addTriangleTiles(tiles: Set<number>, u: number[], v: number[]) {
		const across = axisTiles(u, width, columns);
		for (const row of axisTiles(v.map((value) => 1 - value), height, rows)) for (const column of across) tiles.add(row * columns + column);
	}

	visit(root, '0');
	return { revision: INDEXED_TILE_MATERIAL_MAP_REVISION_V1, assetSha256, textureSha256, width, height, columns, entries, unmappedMeshRefs };
}
