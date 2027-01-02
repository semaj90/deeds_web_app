/**
 * Scene-level 8 MiB decoded-byte residency manager with Pinned / Warm / Evictable tiers (Gap 3.3).
 *
 * Guarantees:
 * - Enforces a strict decoded byte budget (default 8 MiB = 8,388,608 B).
 * - Evicts only unreferenced entries (`refCount === 0`), draining `Evictable` LRU first,
 *   then `Warm` LRU. Never evicts `Pinned` or actively referenced entries.
 * - Fails closed with `SCENE_RESIDENCY_BUDGET_EXCEEDED` if the admission cannot fit.
 */
export const DEFAULT_SCENE_RESIDENCY_BUDGET_BYTES_V1 = 8 * 1024 * 1024; // 8 MiB

export type SceneResidencyTierV1 = 'Pinned' | 'Warm' | 'Evictable';

export interface SceneResidencyEntryV1 {
	readonly key: string;
	readonly byteSize: number;
	tier: SceneResidencyTierV1;
	refCount: number;
	lastUsedSeq: number;
	readonly onEvict?: () => void;
}

export interface SceneResidencyStatsV1 {
	budgetBytes: number;
	usedBytes: number;
	pinnedBytes: number;
	warmBytes: number;
	evictableBytes: number;
	entryCount: number;
	evictionCount: number;
}

export class SceneResidencyManagerV1 {
	private readonly entries = new Map<string, SceneResidencyEntryV1>();
	private seq = 0;
	private evictionCount = 0;

	constructor(readonly budgetBytes: number = DEFAULT_SCENE_RESIDENCY_BUDGET_BYTES_V1) {
		if (!Number.isInteger(budgetBytes) || budgetBytes <= 0) {
			throw new RangeError(`SCENE_RESIDENCY_INVALID_BUDGET:${budgetBytes}`);
		}
	}

	private totalBytes(): number {
		let sum = 0;
		for (const e of this.entries.values()) sum += e.byteSize;
		return sum;
	}

	private pickEvictionCandidates(): SceneResidencyEntryV1[] {
		const evictable: SceneResidencyEntryV1[] = [];
		const warm: SceneResidencyEntryV1[] = [];
		for (const e of this.entries.values()) {
			if (e.refCount > 0 || e.tier === 'Pinned') continue;
			if (e.tier === 'Evictable') evictable.push(e);
			else warm.push(e);
		}
		evictable.sort((a, b) => a.lastUsedSeq - b.lastUsedSeq);
		warm.sort((a, b) => a.lastUsedSeq - b.lastUsedSeq);
		return [...evictable, ...warm];
	}

	register(input: {
		key: string;
		byteSize: number;
		tier: SceneResidencyTierV1;
		pinnedRef?: boolean;
		onEvict?: () => void;
	}): { evictedKeys: string[]; entry: SceneResidencyEntryV1 } {
		if (!input.key.trim()) throw new RangeError('SCENE_RESIDENCY_EMPTY_KEY');
		if (!Number.isInteger(input.byteSize) || input.byteSize < 0) {
			throw new RangeError(`SCENE_RESIDENCY_INVALID_BYTES:${input.byteSize}`);
		}
		const existing = this.entries.get(input.key);
		if (input.byteSize > this.budgetBytes) {
			throw new RangeError(`SCENE_RESIDENCY_BUDGET_EXCEEDED:${input.byteSize}>${this.budgetBytes}`);
		}
		if (existing && input.byteSize <= existing.byteSize) {
			existing.tier = input.tier;
			existing.lastUsedSeq = ++this.seq;
			return { evictedKeys: [], entry: existing };
		}

		const evictedKeys: string[] = [];
		const needed = this.totalBytes() - (existing?.byteSize ?? 0) + input.byteSize - this.budgetBytes;
		if (needed > 0) {
			let freed = 0;
			const victims = this.pickEvictionCandidates().filter((v) => v.key !== input.key);
			const toEvict: SceneResidencyEntryV1[] = [];
			for (const v of victims) {
				toEvict.push(v);
				freed += v.byteSize;
				if (freed >= needed) break;
			}
			if (freed < needed) {
				throw new RangeError(`SCENE_RESIDENCY_BUDGET_EXCEEDED:need_${needed}_freed_${freed}`);
			}
			for (const v of toEvict) {
				this.entries.delete(v.key);
				evictedKeys.push(v.key);
				this.evictionCount += 1;
				v.onEvict?.();
			}
		}
		if (existing) this.entries.delete(input.key);

		const entry: SceneResidencyEntryV1 = {
			key: input.key,
			byteSize: input.byteSize,
			tier: input.tier,
			refCount: input.pinnedRef ? 1 : 0,
			lastUsedSeq: ++this.seq,
			onEvict: input.onEvict
		};
		this.entries.set(entry.key, entry);
		return { evictedKeys, entry };
	}

	acquire(key: string): boolean {
		const e = this.entries.get(key);
		if (!e) return false;
		e.refCount += 1;
		e.lastUsedSeq = ++this.seq;
		return true;
	}

	release(key: string): void {
		const e = this.entries.get(key);
		if (!e) return;
		e.refCount = Math.max(0, e.refCount - 1);
		e.lastUsedSeq = ++this.seq;
	}

	get(key: string): SceneResidencyEntryV1 | undefined {
		const e = this.entries.get(key);
		if (e) e.lastUsedSeq = ++this.seq;
		return e;
	}

	getStats(): SceneResidencyStatsV1 {
		let usedBytes = 0;
		let pinnedBytes = 0;
		let warmBytes = 0;
		let evictableBytes = 0;
		for (const e of this.entries.values()) {
			usedBytes += e.byteSize;
			if (e.tier === 'Pinned') pinnedBytes += e.byteSize;
			else if (e.tier === 'Warm') warmBytes += e.byteSize;
			else evictableBytes += e.byteSize;
		}
		return {
			budgetBytes: this.budgetBytes,
			usedBytes,
			pinnedBytes,
			warmBytes,
			evictableBytes,
			entryCount: this.entries.size,
			evictionCount: this.evictionCount
		};
	}

	clear(): void {
		for (const e of this.entries.values()) e.onEvict?.();
		this.entries.clear();
	}
}
