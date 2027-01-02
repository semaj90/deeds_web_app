import type { Camera, Scene } from 'three';
import { mrt, output, pass, velocity } from 'three/tsl';
import { RenderPipeline, type WebGPURenderer } from 'three/webgpu';
import { taau } from 'three/addons/tsl/display/TAAUNode.js';

export interface TaauRenderPipelineV1 {
	readonly renderScale: number;
	render(): void;
	reset(): void;
	dispose(): void;
}

/** Build Three.js' native TSL TAAU pipeline for the installed WebGPURenderer. */
export function createTaauRenderPipelineV1(
	renderer: WebGPURenderer,
	scene: Scene,
	camera: Camera,
	renderScale = 0.5
): TaauRenderPipelineV1 {
	if (!Number.isFinite(renderScale) || renderScale <= 0 || renderScale > 1) {
		throw new RangeError('TAAU render scale must be in (0, 1]');
	}
	const pipeline = new RenderPipeline(renderer);
	const scenePass = pass(scene, camera);
	scenePass.setResolutionScale(renderScale);
	scenePass.setMRT(mrt({ output, velocity }));
	const color = scenePass.getTextureNode('output');
	const depth = scenePass.getTextureNode('depth');
	const motion = scenePass.getTextureNode('velocity');
	let temporalUpscaler = taau(color, depth, motion, camera);
	pipeline.outputNode = temporalUpscaler;
	return {
		renderScale,
		render: () => pipeline.render(),
		reset: () => {
			temporalUpscaler.dispose();
			temporalUpscaler = taau(color, depth, motion, camera);
			pipeline.outputNode = temporalUpscaler;
			pipeline.needsUpdate = true;
		},
		dispose: () => {
			temporalUpscaler.dispose();
			pipeline.dispose();
		}
	};
}
