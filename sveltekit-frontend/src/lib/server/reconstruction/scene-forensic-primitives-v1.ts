/**
 * Forensic primitives as instanced-mesh buffers (SCENE-NEED-03).
 *
 * Pure geometry: no model calls, I/O or database. Matrices are column-major 4x4,
 * the layout of `THREE.InstancedMesh.instanceMatrix`. Coordinates stay in the
 * plan's own frame (the one the compiler writes to Blender, Z up); nothing is
 * converted to the Y-up scene-document frame here.
 *
 * Markers come from annotations that already carry a position. A plan holds no
 * camera or measured trajectory, so cones and camera views exist only when the
 * caller supplies them with evidence ids. Actor paths are never turned into
 * either one.
 */
import { z } from 'zod';
import type {
	ForensicPrimitivesWireV1,
	InstanceBufferWireV1,
} from '$lib/reconstruction/forensic-primitives-three-v1.js';
import type { CrimeScenePlan } from './crime-scene-schema.js';

const finite = z.number().finite();
type Vec3 = [number, number, number];
// Cast: without strictNullChecks, Zod infers tuple members as optional.
const Vec3Schema = z.tuple([finite, finite, finite]) as unknown as z.ZodType<Vec3, Vec3>;

const MIN_LENGTH = 1e-6;
const length = (v: Vec3) => Math.hypot(v[0], v[1], v[2]);
const DirectionSchema = Vec3Schema.refine((v) => length(v) > MIN_LENGTH, 'direction must be non-zero');
const EvidenceIdsSchema = z.array(z.string().min(1)).min(1).max(64);

const TrajectoryConeSchema = z
	.object({
		id: z.string().min(1),
		apex: Vec3Schema,
		direction: DirectionSchema,
		/** Stated angular uncertainty; there is deliberately no default. */
		halfAngleDeg: finite.gt(0).max(45),
		length_m: finite.gt(0).max(1000),
		evidence_ids: EvidenceIdsSchema,
	})
	.strict();

const CameraViewSchema = z
	.object({
		id: z.string().min(1),
		position: Vec3Schema,
		direction: DirectionSchema,
		up: DirectionSchema,
		horizontalFovDeg: finite.gt(0).lt(180),
		verticalFovDeg: finite.gt(0).lt(180),
		far_m: finite.gt(0).max(1000),
		/** Stated near distance. Without it no near plane is drawn; nothing is assumed. */
		near_m: finite.gt(0).optional(),
		evidence_ids: EvidenceIdsSchema,
	})
	.strict()
	.refine((c) => length(cross(unit(c.up), unit(c.direction))) > 1e-3, 'up must not be parallel to direction')
	.refine((c) => c.near_m === undefined || c.near_m < c.far_m, 'near_m must be less than far_m');

const uniqueIds = (items: { id: string }[]) => new Set(items.map((i) => i.id)).size === items.length;

export const ForensicPrimitiveInputSchema = z
	.object({
		trajectoryCones: z.array(TrajectoryConeSchema).max(256).refine(uniqueIds, 'duplicate cone id').default([]),
		cameraViews: z.array(CameraViewSchema).max(64).refine(uniqueIds, 'duplicate camera view id').default([]),
	})
	.strict();
export type ForensicPrimitiveInput = z.input<typeof ForensicPrimitiveInputSchema>;

export interface InstanceBuffer {
	count: number;
	/** `count * 16` floats, column-major. */
	matrices: Float32Array;
	ids: string[];
	/** Parallel to `ids`; empty when the source cites nothing. */
	evidenceIds: string[][];
}

export interface ForensicPrimitivesV1 {
	/** Translation only; the renderer picks marker size. */
	markers: InstanceBuffer;
	/** For a unit cone on +Y, centred, as `THREE.ConeGeometry(1, 1, n)`: tip lands on the apex. */
	trajectoryCones: InstanceBuffer;
	/** For `VIEW_PYRAMID_VERTICES`: apex at the camera, base at `far_m`. */
	cameraViews: InstanceBuffer;
	/** For a 2x2 quad at local z = 0: only views that state `near_m`. */
	cameraNearPlanes: InstanceBuffer;
	/** Annotations skipped because they carry no position. */
	unplacedAnnotationCount: number;
}

/** Unit view pyramid: apex, then the four corners of the base at local z = 1. */
export const VIEW_PYRAMID_VERTICES: readonly Vec3[] = [
	[0, 0, 0],
	[-1, -1, 1],
	[1, -1, 1],
	[1, 1, 1],
	[-1, 1, 1],
];

function cross(a: Vec3, b: Vec3): Vec3 {
	return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
const scale = (v: Vec3, s: number): Vec3 => [v[0] * s, v[1] * s, v[2] * s];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
function unit(v: Vec3): Vec3 {
	const l = length(v);
	return [v[0] / l, v[1] / l, v[2] / l];
}

type Placed = { id: string; evidenceIds: string[]; x: Vec3; y: Vec3; z: Vec3; origin: Vec3 };

function toBuffer(items: Placed[]): InstanceBuffer {
	const matrices = new Float32Array(items.length * 16);
	items.forEach(({ x, y, z, origin }, i) => {
		matrices.set([...x, 0, ...y, 0, ...z, 0, ...origin, 1], i * 16);
	});
	return {
		count: items.length,
		matrices,
		ids: items.map((p) => p.id),
		evidenceIds: items.map((p) => p.evidenceIds),
	};
}

export function buildForensicPrimitivesV1(
	plan: CrimeScenePlan,
	input: ForensicPrimitiveInput = {},
): ForensicPrimitivesV1 {
	const { trajectoryCones, cameraViews } = ForensicPrimitiveInputSchema.parse(input);

	const markers: Placed[] = [];
	let unplacedAnnotationCount = 0;
	for (const event of plan.events) {
		event.annotations.forEach((annotation, index) => {
			if (!annotation.position) {
				unplacedAnnotationCount += 1;
				return;
			}
			markers.push({
				id: `${event.id}:${index}`,
				// Only the annotation's own citation: the event's evidence does not locate this point.
				evidenceIds: annotation.evidence_id ? [annotation.evidence_id] : [],
				x: [1, 0, 0],
				y: [0, 1, 0],
				z: [0, 0, 1],
				origin: annotation.position as Vec3,
			});
		});
	}

	const cones = trajectoryCones.map((cone): Placed => {
		const direction = unit(cone.direction);
		const axis = scale(direction, -1); // local +Y (the cone tip) points back at the apex
		const helper: Vec3 = Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1];
		const side = unit(cross(axis, helper));
		const radius = cone.length_m * Math.tan((cone.halfAngleDeg * Math.PI) / 180);
		return {
			id: cone.id,
			evidenceIds: cone.evidence_ids,
			x: scale(side, radius),
			y: scale(axis, cone.length_m),
			z: scale(cross(side, axis), radius),
			origin: add(cone.apex, scale(direction, cone.length_m / 2)),
		};
	});

	const views = cameraViews.map((view): Placed => {
		const forward = unit(view.direction);
		// up x forward keeps the basis right-handed; the pyramid is symmetric in x.
		const side = unit(cross(unit(view.up), forward));
		const trueUp = cross(forward, side);
		const halfWidth = view.far_m * Math.tan((view.horizontalFovDeg * Math.PI) / 360);
		const halfHeight = view.far_m * Math.tan((view.verticalFovDeg * Math.PI) / 360);
		return {
			id: view.id,
			evidenceIds: view.evidence_ids,
			x: scale(side, halfWidth),
			y: scale(trueUp, halfHeight),
			z: scale(forward, view.far_m),
			origin: view.position,
		};
	});

	const nearPlanes = views.flatMap((view, i): Placed[] => {
		const { near_m, far_m } = cameraViews[i];
		if (near_m === undefined) return [];
		const ratio = near_m / far_m;
		return [{
			...view,
			x: scale(view.x, ratio),
			y: scale(view.y, ratio),
			z: unit(view.z),
			origin: add(view.origin, scale(view.z, ratio)),
		}];
	});

	return {
		markers: toBuffer(markers),
		trajectoryCones: toBuffer(cones),
		cameraViews: toBuffer(views),
		cameraNearPlanes: toBuffer(nearPlanes),
		unplacedAnnotationCount,
	};
}

function toWire(buffer: InstanceBuffer): InstanceBufferWireV1 {
	const bytes = Buffer.alloc(buffer.matrices.length * 4);
	buffer.matrices.forEach((value, i) => bytes.writeFloatLE(value, i * 4));
	return {
		count: buffer.count,
		matricesF32LeBase64: bytes.toString('base64'),
		ids: buffer.ids,
		evidenceIds: buffer.evidenceIds,
	};
}

/** Response form for the compile route: labelled, with bulk floats kept out of JSON arrays. */
export function toForensicPrimitivesWireV1(primitives: ForensicPrimitivesV1): ForensicPrimitivesWireV1 {
	return {
		schema: 'atlas.forensic-primitives-wire.v1',
		frame: 'PLAN_Z_UP_METRES',
		label: 'ILLUSTRATION_NOT_MEASURED',
		evidenceIdsVerified: false,
		viewPyramidVertices: VIEW_PYRAMID_VERTICES,
		markers: toWire(primitives.markers),
		trajectoryCones: toWire(primitives.trajectoryCones),
		cameraViews: toWire(primitives.cameraViews),
		cameraNearPlanes: toWire(primitives.cameraNearPlanes),
		unplacedAnnotationCount: primitives.unplacedAnnotationCount,
	};
}
