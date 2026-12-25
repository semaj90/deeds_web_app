import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

/** Save a small JPG copy of a rendered PNG for vision-model analysis. Multiply PNG pixel boxes by `scale` to use them on it. */
export async function writeVlmJpegV1(png, folder, pngFile) {
	const file = `vlm/${path.basename(pngFile, '.png')}.jpg`;
	const source = await sharp(png).metadata();
	const { data, info } = await sharp(png).resize({ width: 768, withoutEnlargement: true }).jpeg({ quality: 70, mozjpeg: true }).toBuffer({ resolveWithObject: true });
	await writeFile(path.join(folder, file), data, { flag: 'wx' });
	return { file, width: info.width, height: info.height, scale: info.width / source.width, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') };
}
