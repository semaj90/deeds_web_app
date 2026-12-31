/**
 * Render settings and commands shared by the export drawer, the scene encoder page and the renderers.
 * Extends the tracer's settings schema; ray-tracing fields only apply when `rayTraced` is applied.
 */
import { z } from 'zod';
import { encoderLastFrameV1, isEncoderDurationV1, isEncoderFpsV1 } from './scene-encoder-keyframes-v1.js';
import { sceneRayTraceSettingsV1Schema } from './scene-rt-settings-v1.js';

export const renderSettingsV1Schema = sceneRayTraceSettingsV1Schema
	.extend({
		rayTraced: z.boolean().default(false),
		taauUpscale: z.boolean().default(true)
	})
	.strict();
export type RenderSettingsV1 = z.infer<typeof renderSettingsV1Schema>;

export const defaultRenderSettingsV1 = (): RenderSettingsV1 => renderSettingsV1Schema.parse({});

/** JavaScript-side feature bits. No native ABI takes this mask. */
export const RENDER_FEATURE_V1 = {
	n64Textures: 1 << 0,
	taauUpscale: 1 << 1,
	rayTraced: 1 << 2,
	ambientOcclusion: 1 << 3,
	shadows: 1 << 4
} as const;
export type RenderFeatureV1 = keyof typeof RENDER_FEATURE_V1;

export function renderFeatureMaskV1(settings: Readonly<Record<RenderFeatureV1, boolean>>): number {
	let mask = 0;
	for (const [name, bit] of Object.entries(RENDER_FEATURE_V1)) {
		if (settings[name as RenderFeatureV1]) mask |= bit;
	}
	return mask >>> 0;
}

export interface RenderCapabilitiesV1 {
	/** `null` means available. */
	rayTraceUnavailable: string | null;
	taauUnavailable: string | null;
	/** True only when the tracer returns depth, motion and jitter for TAAU. */
	taauAcceptsRayFrames: boolean;
}

export interface RenderResolutionV1 {
	requested: Readonly<RenderSettingsV1>;
	applied: Readonly<RenderSettingsV1>;
	requestedMask: number;
	appliedMask: number;
	fallbacks: readonly { feature: RenderFeatureV1; reason: string }[];
}

/** What will actually run. An unavailable feature falls back to the normal raster export. */
export function resolveRenderSettingsV1(
	input: unknown,
	capabilities: RenderCapabilitiesV1
): RenderResolutionV1 {
	const requested = renderSettingsV1Schema.parse(input);
	const applied = { ...requested };
	const fallbacks: { feature: RenderFeatureV1; reason: string }[] = [];
	const drop = (feature: RenderFeatureV1, reason: string) => {
		applied[feature] = false;
		fallbacks.push({ feature, reason });
	};

	if (applied.rayTraced && capabilities.rayTraceUnavailable) {
		drop('rayTraced', capabilities.rayTraceUnavailable);
	}
	if (applied.taauUpscale) {
		if (capabilities.taauUnavailable) drop('taauUpscale', capabilities.taauUnavailable);
		else if (applied.rayTraced && !capabilities.taauAcceptsRayFrames) {
			drop('taauUpscale', 'Ray traced frames have no depth, motion or jitter for TAAU.');
		}
	}
	if (!applied.rayTraced) {
		applied.ambientOcclusion = false;
		applied.shadows = false;
	}

	return Object.freeze({
		requested: Object.freeze(requested),
		applied: Object.freeze(applied),
		requestedMask: renderFeatureMaskV1(
			requested.rayTraced ? requested : { ...requested, ambientOcclusion: false, shadows: false }
		),
		appliedMask: renderFeatureMaskV1(applied),
		fallbacks: Object.freeze(fallbacks)
	});
}

const clip = {
	sceneRevision: z.string().min(1),
	durationMs: z.number().refine(isEncoderDurationV1, 'Duration must be 8 to 20 whole seconds'),
	fps: z.number().refine(isEncoderFpsV1, 'Frame rate must be 15, 24 or 30'),
	settings: renderSettingsV1Schema
};

export const renderCommandV1Schema = z
	.discriminatedUnion('type', [
		z.object({ type: z.literal('UPSCALE_PREVIEW'), frame: z.number().int().min(0), ...clip }).strict(),
		z.object({ type: z.literal('EXPORT_MP4'), ...clip }).strict()
	])
	.refine(
		(c) => c.type !== 'UPSCALE_PREVIEW' || c.frame <= encoderLastFrameV1(c.durationMs, c.fps),
		'Frame is past the end of the clip'
	);
export type RenderCommandV1 = z.infer<typeof renderCommandV1Schema>;

/** Call from an event handler with `$state.snapshot(settings)`; never from an effect. */
export const createRenderCommandV1 = (input: unknown): RenderCommandV1 =>
	renderCommandV1Schema.parse(input);
