/**
 * Registry of several SHA-256-pinned SPZ assets in one scene: aggregate point and decoded-byte budget,
 * abortable loads that drop stale results, and disposal. It holds decoded arrays and a placement only;
 * renderer resources are built by the caller and released in `onDispose`.
 *
 * Callers fetch through the authorized case route; the cache key partitions, it does not authorize.
 */
import type { Similarity3dTransform } from './calibration.js';
import {
	createSceneAssetLifecycleActorV1,
	isCurrentSceneAssetLoadV1,
	type SceneAssetLifecycleActorV1
} from './scene-asset-lifecycle-v1.js';
import { sceneResourceCacheKeyV1, type SceneResourceCacheIdentityV1 } from './scene-resource-cache-key-v1.js';
import {
	estimateSpzDecodedByteLength,
	parseSpz,
	sha256Hex,
	SPZ_DEFAULT_MAX_DECODED_BYTES,
	SPZ_DEFAULT_MAX_POINTS,
	SPZ_DEFAULT_MAX_SOURCE_BYTES,
	type SpzData
} from './spz-loader.js';

export const SCENE_SPLAT_SET_DEFAULT_MAX_ASSETS = 8;

export type SceneSplatScopeV1 = Pick<
	SceneResourceCacheIdentityV1,
	'authorizationScopeId' | 'caseId' | 'sceneId' | 'sceneRevision' | 'rendererBackend'
>;

export interface SceneSplatAssetInputV1 {
	assetId: string;
	/** Pin for the compressed SPZ bytes. A mismatch fails the load. */
	sha256: string;
	sourceBinding: SceneResourceCacheIdentityV1['sourceBinding'];
	lodTier?: SceneResourceCacheIdentityV1['lodTier'];
	/** Splat-to-scene placement; applied by the renderer, the decoded arrays are not rewritten. */
	transform?: Similarity3dTransform | null;
}

export interface SceneSplatResidentV1 {
	assetId: string;
	sha256: string;
	cacheKey: string;
	transform: Similarity3dTransform | null;
	pointCount: number;
	decodedByteLength: number;
	data: SpzData;
}

export interface SceneSplatSetOptionsV1 {
	scope: SceneSplatScopeV1;
	fetchBytes: (asset: SceneSplatAssetInputV1, signal: AbortSignal) => Promise<Uint8Array>;
	/** Defaults to the main-thread `parseSpz`. Supply a worker-backed decoder for large assets. */
	decode?: (bytes: Uint8Array, signal: AbortSignal) => SpzData | Promise<SpzData>;
	onDispose?: (resident: SceneSplatResidentV1) => void;
	maxAssets?: number;
	maxTotalPoints?: number;
	maxTotalDecodedBytes?: number;
}

export class SceneSplatSetError extends Error {
	constructor(
		public readonly code: string,
		detail?: string
	) {
		super(detail ? `${code}: ${detail}` : code);
		this.name = 'SceneSplatSetError';
	}
}

interface Entry {
	actor: SceneAssetLifecycleActorV1;
	controller: AbortController;
	/** Reserved before decode, so concurrent loads cannot overshoot the budget together. */
	points: number;
	bytes: number;
	resident: SceneSplatResidentV1 | null;
}

export function createSceneSplatSetV1(options: SceneSplatSetOptionsV1) {
	const maxAssets = options.maxAssets ?? SCENE_SPLAT_SET_DEFAULT_MAX_ASSETS;
	const maxPoints = options.maxTotalPoints ?? SPZ_DEFAULT_MAX_POINTS;
	const maxBytes = options.maxTotalDecodedBytes ?? SPZ_DEFAULT_MAX_DECODED_BYTES;
	if (![maxAssets, maxPoints, maxBytes].every((n) => Number.isInteger(n) && n > 0)) {
		throw new SceneSplatSetError('SCENE_SPLAT_BUDGET_INVALID');
	}
	const decode = options.decode ?? ((bytes: Uint8Array) => parseSpz(bytes));
	const entries = new Map<string, Entry>();
	let disposed = false;

	const totals = () => {
		let points = 0;
		let decodedBytes = 0;
		for (const entry of entries.values()) {
			points += entry.points;
			decodedBytes += entry.bytes;
		}
		return { assets: entries.size, points, decodedBytes };
	};

	/** Abort in-flight work and drop the decoded arrays, keeping the entry's actor. */
	function release(entry: Entry): void {
		entry.controller.abort();
		const resident = entry.resident;
		entry.resident = null;
		entry.points = 0;
		entry.bytes = 0;
		if (resident) options.onDispose?.(resident);
	}

	function remove(assetId: string): boolean {
		const entry = entries.get(assetId);
		if (!entry) return false;
		entries.delete(assetId);
		entry.actor.send({ type: 'DISPOSE' });
		release(entry);
		return true;
	}

	/** Resolves null when superseded, removed, aborted or disposed before it finished. */
	async function load(input: SceneSplatAssetInputV1, signal?: AbortSignal): Promise<SceneSplatResidentV1 | null> {
		if (disposed) throw new SceneSplatSetError('SCENE_SPLAT_SET_DISPOSED');
		const sha256 = input.sha256.toLowerCase();
		const cacheKey = sceneResourceCacheKeyV1({
			...options.scope,
			sourceBinding: input.sourceBinding,
			assetSha256: sha256,
			assetFormat: 'SPZ',
			resourceKind: 'splat',
			lodTier: input.lodTier ?? 'balanced',
			codecRevision: 'spz-v4',
			materialRevision: 'none'
		});
		if (signal?.aborted) return null;

		let entry = entries.get(input.assetId);
		if (entry?.resident?.cacheKey === cacheKey) {
			entry.resident.transform = input.transform ?? null;
			return entry.resident;
		}
		if (entry) {
			release(entry);
			entry.controller = new AbortController();
		} else {
			if (entries.size >= maxAssets) throw new SceneSplatSetError('SCENE_SPLAT_ASSET_LIMIT', `${maxAssets}`);
			const actor = createSceneAssetLifecycleActorV1();
			actor.start();
			entry = { actor, controller: new AbortController(), points: 0, bytes: 0, resident: null };
			entries.set(input.assetId, entry);
		}
		const current = entry;
		current.actor.send({ type: 'LOAD', assetName: input.assetId });
		const generation = current.actor.getSnapshot().context.generation;
		const stale = () => !isCurrentSceneAssetLoadV1(current.actor, generation);
		const loadSignal = current.controller.signal;
		const onAbort = () => {
			if (!stale()) remove(input.assetId);
		};
		signal?.addEventListener('abort', onAbort, { once: true });

		try {
			const bytes = await options.fetchBytes(input, loadSignal);
			if (stale()) return null;
			if (bytes.byteLength > SPZ_DEFAULT_MAX_SOURCE_BYTES) {
				throw new SceneSplatSetError('SCENE_SPLAT_SOURCE_TOO_LARGE', `${bytes.byteLength}`);
			}
			const actual = await sha256Hex(bytes);
			if (stale()) return null;
			if (actual !== sha256) throw new SceneSplatSetError('SCENE_SPLAT_SHA256_MISMATCH', input.assetId);

			// Header only: magic and version are checked here, before anything is decompressed.
			const decodedByteLength = estimateSpzDecodedByteLength(bytes, Number.MAX_SAFE_INTEGER);
			const pointCount = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(8, true);
			const used = totals();
			if (used.points + pointCount > maxPoints) {
				throw new SceneSplatSetError('SCENE_SPLAT_POINT_BUDGET', `${used.points} + ${pointCount} > ${maxPoints}`);
			}
			if (used.decodedBytes + decodedByteLength > maxBytes) {
				throw new SceneSplatSetError('SCENE_SPLAT_BYTE_BUDGET', `${used.decodedBytes} + ${decodedByteLength} > ${maxBytes}`);
			}
			current.points = pointCount;
			current.bytes = decodedByteLength;

			const data = await decode(bytes, loadSignal);
			if (stale()) return null;
			if (data.numPoints !== pointCount) throw new SceneSplatSetError('SCENE_SPLAT_POINT_COUNT_MISMATCH', input.assetId);

			current.resident = {
				assetId: input.assetId,
				sha256,
				cacheKey,
				transform: input.transform ?? null,
				pointCount,
				decodedByteLength,
				data
			};
			current.actor.send({ type: 'READY', generation });
			return current.resident;
		} catch (error) {
			if (stale()) return null;
			remove(input.assetId);
			throw error;
		} finally {
			signal?.removeEventListener('abort', onAbort);
		}
	}

	return {
		load,
		remove,
		totals,
		list: (): SceneSplatResidentV1[] => [...entries.values()].flatMap((e) => (e.resident ? [e.resident] : [])),
		dispose(): void {
			disposed = true;
			const failures: unknown[] = [];
			for (const assetId of [...entries.keys()]) {
				try {
					remove(assetId);
				} catch (error) {
					failures.push(error);
				}
			}
			if (failures.length) throw new AggregateError(failures, 'SCENE_SPLAT_DISPOSE_FAILED');
		}
	};
}
