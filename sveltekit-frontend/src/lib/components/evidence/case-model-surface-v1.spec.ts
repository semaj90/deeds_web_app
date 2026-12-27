// @vitest-environment node
// A click on the stored model must produce an anchor the server reads back as CURRENT.
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { glbTriangleCountsV1 } from '../../character-animation/glb-mesh-ids-v1.js';
import { evaluateMarkerAnchorV1, parseBoundMarkerAnchorV1, type StoredMarkerAnchorV1 } from '../../server/scene/marker-anchor-binding-v1.js';
import { caseSurfaceHitV1, loadCaseModelV1 } from './case-model-surface-v1.js';

const ASSET_ID = '33333333-3333-4333-8333-333333333333';
const SOURCE_REVISION = `sha256:${'a'.repeat(64)}`;

/**
 * Two triangles in the z = 0 plane facing +z, on a node moved 10 along x.
 * With `externalNormals`, the normals live in a buffer at another address.
 */
function buildGlb(externalNormals?: string): Uint8Array<ArrayBuffer> {
	const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0, 0, 3, 0, 0, 2, 1, 0]);
	const uvs = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]);
	const indices = new Uint16Array([0, 1, 2, 3, 4, 5]);
	const binLength = positions.byteLength + uvs.byteLength + indices.byteLength;

	const gltf = {
		asset: { version: '2.0' },
		scene: 0,
		scenes: [{ nodes: [0] }],
		nodes: [{ mesh: 0, translation: [10, 0, 0] }],
		meshes: [{ primitives: [{
			attributes: { POSITION: 0, TEXCOORD_0: 1, ...(externalNormals ? { NORMAL: 3 } : {}) },
			indices: 2
		}] }],
		accessors: [
			{ bufferView: 0, componentType: 5126, count: 6, type: 'VEC3', min: [0, 0, 0], max: [3, 1, 0] },
			{ bufferView: 1, componentType: 5126, count: 6, type: 'VEC2' },
			{ bufferView: 2, componentType: 5123, count: 6, type: 'SCALAR' },
			...(externalNormals ? [{ bufferView: 3, componentType: 5126, count: 6, type: 'VEC3' }] : [])
		],
		bufferViews: [
			{ buffer: 0, byteOffset: 0, byteLength: positions.byteLength },
			{ buffer: 0, byteOffset: positions.byteLength, byteLength: uvs.byteLength },
			{ buffer: 0, byteOffset: positions.byteLength + uvs.byteLength, byteLength: indices.byteLength },
			...(externalNormals ? [{ buffer: 1, byteOffset: 0, byteLength: positions.byteLength }] : [])
		],
		buffers: [
			{ byteLength: binLength },
			...(externalNormals ? [{ uri: externalNormals, byteLength: positions.byteLength }] : [])
		]
	};

	let json = JSON.stringify(gltf);
	json += ' '.repeat((4 - (json.length % 4)) % 4);
	const jsonBytes = new TextEncoder().encode(json);
	const total = 12 + 8 + jsonBytes.length + 8 + binLength;
	const glb = new Uint8Array(total);
	const view = new DataView(glb.buffer);
	view.setUint32(0, 0x46546c67, true);
	view.setUint32(4, 2, true);
	view.setUint32(8, total, true);
	view.setUint32(12, jsonBytes.length, true);
	view.setUint32(16, 0x4e4f534a, true);
	glb.set(jsonBytes, 20);
	let at = 20 + jsonBytes.length;
	view.setUint32(at, binLength, true);
	view.setUint32(at + 4, 0x004e4942, true);
	at += 8;
	for (const chunk of [positions, uvs, indices]) {
		glb.set(new Uint8Array(chunk.buffer), at);
		at += chunk.byteLength;
	}
	return glb;
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const refFor = (bytes: Uint8Array) => ({ url: '/model', assetId: ASSET_ID, assetSha256: sha256(bytes) });
const serve = (bytes: Uint8Array<ArrayBuffer>, status = 200) =>
	(async () => new Response(bytes.slice(), { status })) as unknown as typeof fetch;
const rayDownAt = (x: number, y: number) =>
	new THREE.Raycaster(new THREE.Vector3(x, y, 5), new THREE.Vector3(0, 0, -1));

afterEach(() => vi.restoreAllMocks());

describe('case model surface', () => {
	const glb = buildGlb();

	it('loads the stored bytes and counts triangles, UVs and memory', async () => {
		const model = await loadCaseModelV1(refFor(glb), serve(glb));
		expect(model.stats).toEqual({
			meshes: 1,
			triangles: 2,
			meshesWithUv: 1,
			fileBytes: glb.byteLength,
			// 6 positions x 12, 6 UVs x 8, 6 indices x 2
			geometryBytes: 132
		});
	});

	it('refuses bytes that are not the recorded file, and a failed download', async () => {
		const other = { ...refFor(glb), assetSha256: '0'.repeat(64) };
		await expect(loadCaseModelV1(other, serve(glb))).rejects.toThrow('CASE_MODEL_HASH_MISMATCH');
		await expect(loadCaseModelV1(refFor(glb), serve(glb, 503))).rejects.toThrow('CASE_MODEL_HTTP_503');
	});

	it('turns a click into an anchor the server accepts and reads back as current', async () => {
		const model = await loadCaseModelV1(refFor(glb), serve(glb));
		// Weights 0.2, 0.3, 0.5 on the second triangle, shifted by the node's 10.
		const hit = caseSurfaceHitV1(rayDownAt(12.3, 0.5), model);
		const anchor = hit!.anchor!;

		expect(hit!.point.toArray().map((v) => Number(v.toFixed(5)))).toEqual([12.3, 0.5, 0]);
		expect(anchor).toMatchObject({ meshId: 'node:0:0', triangleIndex: 1, assetId: ASSET_ID });
		[0.2, 0.3, 0.5].forEach((weight, i) => expect(anchor.barycentric[i]).toBeCloseTo(weight, 5));

		const bound = parseBoundMarkerAnchorV1({
			anchor: {
				kind: 'MESH_SURFACE',
				meshId: anchor.meshId,
				triangleIndex: anchor.triangleIndex,
				barycentric: anchor.barycentric
			},
			sourceRevision: SOURCE_REVISION,
			meshAsset: { assetId: anchor.assetId, assetSha256: anchor.assetSha256 }
		}, 'IMAGE');
		const triangleCount = glbTriangleCountsV1(glb).get(anchor.meshId)!;
		expect(evaluateMarkerAnchorV1(bound as StoredMarkerAnchorV1, {
			mediaKind: 'IMAGE',
			currentSourceRevision: SOURCE_REVISION,
			currentMesh: { assetId: ASSET_ID, assetSha256: sha256(glb), meshId: anchor.meshId, triangleCount }
		})).toEqual({ state: 'CURRENT', reasons: [] });
	});

	it('returns nothing when the ray misses the model', async () => {
		const model = await loadCaseModelV1(refFor(glb), serve(glb));
		expect(caseSurfaceHitV1(rayDownAt(0.2, 0.2), model)).toBeNull();
	});

	it('never requests an address named inside the model file', async () => {
		const external = buildGlb('https://elsewhere.invalid/normals.bin');
		const requested: string[] = [];
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
			requested.push(input instanceof Request ? input.url : String(input));
			return new Response(new ArrayBuffer(0));
		});
		// The blocked buffer comes back empty, so the load may fail; only the requests matter.
		await loadCaseModelV1(refFor(external), serve(external)).catch(() => undefined);
		expect(requested.length).toBeGreaterThan(0);
		expect(requested.filter((url) => !/^(data|blob):/.test(url))).toEqual([]);
	});
});
