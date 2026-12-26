/**
 * MAP-04 (pure part): crop / resize / pad transforms between a source video frame (or still) and a
 * model input or output plane (YOLOX boxes, SAM 2 masks, relative depth), with round trips.
 *
 *   output = (source - crop.xy) * scale + pad
 *
 * Coordinates are continuous pixel-edge coordinates. Pure module: no decoding, no inference.
 * Nothing here gives metres; joined layers are a derived hypothesis.
 */
import { z } from 'zod';

const dimension = z.number().int().min(1).max(32768);
const EPSILON = 1e-6;

export const sourceFrameTransformV1Schema = z.object({
	sourceWidth: dimension,
	sourceHeight: dimension,
	crop: z.object({ x: z.number().finite().nonnegative(), y: z.number().finite().nonnegative(), width: z.number().finite().positive(), height: z.number().finite().positive() }).strict(),
	outputWidth: dimension,
	outputHeight: dimension,
	scaleX: z.number().finite().positive(),
	scaleY: z.number().finite().positive(),
	padLeft: z.number().finite().nonnegative(),
	padTop: z.number().finite().nonnegative(),
}).strict().superRefine((t, context) => {
	if (t.crop.x + t.crop.width > t.sourceWidth + EPSILON || t.crop.y + t.crop.height > t.sourceHeight + EPSILON) {
		context.addIssue({ code: 'custom', message: 'CROP_OUTSIDE_SOURCE' });
	}
	if (t.padLeft + t.crop.width * t.scaleX > t.outputWidth + 0.5 || t.padTop + t.crop.height * t.scaleY > t.outputHeight + 0.5) {
		context.addIssue({ code: 'custom', message: 'CONTENT_EXCEEDS_OUTPUT' });
	}
});
export type SourceFrameTransformV1 = z.infer<typeof sourceFrameTransformV1Schema>;

export type FramePointV1 = [number, number];
export type FrameBoxV1 = [number, number, number, number];

export function createSourceFrameTransformV1(input: {
	sourceWidth: number;
	sourceHeight: number;
	outputWidth: number;
	outputHeight: number;
	mode: 'STRETCH' | 'LETTERBOX';
	crop?: { x: number; y: number; width: number; height: number };
}): SourceFrameTransformV1 {
	const { sourceWidth, sourceHeight, outputWidth, outputHeight, mode } = input;
	const crop = input.crop ?? { x: 0, y: 0, width: sourceWidth, height: sourceHeight };
	let scaleX = outputWidth / crop.width;
	let scaleY = outputHeight / crop.height;
	if (mode === 'LETTERBOX') scaleX = scaleY = Math.min(scaleX, scaleY);
	return sourceFrameTransformV1Schema.parse({
		sourceWidth, sourceHeight, crop, outputWidth, outputHeight, scaleX, scaleY,
		padLeft: Math.max(0, (outputWidth - crop.width * scaleX) / 2),
		padTop: Math.max(0, (outputHeight - crop.height * scaleY) / 2),
	});
}

function clampWithin(value: number, min: number, max: number, code: string): number {
	if (!Number.isFinite(value) || value < min - EPSILON || value > max + EPSILON) throw new RangeError(code);
	return Math.min(max, Math.max(min, value));
}

export function sourceToOutputPointV1(t: SourceFrameTransformV1, [x, y]: FramePointV1): FramePointV1 {
	const sx = clampWithin(x, t.crop.x, t.crop.x + t.crop.width, 'SOURCE_POINT_OUTSIDE_CROP');
	const sy = clampWithin(y, t.crop.y, t.crop.y + t.crop.height, 'SOURCE_POINT_OUTSIDE_CROP');
	return [(sx - t.crop.x) * t.scaleX + t.padLeft, (sy - t.crop.y) * t.scaleY + t.padTop];
}

/** Padding is not source content: a point there is rejected, not clamped. */
export function outputToSourcePointV1(t: SourceFrameTransformV1, [x, y]: FramePointV1): FramePointV1 {
	const ox = clampWithin(x, t.padLeft, t.padLeft + t.crop.width * t.scaleX, 'OUTPUT_POINT_OUTSIDE_CONTENT');
	const oy = clampWithin(y, t.padTop, t.padTop + t.crop.height * t.scaleY, 'OUTPUT_POINT_OUTSIDE_CONTENT');
	return [(ox - t.padLeft) / t.scaleX + t.crop.x, (oy - t.padTop) / t.scaleY + t.crop.y];
}

/** Detector boxes may spill into padding, so they are clipped to the content. */
export function outputToSourceBoxV1(t: SourceFrameTransformV1, box: FrameBoxV1): FrameBoxV1 {
	if (box.length !== 4 || box.some((value) => !Number.isFinite(value))) throw new TypeError('FRAME_BOX_INVALID');
	const x = (value: number) => Math.min(t.crop.x + t.crop.width, Math.max(t.crop.x, (value - t.padLeft) / t.scaleX + t.crop.x));
	const y = (value: number) => Math.min(t.crop.y + t.crop.height, Math.max(t.crop.y, (value - t.padTop) / t.scaleY + t.crop.y));
	const mapped: FrameBoxV1 = [x(box[0]), y(box[1]), x(box[2]), y(box[3])];
	if (mapped[2] <= mapped[0] || mapped[3] <= mapped[1]) throw new RangeError('FRAME_BOX_OUTSIDE_CONTENT');
	return mapped;
}

export const frameLayerIdentityV1Schema = z.object({
	evidenceId: z.string().uuid(),
	sourceRevision: z.string().regex(/^sha256:[a-f0-9]{64}$/),
	framePtsUs: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
}).strict();

export const frameLayerV1Schema = z.object({
	kind: z.enum(['DETECTIONS', 'MASK', 'RELATIVE_DEPTH']),
	identity: frameLayerIdentityV1Schema,
	/** Each model has its own analysis revision; source identity and PTS must match exactly. */
	analysisRevision: z.string().trim().min(1).max(256),
	transform: sourceFrameTransformV1Schema,
}).strict();
export type FrameLayerV1 = z.infer<typeof frameLayerV1Schema>;

/** Check that layers describe the same frame of the same source revision before combining them. */
export function joinFrameLayersV1(input: readonly unknown[]) {
	const layers = z.array(frameLayerV1Schema).min(1).max(3).parse(input);
	const first = layers[0]!;
	const kinds = new Set<string>();
	for (const layer of layers) {
		if (kinds.has(layer.kind)) throw new Error(`FRAME_LAYER_DUPLICATE:${layer.kind}`);
		kinds.add(layer.kind);
		if (layer.identity.evidenceId !== first.identity.evidenceId) throw new Error('FRAME_LAYER_EVIDENCE_MISMATCH');
		if (layer.identity.sourceRevision !== first.identity.sourceRevision) throw new Error('FRAME_LAYER_SOURCE_REVISION_MISMATCH');
		if (layer.identity.framePtsUs !== first.identity.framePtsUs) throw new Error('FRAME_LAYER_PTS_MISMATCH');
		if (layer.transform.sourceWidth !== first.transform.sourceWidth || layer.transform.sourceHeight !== first.transform.sourceHeight) {
			throw new Error('FRAME_LAYER_SOURCE_DIMENSIONS_MISMATCH');
		}
	}
	return {
		identity: first.identity,
		layers,
		coordinateSpace: 'SOURCE_IMAGE_PIXELS' as const,
		depthSemantics: kinds.has('RELATIVE_DEPTH') ? ('RELATIVE_UNITLESS' as const) : null,
		metricScale: null,
		status: 'DERIVED_HYPOTHESIS' as const,
	};
}
