/**
 * NES / N64-inspired LOD & CPU Cache Budget Planner (v1)
 *
 * Pure TypeScript, zero renderer/DB side effects. Pairs directly with:
 *   - `THREE.LOD` / `N64TextureLODSystem.ts` (3-tier mesh switching)
 *   - `n64-tile-budget-cache-v1.ts` (tile residency)
 *   - `chr-bank-texture-v1.ts` (256-tile 2bpp CHR bank)
 *   - `chr3d-world-tile-codec-v1.ts` (32-byte building descriptors)
 *
 * Safe cache budgets tuned for Intel i7-11700F (48 KB L1d / 512 KB L2 per core, 16 MB shared L3).
 */

export const CACHE_BUDGET_BYTES_V1 = {
	L1D_SAFE_BYTES: 32 * 1024, // 32 KB of 48 KB
	L2_WORKER_SAFE_BYTES: 384 * 1024, // 384 KB of 512 KB
	L3_SHARED_SAFE_BYTES: 12 * 1024 * 1024, // 12 MB of 16 MB
	CPU_CACHE_LINE_BYTES: 64,
	WEBGPU_ROW_PITCH_BYTES: 256,
	CHR_BANK_2BPP_BYTES: 4096, // 256 x 8x8 x 2bpp
	NAMETABLE_32X32_BYTES: 1024, // 32x32 uint8 tile IDs
	DESCRIPTOR_32B_BYTES: 32,
} as const;

export const TEXTURE_128_BYTES_V1 = {
	'4bpp': (128 * 128) / 2, // 8,192 B
	'8bpp': 128 * 128, // 16,384 B
	rgba8: 128 * 128 * 4, // 65,536 B
} as const;

export type TextureFormat128V1 = keyof typeof TEXTURE_128_BYTES_V1;
export type MeshLodTierV1 = 'NEAR' | 'MID' | 'FAR' | 'CULLED';

/** Tripo-style 3-tier triangle budgets per root asset (matches NEAR 1,100 -> MID 400 -> FAR 136). */
export const LOD_TRIANGLES_V1 = {
	NEAR: 1100,
	MID: 400,
	FAR: 136,
	CULLED: 0,
} as const;

/** Estimated vertex/index buffer bytes per tier (compact ~24 B/vertex indexed estimate). */
export const LOD_ESTIMATED_BYTES_V1 = {
	NEAR: 1100 * 24, // 26,400 B
	MID: 400 * 24, // 9,600 B
	FAR: 136 * 24, // 3,264 B
	CULLED: 0,
} as const;

export const align64 = (bytes: number): number => Math.ceil(bytes / 64) * 64;
export const align256 = (bytes: number): number => Math.ceil(bytes / 256) * 256;

export interface LodObjectInputV1 {
	id: string;
	distanceMeters: number;
	textureFormat?: TextureFormat128V1;
	nearMaxMeters?: number;
	midMaxMeters?: number;
	farMaxMeters?: number;
}

export interface LodObjectDecisionV1 {
	id: string;
	distanceMeters: number;
	tier: MeshLodTierV1;
	triangles: number;
	textureFormat: TextureFormat128V1;
	meshBytes: number;
	textureBytes: number;
	descriptorBytes: number;
	totalBytesAligned64: number;
	demotedForBudget: boolean;
}

export interface LodBudgetPlanV1 {
	decisions: LodObjectDecisionV1[];
	totals: {
		objectsIn: number;
		objectsVisible: number;
		objectsCulled: number;
		demotedCount: number;
		totalTriangles: number;
		totalBytesAligned64: number;
		l2WorkerBudgetBytes: number;
		l3SharedBudgetBytes: number;
		fitsL1d: boolean;
		fitsL2Worker: boolean;
		fitsL3Shared: boolean;
	};
}

function desiredTierForDistance(
	distanceMeters: number,
	nearMax = 15,
	midMax = 45,
	farMax = 120
): MeshLodTierV1 {
	if (distanceMeters <= nearMax) return 'NEAR';
	if (distanceMeters <= midMax) return 'MID';
	if (distanceMeters <= farMax) return 'FAR';
	return 'CULLED';
}

function demoteTier(tier: MeshLodTierV1): MeshLodTierV1 {
	if (tier === 'NEAR') return 'MID';
	if (tier === 'MID') return 'FAR';
	return 'CULLED';
}

function computeEntryBytes(tier: MeshLodTierV1, textureFormat: TextureFormat128V1) {
	if (tier === 'CULLED') {
		return { meshBytes: 0, textureBytes: 0, descriptorBytes: 0, totalBytesAligned64: 0 };
	}
	const meshBytes = LOD_ESTIMATED_BYTES_V1[tier];
	const textureBytes = TEXTURE_128_BYTES_V1[textureFormat];
	const descriptorBytes = CACHE_BUDGET_BYTES_V1.DESCRIPTOR_32B_BYTES;
	return {
		meshBytes,
		textureBytes,
		descriptorBytes,
		totalBytesAligned64: align64(meshBytes + textureBytes + descriptorBytes),
	};
}

/**
 * Deterministically assigns NEAR/MID/FAR/CULLED tiers and demotes farthest
 * objects first until total aligned memory fits inside `l2WorkerBudgetBytes`
 * (and `l3SharedBudgetBytes`). Never mutates input or exceeds budget.
 */
export function planNesLodBudgetV1(
	objects: LodObjectInputV1[],
	opts?: {
		l2WorkerBudgetBytes?: number;
		l3SharedBudgetBytes?: number;
	}
): LodBudgetPlanV1 {
	const l2Budget = opts?.l2WorkerBudgetBytes ?? CACHE_BUDGET_BYTES_V1.L2_WORKER_SAFE_BYTES;
	const l3Budget = opts?.l3SharedBudgetBytes ?? CACHE_BUDGET_BYTES_V1.L3_SHARED_SAFE_BYTES;
	const activeCap = Math.min(l2Budget, l3Budget);

	const decisions: LodObjectDecisionV1[] = objects
		.map((obj) => {
			const tier = desiredTierForDistance(
				obj.distanceMeters,
				obj.nearMaxMeters,
				obj.midMaxMeters,
				obj.farMaxMeters
			);
			const textureFormat: TextureFormat128V1 = obj.textureFormat ?? '4bpp';
			const b = computeEntryBytes(tier, textureFormat);
			return {
				id: obj.id,
				distanceMeters: obj.distanceMeters,
				tier,
				triangles: LOD_TRIANGLES_V1[tier],
				textureFormat,
				...b,
				demotedForBudget: false,
			};
		})
		.sort((a, b) => a.distanceMeters - b.distanceMeters || a.id.localeCompare(b.id));

	let totalBytes = decisions.reduce((sum, d) => sum + d.totalBytesAligned64, 0);

	// Demote farthest non-culled objects step-by-step until within budget.
	while (totalBytes > activeCap) {
		let candidateIdx = -1;
		for (let i = decisions.length - 1; i >= 0; i -= 1) {
			if (decisions[i].tier !== 'CULLED') {
				candidateIdx = i;
				break;
			}
		}
		if (candidateIdx < 0) break;

		const item = decisions[candidateIdx];
		const nextTier = demoteTier(item.tier);
		const prevBytes = item.totalBytesAligned64;
		const nextBytes = computeEntryBytes(nextTier, item.textureFormat);
		item.tier = nextTier;
		item.triangles = LOD_TRIANGLES_V1[nextTier];
		item.meshBytes = nextBytes.meshBytes;
		item.textureBytes = nextBytes.textureBytes;
		item.descriptorBytes = nextBytes.descriptorBytes;
		item.totalBytesAligned64 = nextBytes.totalBytesAligned64;
		item.demotedForBudget = true;
		totalBytes += nextBytes.totalBytesAligned64 - prevBytes;
	}

	let objectsVisible = 0;
	let objectsCulled = 0;
	let demotedCount = 0;
	let totalTriangles = 0;
	for (const d of decisions) {
		if (d.tier === 'CULLED') objectsCulled += 1;
		else objectsVisible += 1;
		if (d.demotedForBudget) demotedCount += 1;
		totalTriangles += d.triangles;
	}

	return {
		decisions,
		totals: {
			objectsIn: decisions.length,
			objectsVisible,
			objectsCulled,
			demotedCount,
			totalTriangles,
			totalBytesAligned64: totalBytes,
			l2WorkerBudgetBytes: l2Budget,
			l3SharedBudgetBytes: l3Budget,
			fitsL1d: totalBytes <= CACHE_BUDGET_BYTES_V1.L1D_SAFE_BYTES,
			fitsL2Worker: totalBytes <= l2Budget,
			fitsL3Shared: totalBytes <= l3Budget,
		},
	};
}

/**
 * Pack a flat NES-style nametable tile-index grid into the smallest typed array:
 * `Uint8Array` (1 B/cell) for <= 255 tile IDs, else `Uint16Array` (2 B/cell).
 */
export function packNametableGridV1(
	width: number,
	height: number,
	tileIds: ArrayLike<number>
): { width: number; height: number; bytesPerCell: 1 | 2; data: Uint8Array | Uint16Array } {
	const count = width * height;
	if (tileIds.length !== count) {
		throw new Error(`NAMETABLE_SIZE_MISMATCH:expected=${count}:got=${tileIds.length}`);
	}
	let maxId = 0;
	for (let i = 0; i < count; i += 1) {
		const v = Math.max(0, Math.trunc(tileIds[i] ?? 0));
		if (v > maxId) maxId = v;
	}
	if (maxId <= 255) {
		const data = new Uint8Array(count);
		for (let i = 0; i < count; i += 1) data[i] = tileIds[i] ?? 0;
		return { width, height, bytesPerCell: 1, data };
	}
	const data = new Uint16Array(count);
	for (let i = 0; i < count; i += 1) data[i] = tileIds[i] ?? 0;
	return { width, height, bytesPerCell: 2, data };
}
