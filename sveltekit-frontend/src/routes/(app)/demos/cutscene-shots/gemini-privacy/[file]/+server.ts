import { dev } from '$app/environment';
import { error } from '@sveltejs/kit';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params }) => {
	const file = params.file;
	const preview = file === 'gemini-privacy-avatar-preview.mp4';
	const frame = /^(plate|depth)-(\d{3})\.(jpg|png)$/.exec(file);
	const isFrame = frame && Number(frame[2]) < 192
		&& (frame[1] === 'plate' ? frame[3] === 'jpg' : frame[3] === 'png');
	if (!dev || (file !== 'manifest.json' && !isFrame && !preview)) error(404, 'Preview asset unavailable');
	const root = '.tmp/toon-keyframes/08ae3f97/privacy-avatar-v2';
	const directory = preview ? root : root + '/viewer';
	// The public download name is stable; the file on disk carries the export version.
	const name = preview ? 'gemini-privacy-avatar-v2.mp4' : file;
	const data = await readFile(resolve(directory, name)).catch(() =>
		readFile(resolve('..', directory, name)).catch(() => null)
	);
	if (!data) error(404, 'Local Gemini preview assets unavailable');
	if (preview && createHash('sha256').update(data).digest('hex') !== '8c71ada705addf55384b1a7fdebc499b2f11cc8685430664b416c570e85655cb') {
		error(409, 'The flattened Gemini preview differs from its verified export');
	}
	const contentType = preview ? 'video/mp4' : file.endsWith('.json') ? 'application/json' : file.endsWith('.jpg') ? 'image/jpeg' : 'image/png';
	return new Response(new Uint8Array(data), {
		headers: {
			'content-type': contentType,
			'cache-control': 'private, no-store',
			...(preview ? { 'content-disposition': 'attachment; filename="gemini-privacy-avatar-preview.mp4"' } : {})
		}
	});
};
