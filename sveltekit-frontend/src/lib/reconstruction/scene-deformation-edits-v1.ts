import { z } from 'zod';
import type { SparseVertexDeltaV1 } from '$lib/scene/scene-deformation-brush-v1.js';

const digest = z.string().regex(/^[a-f0-9]{64}$/i);
export const sceneDeformationEditV1Schema = z.object({
	id: z.uuid(),
	objectId: z.string().min(1).max(128),
	vertexCount: z.number().int().positive().max(2_000_000),
	baseGeometrySha256: digest,
	deltas: z.array(z.object({ vertexIndex: z.number().int().nonnegative(), dx: z.number().finite(), dy: z.number().finite(), dz: z.number().finite() }).strict()).min(1).max(20_000),
	authority: z.literal('ILLUSTRATIVE_HYPOTHESIS')
}).strict().superRefine((edit, ctx) => {
	const seen = new Set<number>();
	for (const [index, delta] of edit.deltas.entries()) {
		if (delta.vertexIndex >= edit.vertexCount) ctx.addIssue({ code: 'custom', path: ['deltas', index, 'vertexIndex'], message: 'Deformation vertex is outside the bound mesh' });
		if (seen.has(delta.vertexIndex)) ctx.addIssue({ code: 'custom', path: ['deltas', index, 'vertexIndex'], message: 'Duplicate vertex delta' });
		seen.add(delta.vertexIndex);
	}
});

export type SceneDeformationEditV1 = z.infer<typeof sceneDeformationEditV1Schema>;

export async function hashSceneMeshPositionsV1(position: { count: number; getX(index: number): number; getY(index: number): number; getZ(index: number): number }): Promise<string> {
	const bytes = new Uint8Array(position.count * 12);
	const view = new DataView(bytes.buffer);
	for (let index = 0; index < position.count; index++) {
		view.setFloat32(index * 12, position.getX(index), true);
		view.setFloat32(index * 12 + 4, position.getY(index), true);
		view.setFloat32(index * 12 + 8, position.getZ(index), true);
	}
	const hash = await crypto.subtle.digest('SHA-256', bytes);
	return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
