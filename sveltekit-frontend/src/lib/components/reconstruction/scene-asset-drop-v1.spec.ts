// @vitest-environment node
import { createHash } from 'node:crypto';
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
	SCENE_CATALOG_DRAG_MIME_V1,
	SCENE_CATALOG_DRAG_SCHEMA_V1,
	assertSceneAssetMagicV1,
	parseSceneCatalogDragPayloadV1,
	readSceneAssetFileV1,
	readSceneCatalogDragV1,
	sceneAssetFormatFromNameV1
} from './scene-asset-drop-v1.js';
import { disposeSceneObjectV1, loadSceneAssetObjectV1 } from './scene-asset-loader-three-v1.js';

const text = (value: string) => new TextEncoder().encode(value);

function glb(json: object, version = 2): Uint8Array {
	let body = JSON.stringify(json);
	body += ' '.repeat((4 - (body.length % 4)) % 4);
	const bytes = new Uint8Array(20 + body.length);
	const view = new DataView(bytes.buffer);
	bytes.set(text('glTF'));
	view.setUint32(4, version, true);
	view.setUint32(8, bytes.length, true);
	view.setUint32(12, body.length, true);
	view.setUint32(16, 0x4e4f534a, true);
	bytes.set(text(body), 20);
	return bytes;
}

function spz(version = 4): Uint8Array {
	const bytes = new Uint8Array(32);
	bytes.set(text('NGSP'));
	new DataView(bytes.buffer).setUint32(4, version, true);
	return bytes;
}

const OBJ = 'o tri\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n';
const file = (name: string, bytes: Uint8Array) => new File([bytes as Uint8Array<ArrayBuffer>], name);
const payload = (over: Record<string, unknown> = {}) =>
	JSON.stringify({ schema: SCENE_CATALOG_DRAG_SCHEMA_V1, kind: 'shader', id: 'shader:comic-ink', label: 'Comic ink', ...over });

describe('catalog drag payload', () => {
	it('accepts each kind with its matching id prefix', () => {
		for (const [kind, id] of [
			['shader', 'shader:cosine_similarity'],
			['texture', 'texture:brick'],
			['blueprint', 'blueprint:sedan_140t'],
			['parametric_primitive', 'primitive-recipe:box'],
			['authoring_primitive', 'primitive:box']
		]) {
			expect(parseSceneCatalogDragPayloadV1(payload({ kind, id }))).toMatchObject({ kind, id });
		}
	});

	it('rejects URLs, extra keys, mismatched kinds, bad JSON and oversize input', () => {
		for (const raw of [
			payload({ id: 'shader:https://evil.example/x' }),
			payload({ url: 'https://evil.example/x.glb' }),
			payload({ kind: 'blueprint' }),
			payload({ kind: 'ontology' }),
			payload({ id: 'shader:' }),
			payload({ schema: 'other' }),
			payload({ label: 'x'.repeat(2000) }),
			'{nope',
			'null',
			''
		]) {
			expect(parseSceneCatalogDragPayloadV1(raw)).toBeNull();
		}
	});

	it('reads only its own MIME type', () => {
		const transfer = { getData: (type: string) => (type === SCENE_CATALOG_DRAG_MIME_V1 ? payload() : '') };
		expect(readSceneCatalogDragV1(transfer)?.id).toBe('shader:comic-ink');
		expect(readSceneCatalogDragV1({ getData: () => '' })).toBeNull();
		expect(readSceneCatalogDragV1(null)).toBeNull();
	});
});

describe('local file admission', () => {
	it('maps extensions case-insensitively and rejects others', () => {
		expect(sceneAssetFormatFromNameV1('A.GLB')).toBe('glb');
		expect(sceneAssetFormatFromNameV1('a.glb.exe')).toBeNull();
		expect(sceneAssetFormatFromNameV1('glb')).toBeNull();
	});

	it('accepts matching containers', () => {
		expect(() => assertSceneAssetMagicV1('glb', glb({ asset: { version: '2.0' } }))).not.toThrow();
		expect(() => assertSceneAssetMagicV1('spz', spz())).not.toThrow();
		expect(() => assertSceneAssetMagicV1('obj', text(OBJ))).not.toThrow();
		expect(() => assertSceneAssetMagicV1('fbx', text('Kaydara FBX Binary  \0\x1a\0'))).not.toThrow();
		expect(() => assertSceneAssetMagicV1('fbx', text('; FBX 7.4.0\nFBXHeaderExtension:  {\n}'))).not.toThrow();
	});

	it('rejects mislabeled, truncated and old-version files', () => {
		const truncated = glb({ asset: { version: '2.0' } }).subarray(0, 24);
		expect(() => assertSceneAssetMagicV1('glb', truncated)).toThrow(/declared length/);
		expect(() => assertSceneAssetMagicV1('glb', glb({}, 1))).toThrow(/2\.0/);
		expect(() => assertSceneAssetMagicV1('glb', text(OBJ))).toThrow();
		expect(() => assertSceneAssetMagicV1('spz', new Uint8Array([0x1f, 0x8b, 8, 0]))).toThrow(/Legacy gzip/);
		expect(() => assertSceneAssetMagicV1('spz', spz(3))).toThrow(/version 4/);
		expect(() => assertSceneAssetMagicV1('obj', text('hello'))).toThrow(/vertex/);
		expect(() => assertSceneAssetMagicV1('obj', spz())).toThrow(/text/);
		expect(() => assertSceneAssetMagicV1('fbx', text(OBJ))).toThrow(/FBX/);
	});

	it('returns the local bytes with their SHA-256', async () => {
		const asset = await readSceneAssetFileV1(file('tri.obj', text(OBJ)));
		expect(asset).toMatchObject({ source: 'local-file', format: 'obj', name: 'tri.obj', byteLength: OBJ.length });
		expect(asset.sha256).toBe(`sha256:${createHash('sha256').update(OBJ).digest('hex')}`);
		expect(new TextDecoder().decode(asset.bytes)).toBe(OBJ);
	});

	it('enforces the cap before reading', async () => {
		const arrayBuffer = vi.fn();
		await expect(readSceneAssetFileV1({ name: 'big.glb', size: 101, arrayBuffer }, 100)).rejects.toMatchObject({
			code: 'FILE_TOO_LARGE'
		});
		await expect(readSceneAssetFileV1({ name: 'a.glb', size: 0, arrayBuffer })).rejects.toMatchObject({ code: 'EMPTY_FILE' });
		await expect(readSceneAssetFileV1({ name: 'a.zip', size: 1, arrayBuffer })).rejects.toMatchObject({
			code: 'UNSUPPORTED_EXTENSION'
		});
		expect(arrayBuffer).not.toHaveBeenCalled();
	});
});

describe('three loader', () => {
	it('loads OBJ without touching the source bytes and disposes it', async () => {
		const bytes = text(OBJ);
		const loaded = await loadSceneAssetObjectV1({ format: 'obj', bytes });
		const mesh = loaded.object.children[0] as THREE.Mesh;
		expect(mesh.geometry.getAttribute('position').count).toBe(3);
		const geometryDisposed = vi.spyOn(mesh.geometry, 'dispose');
		const parent = new THREE.Group().add(loaded.object);
		loaded.dispose();
		expect(geometryDisposed).toHaveBeenCalledTimes(1);
		expect(parent.children).toHaveLength(0);
		expect(bytes).toHaveLength(OBJ.length);
	});

	it('loads a minimal GLB', async () => {
		const bytes = glb({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'n' }] });
		const loaded = await loadSceneAssetObjectV1({ format: 'glb', bytes });
		expect(loaded.object.getObjectByName('n')).toBeDefined();
		expect(loaded.blockedUrls).toEqual([]);
	});

	it('refuses an external buffer URL inside a GLB', async () => {
		const fetchSpy = vi.spyOn(globalThis, 'fetch');
		const bytes = glb({
			asset: { version: '2.0' },
			scene: 0,
			scenes: [{ nodes: [0] }],
			nodes: [{ mesh: 0 }],
			meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
			accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
			bufferViews: [{ buffer: 0, byteLength: 36 }],
			buffers: [{ uri: 'https://evil.example/steal.bin', byteLength: 36 }]
		});
		await expect(loadSceneAssetObjectV1({ format: 'glb', bytes })).rejects.toBeDefined();
		const requested = fetchSpy.mock.calls.map(([input]) => String((input as Request).url ?? input));
		expect(requested).toContain('data:,'); // the refused URL was substituted
		expect(requested.join(' ')).not.toContain('evil.example');
		fetchSpy.mockRestore();
	});

	it('does not decode SPZ', async () => {
		await expect(loadSceneAssetObjectV1({ format: 'spz', bytes: spz() })).rejects.toThrow(/lib\/splat/);
	});

	it('disposes shared textures once', () => {
		const texture = new THREE.Texture();
		const spy = vi.spyOn(texture, 'dispose');
		const material = new THREE.MeshBasicMaterial({ map: texture });
		const root = new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry(), material), new THREE.Mesh(new THREE.BoxGeometry(), material));
		disposeSceneObjectV1(root);
		expect(spy).toHaveBeenCalledTimes(1);
	});
});
