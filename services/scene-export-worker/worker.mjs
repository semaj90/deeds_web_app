/**
 * stdin: raw RGBA frames. stdout: graded raw RGBA frames.
 * --width --height [--saturation --brightness --contrast] [--layers file --layer-mask n]
 * --layers is a raw file of width*height layer IDs, applied to every frame.
 */
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { createGrader } from './grade.mjs';

try {
	const { values } = parseArgs({
		options: Object.fromEntries(
			['width', 'height', 'saturation', 'brightness', 'contrast', 'layers', 'layer-mask'].map((name) => [name, { type: 'string' }])
		)
	});
	const number = (name, fallback) => (values[name] === undefined ? fallback : Number(values[name]));
	const width = number('width');
	const height = number('height');
	const layerIds = values.layers ? await readFile(values.layers) : undefined;
	const grader = await createGrader({
		width,
		height,
		saturation: number('saturation', 1),
		brightness: number('brightness', 0),
		contrast: number('contrast', 1),
		layerMask: number('layer-mask', 0xffffffff)
	});

	const frame = Buffer.alloc(width * height * 4);
	let filled = 0;
	let frames = 0;
	for await (const chunk of process.stdin) {
		for (let offset = 0; offset < chunk.length; ) {
			const copied = chunk.copy(frame, filled, offset);
			filled += copied;
			offset += copied;
			if (filled === frame.length) {
				if (!process.stdout.write(await grader.grade(frame, layerIds))) await once(process.stdout, 'drain');
				filled = 0;
				frames++;
			}
		}
	}
	if (filled !== 0 || frames === 0) throw new Error('GRADE_TRUNCATED_INPUT');
	grader.destroy();
	process.stdout.write('', () => process.exit(0));
} catch (cause) {
	process.stderr.write(`${cause instanceof Error ? cause.message : cause}\n`, () => process.exit(1));
}
