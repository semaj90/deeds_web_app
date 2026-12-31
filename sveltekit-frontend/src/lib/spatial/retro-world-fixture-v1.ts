/**
 * Deterministic 128x128 retro world fixture (v1) for the CHR3D Scene Composer:
 *   - 4-sector BSP tree (16-byte quantized node layout estimate)
 *   - Mode 7 ground-plane affine coordinate transform
 *   - DDA 2D occupancy-grid raycaster (lightweight room preview)
 *   - Packed storage budget calculator vs. the 1 MiB CHR3D hard ceiling
 *
 * Strictly pure, deterministic, and non-authoritative: never writes to PG18,
 * Qdrant, Valkey, or GPU state. Gaussian splats and verified evidence markers
 * remain separate owners.
 */

export const CHR3D_HARD_LIMIT_BYTES = 1_048_576; // 1 MiB
export const CHR3D_SOFT_TARGET_BYTES = 1_000_000;
export const TILE_MAP_SIDE = 128;
export const TILE_MAP_CELLS = TILE_MAP_SIDE * TILE_MAP_SIDE; // 16,384

export type SectorId = 0 | 1 | 2 | 3;

export interface Mode7TransformV1 {
	a: number;
	b: number;
	c: number;
	d: number;
	tx: number;
	ty: number;
}

export interface BspNode16V1 {
	/** Quantized int16 plane normal/distance (8 bytes total in CHR3D BSPN). */
	axis: 'x' | 'z';
	splitCoord: number;
	/** Child index (>= 0) or negative leaf marker -(sectorId + 1). */
	front: number;
	back: number;
}

export interface DdaHitV1 {
	hit: boolean;
	cellX: number;
	cellZ: number;
	distance: number;
	tileId: number;
	side: 'x' | 'z';
	steps: number;
}

export interface RetroWorldFixtureV1 {
	schema: 'atlas.retro-world-fixture.v1';
	tileSide: number;
	tiles: Uint16Array;
	bspNodes: BspNode16V1[];
	uniqueTileCount: number;
	tilePixelSize: number;
	paletteCount: number;
	spriteAtlasCount: number;
	instanceCount: number;
}

export interface RetroWorldBudgetV1 {
	tileBankBytes: number;
	tileMapBytes: number;
	paletteBytes: number;
	bspNodeBytes: number;
	spriteDescriptorBytes: number;
	instanceBytes: number;
	totalPackedBytes: number;
	remainingHardLimitBytes: number;
	withinHardLimit: boolean;
	withinSoftTarget: boolean;
}

/** Build a deterministic 128x128 tile map with 4 BSP sectors and outer walls. */
export function buildRetroWorldFixture128V1(): RetroWorldFixtureV1 {
	const tiles = new Uint16Array(TILE_MAP_CELLS);
	const mid = TILE_MAP_SIDE >> 1; // 64

	for (let z = 0; z < TILE_MAP_SIDE; z++) {
		for (let x = 0; x < TILE_MAP_SIDE; x++) {
			const idx = z * TILE_MAP_SIDE + x;
			// Outer perimeter walls (tileId >= 100 marks solid for DDA raycaster)
			if (x === 0 || z === 0 || x === TILE_MAP_SIDE - 1 || z === TILE_MAP_SIDE - 1) {
				tiles[idx] = 100;
				continue;
			}
			// Cross divider walls with wide doorway portals between the 4 sectors
			const onVerticalDivider = x === mid && (z < 28 || z > 36) && (z < 92 || z > 100);
			const onHorizontalDivider = z === mid && (x < 28 || x > 36) && (x < 92 || x > 100);
			if (onVerticalDivider || onHorizontalDivider) {
				tiles[idx] = 101;
				continue;
			}
			// Sector floor tile IDs (1..4) with deterministic checkerboard road/floor detail
			const sectorId = (z >= mid ? 2 : 0) + (x >= mid ? 1 : 0);
			const checker = ((x >> 2) + (z >> 2)) & 1;
			tiles[idx] = 1 + sectorId * 2 + checker;
		}
	}

	// Deterministic 3-node BSP partitioning the world into 4 sectors (-(sectorId + 1))
	const bspNodes: BspNode16V1[] = [
		{ axis: 'z', splitCoord: mid, front: 2, back: 1 }, // node 0: split north/south
		{ axis: 'x', splitCoord: mid, front: -2, back: -1 }, // node 1: north -> sector 1 (front), sector 0 (back)
		{ axis: 'x', splitCoord: mid, front: -4, back: -3 }, // node 2: south -> sector 3 (front), sector 2 (back)
	];

	return {
		schema: 'atlas.retro-world-fixture.v1',
		tileSide: TILE_MAP_SIDE,
		tiles,
		bspNodes,
		uniqueTileCount: 256,
		tilePixelSize: 8,
		paletteCount: 4,
		spriteAtlasCount: 1,
		instanceCount: 32,
	};
}

/** Deterministic near-to-far BSP traversal order from camera `(camX, camZ)`. */
export function traverseBspNearToFarV1(
	nodes: readonly BspNode16V1[],
	camX: number,
	camZ: number,
): SectorId[] {
	if (!Number.isFinite(camX) || !Number.isFinite(camZ)) {
		throw new Error('BSP_CAMERA_NON_FINITE');
	}
	if (nodes.length === 0) return [];
	const order: SectorId[] = [];
	const visit = (ref: number, depth: number): void => {
		if (depth > 32) throw new Error('BSP_DEPTH_EXCEEDED');
		if (ref < 0) {
			order.push((-ref - 1) as SectorId);
			return;
		}
		const node = nodes[ref];
		if (!node) throw new Error(`BSP_INVALID_NODE_REF:${ref}`);
		const camCoord = node.axis === 'x' ? camX : camZ;
		if (camCoord >= node.splitCoord) {
			visit(node.front, depth + 1);
			visit(node.back, depth + 1);
		} else {
			visit(node.back, depth + 1);
			visit(node.front, depth + 1);
		}
	};
	visit(0, 0);
	return order;
}

/** Apply the Mode 7 affine ground-plane transform `[u, v] = M * [x, y] + [tx, ty]`. */
export function mode7TransformPointV1(
	m: Mode7TransformV1,
	x: number,
	y: number,
): [number, number] {
	if (
		!Number.isFinite(m.a) ||
		!Number.isFinite(m.b) ||
		!Number.isFinite(m.c) ||
		!Number.isFinite(m.d) ||
		!Number.isFinite(m.tx) ||
		!Number.isFinite(m.ty) ||
		!Number.isFinite(x) ||
		!Number.isFinite(y)
	) {
		throw new Error('MODE7_NON_FINITE_INPUT');
	}
	return [m.a * x + m.b * y + m.tx, m.c * x + m.d * y + m.ty];
}

/** Build a rotation + uniform-scale Mode 7 matrix centered at `(camX, camZ)`. */
export function makeMode7CameraMatrixV1(
	angleRad: number,
	scale: number,
	camX: number,
	camZ: number,
): Mode7TransformV1 {
	if (!Number.isFinite(scale) || scale <= 0) throw new Error('MODE7_INVALID_SCALE');
	const cos = Math.cos(angleRad) * scale;
	const sin = Math.sin(angleRad) * scale;
	return { a: cos, b: -sin, c: sin, d: cos, tx: camX, ty: camZ };
}

/** Cast a single DDA ray through the 128x128 tile occupancy grid (solid: tileId >= 100). */
export function castDdaRayV1(
	fixture: RetroWorldFixtureV1,
	originX: number,
	originZ: number,
	dirX: number,
	dirZ: number,
	maxSteps = 256,
): DdaHitV1 {
	if (
		!Number.isFinite(originX) ||
		!Number.isFinite(originZ) ||
		!Number.isFinite(dirX) ||
		!Number.isFinite(dirZ)
	) {
		throw new Error('DDA_NON_FINITE_INPUT');
	}
	const len = Math.hypot(dirX, dirZ);
	if (len <= 1e-9) throw new Error('DDA_ZERO_DIRECTION');
	const dx = dirX / len;
	const dz = dirZ / len;

	let mapX = Math.floor(originX);
	let mapZ = Math.floor(originZ);

	const deltaDistX = dx === 0 ? Number.POSITIVE_INFINITY : Math.abs(1 / dx);
	const deltaDistZ = dz === 0 ? Number.POSITIVE_INFINITY : Math.abs(1 / dz);

	let stepX = 1;
	let sideDistX = (mapX + 1 - originX) * deltaDistX;
	if (dx < 0) {
		stepX = -1;
		sideDistX = (originX - mapX) * deltaDistX;
	}

	let stepZ = 1;
	let sideDistZ = (mapZ + 1 - originZ) * deltaDistZ;
	if (dz < 0) {
		stepZ = -1;
		sideDistZ = (originZ - mapZ) * deltaDistZ;
	}

	let side: 'x' | 'z' = 'x';
	for (let step = 1; step <= maxSteps; step++) {
		if (sideDistX < sideDistZ) {
			sideDistX += deltaDistX;
			mapX += stepX;
			side = 'x';
		} else {
			sideDistZ += deltaDistZ;
			mapZ += stepZ;
			side = 'z';
		}
		if (mapX < 0 || mapZ < 0 || mapX >= fixture.tileSide || mapZ >= fixture.tileSide) {
			return { hit: false, cellX: mapX, cellZ: mapZ, distance: Number.POSITIVE_INFINITY, tileId: 0, side, steps: step };
		}
		const tileId = fixture.tiles[mapZ * fixture.tileSide + mapX] ?? 0;
		if (tileId >= 100) {
			const distance = side === 'x' ? sideDistX - deltaDistX : sideDistZ - deltaDistZ;
			return { hit: true, cellX: mapX, cellZ: mapZ, distance, tileId, side, steps: step };
		}
	}
	return { hit: false, cellX: mapX, cellZ: mapZ, distance: Number.POSITIVE_INFINITY, tileId: 0, side, steps: maxSteps };
}

/** Estimate packed CHR3D section bytes for the fixture (excludes runtime GPU expansion). */
export function estimateRetroWorldBudgetV1(fixture: RetroWorldFixtureV1): RetroWorldBudgetV1 {
	const tileBankBytes = fixture.uniqueTileCount * fixture.tilePixelSize * fixture.tilePixelSize * 0.5; // 4 bpp
	const tileMapBytes = fixture.tiles.length * 2; // uint16
	const paletteBytes = fixture.paletteCount * 16 * 2; // 16 colors * RGB555 (2 B)
	const bspNodeBytes = fixture.bspNodes.length * 16; // 16 B BSPN node
	const spriteDescriptorBytes = fixture.spriteAtlasCount * 32; // 32 B SPRT
	const instanceBytes = fixture.instanceCount * 32; // 32 B INST
	const totalPackedBytes =
		tileBankBytes + tileMapBytes + paletteBytes + bspNodeBytes + spriteDescriptorBytes + instanceBytes;
	return {
		tileBankBytes,
		tileMapBytes,
		paletteBytes,
		bspNodeBytes,
		spriteDescriptorBytes,
		instanceBytes,
		totalPackedBytes,
		remainingHardLimitBytes: CHR3D_HARD_LIMIT_BYTES - totalPackedBytes,
		withinHardLimit: totalPackedBytes <= CHR3D_HARD_LIMIT_BYTES,
		withinSoftTarget: totalPackedBytes <= CHR3D_SOFT_TARGET_BYTES,
	};
}
