import { z } from 'zod';
import { InMemorySceneExecutionContext, type SceneObjectDescriptorV1, type TransformStateV1 } from '../scene/scene-controller-v1.js';

type Vec3 = [number, number, number];
type Quat = [number, number, number, number];
const finite = (limit: number) => z.number().finite().min(-limit).max(limit);
const scaleAxis = z.number().finite().min(0.01).max(1_000);

/** A reviewer's local move of one illustrative object. Uncalibrated scene units, never a measurement. */
export const sceneObjectTransformEditV1Schema = z.object({
	objectId: z.string().min(1).max(128),
	position: z.tuple([finite(100_000), finite(1_000), finite(100_000)]) as unknown as z.ZodType<Vec3>,
	rotation: z.tuple([finite(1), finite(1), finite(1), finite(1)])
		.refine((q) => Math.abs(Math.hypot(...(q as number[])) - 1) <= 0.001, 'Rotation quaternion must be normalized') as unknown as z.ZodType<Quat>,
	scale: z.tuple([scaleAxis, scaleAxis, scaleAxis]) as unknown as z.ZodType<Vec3>
}).strict();
export type SceneObjectTransformEditV1 = z.infer<typeof sceneObjectTransformEditV1Schema>;

export interface SceneTransformRuntimeV1 {
	getObjectTransform(objectId: string): TransformStateV1 | null;
	setObjectTransform(objectId: string, transform: TransformStateV1): boolean;
}

const sameTransform = (a: TransformStateV1, b: TransformStateV1) =>
	JSON.stringify([a.position, a.rotation, a.scale]) === JSON.stringify([b.position, b.rotation, b.scale]);

/**
 * Command-history context backed by the live scene runtime. Edits live only in this object until the
 * caller saves them; undoing back to the planned placement removes the edit.
 */
export class SceneTransformEditContextV1 extends InMemorySceneExecutionContext {
	private runtime: SceneTransformRuntimeV1 | null = null;
	private planned = new Map<string, TransformStateV1>();
	private edits = new Map<string, TransformStateV1>();

	constructor(private readonly onChange: (edits: SceneObjectTransformEditV1[]) => void = () => {}) { super(); }

	/** Attach a runtime and replay saved edits. Every saved ID is checked before anything moves. */
	attach(runtime: SceneTransformRuntimeV1, saved: readonly SceneObjectTransformEditV1[] = []): void {
		for (const { objectId } of saved) {
			if (!runtime.getObjectTransform(objectId)) throw new Error(`SCENE_TRANSFORM_EDIT_TARGET_MISSING:${objectId}`);
		}
		this.runtime = runtime;
		this.planned.clear();
		this.edits.clear();
		for (const { objectId, ...transform } of saved) this.setObjectTransform(objectId, transform);
		this.onChange(this.serialize());
	}

	override getObject(id: string): SceneObjectDescriptorV1 | undefined {
		const transform = this.runtime?.getObjectTransform(id);
		return transform ? { id, kind: 'scene-object', name: id, transform, visible: true } : undefined;
	}

	override setObjectTransform(id: string, transform: TransformStateV1): void {
		const current = this.runtime?.getObjectTransform(id);
		if (!this.runtime || !current) return;
		const next = sceneObjectTransformEditV1Schema.parse({ objectId: id, ...transform });
		if (!this.planned.has(id)) this.planned.set(id, current);
		const value: TransformStateV1 = { position: next.position, rotation: next.rotation, scale: next.scale };
		this.runtime.setObjectTransform(id, value);
		if (sameTransform(value, this.planned.get(id)!)) this.edits.delete(id);
		else this.edits.set(id, value);
		this.onChange(this.serialize());
	}

	serialize(): SceneObjectTransformEditV1[] {
		return [...this.edits].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
			.map(([objectId, transform]) => ({ objectId, position: transform.position, rotation: transform.rotation, scale: transform.scale }));
	}
}

/** Turn about the vertical axis (Y up), keeping the object where it stands. */
export function yawTransformV1(transform: TransformStateV1, degrees: number): TransformStateV1 {
	const half = (degrees * Math.PI) / 360;
	const s = Math.sin(half), c = Math.cos(half);
	const [x, y, z, w] = transform.rotation;
	const q = [c * x + s * z, c * y + s * w, c * z - s * x, c * w - s * y];
	const norm = Math.hypot(...q);
	return { ...transform, rotation: q.map((v) => v / norm) as Quat };
}
