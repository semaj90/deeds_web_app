/**
 * Bounded, ref-counted GPU texture residency & shared-asset cache (TEX-CACHE-01).
 *
 * Enforces Parent Atlas GPU residency invariants:
 * - No eviction while referenced (`refCount > 0`)
 * - Bounded byte budget (fails closed if pinned entries exceed budget)
 * - Revision-scoped keys (`assetId@revision@tier`) + explicit stale revision invalidation
 * - Deterministic LRU eviction of unreferenced entries with guaranteed `dispose()` callbacks
 */
export const TEXTURE_RESIDENCY_CACHE_REVISION_V1 = 'atlas-texture-residency-cache-v1' as const;
export const DEFAULT_TEXTURE_CACHE_BUDGET_BYTES_V1 = 64 * 1024 * 1024; // 64 MiB

export interface TextureResidencyKeyV1 {
	readonly assetId: string;
	readonly revision: string;
	readonly tier: string;
}

export interface TextureResidencyEntryV1<T> {
	readonly cacheKey: string;
	readonly assetId: string;
	readonly revision: string;
	readonly tier: string;
	readonly bytes: number;
	readonly resource: T;
	refCount: number;
	lastUsedTick: number;
	stalePendingEvict: boolean;
}

export interface TextureResidencyStatsV1 {
	readonly revision: typeof TEXTURE_RESIDENCY_CACHE_REVISION_V1;
	readonly budgetBytes: number;
	readonly usedBytes: number;
	readonly entryCount: number;
	readonly pinnedCount: number;
	readonly hits: number;
	readonly misses: number;
	readonly evictions: number;
	readonly disposals: number;
}

export function formatTextureResidencyKeyV1(key: TextureResidencyKeyV1): string {
	const assetId = key.assetId.trim();
	const revision = key.revision.trim();
	const tier = key.tier.trim();
	if (!assetId || !revision || !tier) {
		throw new RangeError('TEXTURE_CACHE_INVALID_KEY');
	}
	return `${assetId}@${revision}@${tier}`;
}

export class TextureResidencyCacheV1<T> {
	readonly #budgetBytes: number;
	readonly #dispose: (resource: T, entry: TextureResidencyEntryV1<T>) => void;
	readonly #entries = new Map<string, TextureResidencyEntryV1<T>>();
	#usedBytes = 0;
	#tick = 0;
	#hits = 0;
	#misses = 0;
	#evictions = 0;
	#disposals = 0;

	constructor(options: {
		budgetBytes?: number;
		dispose: (resource: T, entry: TextureResidencyEntryV1<T>) => void;
	}) {
		const budget = options.budgetBytes ?? DEFAULT_TEXTURE_CACHE_BUDGET_BYTES_V1;
		if (!Number.isSafeInteger(budget) || budget < 1) {
			throw new RangeError('TEXTURE_CACHE_INVALID_BUDGET');
		}
		this.#budgetBytes = budget;
		this.#dispose = options.dispose;
	}

	acquire(key: TextureResidencyKeyV1, bytes: number, create: () => T): { cacheKey: string; resource: T; hit: boolean } {
		if (!Number.isSafeInteger(bytes) || bytes < 1) {
			throw new RangeError('TEXTURE_CACHE_INVALID_BYTES');
		}
		if (bytes > this.#budgetBytes) {
			throw new RangeError(`TEXTURE_CACHE_ENTRY_EXCEEDS_BUDGET:${bytes}>${this.#budgetBytes}`);
		}
		const cacheKey = formatTextureResidencyKeyV1(key);
		const existing = this.#entries.get(cacheKey);
		if (existing && !existing.stalePendingEvict) {
			existing.refCount += 1;
			existing.lastUsedTick = ++this.#tick;
			this.#hits += 1;
			return { cacheKey, resource: existing.resource, hit: true };
		}

		this.#evictToFit(bytes);
		const resource = create();
		const entry: TextureResidencyEntryV1<T> = {
			cacheKey,
			assetId: key.assetId.trim(),
			revision: key.revision.trim(),
			tier: key.tier.trim(),
			bytes,
			resource,
			refCount: 1,
			lastUsedTick: ++this.#tick,
			stalePendingEvict: false
		};
		this.#entries.set(cacheKey, entry);
		this.#usedBytes += bytes;
		this.#misses += 1;
		return { cacheKey, resource, hit: false };
	}

	release(key: TextureResidencyKeyV1 | string): void {
		const cacheKey = typeof key === 'string' ? key : formatTextureResidencyKeyV1(key);
		const entry = this.#entries.get(cacheKey);
		if (!entry) return;
		if (entry.refCount > 0) entry.refCount -= 1;
		entry.lastUsedTick = ++this.#tick;
		if (entry.refCount === 0 && entry.stalePendingEvict) {
			this.#removeAndDispose(entry, true);
		}
	}

	/** Evict unreferenced stale revisions immediately; defer disposal of pinned stale entries until final release. */
	invalidateAssetRevisions(assetId: string, keepRevision?: string): { evictedNow: number; deferredPinned: number } {
		const target = assetId.trim();
		let evictedNow = 0;
		let deferredPinned = 0;
		for (const entry of [...this.#entries.values()]) {
			if (entry.assetId !== target) continue;
			if (keepRevision && entry.revision === keepRevision) continue;
			if (entry.refCount === 0) {
				this.#removeAndDispose(entry, true);
				evictedNow += 1;
			} else {
				entry.stalePendingEvict = true;
				deferredPinned += 1;
			}
		}
		return { evictedNow, deferredPinned };
	}

	stats(): TextureResidencyStatsV1 {
		let pinnedCount = 0;
		for (const entry of this.#entries.values()) {
			if (entry.refCount > 0) pinnedCount += 1;
		}
		return {
			revision: TEXTURE_RESIDENCY_CACHE_REVISION_V1,
			budgetBytes: this.#budgetBytes,
			usedBytes: this.#usedBytes,
			entryCount: this.#entries.size,
			pinnedCount,
			hits: this.#hits,
			misses: this.#misses,
			evictions: this.#evictions,
			disposals: this.#disposals
		};
	}

	disposeAll(): void {
		for (const entry of [...this.#entries.values()]) {
			this.#removeAndDispose(entry, false);
		}
	}

	#evictToFit(neededBytes: number): void {
		if (this.#usedBytes + neededBytes <= this.#budgetBytes) return;
		const candidates = [...this.#entries.values()]
			.filter((e) => e.refCount === 0)
			.sort((a, b) => a.lastUsedTick - b.lastUsedTick);
		for (const entry of candidates) {
			this.#removeAndDispose(entry, true);
			if (this.#usedBytes + neededBytes <= this.#budgetBytes) return;
		}
		if (this.#usedBytes + neededBytes > this.#budgetBytes) {
			throw new RangeError(
				`TEXTURE_CACHE_BUDGET_EXCEEDED_PINNED:used=${this.#usedBytes},need=${neededBytes},budget=${this.#budgetBytes}`
			);
		}
	}

	#removeAndDispose(entry: TextureResidencyEntryV1<T>, countAsEviction: boolean): void {
		this.#entries.delete(entry.cacheKey);
		this.#usedBytes = Math.max(0, this.#usedBytes - entry.bytes);
		if (countAsEviction) this.#evictions += 1;
		this.#disposals += 1;
		this.#dispose(entry.resource, entry);
	}
}
