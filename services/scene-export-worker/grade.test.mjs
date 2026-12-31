/** GPU output against a CPU reference. Needs a real GPU adapter. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { createGrader } from './grade.mjs';

const f = Math.fround;

function cpuGrade(rgba, layerIds, { saturation, brightness, contrast, layerMask }) {
	const out = Buffer.alloc(rgba.length);
	for (let p = 0; p < rgba.length / 4; p++) {
		if (layerIds && (layerIds[p] >= 32 || ((layerMask >>> layerIds[p]) & 1) === 0)) {
			out.set([0, 0, 0, 255], p * 4);
			continue;
		}
		const rgb = [0, 1, 2].map((c) => f(rgba[p * 4 + c] / 255));
		const luma = f(rgb[0] * f(0.2126) + rgb[1] * f(0.7152) + rgb[2] * f(0.0722));
		for (let c = 0; c < 3; c++) {
			const saturated = f(luma + f(f(rgb[c] - luma) * f(saturation)));
			const value = f(f(f(saturated - 0.5) * f(contrast)) + 0.5 + f(brightness));
			out[p * 4 + c] = Math.floor(Math.min(1, Math.max(0, value)) * 255 + 0.5);
		}
		out[p * 4 + 3] = rgba[p * 4 + 3];
	}
	return out;
}

const maxDiff = (a, b) => a.reduce((worst, v, i) => Math.max(worst, Math.abs(v - b[i])), 0);

// Width is not a multiple of 8 or 64, to catch dispatch and row-padding mistakes.
const width = 67;
const height = 35;
const rgba = randomBytes(width * height * 4);
const layerIds = Buffer.from(Array.from({ length: width * height }, (_, i) => i % 40));

for (const [name, grade, layers] of [
	['neutral', { saturation: 1, brightness: 0, contrast: 1 }],
	['graded', { saturation: 0.4, brightness: 0.08, contrast: 1.35 }],
	['greyscale, high contrast', { saturation: 0, brightness: -0.1, contrast: 2 }],
	['layer mask', { saturation: 1.6, brightness: 0, contrast: 0.8, layerMask: 0b1010101 }, layerIds]
]) {
	test(name, async (t) => {
		const options = { layerMask: 0xffffffff, ...grade };
		const grader = await createGrader({ width, height, ...options });
		try {
			const actual = await grader.grade(rgba, layers);
			const diff = maxDiff(actual, cpuGrade(rgba, layers, options));
			t.diagnostic(`max channel difference ${diff} (${grader.adapter.vendor} ${grader.adapter.device || grader.adapter.description})`);
			assert.ok(diff <= 1);
			if (name === 'neutral') assert.equal(maxDiff(actual, rgba), 0);
		} finally {
			grader.destroy();
		}
	});
}

test('contrast pivots at 0.5', async () => {
	const grader = await createGrader({ width: 1, height: 1, contrast: 1.5 });
	try {
		assert.deepEqual([...(await grader.grade(Buffer.from([64, 191, 128, 255])))], [32, 223, 128, 255]);
	} finally {
		grader.destroy();
	}
});
