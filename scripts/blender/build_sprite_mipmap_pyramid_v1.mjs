import { createHash } from 'node:crypto';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

function argument(name, fallback) {
	const index = process.argv.indexOf(name);
	return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

const sourceDir = path.resolve(argument('--source-dir', '.tmp/pixel-addon-snes-v2'));
const outputDir = path.resolve(argument('--output-dir', '.tmp/pixel-addon-snes-mips-v1'));
const sourceManifestPath = path.join(sourceDir, 'pixel_addon_bake_manifest.json');
const sourceManifestBytes = await readFile(sourceManifestPath);
const sourceManifestSha256 = createHash('sha256').update(sourceManifestBytes).digest('hex');
const sourceManifest = JSON.parse(sourceManifestBytes.toString('utf8'));
if (sourceManifest.schema !== 'atlas.synthetic-addon-sprite-bake.v1' || sourceManifest.canonicalAuthority !== false) {
	throw new Error('SOURCE_MANIFEST_NOT_SYNTHETIC_ADDON_SPRITES');
}
if (sourceManifest.frames.length !== 24) throw new Error('SOURCE_FRAME_COUNT_INVALID');
if (await exists(outputDir)) throw new Error(`OUTPUT_DIR_ALREADY_EXISTS:${outputDir}`);

const levels = [64, 32, 16, 8, 4, 2, 1];
const outputFrames = [];
const atlasLevels = [];
for (const frame of sourceManifest.frames) {
	const input = path.join(sourceDir, frame.file);
	const sourceHash = createHash('sha256').update(await readFile(input)).digest('hex');
	if (sourceHash !== frame.sha256) throw new Error(`SOURCE_FRAME_DIGEST_MISMATCH:${frame.file}`);
	const metadata = await sharp(input, { failOn: 'error' }).metadata();
	if (metadata.width !== 64 || metadata.height !== 64 || metadata.hasAlpha !== true) {
		throw new Error(`SOURCE_FRAME_SHAPE_INVALID:${frame.file}`);
	}
	const levelRows = [];
	for (const size of levels) {
		const relativePath = path.join('mipmaps', String(size), path.basename(frame.file)).replaceAll('\\', '/');
		const destination = path.join(outputDir, relativePath);
		await mkdir(path.dirname(destination), { recursive: true });
		await sharp(input, { failOn: 'error' })
			.resize(size, size, { fit: 'fill', kernel: sharp.kernel.nearest })
			.png({ compressionLevel: 9, adaptiveFiltering: false })
			.toFile(destination);
		const bytes = await readFile(destination);
		const resultMeta = await sharp(bytes).metadata();
		if (resultMeta.width !== size || resultMeta.height !== size || resultMeta.hasAlpha !== true) {
			throw new Error(`MIP_LEVEL_SHAPE_INVALID:${frame.file}:${size}`);
		}
		levelRows.push({ size, file: relativePath, byteLength: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') });
	}
	outputFrames.push({
		profileId: frame.profileId,
		azimuthDeg: frame.azimuthDeg,
		sourceObjectId: frame.sourceObjectId,
		sourceFile: frame.file,
		sourceSha256: frame.sha256,
		levels: levelRows,
	});
}

for (const size of levels) {
	const width = size * 8;
	const height = size * 3;
	const overlays = [];
	for (const frame of outputFrames) {
		const row = frame.profileId === 'dawn' ? 0 : frame.profileId === 'day' ? 1 : 2;
		const column = frame.azimuthDeg / 45;
		const level = frame.levels.find((item) => item.size === size);
		if (!level) throw new Error(`MIP_LEVEL_MISSING:${frame.sourceFile}:${size}`);
		overlays.push({ input: path.join(outputDir, level.file), left: column * size, top: row * size });
	}
	const relativePath = path.join('atlases', `sprite_atlas_${size}.png`).replaceAll('\\', '/');
	const destination = path.join(outputDir, relativePath);
	await mkdir(path.dirname(destination), { recursive: true });
	await sharp({ create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
		.composite(overlays)
		.png({ compressionLevel: 9, adaptiveFiltering: false })
		.toFile(destination);
	const bytes = await readFile(destination);
	const metadata = await sharp(bytes).metadata();
	if (metadata.width !== width || metadata.height !== height || metadata.hasAlpha !== true) {
		throw new Error(`ATLAS_MIP_SHAPE_INVALID:${size}`);
	}
	atlasLevels.push({ size, width, height, file: relativePath, byteLength: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') });
}

const manifest = {
	schema: 'atlas.synthetic-sprite-mipmap-pyramid.v1',
	canonicalAuthority: false,
	sourceBakeManifestSha256: sourceManifestSha256,
	sourceObjectId: sourceManifest.sourceObjectId,
	blenderVersion: sourceManifest.blenderVersion,
	addon: sourceManifest.addon,
	baseFiltering: 'NEAREST',
	levelGeneration: 'sharp-nearest-v1',
	levelSizes: levels,
	atlasLayout: { columns: 8, rows: 3, cellSizeByLevel: 'levelSizes' },
	atlasLevels,
	frames: outputFrames,
};
const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
await writeFile(path.join(outputDir, 'sprite_mipmap_manifest.json'), manifestBytes, { flag: 'wx' });
console.log(JSON.stringify({
	ok: true,
	outputDir,
	frames: outputFrames.length,
	levelsPerFrame: levels.length,
	files: outputFrames.length * levels.length,
	atlasFiles: atlasLevels.length,
	levelSizes: levels,
	manifestSha256: createHash('sha256').update(manifestBytes).digest('hex'),
}));

async function exists(target) {
	try { await access(target); return true; }
	catch { return false; }
}
