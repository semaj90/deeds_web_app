/**
 * Retro pass for CPU-traced frames: nearest upscale of a low-resolution render, 5 bits per channel
 * (N64 RGBA16) with the ordered 4x4 threshold, and a burned-in demonstrative label.
 * Look parameters come from `LOOKS` in retro-shader.ts; the arithmetic mirrors
 * `makeRetroScreenMaterial`. Output is demonstrative only.
 */
import { LOOKS } from '../courtroom/n64/retro-shader.js';
import { toRgbaBytes } from '../webgpu/mbvh4-raytracer-v1.js';

export type RtLookV1 = keyof typeof LOOKS;

export const rtLookSettingsV1 = (look: RtLookV1) => LOOKS[look] ?? LOOKS.n64;

/** The 4x4 threshold of `makeRetroScreenMaterial`, in 0..1. */
export function orderedDither4V1(x: number, y: number): number {
	const px = x % 4;
	const py = y % 4;
	return (8 * (px % 2) + 4 * (py % 2) + 2 * Math.floor(px / 2) + Math.floor(py / 2)) / 15;
}

/** Quantises in place. Rows are numbered from the bottom, as `vUv` is in the screen shader. */
export function quantizeRetroV1(rgba: Uint8ClampedArray, width: number, height: number, look: RtLookV1): void {
	const { dither } = rtLookSettingsV1(look);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const shift = ((orderedDither4V1(x, height - 1 - y) - 0.5) * dither) / 8;
			const o = (y * width + x) * 4;
			for (let c = 0; c < 3; c++) {
				const value = Math.min(1, Math.max(0, rgba[o + c]! / 255 + shift));
				rgba[o + c] = Math.round((Math.floor(value * 31 + 0.5) / 31) * 255);
			}
		}
	}
}

export function upscaleNearestV1(
	source: Uint8ClampedArray,
	sourceWidth: number,
	sourceHeight: number,
	width: number,
	height: number
): Uint8ClampedArray<ArrayBuffer> {
	const out = new Uint8ClampedArray(width * height * 4);
	for (let y = 0; y < height; y++) {
		const row = Math.floor((y * sourceHeight) / height) * sourceWidth;
		for (let x = 0; x < width; x++) {
			const from = (row + Math.floor((x * sourceWidth) / width)) * 4;
			out.set(source.subarray(from, from + 4), (y * width + x) * 4);
		}
	}
	return out;
}

/** 5x7 glyphs for the label only; each number is one row, five bits wide. */
const GLYPHS: Record<string, readonly number[]> = {
	A: [14, 17, 17, 31, 17, 17, 17], C: [14, 17, 16, 16, 16, 17, 14], D: [30, 17, 17, 17, 17, 17, 30],
	E: [31, 16, 16, 30, 16, 16, 31], F: [31, 16, 16, 30, 16, 16, 16], G: [14, 17, 16, 23, 17, 17, 14],
	I: [14, 4, 4, 4, 4, 4, 14], L: [16, 16, 16, 16, 16, 16, 31], M: [17, 27, 21, 21, 17, 17, 17],
	N: [17, 25, 21, 19, 17, 17, 17], O: [14, 17, 17, 17, 17, 17, 14], R: [30, 17, 17, 30, 20, 18, 17],
	S: [15, 16, 16, 14, 1, 1, 30], T: [31, 4, 4, 4, 4, 4, 4], U: [17, 17, 17, 17, 17, 17, 14],
	V: [17, 17, 17, 17, 17, 10, 4], '-': [0, 0, 0, 31, 0, 0, 0], ' ': [0, 0, 0, 0, 0, 0, 0]
};
export const RT_BURNED_LABEL_V1 = 'DEMONSTRATIVE RECONSTRUCTION - NOT ORIGINAL FOOTAGE';
/** Narrower frames cannot hold the whole label and are refused. */
export const RT_MIN_LABEL_WIDTH_V1 = RT_BURNED_LABEL_V1.length * 6 + 4;

/** Bottom-left, so it does not collide with the export route's own label at the top. */
export function burnLabelV1(rgba: Uint8ClampedArray, width: number, height: number): void {
	if (width < RT_MIN_LABEL_WIDTH_V1 || height < 11) throw new RangeError(`RT_FRAME_TOO_SMALL_FOR_LABEL:${width}x${height}`);
	const scale = Math.floor(width / RT_MIN_LABEL_WIDTH_V1);
	const top = height - 11 * scale;
	const paint = (x: number, y: number, value: number) => rgba.set([value, value, value, 255], (y * width + x) * 4);
	for (let y = top; y < height; y++) for (let x = 0; x < RT_MIN_LABEL_WIDTH_V1 * scale; x++) paint(x, y, 0);
	[...RT_BURNED_LABEL_V1].forEach((char, i) => {
		GLYPHS[char]!.forEach((bits, row) => {
			for (let column = 0; column < 5; column++) {
				if (!(bits & (16 >> column))) continue;
				for (let dy = 0; dy < scale; dy++) {
					for (let dx = 0; dx < scale; dx++) {
						paint((2 + i * 6 + column) * scale + dx, top + (2 + row) * scale + dy, 255);
					}
				}
			}
		});
	});
}

/** Traced linear RGBA (four per pixel) to a labelled, opaque output frame. */
export function retroPostV1(
	pixels: Float32Array,
	sourceWidth: number,
	sourceHeight: number,
	width: number,
	height: number,
	look: RtLookV1
): Uint8ClampedArray<ArrayBuffer> {
	const rgb = new Float32Array(sourceWidth * sourceHeight * 3);
	for (let i = 0; i < sourceWidth * sourceHeight; i++) rgb.set(pixels.subarray(i * 4, i * 4 + 3), i * 3);
	const low = toRgbaBytes(rgb);
	quantizeRetroV1(low, sourceWidth, sourceHeight, look);
	const out = upscaleNearestV1(low, sourceWidth, sourceHeight, width, height);
	burnLabelV1(out, width, height);
	return out;
}
