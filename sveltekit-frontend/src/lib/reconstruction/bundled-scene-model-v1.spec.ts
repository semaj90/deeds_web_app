// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { BUNDLED_ACTOR_MODEL_V1, fetchBundledActorModelV1 } from './bundled-scene-model-v1.js';

const shipped = () => readFile(new URL(`../../../static${BUNDLED_ACTOR_MODEL_V1.url}`, import.meta.url));
const reply = (body: Uint8Array, status = 200) => (async () => new Response(new Uint8Array(body), { status })) as unknown as typeof fetch;

describe('bundled actor model', () => {
	it('accepts the shipped file', async () => {
		const file = await shipped();
		expect((await fetchBundledActorModelV1(reply(file))).byteLength).toBe(file.byteLength);
	});
	it('rejects a changed, empty or missing file before it can be mounted', async () => {
		const changed = new Uint8Array(await shipped());
		changed[changed.length - 1] ^= 1;
		await expect(fetchBundledActorModelV1(reply(changed))).rejects.toThrow('GUIDE_ASSET_SHA256_MISMATCH');
		await expect(fetchBundledActorModelV1(reply(new Uint8Array()))).rejects.toThrow('GUIDE_ASSET_SHA256_MISMATCH');
		await expect(fetchBundledActorModelV1(reply(new Uint8Array(1), 404))).rejects.toThrow('GUIDE_ASSET_UNAVAILABLE');
	});
});
