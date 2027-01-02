/**
 * Square-UV cubic Bézier mouth-curve deformation contract & CPU reference kernel (v1).
 *
 * Strictly labeled `DEMONSTRATIVE_ONLY` (`canonicalAuthority: false`): never alters
 * recorded legal evidence geometry, `framePtsUs`, source revisions, or marker anchors.
 *
 * Math:
 *   B(t)   = (1-t)^3 P0 + 3(1-t)^2 t P1 + 3(1-t) t^2 P2 + t^3 P3
 *   S(u,v) = (1-v) B_upper(u) + v B_lower(u),  (u, v) in [0, 1]^2
 */
import { z } from 'zod';
import {
	facialExpressionWeightsSchemaV1,
	type FacialExpressionWeightsV1
} from './facial-morph-driver-v1.js';

export const MOUTH_CURVE_CONTRACT_REVISION_V1 = 'atlas.mouth-curve-contract.v1' as const;

export const vec3TupleSchemaV1 = z.tuple([
	z.number().finite().min(-10).max(10),
	z.number().finite().min(-10).max(10),
	z.number().finite().min(-10).max(10)
]);

export const cubicBezierControls3SchemaV1 = z.tuple([
	vec3TupleSchemaV1,
	vec3TupleSchemaV1,
	vec3TupleSchemaV1,
	vec3TupleSchemaV1
]);

export type Vec3TupleV1 = z.infer<typeof vec3TupleSchemaV1>;
export type CubicBezierControls3V1 = z.infer<typeof cubicBezierControls3SchemaV1>;

export const VISEME_IDS_V1 = ['REST', 'AA', 'EE', 'OO', 'OH', 'MBP', 'FV', 'SMILE'] as const;
export type VisemeIdV1 = (typeof VISEME_IDS_V1)[number];

export const mouthCurvePatchSchemaV1 = z
	.object({
		schema: z.literal(MOUTH_CURVE_CONTRACT_REVISION_V1),
		viseme: z.enum(VISEME_IDS_V1),
		upper: cubicBezierControls3SchemaV1,
		lower: cubicBezierControls3SchemaV1,
		opening: z.number().finite().min(0).max(1),
		smile: z.number().finite().min(-1).max(1),
		width: z.number().finite().min(0.25).max(1.5),
		provenance: z.literal('DEMONSTRATIVE_ONLY'),
		canonicalAuthority: z.literal(false)
	})
	.strict();

export type MouthCurvePatchV1 = z.infer<typeof mouthCurvePatchSchemaV1>;

export function evaluateCubicBezier3V1(
	t: number,
	controls: CubicBezierControls3V1
): Vec3TupleV1 {
	if (!Number.isFinite(t) || t < 0 || t > 1) {
		throw new RangeError(`BEZIER_T_OUT_OF_RANGE:${t}`);
	}
	const u = t;
	const v = 1 - u;
	const b0 = v * v * v;
	const b1 = 3 * v * v * u;
	const b2 = 3 * v * u * u;
	const b3 = u * u * u;
	const [p0, p1, p2, p3] = controls;
	return [
		b0 * p0[0] + b1 * p1[0] + b2 * p2[0] + b3 * p3[0],
		b0 * p0[1] + b1 * p1[1] + b2 * p2[1] + b3 * p3[1],
		b0 * p0[2] + b1 * p1[2] + b2 * p2[2] + b3 * p3[2]
	];
}

export function evaluateMouthSurfaceV1(
	u: number,
	v: number,
	upper: CubicBezierControls3V1,
	lower: CubicBezierControls3V1
): Vec3TupleV1 {
	if (!Number.isFinite(v) || v < 0 || v > 1) {
		throw new RangeError(`MOUTH_SURFACE_V_OUT_OF_RANGE:${v}`);
	}
	const a = evaluateCubicBezier3V1(u, upper);
	const b = evaluateCubicBezier3V1(u, lower);
	const w0 = 1 - v;
	return [
		w0 * a[0] + v * b[0],
		w0 * a[1] + v * b[1],
		w0 * a[2] + v * b[2]
	];
}

/** Batch CPU reference matching the C++ LibTorch `mouth_surface(uv [N,2], upper [4,3], lower [4,3]) -> [N,3]` layout. */
export function evaluateMouthSurfaceBatchV1(
	uvs: Float32Array,
	upper: CubicBezierControls3V1,
	lower: CubicBezierControls3V1
): Float32Array {
	if (uvs.length % 2 !== 0) {
		throw new RangeError(`MOUTH_UV_LENGTH_INVALID:${uvs.length}`);
	}
	const n = uvs.length / 2;
	const out = new Float32Array(n * 3);
	for (let i = 0; i < n; i++) {
		const p = evaluateMouthSurfaceV1(uvs[i * 2]!, uvs[i * 2 + 1]!, upper, lower);
		out[i * 3] = p[0];
		out[i * 3 + 1] = p[1];
		out[i * 3 + 2] = p[2];
	}
	return out;
}

/** Construct normalized square-UV mouth control curves from parametric opening/smile/width controls. */
export function buildMouthCurvePatchV1(input: {
	viseme?: VisemeIdV1;
	opening: number;
	smile: number;
	width: number;
}): MouthCurvePatchV1 {
	const viseme = input.viseme ?? 'REST';
	const hw = 0.04 * input.width; // half-width in meters (~8cm full mouth at width=1)
	const openH = 0.022 * input.opening;
	const cornerLift = 0.014 * input.smile;

	const upper: CubicBezierControls3V1 = [
		[-hw, cornerLift, 0],
		[-hw * 0.45, openH, 0.008],
		[hw * 0.45, openH, 0.008],
		[hw, cornerLift, 0]
	];
	const lower: CubicBezierControls3V1 = [
		[-hw, cornerLift, 0],
		[-hw * 0.45, -openH * 1.15, 0.006],
		[hw * 0.45, -openH * 1.15, 0.006],
		[hw, cornerLift, 0]
	];
	return mouthCurvePatchSchemaV1.parse({
		schema: MOUTH_CURVE_CONTRACT_REVISION_V1,
		viseme,
		upper,
		lower,
		opening: input.opening,
		smile: input.smile,
		width: input.width,
		provenance: 'DEMONSTRATIVE_ONLY',
		canonicalAuthority: false
	});
}

export const VISEME_PRESETS_V1: Readonly<
	Record<VisemeIdV1, { opening: number; smile: number; width: number; expression: FacialExpressionWeightsV1 }>
> = {
	REST: { opening: 0.04, smile: 0, width: 1.0, expression: { blinkLeft: 0, blinkRight: 0, mouthOpen: 0, smile: 0, browRaise: 0 } },
	AA: { opening: 0.85, smile: 0.05, width: 0.95, expression: { blinkLeft: 0, blinkRight: 0, mouthOpen: 0.85, smile: 0.05, browRaise: 0.1 } },
	EE: { opening: 0.35, smile: 0.65, width: 1.2, expression: { blinkLeft: 0, blinkRight: 0, mouthOpen: 0.35, smile: 0.65, browRaise: 0.05 } },
	OO: { opening: 0.55, smile: -0.1, width: 0.55, expression: { blinkLeft: 0, blinkRight: 0, mouthOpen: 0.55, smile: 0, browRaise: 0.1 } },
	OH: { opening: 0.68, smile: -0.05, width: 0.72, expression: { blinkLeft: 0, blinkRight: 0, mouthOpen: 0.68, smile: 0, browRaise: 0.15 } },
	MBP: { opening: 0.0, smile: 0, width: 0.92, expression: { blinkLeft: 0, blinkRight: 0, mouthOpen: 0, smile: 0, browRaise: 0 } },
	FV: { opening: 0.18, smile: 0.1, width: 1.02, expression: { blinkLeft: 0, blinkRight: 0, mouthOpen: 0.18, smile: 0.1, browRaise: 0 } },
	SMILE: { opening: 0.22, smile: 0.95, width: 1.28, expression: { blinkLeft: 0.15, blinkRight: 0.15, mouthOpen: 0.22, smile: 0.95, browRaise: 0.2 } }
};

export const visemeKeyframeSchemaV1 = z
	.object({
		framePtsUs: z.number().int().nonnegative().max(20_000_000),
		viseme: z.enum(VISEME_IDS_V1)
	})
	.strict();

export type VisemeKeyframeV1 = z.infer<typeof visemeKeyframeSchemaV1>;

/** Sample interpolated mouth-curve patch at an exact microsecond `framePtsUs`. */
export function sampleVisemeTimelineAtUsV1(
	keyframes: readonly VisemeKeyframeV1[],
	framePtsUs: number
): MouthCurvePatchV1 {
	if (!Number.isFinite(framePtsUs) || framePtsUs < 0) {
		throw new RangeError(`VISEME_INVALID_PTS_US:${framePtsUs}`);
	}
	if (keyframes.length === 0) {
		const rest = VISEME_PRESETS_V1.REST;
		return buildMouthCurvePatchV1({ viseme: 'REST', opening: rest.opening, smile: rest.smile, width: rest.width });
	}
	const sorted = [...keyframes].sort((a, b) => a.framePtsUs - b.framePtsUs);
	if (framePtsUs <= sorted[0]!.framePtsUs) {
		const p = VISEME_PRESETS_V1[sorted[0]!.viseme];
		return buildMouthCurvePatchV1({ viseme: sorted[0]!.viseme, opening: p.opening, smile: p.smile, width: p.width });
	}
	const last = sorted[sorted.length - 1]!;
	if (framePtsUs >= last.framePtsUs) {
		const p = VISEME_PRESETS_V1[last.viseme];
		return buildMouthCurvePatchV1({ viseme: last.viseme, opening: p.opening, smile: p.smile, width: p.width });
	}
	for (let i = 0; i < sorted.length - 1; i++) {
		const a = sorted[i]!;
		const b = sorted[i + 1]!;
		if (framePtsUs >= a.framePtsUs && framePtsUs <= b.framePtsUs) {
			const span = Math.max(1, b.framePtsUs - a.framePtsUs);
			const t = (framePtsUs - a.framePtsUs) / span;
			const pa = VISEME_PRESETS_V1[a.viseme];
			const pb = VISEME_PRESETS_V1[b.viseme];
			const lerp = (x: number, y: number) => x + (y - x) * t;
			return buildMouthCurvePatchV1({
				viseme: t < 0.5 ? a.viseme : b.viseme,
				opening: lerp(pa.opening, pb.opening),
				smile: lerp(pa.smile, pb.smile),
				width: lerp(pa.width, pb.width)
			});
		}
	}
	const rest = VISEME_PRESETS_V1.REST;
	return buildMouthCurvePatchV1({ viseme: 'REST', opening: rest.opening, smile: rest.smile, width: rest.width });
}

/**
 * Compact LOW_NIBBLE_FIRST `uint4` packer for normalized [0, 1] morph/viseme weights.
 * Matches `nes-lut-4bpp-binary-abi.okf.json` and `indexed_palette_4bpp.h` (`even | (odd << 4)`).
 */
export function packMorphWeightsUint4V1(weights: readonly number[]): Uint8Array {
	const out = new Uint8Array(Math.ceil(weights.length / 2));
	for (let i = 0; i < weights.length; i++) {
		const w = weights[i]!;
		if (!Number.isFinite(w) || w < 0 || w > 1) {
			throw new RangeError(`MORPH_WEIGHT_OUT_OF_UNIT_INTERVAL:${w}`);
		}
		const q = Math.round(w * 15) & 0x0f;
		out[i >>> 1] |= (i & 1) === 0 ? q : q << 4;
	}
	return out;
}

export function unpackMorphWeightsUint4V1(packed: Uint8Array, count: number): number[] {
	const expected = Math.ceil(count / 2);
	if (packed.byteLength !== expected) {
		throw new RangeError(`MORPH_PACKED_LENGTH_MISMATCH:${packed.byteLength}!=${expected}`);
	}
	if ((count & 1) === 1 && (packed[packed.byteLength - 1]! & 0xf0) !== 0) {
		throw new RangeError('MORPH_PACKED_NONZERO_TAIL_NIBBLE');
	}
	const out: number[] = new Array(count);
	for (let i = 0; i < count; i++) {
		const b = packed[i >>> 1]!;
		const q = (i & 1) === 0 ? b & 0x0f : (b >>> 4) & 0x0f;
		out[i] = q / 15;
	}
	return out;
}

export function packExpressionWeightsUint4V1(raw: Partial<FacialExpressionWeightsV1>): Uint8Array {
	const w = facialExpressionWeightsSchemaV1.parse(raw);
	return packMorphWeightsUint4V1([w.blinkLeft, w.blinkRight, w.mouthOpen, w.smile, w.browRaise]);
}
