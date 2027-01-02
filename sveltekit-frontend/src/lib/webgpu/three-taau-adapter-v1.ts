/**
 * Renderer-specific Three.js r186.1 TAAU adapter (TAAU-01..TAAU-04).
 *
 * Uses WebGPU `RenderPipeline` + `pass` + `mrt({ output, velocity })` + `taau(...)` when
 * a WebGPU renderer is active with MSAA disabled; otherwise falls back cleanly to direct
 * `renderer.render(scene, camera)` without throwing page errors.
 *
 * Temporal history reset (`resetTemporalHistory`) explicitly invalidates `TAAUNode`'s
 * history target so timeline scrubbing, Escape cancellation, camera cuts, resizes,
 * renderer switches, and scene reopens never smear stale frames.
 */
import type { Camera, Scene } from 'three';

export const THREE_TAAU_ADAPTER_REVISION_V1 = 'atlas-three-taau-adapter-v1' as const;
export const DEFAULT_TAAU_RESOLUTION_SCALE_V1 = 2 / 3;

export type TaauResetReasonV1 =
	| 'timeline-scrub'
	| 'escape-cancel'
	| 'resize'
	| 'camera-cut'
	| 'renderer-switch'
	| 'scene-reopen';

export type TaauFallbackReasonV1 =
	| 'WEBGPU_UNAVAILABLE'
	| 'TAAU_MSAA_UNSUPPORTED'
	| 'TAAU_INIT_FAILED';

export interface TaauCompatibleRendererV1 {
	readonly isWebGPURenderer?: boolean;
	readonly samples?: number;
	render(scene: Scene, camera: Camera): void;
}

export interface ThreeTaauAdapterOptionsV1 {
	readonly renderer: TaauCompatibleRendererV1;
	readonly scene: Scene;
	readonly camera: Camera;
	readonly resolutionScale?: number;
	/** Optional dependency override for deterministic unit testing. */
	readonly modules?: {
		RenderPipeline: new (renderer: any) => { outputNode: any; render(): void; dispose?(): void };
		pass: (scene: Scene, camera: Camera) => any;
		mrt: (spec: Record<string, any>) => any;
		output: any;
		velocity: any;
		taau: (beauty: any, depth: any, vel: any, camera: Camera) => any;
	};
}

export interface ThreeTaauAdapterV1 {
	readonly revision: typeof THREE_TAAU_ADAPTER_REVISION_V1;
	readonly mode: 'webgpu-taau' | 'fallback-direct';
	readonly fallbackReason: TaauFallbackReasonV1 | null;
	readonly resolutionScale: number;
	readonly resetCount: number;
	readonly lastResetReason: TaauResetReasonV1 | null;
	render(): void;
	resetTemporalHistory(reason: TaauResetReasonV1): void;
	setResolutionScale(scale: number): void;
	dispose(): void;
}

function assertScale(scale: number): number {
	if (!Number.isFinite(scale) || scale < 0.25 || scale > 1.0) {
		throw new RangeError(`TAAU_INVALID_RESOLUTION_SCALE:${scale}`);
	}
	return scale;
}

export async function createThreeTaauPipelineAdapterV1(
	options: ThreeTaauAdapterOptionsV1
): Promise<ThreeTaauAdapterV1> {
	let currentScale = assertScale(options.resolutionScale ?? DEFAULT_TAAU_RESOLUTION_SCALE_V1);
	let resetCount = 0;
	let lastResetReason: TaauResetReasonV1 | null = null;
	let disposed = false;

	const makeFallback = (fallbackReason: TaauFallbackReasonV1): ThreeTaauAdapterV1 => ({
		revision: THREE_TAAU_ADAPTER_REVISION_V1,
		mode: 'fallback-direct',
		fallbackReason,
		get resolutionScale() {
			return currentScale;
		},
		get resetCount() {
			return resetCount;
		},
		get lastResetReason() {
			return lastResetReason;
		},
		render() {
			if (disposed) return;
			options.renderer.render(options.scene, options.camera);
		},
		resetTemporalHistory(reason: TaauResetReasonV1) {
			resetCount += 1;
			lastResetReason = reason;
			(options.camera as Camera & { clearViewOffset?: () => void }).clearViewOffset?.();
		},
		setResolutionScale(scale: number) {
			currentScale = assertScale(scale);
			this.resetTemporalHistory('resize');
		},
		dispose() {
			disposed = true;
			(options.camera as Camera & { clearViewOffset?: () => void }).clearViewOffset?.();
		}
	});

	if (!options.renderer?.isWebGPURenderer) {
		return makeFallback('WEBGPU_UNAVAILABLE');
	}
	if (typeof options.renderer.samples === 'number' && options.renderer.samples > 0) {
		return makeFallback('TAAU_MSAA_UNSUPPORTED');
	}

	try {
		const mods =
			options.modules ??
			(await (async () => {
				const [webgpu, tsl, taauMod] = await Promise.all([
					import('three/webgpu'),
					import('three/tsl'),
					import('three/addons/tsl/display/TAAUNode.js')
				]);
				return {
					RenderPipeline: (webgpu as any).RenderPipeline,
					pass: (tsl as any).pass,
					mrt: (tsl as any).mrt,
					output: (tsl as any).output,
					velocity: (tsl as any).velocity,
					taau: (taauMod as any).taau
				};
			})());

		if (!mods.RenderPipeline || !mods.pass || !mods.mrt || !mods.taau) {
			return makeFallback('TAAU_INIT_FAILED');
		}

		const scenePass = mods.pass(options.scene, options.camera);
		scenePass.setResolutionScale(currentScale);
		scenePass.setMRT(mods.mrt({ output: mods.output, velocity: mods.velocity }));

		const temporalNode = mods.taau(
			scenePass.getTextureNode('output'),
			scenePass.getTextureNode('depth'),
			scenePass.getTextureNode('velocity'),
			options.camera
		);
		const pipeline = new mods.RenderPipeline(options.renderer);
		pipeline.outputNode = temporalNode;

		return {
			revision: THREE_TAAU_ADAPTER_REVISION_V1,
			mode: 'webgpu-taau',
			fallbackReason: null,
			get resolutionScale() {
				return currentScale;
			},
			get resetCount() {
				return resetCount;
			},
			get lastResetReason() {
				return lastResetReason;
			},
			render() {
				if (disposed) return;
				pipeline.render();
			},
			resetTemporalHistory(reason: TaauResetReasonV1) {
				resetCount += 1;
				lastResetReason = reason;
				// In three@0.186.1, TAAUNode seeds fresh history when _historyRenderTarget dimensions differ
				// from the drawing buffer size. Shrinking to 1x1 forces `needsRestart = true` on next frame.
				if (typeof temporalNode?.setSize === 'function') {
					temporalNode.setSize(1, 1);
				}
				if (typeof temporalNode?._sampleIndex === 'number') {
					temporalNode._sampleIndex = 0;
				}
				(options.camera as Camera & { clearViewOffset?: () => void }).clearViewOffset?.();
			},
			setResolutionScale(scale: number) {
				currentScale = assertScale(scale);
				scenePass.setResolutionScale(currentScale);
				this.resetTemporalHistory('resize');
			},
			dispose() {
				if (disposed) return;
				disposed = true;
				temporalNode?.dispose?.();
				scenePass?.dispose?.();
				pipeline?.dispose?.();
				(options.camera as Camera & { clearViewOffset?: () => void }).clearViewOffset?.();
			}
		};
	} catch {
		return makeFallback('TAAU_INIT_FAILED');
	}
}
