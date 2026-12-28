// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
	annotationGridY,
	depthImageRowForGridRow,
	reliefDirection,
	reliefHeight,
	sampleReliefDepth,
	surfacePointToUv,
	uvToSurfacePoint,
	type ReliefDepthGrid,
	type ReliefSurfaceSpec
} from './relief-surface-uv.js';

const spec: ReliefSurfaceSpec = { width: 2, height: 1.5, relief: 0.85, invertDepth: false };

/** Build a (cols+1)*(rows+1) plane-row-ordered grid from a depth function of normalized (u, v) at the vertices. */
function gridFrom(cols: number, rows: number, f: (u: number, v: number) => number): ReliefDepthGrid {
	const depth = new Float64Array((cols + 1) * (rows + 1));
	for (let y = 0; y <= rows; y++) for (let x = 0; x <= cols; x++) depth[y * (cols + 1) + x] = f(x / cols, y / rows);
	return { cols, rows, depth };
}

describe('orientation and displacement (matches DepthReliefViewer)', () => {
	it('uses direction = invertDepth ? -1 : 1 and z = (depth - 0.5) * direction * relief', () => {
		expect(reliefDirection(false)).toBe(1);
		expect(reliefDirection(true)).toBe(-1);
		expect(reliefHeight(1, spec)).toBeCloseTo(0.5 * 0.85, 9);
		expect(reliefHeight(0, spec)).toBeCloseTo(-0.5 * 0.85, 9);
		expect(reliefHeight(0.5, spec)).toBeCloseTo(0, 9);
		expect(reliefHeight(1, { ...spec, invertDepth: true })).toBeCloseTo(-0.5 * 0.85, 9);
	});
});

describe('uvToSurfacePoint: corners and centre', () => {
	const grid = gridFrom(4, 3, (u, v) => (u * 0.6 + v * 0.2) % 1);

	it('maps the four corners to the plane corners (u left-right, v top-bottom)', () => {
		const tl = uvToSurfacePoint({ u: 0, v: 0 }, spec, grid)!;
		const tr = uvToSurfacePoint({ u: 1, v: 0 }, spec, grid)!;
		const bl = uvToSurfacePoint({ u: 0, v: 1 }, spec, grid)!;
		const br = uvToSurfacePoint({ u: 1, v: 1 }, spec, grid)!;
		expect([tl.x, tl.y]).toEqual([-1, 0.75]);
		expect([tr.x, tr.y]).toEqual([1, 0.75]);
		expect([bl.x, bl.y]).toEqual([-1, -0.75]);
		expect([br.x, br.y]).toEqual([1, -0.75]);
		expect(tl.z).toBeCloseTo(reliefHeight(grid.depth[0], spec), 9);
		expect(br.z).toBeCloseTo(reliefHeight(grid.depth[grid.depth.length - 1], spec), 9);
	});

	it('maps the centre to the plane origin', () => {
		const c = uvToSurfacePoint({ u: 0.5, v: 0.5 }, spec, grid)!;
		expect(c.x).toBeCloseTo(0, 12);
		expect(c.y).toBeCloseTo(0, 12);
		expect(c.z).toBeCloseTo(reliefHeight(sampleReliefDepth(grid, 0.5, 0.5)!, spec), 12);
	});
});

describe('out-of-range and invalid input is rejected', () => {
	const grid = gridFrom(2, 2, () => 0.5);

	it('returns null for u or v outside [0, 1] instead of clamping', () => {
		expect(uvToSurfacePoint({ u: -0.001, v: 0.5 }, spec, grid)).toBeNull();
		expect(uvToSurfacePoint({ u: 1.001, v: 0.5 }, spec, grid)).toBeNull();
		expect(uvToSurfacePoint({ u: 0.5, v: -0.1 }, spec, grid)).toBeNull();
		expect(uvToSurfacePoint({ u: 0.5, v: 1.1 }, spec, grid)).toBeNull();
	});

	it('returns null for non-finite UV', () => {
		expect(uvToSurfacePoint({ u: NaN, v: 0.5 }, spec, grid)).toBeNull();
		expect(uvToSurfacePoint({ u: 0.5, v: Infinity }, spec, grid)).toBeNull();
	});

	it('inverse rejects picked points outside the plane', () => {
		expect(surfacePointToUv(1.01, 0, spec)).toBeNull();
		expect(surfacePointToUv(0, 0.76, spec)).toBeNull();
		expect(surfacePointToUv(NaN, 0, spec)).toBeNull();
		expect(surfacePointToUv(0, 0, { width: 0, height: 1 })).toBeNull();
	});

	it('throws on a grid whose sample count does not match its shape', () => {
		expect(() => sampleReliefDepth({ cols: 2, rows: 2, depth: new Float32Array(8) }, 0.5, 0.5)).toThrow(/sample count/);
		expect(() => sampleReliefDepth({ cols: 0, rows: 2, depth: new Float32Array(3) }, 0.5, 0.5)).toThrow(/integers/);
	});
});

describe('V-axis orientation', () => {
	it('v = 0 is the top edge (plane y = +height/2) and v grows downward', () => {
		const flat = gridFrom(1, 1, () => 0.5);
		const p0 = uvToSurfacePoint({ u: 0.5, v: 0 }, spec, flat)!;
		const p1 = uvToSurfacePoint({ u: 0.5, v: 0.25 }, spec, flat)!;
		expect(p0.y).toBeCloseTo(0.75, 12);
		expect(p1.y).toBeCloseTo(0.375, 12);
		expect(p1.y).toBeLessThan(p0.y);
	});

	it('depth row 0 is the top edge: a bright top row lifts only the top of the surface', () => {
		// depth 1.0 in row 0 (top), 0.5 elsewhere
		const topBright: ReliefDepthGrid = { cols: 1, rows: 1, depth: new Float32Array([1, 1, 0.5, 0.5]) };
		const top = uvToSurfacePoint({ u: 0.5, v: 0 }, spec, topBright)!;
		const bottom = uvToSurfacePoint({ u: 0.5, v: 1 }, spec, topBright)!;
		expect(top.z).toBeCloseTo(0.425, 9);
		expect(bottom.z).toBeCloseTo(0, 9);
	});

	it('the inverse round-trips the planar position of every UV', () => {
		for (const [u, v] of [[0, 0], [0.2, 0.9], [0.5, 0.5], [1, 1]] as const) {
			const p = uvToSurfacePoint({ u, v }, spec, gridFrom(3, 3, () => 0.3))!;
			const back = surfacePointToUv(p.x, p.y, spec)!;
			expect(back.u).toBeCloseTo(u, 12);
			expect(back.v).toBeCloseTo(v, 12);
		}
	});
});

describe('triangle split matches PlaneGeometry, not bilinear', () => {
	// One cell: top-left = 1, bottom-left = 0, bottom-right = 1, top-right = 0.
	const cell: ReliefDepthGrid = { cols: 1, rows: 1, depth: new Float64Array([1, 0, 0, 1]) };

	it('inside the upper-left triangle (a, b, d) the value is the triangle blend', () => {
		// lx = ly = 0.1: 1 * (1 - 0.2) = 0.8. Bilinear would give 0.82.
		expect(sampleReliefDepth(cell, 0.1, 0.1)).toBeCloseTo(0.8, 6);
	});

	it('inside the lower-right triangle (b, c, d) the value is the triangle blend', () => {
		// lx = ly = 0.9: c weight = 0.8. Bilinear would give 0.82.
		expect(sampleReliefDepth(cell, 0.9, 0.9)).toBeCloseTo(0.8, 6);
	});

	it('is exact at the cell vertices and on the shared diagonal', () => {
		expect(sampleReliefDepth(cell, 0, 0)).toBeCloseTo(1, 9); // top-left
		expect(sampleReliefDepth(cell, 1, 0)).toBeCloseTo(0, 9); // top-right
		expect(sampleReliefDepth(cell, 0, 1)).toBeCloseTo(0, 9); // bottom-left
		expect(sampleReliefDepth(cell, 1, 1)).toBeCloseTo(1, 9); // bottom-right
		// the diagonal runs bottom-left (0) to top-right (0), so its midpoint is 0 for both triangles
		expect(sampleReliefDepth(cell, 0.5, 0.5)).toBeCloseTo(0, 9);
	});
});

describe('same UV stays on the same surface across LOD (grid resolution)', () => {
	// A linear depth field is reproduced exactly by triangle interpolation at any resolution, so the
	// position for a UV must agree between the coarse and fine LOD meshes.
	const linear = (u: number, v: number) => 0.2 + 0.5 * u - 0.3 * v;
	const coarse = gridFrom(4, 3, linear);
	const fine = gridFrom(8, 6, linear);
	const probes = [
		{ u: 0, v: 0 },
		{ u: 0.13, v: 0.77 },
		{ u: 0.5, v: 0.5 },
		{ u: 0.92, v: 0.04 },
		{ u: 1, v: 1 }
	];

	for (const uv of probes) {
		it(`UV (${uv.u}, ${uv.v}) gives the same x, y, z at 4x3 and 8x6 cells`, () => {
			const a = uvToSurfacePoint(uv, spec, coarse)!;
			const b = uvToSurfacePoint(uv, spec, fine)!;
			expect(a.x).toBeCloseTo(b.x, 12);
			expect(a.y).toBeCloseTo(b.y, 12);
			expect(a.z).toBeCloseTo(b.z, 9);
			expect(a.z).toBeCloseTo(reliefHeight(linear(uv.u, uv.v), spec), 6);
		});
	}

	it('a non-linear depth field differs between LODs only by the sampling error, which shrinks with resolution', () => {
		const wavy = (u: number, v: number) => 0.5 + 0.4 * Math.sin(3 * u) * Math.cos(2 * v);
		const uv = { u: 0.37, v: 0.61 };
		const truth = reliefHeight(wavy(uv.u, uv.v), spec);
		const errCoarse = Math.abs(uvToSurfacePoint(uv, spec, gridFrom(4, 3, wavy))!.z - truth);
		const errFine = Math.abs(uvToSurfacePoint(uv, spec, gridFrom(32, 24, wavy))!.z - truth);
		expect(errFine).toBeLessThan(errCoarse);
		expect(errFine).toBeLessThan(0.01);
	});
});

describe('viewer row mapping: stored depth image row 0 is the mesh top', () => {
	// Upright 4 x 5 depth image in canvas order (row 0 = top). Top row bright, bottom row dark, asymmetric in x too.
	const gridW = 4;
	const gridH = 5;
	const imageRgba = new Uint8ClampedArray(gridW * gridH * 4);
	for (let row = 0; row < gridH; row++) {
		for (let col = 0; col < gridW; col++) {
			const value = row === 0 ? 255 : row === gridH - 1 ? 0 : 128 + col;
			const i = (row * gridW + col) * 4;
			imageRgba[i] = value;
			imageRgba[i + 1] = value;
			imageRgba[i + 2] = value;
			imageRgba[i + 3] = 255;
		}
	}
	/** Mesh vertex z-source for a grid row/col, as the viewer's d(x, y) reads it. */
	const meshDepth = (x: number, y: number) => imageRgba[(depthImageRowForGridRow(y, gridH) * gridW + x) * 4]! / 255;
	/** Vertex grid in plane row order, the same array the viewer displaces. */
	const planeGrid: ReliefDepthGrid = {
		cols: gridW - 1,
		rows: gridH - 1,
		depth: Float64Array.from({ length: gridW * gridH }, (_, i) => meshDepth(i % gridW, Math.floor(i / gridW)))
	};

	it('image top row lands on mesh row 0 (top, +y) and image bottom row on the last mesh row', () => {
		expect(meshDepth(0, 0)).toBeCloseTo(1, 9);
		expect(meshDepth(3, 0)).toBeCloseTo(1, 9);
		expect(meshDepth(0, gridH - 1)).toBeCloseTo(0, 9);
		const top = uvToSurfacePoint({ u: 0.5, v: 0 }, spec, planeGrid)!;
		const bottom = uvToSurfacePoint({ u: 0.5, v: 1 }, spec, planeGrid)!;
		expect(top.y).toBeGreaterThan(bottom.y);
		expect(top.z).toBeCloseTo(reliefHeight(1, spec), 9);
		expect(bottom.z).toBeCloseTo(reliefHeight(0, spec), 9);
	});

	it('the overlay for an annotation at image top reads the same vertex as the mesh top', () => {
		const topAnnotationRow = annotationGridY(0, gridH);
		expect(topAnnotationRow).toBe(0);
		expect(meshDepth(1, topAnnotationRow)).toBeCloseTo(meshDepth(1, 0), 12);
		expect(meshDepth(1, topAnnotationRow)).toBeCloseTo(1, 9);
	});

	it('the overlay for an annotation at image bottom reads the bottom vertex row', () => {
		const bottomRow = annotationGridY(1, gridH);
		expect(bottomRow).toBe(gridH - 1);
		expect(meshDepth(2, bottomRow)).toBeCloseTo(0, 9);
	});

	it('the overlay row and the sampled UV agree at an interior vertex row', () => {
		const row = 2;
		const v = row / (gridH - 1);
		expect(annotationGridY(v, gridH)).toBeCloseTo(row, 12);
		const fromUv = sampleReliefDepth(planeGrid, 1 / (gridW - 1), v)!;
		expect(fromUv).toBeCloseTo(meshDepth(1, row), 9);
	});

	it('rejects rows outside the grid and annotation values outside [0, 1]', () => {
		expect(() => depthImageRowForGridRow(gridH, gridH)).toThrow(RangeError);
		expect(() => depthImageRowForGridRow(-1, gridH)).toThrow(RangeError);
		expect(() => annotationGridY(1.5, gridH)).toThrow(RangeError);
		expect(() => annotationGridY(NaN, gridH)).toThrow(RangeError);
	});
});
