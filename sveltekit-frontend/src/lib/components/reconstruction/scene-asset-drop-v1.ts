/**
 * Drag payload and local-file admission for the scene asset drop panel.
 * Pure module: no DOM rendering, no network, no persistence.
 *
 * A drag payload carries identifiers only (never a URL or code). It is untrusted input:
 * any page or application can start a drag with this MIME type.
 */
import { z } from 'zod';

export const SCENE_CATALOG_DRAG_MIME_V1 = 'application/x-atlas-catalog-asset+json';
export const SCENE_CATALOG_DRAG_SCHEMA_V1 = 'atlas.scene-catalog-drag.v1';
const MAX_DRAG_PAYLOAD_CHARS = 1024;

/** Matches the SPZ loader's default compressed-input cap. */
export const SCENE_ASSET_MAX_BYTES_V1 = 64 * 1024 * 1024;
export const SCENE_ASSET_FORMATS_V1 = ['glb', 'obj', 'fbx', 'spz'] as const;
export type SceneAssetFormatV1 = (typeof SCENE_ASSET_FORMATS_V1)[number];
export const SCENE_ASSET_ACCEPT_V1 = SCENE_ASSET_FORMATS_V1.map((f) => `.${f}`).join(',');

export const SCENE_CATALOG_MESH_KINDS_V1 = ['blueprint', 'parametric_primitive', 'authoring_primitive'] as const;
export const SCENE_CATALOG_SURFACE_KINDS_V1 = ['shader', 'texture'] as const;
export type SceneCatalogMeshKindV1 = (typeof SCENE_CATALOG_MESH_KINDS_V1)[number];
export type SceneCatalogSurfaceKindV1 = (typeof SCENE_CATALOG_SURFACE_KINDS_V1)[number];
export type SceneCatalogDragKindV1 = SceneCatalogMeshKindV1 | SceneCatalogSurfaceKindV1;

const ID_PREFIX: Readonly<Record<SceneCatalogDragKindV1, string>> = {
	blueprint: 'blueprint:',
	parametric_primitive: 'primitive-recipe:',
	authoring_primitive: 'primitive:',
	shader: 'shader:',
	texture: 'texture:'
};

export const SceneCatalogDragPayloadV1Schema = z
	.object({
		schema: z.literal(SCENE_CATALOG_DRAG_SCHEMA_V1),
		kind: z.enum([...SCENE_CATALOG_MESH_KINDS_V1, ...SCENE_CATALOG_SURFACE_KINDS_V1]),
		// No slash or backslash, so an id can never be a URL or path.
		id: z.string().max(160).regex(/^[A-Za-z0-9_.:-]+$/),
		label: z.string().min(1).max(200)
	})
	.strict()
	.refine((v) => v.id.startsWith(ID_PREFIX[v.kind]) && v.id.length > ID_PREFIX[v.kind].length, {
		message: 'id does not match kind'
	});
export type SceneCatalogDragPayloadV1 = z.infer<typeof SceneCatalogDragPayloadV1Schema>;

export function isSceneCatalogDragKindV1(kind: string): kind is SceneCatalogDragKindV1 {
	return Object.prototype.hasOwnProperty.call(ID_PREFIX, kind);
}

export function parseSceneCatalogDragPayloadV1(raw: string): SceneCatalogDragPayloadV1 | null {
	if (!raw || raw.length > MAX_DRAG_PAYLOAD_CHARS) return null;
	try {
		const parsed = SceneCatalogDragPayloadV1Schema.safeParse(JSON.parse(raw));
		return parsed.success ? parsed.data : null;
	} catch {
		return null;
	}
}

/** For the page's own drop targets: returns null unless the drag carries a valid catalog payload. */
export function readSceneCatalogDragV1(
	transfer: Pick<DataTransfer, 'getData'> | null | undefined
): SceneCatalogDragPayloadV1 | null {
	return transfer ? parseSceneCatalogDragPayloadV1(transfer.getData(SCENE_CATALOG_DRAG_MIME_V1)) : null;
}

export type SceneAssetErrorCodeV1 =
	| 'UNSUPPORTED_EXTENSION'
	| 'EMPTY_FILE'
	| 'FILE_TOO_LARGE'
	| 'MAGIC_MISMATCH'
	| 'UNSUPPORTED_VERSION'
	| 'HASH_UNAVAILABLE';

export class SceneAssetErrorV1 extends Error {
	constructor(
		public readonly code: SceneAssetErrorCodeV1,
		message: string
	) {
		super(message);
		this.name = 'SceneAssetErrorV1';
	}
}

export function sceneAssetFormatFromNameV1(name: string): SceneAssetFormatV1 | null {
	const ext = /\.([A-Za-z0-9]+)$/.exec(name)?.[1]?.toLowerCase();
	return SCENE_ASSET_FORMATS_V1.find((f) => f === ext) ?? null;
}

const startsWithAscii = (bytes: Uint8Array, text: string): boolean =>
	bytes.length >= text.length && [...text].every((ch, i) => bytes[i] === ch.charCodeAt(0));

/**
 * Container check only. It rejects mislabeled files early; it does not prove the file parses.
 */
export function assertSceneAssetMagicV1(format: SceneAssetFormatV1, bytes: Uint8Array): void {
	const fail = (message: string, code: SceneAssetErrorCodeV1 = 'MAGIC_MISMATCH') => {
		throw new SceneAssetErrorV1(code, message);
	};
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (format === 'glb') {
		if (bytes.length < 20 || !startsWithAscii(bytes, 'glTF')) fail('Not a binary glTF file.');
		if (view.getUint32(4, true) !== 2) fail('Only glTF 2.0 binary is supported.', 'UNSUPPORTED_VERSION');
		if (view.getUint32(8, true) !== bytes.length) fail('GLB declared length does not match the file size.');
		return;
	}
	if (format === 'spz') {
		if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
			fail('Legacy gzip SPZ (versions 1-3) is not supported.', 'UNSUPPORTED_VERSION');
		}
		if (bytes.length < 32 || !startsWithAscii(bytes, 'NGSP')) fail('Not an SPZ file.');
		if (view.getUint32(4, true) !== 4) fail('Only SPZ version 4 is supported.', 'UNSUPPORTED_VERSION');
		return;
	}
	if (format === 'fbx') {
		if (startsWithAscii(bytes, 'Kaydara FBX Binary  \0')) return;
		const head = bytes.subarray(0, 4096);
		if (head.includes(0) || !new TextDecoder().decode(head).includes('FBXHeaderExtension')) {
			fail('Not a binary or ASCII FBX file.');
		}
		return;
	}
	// OBJ has no magic number: require NUL-free text with at least one vertex line.
	if (bytes.includes(0)) fail('OBJ must be a text file.');
	const vertex = /^[ \t]*v[ \t]+[-+.\d]\S*[ \t]+[-+.\d]\S*[ \t]+[-+.\d]/m;
	if (!vertex.test(new TextDecoder().decode(bytes))) fail('OBJ has no vertex lines.');
}

export async function sha256OfBytesV1(bytes: Uint8Array): Promise<string> {
	const subtle = globalThis.crypto?.subtle;
	if (!subtle) throw new SceneAssetErrorV1('HASH_UNAVAILABLE', 'SHA-256 requires a secure context.');
	const digest = new Uint8Array(await subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
	return `sha256:${Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export interface SceneLocalAssetV1 {
	source: 'local-file';
	format: SceneAssetFormatV1;
	name: string;
	byteLength: number;
	/** Digest of the local bytes. It identifies them; it is not evidence admission. */
	sha256: string;
	bytes: Uint8Array;
}

export interface SceneCatalogMeshAssetV1 {
	source: 'catalog';
	kind: SceneCatalogMeshKindV1;
	id: string;
	label: string;
}

export type SceneDroppedAssetV1 = SceneLocalAssetV1 | SceneCatalogMeshAssetV1;

export interface SceneDroppedShaderV1 {
	kind: SceneCatalogSurfaceKindV1;
	id: string;
	label: string;
	/** Null when the catalog entry has no bundled source (preset ids and textures). */
	language: 'wgsl' | 'glsl' | null;
	code: string | null;
	/** GLSL retro presets also have a vertex stage. */
	vertexCode: string | null;
	sourcePath: string | null;
}

/** Size is checked from `file.size` before the file is read into memory. */
export async function readSceneAssetFileV1(
	file: Pick<File, 'name' | 'size' | 'arrayBuffer'>,
	maxBytes: number = SCENE_ASSET_MAX_BYTES_V1
): Promise<SceneLocalAssetV1> {
	const format = sceneAssetFormatFromNameV1(file.name);
	if (!format) {
		throw new SceneAssetErrorV1('UNSUPPORTED_EXTENSION', 'Use a .glb, .obj, .fbx or .spz file.');
	}
	if (file.size === 0) throw new SceneAssetErrorV1('EMPTY_FILE', 'The file is empty.');
	const tooLarge = () =>
		new SceneAssetErrorV1('FILE_TOO_LARGE', `The file exceeds the ${Math.floor(maxBytes / 1048576)} MiB limit.`);
	if (file.size > maxBytes) throw tooLarge();
	const bytes = new Uint8Array(await file.arrayBuffer());
	if (bytes.length > maxBytes) throw tooLarge();
	assertSceneAssetMagicV1(format, bytes);
	return {
		source: 'local-file',
		format,
		name: file.name.slice(0, 200),
		byteLength: bytes.length,
		sha256: await sha256OfBytesV1(bytes),
		bytes
	};
}
