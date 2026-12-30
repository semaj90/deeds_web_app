/**
 * Pillar 9 — Pure incremental scene compilation DAG and dirty-flag scheduler.
 *
 * Separates rigid transforms (TLAS-only invalidation) from geometry/topology
 * edits (BLAS + TLAS invalidation). Rejects cycles so compilation remains
 * strictly acyclic even when scene/ontology graphs contain general relations.
 */

export const SceneDirtyFlags = {
	NONE: 0,
	TRANSFORM: 1 << 0,
	GEOMETRY: 1 << 1,
	TOPOLOGY: 1 << 2,
	MATERIAL: 1 << 3,
	UV: 1 << 4,
	BLAS: 1 << 5,
	TLAS: 1 << 6,
	ANIMATION: 1 << 7,
	EVIDENCE: 1 << 8,
	PERSIST: 1 << 9
} as const;

export type SceneDirtyFlag = (typeof SceneDirtyFlags)[keyof typeof SceneDirtyFlags];

/** Downstream invalidations implied by a primary mutation flag. */
export const MUTATION_INVALIDATION_MASK: Record<number, number> = {
	// Rigid transforms leave local geometry BLAS intact; only world bounds/TLAS refit.
	[SceneDirtyFlags.TRANSFORM]: SceneDirtyFlags.TRANSFORM | SceneDirtyFlags.TLAS | SceneDirtyFlags.PERSIST,
	[SceneDirtyFlags.GEOMETRY]:
		SceneDirtyFlags.GEOMETRY | SceneDirtyFlags.BLAS | SceneDirtyFlags.TLAS | SceneDirtyFlags.PERSIST,
	[SceneDirtyFlags.TOPOLOGY]:
		SceneDirtyFlags.TOPOLOGY |
		SceneDirtyFlags.GEOMETRY |
		SceneDirtyFlags.UV |
		SceneDirtyFlags.BLAS |
		SceneDirtyFlags.TLAS |
		SceneDirtyFlags.PERSIST,
	[SceneDirtyFlags.MATERIAL]: SceneDirtyFlags.MATERIAL | SceneDirtyFlags.PERSIST,
	[SceneDirtyFlags.UV]: SceneDirtyFlags.UV | SceneDirtyFlags.MATERIAL | SceneDirtyFlags.PERSIST,
	[SceneDirtyFlags.ANIMATION]: SceneDirtyFlags.ANIMATION | SceneDirtyFlags.TLAS,
	[SceneDirtyFlags.EVIDENCE]: SceneDirtyFlags.EVIDENCE | SceneDirtyFlags.PERSIST
};

export interface DirtyCompilationItemV1 {
	readonly objectId: string;
	readonly ordinal: number;
	readonly flags: number;
	readonly sceneRevision: string;
}

export class SceneCompilationDagV1 {
	private idToOrdinal = new Map<string, number>();
	private ordinalToId: string[] = [];
	private dirtyFlags: number[] = [];
	private dependents = new Map<number, Set<number>>();
	private dependencies = new Map<number, Set<number>>();

	constructor(private sceneRevision = 'rev-0') {}

	getSceneRevision(): string {
		return this.sceneRevision;
	}

	setSceneRevision(nextRevision: string): void {
		this.sceneRevision = nextRevision;
	}

	registerObject(objectId: string): number {
		const existing = this.idToOrdinal.get(objectId);
		if (existing !== undefined) return existing;
		const ordinal = this.ordinalToId.length;
		this.idToOrdinal.set(objectId, ordinal);
		this.ordinalToId.push(objectId);
		this.dirtyFlags.push(SceneDirtyFlags.NONE);
		this.dependents.set(ordinal, new Set());
		this.dependencies.set(ordinal, new Set());
		return ordinal;
	}

	getOrdinal(objectId: string): number | undefined {
		return this.idToOrdinal.get(objectId);
	}

	getObjectId(ordinal: number): string | undefined {
		return this.ordinalToId[ordinal];
	}

	getObjectCount(): number {
		return this.ordinalToId.length;
	}

	/**
	 * Declares that `dependentId` must compile after `upstreamId`.
	 * Rejects self-loops and cycles immediately.
	 */
	addDependency(upstreamId: string, dependentId: string): void {
		const up = this.registerObject(upstreamId);
		const down = this.registerObject(dependentId);
		if (up === down || this.canReach(down, up)) {
			throw new Error(`SCENE_DAG_CYCLE_DETECTED:${upstreamId}->${dependentId}`);
		}
		this.dependents.get(up)!.add(down);
		this.dependencies.get(down)!.add(up);
	}

	private canReach(start: number, target: number): boolean {
		const seen = new Set<number>();
		const stack = [start];
		while (stack.length > 0) {
			const cur = stack.pop()!;
			if (cur === target) return true;
			if (seen.has(cur)) continue;
			seen.add(cur);
			for (const next of this.dependents.get(cur) ?? []) {
				if (!seen.has(next)) stack.push(next);
			}
		}
		return false;
	}

	/** Marks an object dirty with mutation expansion and propagates to dependents. */
	markDirty(objectId: string, primaryFlags: number): void {
		const root = this.idToOrdinal.get(objectId);
		if (root === undefined) {
			throw new Error(`SCENE_DAG_UNKNOWN_OBJECT:${objectId}`);
		}
		const expanded = this.expandFlags(primaryFlags);
		this.dirtyFlags[root] |= expanded;

		// Propagate downstream transform/TLAS invalidation without forcing BLAS rebuilds on children.
		const propagated = (expanded & SceneDirtyFlags.TLAS) !== 0 ? SceneDirtyFlags.TRANSFORM | SceneDirtyFlags.TLAS : expanded;
		const queue = Array.from(this.dependents.get(root) ?? []);
		const seen = new Set<number>();
		while (queue.length > 0) {
			const cur = queue.shift()!;
			if (seen.has(cur)) continue;
			seen.add(cur);
			this.dirtyFlags[cur] |= propagated;
			for (const next of this.dependents.get(cur) ?? []) {
				if (!seen.has(next)) queue.push(next);
			}
		}
	}

	private expandFlags(mask: number): number {
		let expanded = mask;
		for (const [bitText, downstream] of Object.entries(MUTATION_INVALIDATION_MASK)) {
			const bit = Number(bitText);
			if ((mask & bit) !== 0) expanded |= downstream;
		}
		return expanded;
	}

	getDirtyFlags(objectId: string): number {
		const ordinal = this.idToOrdinal.get(objectId);
		return ordinal === undefined ? SceneDirtyFlags.NONE : this.dirtyFlags[ordinal];
	}

	/** Drains all dirty objects in deterministic topological order (tie-break by ordinal). */
	drain(): DirtyCompilationItemV1[] {
		const dirtySet = new Set<number>();
		for (let i = 0; i < this.dirtyFlags.length; i++) {
			if (this.dirtyFlags[i] !== SceneDirtyFlags.NONE) dirtySet.add(i);
		}
		if (dirtySet.size === 0) return [];

		const inDegree = new Map<number, number>();
		for (const ord of dirtySet) {
			let deg = 0;
			for (const up of this.dependencies.get(ord) ?? []) {
				if (dirtySet.has(up)) deg++;
			}
			inDegree.set(ord, deg);
		}

		const ready = Array.from(dirtySet)
			.filter((ord) => inDegree.get(ord) === 0)
			.sort((a, b) => a - b);

		const ordered: DirtyCompilationItemV1[] = [];
		while (ready.length > 0) {
			const cur = ready.shift()!;
			const flags = this.dirtyFlags[cur];
			this.dirtyFlags[cur] = SceneDirtyFlags.NONE;
			ordered.push({
				objectId: this.ordinalToId[cur],
				ordinal: cur,
				flags,
				sceneRevision: this.sceneRevision
			});
			for (const down of this.dependents.get(cur) ?? []) {
				if (!dirtySet.has(down)) continue;
				const nextDeg = (inDegree.get(down) ?? 1) - 1;
				inDegree.set(down, nextDeg);
				if (nextDeg === 0) {
					ready.push(down);
					ready.sort((a, b) => a - b);
				}
			}
		}

		return ordered;
	}

	clear(): void {
		this.idToOrdinal.clear();
		this.ordinalToId = [];
		this.dirtyFlags = [];
		this.dependents.clear();
		this.dependencies.clear();
	}
}
