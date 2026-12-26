import { sha256Hex } from '../splat/spz-loader.js';

/** The stock detective figure shipped with the app: illustrative scenery, not case evidence. */
export const BUNDLED_ACTOR_MODEL_V1 = Object.freeze({
	url: '/models/detective-actor-v1.glb',
	resourcePath: '/models/',
	sha256: '2a23e0c7912592a2560e53a19864df8edb728d24e5bd2e7dc4f529011c288318',
	maxBytes: 64 * 1024 * 1024
});

/** Fetch the bundled figure and refuse to return bytes that differ from the pinned file. */
export async function fetchBundledActorModelV1(fetcher: typeof fetch = fetch): Promise<ArrayBuffer> {
	const response = await fetcher(BUNDLED_ACTOR_MODEL_V1.url, { credentials: 'same-origin' });
	if (!response.ok) throw new Error('GUIDE_ASSET_UNAVAILABLE');
	const bytes = await response.arrayBuffer();
	if (bytes.byteLength === 0 || bytes.byteLength > BUNDLED_ACTOR_MODEL_V1.maxBytes ||
		await sha256Hex(new Uint8Array(bytes)) !== BUNDLED_ACTOR_MODEL_V1.sha256) {
		throw new Error('GUIDE_ASSET_SHA256_MISMATCH');
	}
	return bytes;
}
