/**
 * What the browser says it rendered for one export. Bounded and validated, carried in an ASCII
 * header and echoed under the receipt's `clientAsserted`: the server cannot verify any of it.
 */
import { z } from 'zod';
import { renderSettingsV1Schema } from './scene-render-contract-v1.js';

export const SCENE_RENDER_REPORT_MAX_CHARS_V1 = 6000;

const count = z.number().int().min(0).max(1e12);
const ms = z.number().min(0).max(1e9);
const vec3 = z.tuple([z.number(), z.number(), z.number()]);
const pose = z.object({ ptsUs: count, position: vec3, lookAt: vec3, fov: z.number(), orthoHeight: z.number() }).strict();

export const sceneRenderReportV1Schema = z
	.object({
		requested: renderSettingsV1Schema,
		applied: renderSettingsV1Schema,
		requestedMask: count,
		appliedMask: count,
		fallbacks: z.array(z.object({ feature: z.string().max(40), reason: z.string().max(240) }).strict()).max(8),
		durationMs: ms,
		fps: z.number().int(),
		frameCount: count,
		/** Indexed camera keys of the path that was rendered, with the presentation time of each. */
		cameraSource: z.enum(['spline', 'keyframes', 'street']),
		cameraKeys: z.array(z.object({ index: count, framePtsUs: count }).strict()).max(16),
		firstPose: pose,
		lastPose: pose,
		polygons: z.object({ triangles: count, drawCalls: count }).strict(),
		memory: z.object({ geometries: count, textures: count, uploadBytes: count, jsHeapBytes: count.nullable() }).strict(),
		timing: z.object({ renderMs: ms }).strict()
	})
	.strict();
export type SceneRenderReportV1 = z.infer<typeof sceneRenderReportV1Schema>;

/** Header-safe JSON: header values must be ASCII. */
export const sceneHeaderJsonV1 = (value: unknown): string =>
	JSON.stringify(value).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

/** `null` when no report was sent, `false` when it is oversized or malformed. */
export function parseSceneRenderReportV1(header: string | null): SceneRenderReportV1 | null | false {
	if (header === null) return null;
	if (header.length > SCENE_RENDER_REPORT_MAX_CHARS_V1) return false;
	try {
		return sceneRenderReportV1Schema.parse(JSON.parse(header));
	} catch {
		return false;
	}
}
