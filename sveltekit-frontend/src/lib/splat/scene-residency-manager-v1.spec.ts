// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
	DEFAULT_SCENE_RESIDENCY_BUDGET_BYTES_V1,
	SceneResidencyManagerV1
} from './scene-residency-manager-v1.js';

const MiB = 1024 * 1024;

describe('SceneResidencyManagerV1 (Gap 3.3)', () => {
	it('defaults to 8 MiB and evicts Evictable LRU before Warm while protecting Pinned', () => {
		const onEvictE1 = vi.fn();
		const mgr = new SceneResidencyManagerV1();
		expect(mgr.budgetBytes).toBe(DEFAULT_SCENE_RESIDENCY_BUDGET_BYTES_V1);

		mgr.register({ key: 'pin', byteSize: 3 * MiB, tier: 'Pinned' });
		mgr.register({ key: 'warm1', byteSize: 2 * MiB, tier: 'Warm' });
		mgr.register({ key: 'ev1', byteSize: 2 * MiB, tier: 'Evictable', onEvict: onEvictE1 });
		mgr.register({ key: 'ev2', byteSize: 1 * MiB, tier: 'Evictable' });

		// Admit 2.5 MiB -> must evict ev1 (2 MiB) first, then warm1 (2 MiB) since ev2 (1 MiB) is newer?
		// Order is ALL Evictable LRU (ev1, ev2 = 3 MiB >= 2.5 MiB) before touching Warm!
		const res = mgr.register({ key: 'new1', byteSize: 2.5 * MiB, tier: 'Warm' });
		expect(res.evictedKeys).toEqual(['ev1', 'ev2']);
		expect(onEvictE1).toHaveBeenCalledTimes(1);
		expect(mgr.get('pin')).toBeDefined();
		expect(mgr.get('warm1')).toBeDefined();
		expect(mgr.getStats().usedBytes).toBe(7.5 * MiB);
	});

	it('refuses to evict actively referenced or Pinned entries and fails closed', () => {
		const mgr = new SceneResidencyManagerV1(4 * MiB);
		mgr.register({ key: 'pin', byteSize: 2 * MiB, tier: 'Pinned' });
		mgr.register({ key: 'active', byteSize: 2 * MiB, tier: 'Evictable' });
		expect(mgr.acquire('active')).toBe(true);

		expect(() => mgr.register({ key: 'over', byteSize: 1 * MiB, tier: 'Evictable' })).toThrow(
			/SCENE_RESIDENCY_BUDGET_EXCEEDED/
		);
		mgr.release('active');
		const ok = mgr.register({ key: 'fit', byteSize: 1 * MiB, tier: 'Evictable' });
		expect(ok.evictedKeys).toEqual(['active']);
	});
});
