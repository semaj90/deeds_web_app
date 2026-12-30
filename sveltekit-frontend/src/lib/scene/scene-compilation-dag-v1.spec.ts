import { describe, expect, it } from 'vitest';
import { SceneCompilationDagV1, SceneDirtyFlags } from './scene-compilation-dag-v1.js';

describe('scene-compilation-dag-v1', () => {
	it('maintains stable contiguous ordinals bound to scene revision', () => {
		const dag = new SceneCompilationDagV1('rev-1');
		expect(dag.registerObject('room')).toBe(0);
		expect(dag.registerObject('desk')).toBe(1);
		expect(dag.registerObject('room')).toBe(0);
		expect(dag.getObjectCount()).toBe(2);
		expect(dag.getObjectId(1)).toBe('desk');
		expect(dag.getOrdinal('desk')).toBe(1);
		expect(dag.getSceneRevision()).toBe('rev-1');
	});

	it('rigid transforms invalidate TLAS without rebuilding BLAS', () => {
		const dag = new SceneCompilationDagV1('rev-1');
		dag.registerObject('chair');
		dag.markDirty('chair', SceneDirtyFlags.TRANSFORM);

		const flags = dag.getDirtyFlags('chair');
		expect((flags & SceneDirtyFlags.TRANSFORM) !== 0).toBe(true);
		expect((flags & SceneDirtyFlags.TLAS) !== 0).toBe(true);
		expect((flags & SceneDirtyFlags.PERSIST) !== 0).toBe(true);
		expect((flags & SceneDirtyFlags.BLAS) !== 0).toBe(false);
	});

	it('geometry and topology edits invalidate BLAS and TLAS', () => {
		const dag = new SceneCompilationDagV1('rev-1');
		dag.registerObject('mesh-a');
		dag.registerObject('mesh-b');

		dag.markDirty('mesh-a', SceneDirtyFlags.GEOMETRY);
		expect((dag.getDirtyFlags('mesh-a') & SceneDirtyFlags.BLAS) !== 0).toBe(true);
		expect((dag.getDirtyFlags('mesh-a') & SceneDirtyFlags.TLAS) !== 0).toBe(true);

		dag.markDirty('mesh-b', SceneDirtyFlags.TOPOLOGY);
		expect((dag.getDirtyFlags('mesh-b') & SceneDirtyFlags.UV) !== 0).toBe(true);
		expect((dag.getDirtyFlags('mesh-b') & SceneDirtyFlags.BLAS) !== 0).toBe(true);
	});

	it('rejects self-loops and dependency cycles', () => {
		const dag = new SceneCompilationDagV1('rev-1');
		expect(() => dag.addDependency('a', 'a')).toThrow(/SCENE_DAG_CYCLE_DETECTED/);
		dag.addDependency('a', 'b');
		dag.addDependency('b', 'c');
		expect(() => dag.addDependency('c', 'a')).toThrow(/SCENE_DAG_CYCLE_DETECTED/);
	});

	it('drains dirty objects in deterministic topological order and clears flags', () => {
		const dag = new SceneCompilationDagV1('rev-42');
		dag.addDependency('root', 'child');
		dag.addDependency('child', 'grandchild');
		dag.registerObject('untouched');

		dag.markDirty('root', SceneDirtyFlags.TRANSFORM);
		const drained = dag.drain();

		expect(drained.map((d) => d.objectId)).toEqual(['root', 'child', 'grandchild']);
		expect(drained.every((d) => d.sceneRevision === 'rev-42')).toBe(true);
		expect(drained.every((d) => (d.flags & SceneDirtyFlags.BLAS) === 0)).toBe(true);
		expect(dag.drain()).toEqual([]);
	});
});
