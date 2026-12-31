/** Ray-traced export settings, shared with the page's settings panel. */
import { z } from 'zod';

export const sceneRayTraceSettingsV1Schema = z
	.object({
		/** Darkens the constant ambient term, so it has no visible effect when `bounces` is above 1. */
		ambientOcclusion: z.boolean().default(false),
		/** Scene units. */
		aoRadius: z.number().min(0.1).max(10).default(1.5),
		aoSamples: z.number().int().min(1).max(32).default(8),
		shadows: z.boolean().default(true),
		samplesPerPixel: z.number().int().min(1).max(64).default(1),
		/** 1 is direct light plus constant ambient; more traces diffuse indirect light instead. */
		bounces: z.number().int().min(1).max(8).default(1),
		n64Textures: z.boolean().default(true),
		/** Jitters the camera for TAAU. The upscale itself is run by the caller. */
		taauUpscale: z.boolean().default(false)
	})
	.strict();

export type SceneRayTraceSettingsV1 = z.infer<typeof sceneRayTraceSettingsV1Schema>;
export const SCENE_RAY_TRACE_DEFAULTS_V1: Readonly<SceneRayTraceSettingsV1> = Object.freeze(
	sceneRayTraceSettingsV1Schema.parse({})
);
