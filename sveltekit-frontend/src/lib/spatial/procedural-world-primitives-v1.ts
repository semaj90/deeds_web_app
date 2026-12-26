/**
 * PSW-GEO-01..03 / PSW-CSG-01 / PSW-SDF-01 / PSW-PHYS-02:
 * Deterministic procedural geometry primitives, building descriptor mesh extrusion,
 * SDF CSG + sparse Morton-indexed 16³ bricks, and minimal XPBD distance constraint solver.
 *
 * Reuses `chr3d-world-tile-codec-v1.ts` (`packXyz10V1`, `BuildingDescriptorV1`, byte budgets).
 * Zero external dependencies; browser & Node compatible; zero DB writes.
 * Forensic rule: simulated physics / procedural geometry carries explicit `sourceClass`
 * and never substitutes for observed evidence measurements.
 */
import {
	packXyz10V1,
	WORLD_PACKET_MAX_BYTES_V1,
	WORLD_PACKET_TARGET_BYTES_V1,
	type BuildingDescriptorV1,
	type WorldSourceClassV1,
} from './chr3d-world-tile-codec-v1.js';

export interface ProceduralMeshV1 {
	kind: string;
	positions: Float32Array;
	normals: Float32Array;
	uvs: Float32Array;
	indices: Uint16Array;
	vertexCount: number;
	triangleCount: number;
	bounds: { min: [number, number, number]; max: [number, number, number] };
	packedXyz10: Uint32Array;
	sourceClass: WorldSourceClassV1;
}

function finalizeMesh(
	kind: string,
	pos: number[],
	nrm: number[],
	uv: number[],
	idx: number[],
	sourceClass: WorldSourceClassV1 = 0,
): ProceduralMeshV1 {
	const vertexCount = pos.length / 3;
	if (vertexCount > 65535) throw new Error(`UINT16_INDEX_OVERFLOW:${vertexCount}`);
	const positions = new Float32Array(pos);
	const normals = new Float32Array(nrm);
	const uvs = new Float32Array(uv);
	const indices = new Uint16Array(idx);
	const min: [number, number, number] = [Infinity, Infinity, Infinity];
	const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
	for (let i = 0; i < positions.length; i += 3) {
		for (let a = 0; a < 3; a++) {
			const v = positions[i + a];
			if (v < min[a]) min[a] = v;
			if (v > max[a]) max[a] = v;
		}
	}
	const packedXyz10 = new Uint32Array(vertexCount);
	const spanX = Math.max(max[0] - min[0], 1e-6);
	const spanY = Math.max(max[1] - min[1], 1e-6);
	const spanZ = Math.max(max[2] - min[2], 1e-6);
	for (let i = 0; i < vertexCount; i++) {
		const qx = Math.min(1023, Math.max(0, Math.round(((positions[i * 3] - min[0]) / spanX) * 1023)));
		const qy = Math.min(1023, Math.max(0, Math.round(((positions[i * 3 + 1] - min[1]) / spanY) * 1023)));
		const qz = Math.min(1023, Math.max(0, Math.round(((positions[i * 3 + 2] - min[2]) / spanZ) * 1023)));
		packedXyz10[i] = packXyz10V1(qx, qy, qz, sourceClass & 3);
	}
	return {
		kind,
		positions,
		normals,
		uvs,
		indices,
		vertexCount,
		triangleCount: indices.length / 3,
		bounds: { min, max },
		packedXyz10,
		sourceClass,
	};
}

function pushQuad(
	pos: number[], nrm: number[], uv: number[], idx: number[],
	a: [number, number, number], b: [number, number, number],
	c: [number, number, number], d: [number, number, number],
	n: [number, number, number],
) {
	const base = pos.length / 3;
	pos.push(...a, ...b, ...c, ...d);
	nrm.push(...n, ...n, ...n, ...n);
	uv.push(0, 0, 1, 0, 1, 1, 0, 1);
	idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

/** Generate a unit-centered or sized box (24 vertices, 12 triangles). */
export function generateBoxMeshV1(w = 1, h = 1, d = 1, sourceClass: WorldSourceClassV1 = 0): ProceduralMeshV1 {
	const x = w / 2, y = h / 2, z = d / 2;
	const pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = [];
	pushQuad(pos, nrm, uv, idx, [-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z], [0, 0, 1]);
	pushQuad(pos, nrm, uv, idx, [x, -y, -z], [-x, -y, -z], [-x, y, -z], [x, y, -z], [0, 0, -1]);
	pushQuad(pos, nrm, uv, idx, [x, -y, z], [x, -y, -z], [x, y, -z], [x, y, z], [1, 0, 0]);
	pushQuad(pos, nrm, uv, idx, [-x, -y, -z], [-x, -y, z], [-x, y, z], [-x, y, -z], [-1, 0, 0]);
	pushQuad(pos, nrm, uv, idx, [-x, y, z], [x, y, z], [x, y, -z], [-x, y, -z], [0, 1, 0]);
	pushQuad(pos, nrm, uv, idx, [-x, -y, -z], [x, -y, -z], [x, -y, z], [-x, -y, z], [0, -1, 0]);
	return finalizeMesh('box', pos, nrm, uv, idx, sourceClass);
}

/** Generate a horizontal XZ plane (4 vertices, 2 triangles). */
export function generatePlaneMeshV1(w = 1, d = 1, sourceClass: WorldSourceClassV1 = 0): ProceduralMeshV1 {
	const x = w / 2, z = d / 2;
	const pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = [];
	pushQuad(pos, nrm, uv, idx, [-x, 0, z], [x, 0, z], [x, 0, -z], [-x, 0, -z], [0, 1, 0]);
	return finalizeMesh('plane', pos, nrm, uv, idx, sourceClass);
}

/** Generate a triangular wedge / ramp primitive. */
export function generateWedgeMeshV1(w = 1, h = 1, d = 1, sourceClass: WorldSourceClassV1 = 0): ProceduralMeshV1 {
	const x = w / 2, z = d / 2;
	const pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = [];
	// Bottom & back
	pushQuad(pos, nrm, uv, idx, [-x, 0, -z], [x, 0, -z], [x, 0, z], [-x, 0, z], [0, -1, 0]);
	pushQuad(pos, nrm, uv, idx, [x, 0, -z], [-x, 0, -z], [-x, h, -z], [x, h, -z], [0, 0, -1]);
	// Slope
	const len = Math.hypot(h, d);
	pushQuad(pos, nrm, uv, idx, [-x, 0, z], [x, 0, z], [x, h, -z], [-x, h, -z], [0, d / len, h / len]);
	// Sides
	const l = pos.length / 3;
	pos.push(-x, 0, -z, -x, 0, z, -x, h, -z);
	nrm.push(-1, 0, 0, -1, 0, 0, -1, 0, 0);
	uv.push(0, 0, 1, 0, 0, 1);
	idx.push(l, l + 1, l + 2);
	const r = pos.length / 3;
	pos.push(x, 0, z, x, 0, -z, x, h, -z);
	nrm.push(1, 0, 0, 1, 0, 0, 1, 0, 0);
	uv.push(0, 0, 1, 0, 1, 1);
	idx.push(r, r + 1, r + 2);
	return finalizeMesh('wedge', pos, nrm, uv, idx, sourceClass);
}

/** Generate stepped stairs made from `steps` risers inside `(w, h, d)`. */
export function generateStairsMeshV1(w = 1, h = 2, d = 3, steps = 8, sourceClass: WorldSourceClassV1 = 0): ProceduralMeshV1 {
	const count = Math.max(1, Math.min(64, Math.floor(steps)));
	const sh = h / count;
	const sd = d / count;
	const x = w / 2;
	const pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = [];
	for (let i = 0; i < count; i++) {
		const y0 = i * sh, y1 = (i + 1) * sh;
		const z0 = -d / 2 + i * sd, z1 = z0 + sd;
		pushQuad(pos, nrm, uv, idx, [-x, y1, z1], [x, y1, z1], [x, y1, z0], [-x, y1, z0], [0, 1, 0]);
		pushQuad(pos, nrm, uv, idx, [-x, y0, z1], [x, y0, z1], [x, y1, z1], [-x, y1, z1], [0, 0, 1]);
	}
	return finalizeMesh('stairs', pos, nrm, uv, idx, sourceClass);
}

/** Generate a cylinder or cone (`rTop = 0` gives a cone). */
export function generateCylinderMeshV1(
	rBottom = 0.5, rTop = 0.5, h = 1, segments = 12, sourceClass: WorldSourceClassV1 = 0,
): ProceduralMeshV1 {
	const segs = Math.max(3, Math.min(64, Math.floor(segments)));
	const y0 = -h / 2, y1 = h / 2;
	const pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = [];
	for (let i = 0; i < segs; i++) {
		const a0 = (i / segs) * Math.PI * 2;
		const a1 = ((i + 1) / segs) * Math.PI * 2;
		const c0 = Math.cos(a0), s0 = Math.sin(a0);
		const c1 = Math.cos(a1), s1 = Math.sin(a1);
		const mx = (c0 + c1) * 0.5, mz = (s0 + s1) * 0.5;
		const ml = Math.hypot(mx, mz) || 1;
		pushQuad(
			pos, nrm, uv, idx,
			[c0 * rBottom, y0, s0 * rBottom], [c1 * rBottom, y0, s1 * rBottom],
			[c1 * rTop, y1, s1 * rTop], [c0 * rTop, y1, s0 * rTop],
			[mx / ml, 0, mz / ml],
		);
	}
	return finalizeMesh(rTop === 0 ? 'cone' : 'cylinder', pos, nrm, uv, idx, sourceClass);
}

/** Generate a lightweight UV sphere. */
export function generateSphereMeshV1(radius = 0.5, rings = 6, segs = 10, sourceClass: WorldSourceClassV1 = 0): ProceduralMeshV1 {
	const pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = [];
	for (let r = 0; r <= rings; r++) {
		const phi = (r / rings) * Math.PI;
		const sp = Math.sin(phi), cp = Math.cos(phi);
		for (let s = 0; s <= segs; s++) {
			const theta = (s / segs) * Math.PI * 2;
			const nx = sp * Math.cos(theta), ny = cp, nz = sp * Math.sin(theta);
			pos.push(nx * radius, ny * radius, nz * radius);
			nrm.push(nx, ny, nz);
			uv.push(s / segs, r / rings);
		}
	}
	const stride = segs + 1;
	for (let r = 0; r < rings; r++) {
		for (let s = 0; s < segs; s++) {
			const a = r * stride + s, b = a + stride;
			idx.push(a, b, a + 1, b, b + 1, a + 1);
		}
	}
	return finalizeMesh('sphere', pos, nrm, uv, idx, sourceClass);
}

/** Extrude one building archetype mesh directly from a `BuildingDescriptorV1`. */
export function extrudeBuildingMeshV1(desc: BuildingDescriptorV1, footprintW = 10, footprintD = 10): ProceduralMeshV1 {
	const heightM = Math.max(2, desc.heightCm / 100);
	const body = generateBoxMeshV1(footprintW, heightM, footprintD, desc.sourceClass);
	// Translate body so base rests on y = 0
	for (let i = 1; i < body.positions.length; i += 3) body.positions[i] += heightM / 2;
	body.bounds.min[1] = 0;
	body.bounds.max[1] = heightM;
	return { ...body, kind: `building:roof_${desc.roofArchetype}:floors_${desc.floors}` };
}

// ---------------------------------------------------------------------------
// SDF CSG & Sparse Morton-Indexed 16³ Brick Store (PSW-CSG-01 / PSW-SDF-01)
// ---------------------------------------------------------------------------
export const sdfSphere = (px: number, py: number, pz: number, cx: number, cy: number, cz: number, r: number) =>
	Math.hypot(px - cx, py - cy, pz - cz) - r;
export const sdfBox = (px: number, py: number, pz: number, hx: number, hy: number, hz: number) => {
	const qx = Math.abs(px) - hx, qy = Math.abs(py) - hy, qz = Math.abs(pz) - hz;
	return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0);
};
export const sdfUnion = (a: number, b: number) => Math.min(a, b);
export const sdfIntersection = (a: number, b: number) => Math.max(a, b);
export const sdfDifference = (a: number, b: number) => Math.max(a, -b);

export function morton3D10(x: number, y: number, z: number): number {
	const expand = (v: number) => {
		let n = v & 0x3ff;
		n = (n | (n << 16)) & 0x030000ff;
		n = (n | (n << 8)) & 0x0300f00f;
		n = (n | (n << 4)) & 0x030c30c3;
		n = (n | (n << 2)) & 0x09249249;
		return n >>> 0;
	};
	return (expand(x) | (expand(y) << 1) | (expand(z) << 2)) >>> 0;
}

export interface SparseSdfBrickStoreV1 {
	readonly brickSize: 16;
	readonly bricks: Map<number, Float32Array>;
	stampSphereBrush(cx: number, cy: number, cz: number, radius: number, op: 'union' | 'difference'): number;
	memoryStats(denseDim: number): { denseF16Bytes: number; sparseF16Bytes: number; reductionPct: number; activeBricks: number };
}

export function createSparseSdfBrickStoreV1(): SparseSdfBrickStoreV1 {
	const brickSize = 16 as const;
	const bricks = new Map<number, Float32Array>();
	const brickVol = brickSize * brickSize * brickSize;

	return {
		brickSize,
		bricks,
		stampSphereBrush(cx, cy, cz, radius, op) {
			const bx0 = Math.max(0, Math.floor((cx - radius) / brickSize));
			const by0 = Math.max(0, Math.floor((cy - radius) / brickSize));
			const bz0 = Math.max(0, Math.floor((cz - radius) / brickSize));
			const bx1 = Math.floor((cx + radius) / brickSize);
			const by1 = Math.floor((cy + radius) / brickSize);
			const bz1 = Math.floor((cz + radius) / brickSize);
			let touched = 0;
			for (let bz = bz0; bz <= bz1; bz++) {
				for (let by = by0; by <= by1; by++) {
					for (let bx = bx0; bx <= bx1; bx++) {
						const key = morton3D10(bx, by, bz);
						let brick = bricks.get(key);
						if (!brick) {
							brick = new Float32Array(brickVol).fill(1e3);
							bricks.set(key, brick);
						}
						for (let lz = 0; lz < brickSize; lz++) {
							for (let ly = 0; ly < brickSize; ly++) {
								for (let lx = 0; lx < brickSize; lx++) {
									const idx = lx + ly * brickSize + lz * brickSize * brickSize;
									const d = sdfSphere(bx * brickSize + lx, by * brickSize + ly, bz * brickSize + lz, cx, cy, cz, radius);
									brick[idx] = op === 'union' ? sdfUnion(brick[idx], d) : sdfDifference(brick[idx], d);
								}
							}
						}
						touched++;
					}
				}
			}
			return touched;
		},
		memoryStats(denseDim) {
			const denseF16Bytes = denseDim * denseDim * denseDim * 2;
			const sparseF16Bytes = bricks.size * brickVol * 2;
			const reductionPct = denseF16Bytes > 0 ? Math.round((1 - sparseF16Bytes / denseF16Bytes) * 10000) / 100 : 0;
			return { denseF16Bytes, sparseF16Bytes, reductionPct, activeBricks: bricks.size };
		},
	};
}

// ---------------------------------------------------------------------------
// Minimal Deterministic XPBD Distance Constraint Step (PSW-PHYS-02)
// ---------------------------------------------------------------------------
export interface XpbdConstraintV1 {
	a: number;
	b: number;
	restLength: number;
	compliance: number;
	lambda: number;
}

export function stepXpbdDistanceConstraintsV1(opts: {
	positions: Float32Array;
	invMass: Float32Array;
	constraints: XpbdConstraintV1[];
	dt: number;
	iterations: number;
}): { maxResidual: number; meanResidual: number } {
	const { positions, invMass, constraints, dt, iterations } = opts;
	const dt2 = Math.max(dt * dt, 1e-12);
	for (const c of constraints) c.lambda = 0;

	for (let iter = 0; iter < iterations; iter++) {
		for (const c of constraints) {
			const ia = c.a * 3, ib = c.b * 3;
			const dx = positions[ib] - positions[ia];
			const dy = positions[ib + 1] - positions[ia + 1];
			const dz = positions[ib + 2] - positions[ia + 2];
			const dist = Math.hypot(dx, dy, dz);
			if (dist < 1e-8) continue;
			const wSum = invMass[c.a] + invMass[c.b];
			if (wSum <= 0) continue;
			const alphaTilde = c.compliance / dt2;
			const C = dist - c.restLength;
			const dLambda = (-C - alphaTilde * c.lambda) / (wSum + alphaTilde);
			c.lambda += dLambda;
			const nx = dx / dist, ny = dy / dist, nz = dz / dist;
			const pa = -dLambda * invMass[c.a];
			const pb = dLambda * invMass[c.b];
			positions[ia] += nx * pa; positions[ia + 1] += ny * pa; positions[ia + 2] += nz * pa;
			positions[ib] += nx * pb; positions[ib + 1] += ny * pb; positions[ib + 2] += nz * pb;
		}
	}

	let maxResidual = 0, sumResidual = 0;
	for (const c of constraints) {
		const ia = c.a * 3, ib = c.b * 3;
		const dist = Math.hypot(positions[ib] - positions[ia], positions[ib + 1] - positions[ia + 1], positions[ib + 2] - positions[ia + 2]);
		const r = Math.abs(dist - c.restLength);
		if (r > maxResidual) maxResidual = r;
		sumResidual += r;
	}
	return { maxResidual, meanResidual: constraints.length ? sumResidual / constraints.length : 0 };
}

export function measureProceduralMeshPacketBudgetV1(meshes: readonly ProceduralMeshV1[]) {
	let vertexBytes = 0, indexBytes = 0, xyz10Bytes = 0;
	for (const m of meshes) {
		vertexBytes += m.positions.byteLength + m.normals.byteLength + m.uvs.byteLength;
		indexBytes += m.indices.byteLength;
		xyz10Bytes += m.packedXyz10.byteLength;
	}
	const compactTotal = xyz10Bytes + indexBytes;
	return {
		meshCount: meshes.length,
		vertexBytesFp32: vertexBytes,
		xyz10Bytes,
		indexBytesUint16: indexBytes,
		compactTotalBytes: compactTotal,
		withinStrict1MB: compactTotal <= WORLD_PACKET_TARGET_BYTES_V1,
		withinBinary1MiB: compactTotal <= WORLD_PACKET_MAX_BYTES_V1,
	};
}

/** Generate a capsule (cylinder body + two hemisphere caps). */
export function generateCapsuleMeshV1(
	radius = 0.25, bodyLength = 1.0, rings = 4, segs = 10, sourceClass: WorldSourceClassV1 = 0,
): ProceduralMeshV1 {
	const pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = [];
	const half = bodyLength / 2;
	const totalRings = rings * 2 + 1;
	for (let r = 0; r <= totalRings; r++) {
		const isTop = r <= rings;
		const phi = isTop
			? (r / rings) * (Math.PI / 2)
			: Math.PI / 2 + ((r - rings - 1) / rings) * (Math.PI / 2);
		const yOff = isTop ? half : -half;
		const sp = Math.sin(phi), cp = Math.cos(phi);
		for (let s = 0; s <= segs; s++) {
			const theta = (s / segs) * Math.PI * 2;
			const nx = sp * Math.cos(theta), ny = cp, nz = sp * Math.sin(theta);
			pos.push(nx * radius, ny * radius + yOff, nz * radius);
			nrm.push(nx, ny, nz);
			uv.push(s / segs, r / totalRings);
		}
	}
	const stride = segs + 1;
	for (let r = 0; r < totalRings; r++) {
		for (let s = 0; s < segs; s++) {
			const a = r * stride + s, b = a + stride;
			idx.push(a, b, a + 1, b, b + 1, a + 1);
		}
	}
	return finalizeMesh('capsule', pos, nrm, uv, idx, sourceClass);
}

/** Generate a torus (`majorR`, `minorR`). */
export function generateTorusMeshV1(
	majorR = 0.5, minorR = 0.15, radialSegs = 8, tubularSegs = 16, sourceClass: WorldSourceClassV1 = 0,
): ProceduralMeshV1 {
	const pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = [];
	for (let i = 0; i <= tubularSegs; i++) {
		const u = (i / tubularSegs) * Math.PI * 2;
		const cu = Math.cos(u), su = Math.sin(u);
		for (let j = 0; j <= radialSegs; j++) {
			const v = (j / radialSegs) * Math.PI * 2;
			const cv = Math.cos(v), sv = Math.sin(v);
			const r = majorR + minorR * cv;
			pos.push(r * cu, minorR * sv, r * su);
			nrm.push(cv * cu, sv, cv * su);
			uv.push(i / tubularSegs, j / radialSegs);
		}
	}
	const stride = radialSegs + 1;
	for (let i = 0; i < tubularSegs; i++) {
		for (let j = 0; j < radialSegs; j++) {
			const a = i * stride + j, b = a + stride;
			idx.push(a, b, a + 1, b, b + 1, a + 1);
		}
	}
	return finalizeMesh('torus', pos, nrm, uv, idx, sourceClass);
}

/**
 * Fit an axis-aligned box primitive to observed points and retain fitting residuals.
 * Never replaces observed evidence — returns an `inferred` approximation with residual metrics.
 */
export function fitAabbPrimitiveResidualV1(points: Float32Array): {
	primitive: 'box';
	sourceClass: 1;
	pointCount: number;
	min: [number, number, number];
	max: [number, number, number];
	size: [number, number, number];
	meanSurfaceResidual: number;
	maxSurfaceResidual: number;
} {
	if (points.length < 3 || points.length % 3 !== 0) {
		throw new Error(`INVALID_POINT_BUFFER_LENGTH:${points.length}`);
	}
	const pointCount = points.length / 3;
	const min: [number, number, number] = [Infinity, Infinity, Infinity];
	const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
	for (let i = 0; i < points.length; i += 3) {
		for (let a = 0; a < 3; a++) {
			const v = points[i + a];
			if (v < min[a]) min[a] = v;
			if (v > max[a]) max[a] = v;
		}
	}
	let sumRes = 0, maxRes = 0;
	for (let i = 0; i < points.length; i += 3) {
		const dx = Math.min(points[i] - min[0], max[0] - points[i]);
		const dy = Math.min(points[i + 1] - min[1], max[1] - points[i + 1]);
		const dz = Math.min(points[i + 2] - min[2], max[2] - points[i + 2]);
		const d = Math.max(0, Math.min(dx, dy, dz));
		sumRes += d;
		if (d > maxRes) maxRes = d;
	}
	return {
		primitive: 'box',
		sourceClass: 1,
		pointCount,
		min,
		max,
		size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
		meanSurfaceResidual: sumRes / pointCount,
		maxSurfaceResidual: maxRes,
	};
}

/** Separate text-to-mesh spatial asset ranking contract (does NOT touch the 13D retrieval ABI). */
export interface SpatialAssetCandidateV1 {
	assetId: string;
	dictionaryRevision: string;
	coordinateFrameOk: boolean;
	dimensionsValid: boolean;
	evidenceRefResolved: boolean;
	semanticScore: number;
	lexicalScore: number;
	ontologyScore: number;
	dimensionScore: number;
	contextScore: number;
	memoryCost: number;
}

export const SPATIAL_ASSET_RANK_WEIGHTS_V1 = {
	semantic: 0.35,
	lexical: 0.15,
	ontology: 0.15,
	dimensions: 0.15,
	context: 0.15,
	memoryPenalty: 0.05,
} as const;

export function rankSpatialAssetCandidatesV1(candidates: readonly SpatialAssetCandidateV1[]) {
	const accepted: Array<{ assetId: string; score: number; dictionaryRevision: string }> = [];
	const rejected: Array<{ assetId: string; reason: string }> = [];
	const w = SPATIAL_ASSET_RANK_WEIGHTS_V1;
	for (const c of candidates) {
		if (!c.dictionaryRevision.trim()) { rejected.push({ assetId: c.assetId, reason: 'MISSING_DICTIONARY_REVISION' }); continue; }
		if (!c.coordinateFrameOk) { rejected.push({ assetId: c.assetId, reason: 'INCOMPATIBLE_COORDINATE_FRAME' }); continue; }
		if (!c.dimensionsValid) { rejected.push({ assetId: c.assetId, reason: 'INVALID_DIMENSIONS' }); continue; }
		if (!c.evidenceRefResolved) { rejected.push({ assetId: c.assetId, reason: 'UNRESOLVED_EVIDENCE_REF' }); continue; }
		const score =
			w.semantic * c.semanticScore +
			w.lexical * c.lexicalScore +
			w.ontology * c.ontologyScore +
			w.dimensions * c.dimensionScore +
			w.context * c.contextScore -
			w.memoryPenalty * c.memoryCost;
		accepted.push({ assetId: c.assetId, score, dictionaryRevision: c.dictionaryRevision });
	}
	accepted.sort((a, b) => b.score - a.score || a.assetId.localeCompare(b.assetId));
	return { schema: 'atlas.spatial-asset-ranking.v1' as const, accepted, rejected, canonicalAuthority: false as const };
}
