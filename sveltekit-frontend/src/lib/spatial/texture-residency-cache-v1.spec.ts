import { describe, expect, it, vi } from 'vitest';
import {
	TEXTURE_RESIDENCY_CACHE_REVISION_V1,
	TextureResidencyCacheV1
} from './texture-residency-cache-v1.js';

describe('texture-residency-cache-v1 (TEX-CACHE-01)', () => {
	it('shares resident assets by revision+tier, evicts LRU unreferenced entries, and never evicts pinned entries', () => {
		const disposed: string[] = [];
		const cache = new TextureResidencyCacheV1<{ id: string }>({
			budgetBytes: 1024,
			dispose: (res) => disposed.push(res.id)
		});

		const a1 = cache.acquire({ assetId: 'brick', revision: 'rev1', tier: 'retro' }, 512, () => ({ id: 'brick-1' }));
		const a2 = cache.acquire({ assetId: 'brick', revision: 'rev1', tier: 'retro' }, 512, () => ({ id: 'brick-dup' }));
		expect(a1.hit).toBe(false);
		expect(a2.hit).toBe(true);
		expect(a2.resource).toBe(a1.resource);

		const b1 = cache.acquire({ assetId: 'asphalt', revision: 'rev1', tier: 'retro' }, 512, () => ({ id: 'asphalt-1' }));
		expect(b1.hit).toBe(false);

		// Both entries are pinned (refCount > 0), so acquiring a third must fail closed without evicting.
		expect(() =>
			cache.acquire({ assetId: 'water', revision: 'rev1', tier: 'retro' }, 512, () => ({ id: 'water-1' }))
		).toThrow('TEXTURE_CACHE_BUDGET_EXCEEDED_PINNED');
		expect(disposed).toEqual([]);

		// Release asphalt -> now LRU unreferenced -> evicted when water is acquired.
		cache.release(b1.cacheKey);
		const c1 = cache.acquire({ assetId: 'water', revision: 'rev1', tier: 'retro' }, 512, () => ({ id: 'water-1' }));
		expect(c1.hit).toBe(false);
		expect(disposed).toEqual(['asphalt-1']);
		expect(cache.stats()).toMatchObject({
			revision: TEXTURE_RESIDENCY_CACHE_REVISION_V1,
			usedBytes: 1024,
			entryCount: 2,
			pinnedCount: 2,
			hits: 1,
			misses: 3,
			evictions: 1,
			disposals: 1
		});

		cache.disposeAll();
		expect(cache.stats().usedBytes).toBe(0);
		expect(cache.stats().entryCount).toBe(0);
	});

	it('invalidates stale revisions immediately when unreferenced and defers pinned entries until final release', () => {
		const disposeSpy = vi.fn();
		const cache = new TextureResidencyCacheV1<{ id: string }>({
			budgetBytes: 2048,
			dispose: disposeSpy
		});

		const oldPinned = cache.acquire({ assetId: 'facade', revision: 'sha256:old', tier: 'medium' }, 512, () => ({ id: 'old-pinned' }));
		const oldIdle = cache.acquire({ assetId: 'facade', revision: 'sha256:older', tier: 'far' }, 256, () => ({ id: 'old-idle' }));
		cache.release(oldIdle.cacheKey);
		cache.acquire({ assetId: 'facade', revision: 'sha256:new', tier: 'medium' }, 512, () => ({ id: 'new' }));

		const inv = cache.invalidateAssetRevisions('facade', 'sha256:new');
		expect(inv).toEqual({ evictedNow: 1, deferredPinned: 1 });
		expect(disposeSpy).toHaveBeenCalledTimes(1);

		// Final release of the stale pinned entry triggers immediate disposal.
		cache.release(oldPinned.cacheKey);
		expect(disposeSpy).toHaveBeenCalledTimes(2);
		expect(cache.stats().entryCount).toBe(1);
	});
});
