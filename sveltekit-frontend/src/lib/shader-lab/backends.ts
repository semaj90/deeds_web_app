// Six ways to draw the lab shader. Three.js is loaded with the page because the look
// owner (retro-shader.ts) imports it; Babylon.js and PlayCanvas load only when picked.
// Each start function needs a canvas that no other backend has used.
import * as THREE from 'three';
import {
	makeRetroMaterial,
	applyLookToMaterial,
	warmRetroLook
} from '$lib/courtroom/n64/retro-shader.js';
import {
	BABYLON_FRAGMENT,
	RAW_FRAGMENT,
	RAW_VERTEX,
	SHADERS,
	WGSL,
	lookFor,
	shadePixels,
	type ShaderId
} from './shaders.js';
import type { Running } from './slot.js';

export type BackendId = 'three' | 'webgl2' | 'webgpu' | 'canvas2d' | 'babylon' | 'playcanvas';
export type StartOptions = {
	signal: AbortSignal;
	/** Errors that show up after the renderer has started. */
	onError: (message: string) => void;
};
type StartBackend = (
	canvas: HTMLCanvasElement,
	shader: ShaderId,
	options: StartOptions
) => Running | Promise<Running>;

export const WEBGPU_UNAVAILABLE = 'WebGPU is not available in this browser';

const hasWebGL2 = () => typeof WebGL2RenderingContext !== 'undefined';

/** Runs draw() every animation frame until stopped. draw() returns false to end the loop. */
function loop(draw: (ms: number) => boolean | void): () => void {
	let raf = 0;
	const tick = (ms: number) => {
		if (draw(ms) === false) return;
		raf = requestAnimationFrame(tick);
	};
	raf = requestAnimationFrame(tick);
	return () => cancelAnimationFrame(raf);
}

// Browsers cap live WebGL contexts, so give each one back instead of waiting for GC.
function releaseContext(gl: WebGL2RenderingContext | null) {
	gl?.getExtension('WEBGL_lose_context')?.loseContext();
}

const startThree: StartBackend = async (canvas, shader, { signal }) => {
	const renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
	renderer.setPixelRatio(1);
	renderer.setSize(canvas.width, canvas.height, false);
	const scene = new THREE.Scene();
	const camera = new THREE.PerspectiveCamera(45, canvas.width / canvas.height, 0.1, 50);
	camera.position.set(0, 0, 3);
	const material = makeRetroMaterial();
	applyLookToMaterial(material, SHADERS[shader].look);
	const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), material);
	scene.add(mesh);
	const release = () => {
		mesh.geometry.dispose();
		material.dispose();
		renderer.dispose();
		renderer.forceContextLoss();
	};
	// Disposing while compileAsync is still polling throws, so wait for it first.
	await warmRetroLook(renderer, camera, SHADERS[shader].look).catch(() => {});
	if (signal.aborted) {
		release();
		signal.throwIfAborted();
	}

	const stop = loop((ms) => {
		mesh.rotation.y = ms / 1500;
		renderer.render(scene, camera);
	});
	return {
		dispose() {
			stop();
			release();
		}
	};
};

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
	const s = gl.createShader(type);
	if (!s) throw new Error('createShader failed');
	gl.shaderSource(s, src);
	gl.compileShader(s);
	if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
		throw new Error(gl.getShaderInfoLog(s) ?? 'shader compile failed');
	}
	return s;
}

const startWebGL2: StartBackend = (canvas, shader) => {
	const gl = canvas.getContext('webgl2');
	if (!gl) throw new Error('WebGL2 context unavailable');
	const prog = gl.createProgram();
	if (!prog) throw new Error('createProgram failed');
	const vertex = compile(gl, gl.VERTEX_SHADER, RAW_VERTEX);
	const fragment = compile(gl, gl.FRAGMENT_SHADER, RAW_FRAGMENT);
	gl.attachShader(prog, vertex);
	gl.attachShader(prog, fragment);
	gl.linkProgram(prog);
	if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
		throw new Error(gl.getProgramInfoLog(prog) ?? 'program link failed');
	}
	const vao = gl.createVertexArray();
	const buf = gl.createBuffer();
	gl.bindVertexArray(vao);
	gl.bindBuffer(gl.ARRAY_BUFFER, buf);
	// One oversized triangle covers the viewport.
	gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
	const loc = gl.getAttribLocation(prog, 'aPos');
	gl.enableVertexAttribArray(loc);
	gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
	gl.useProgram(prog);

	const look = lookFor(shader);
	const uRes = gl.getUniformLocation(prog, 'uRes');
	const uTime = gl.getUniformLocation(prog, 'uTime');
	gl.uniform1f(gl.getUniformLocation(prog, 'uSteps'), look.steps);
	gl.uniform1f(gl.getUniformLocation(prog, 'uDither'), look.dither);

	const stop = loop((ms) => {
		gl.viewport(0, 0, canvas.width, canvas.height);
		gl.uniform2f(uRes, canvas.width, canvas.height);
		gl.uniform1f(uTime, ms / 1000);
		gl.drawArrays(gl.TRIANGLES, 0, 3);
	});
	return {
		dispose() {
			stop();
			gl.deleteShader(vertex);
			gl.deleteShader(fragment);
			gl.deleteProgram(prog);
			gl.deleteBuffer(buf);
			gl.deleteVertexArray(vao);
			releaseContext(gl);
		}
	};
};

const startCanvas2D: StartBackend = (canvas, shader) => {
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('2D canvas context unavailable');
	const { steps, dither } = lookFor(shader);
	const image = ctx.createImageData(canvas.width, canvas.height);
	const stop = loop((ms) => {
		shadePixels(image.data, image.width, image.height, ms / 1000, steps, dither);
		ctx.putImageData(image, 0, 0);
	});
	return { dispose: stop };
};

const startWebGPU: StartBackend = async (canvas, shader, { signal, onError }) => {
	const gpu = typeof navigator === 'undefined' ? undefined : navigator.gpu;
	if (!gpu) throw new Error(`${WEBGPU_UNAVAILABLE} (navigator.gpu is missing).`);
	const adapter = await gpu.requestAdapter();
	signal.throwIfAborted();
	if (!adapter) throw new Error(`${WEBGPU_UNAVAILABLE} (no GPU adapter).`);
	const device = await adapter.requestDevice();

	try {
		signal.throwIfAborted();
		const { ShaderCacheManager } = await import('$lib/webgpu/shader-cache-manager.js');
		// One manager per device: its cached modules die with the device.
		const cache = new ShaderCacheManager();
		await cache.initialize(device);
		const { shaderModule } = await cache.getShader('shader-lab-pattern', WGSL, {
			type: 'fragment',
			entryPoint: 'fs'
		});
		if (!shaderModule) throw new Error('WGSL module was not created');
		const format = gpu.getPreferredCanvasFormat() as GPUTextureFormat;
		const pipeline = await device.createRenderPipelineAsync({
			layout: 'auto',
			vertex: { module: shaderModule, entryPoint: 'vs' },
			fragment: { module: shaderModule, entryPoint: 'fs', targets: [{ format }] }
		});
		signal.throwIfAborted();

		const context = canvas.getContext('webgpu');
		if (!context) throw new Error(`${WEBGPU_UNAVAILABLE} (no canvas context).`);
		context.configure({ device, format, alphaMode: 'opaque' });
		const uniforms = device.createBuffer({
			size: 32,
			usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
		});
		const bindGroup = device.createBindGroup({
			layout: pipeline.getBindGroupLayout(0),
			entries: [{ binding: 0, resource: { buffer: uniforms } }]
		});
		const { steps, dither } = lookFor(shader);
		const values = new Float32Array([canvas.width, canvas.height, 0, steps, dither, 0, 0, 0]);

		device.addEventListener('uncapturederror', (event) => {
			onError(`WebGPU error: ${(event as GPUUncapturedErrorEvent).error.message}`);
		});
		device.lost.then((info) => {
			if (info.reason !== 'destroyed') onError(`WebGPU device lost: ${info.message}`);
		});

		const stop = loop((ms) => {
			values[2] = ms / 1000;
			device.queue.writeBuffer(uniforms, 0, values);
			const encoder = device.createCommandEncoder();
			const pass = encoder.beginRenderPass({
				colorAttachments: [
					{ view: context.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store' }
				]
			});
			pass.setPipeline(pipeline);
			pass.setBindGroup(0, bindGroup);
			pass.draw(3);
			pass.end();
			device.queue.submit([encoder.finish()]);
		});
		return {
			dispose() {
				stop();
				context.unconfigure();
				uniforms.destroy();
				cache.dispose();
				device.destroy();
			}
		};
	} catch (error) {
		device.destroy();
		throw error;
	}
};

const startBabylon: StartBackend = async (canvas, shader, { signal, onError }) => {
	const [{ Engine }, { EffectRenderer, EffectWrapper }] = await Promise.all([
		import('@babylonjs/core/Engines/engine.js'),
		import('@babylonjs/core/Materials/effectRenderer.js')
	]);
	signal.throwIfAborted();

	const engine = new Engine(canvas, false, {}, false);
	const renderer = new EffectRenderer(engine);
	const wrapper = new EffectWrapper({
		engine,
		name: 'shaderLab',
		fragmentShader: BABYLON_FRAGMENT,
		uniformNames: ['uRes', 'uTime', 'uSteps', 'uDither']
	});
	const { steps, dither } = lookFor(shader);
	let time = 0;
	wrapper.onApplyObservable.add(() => {
		wrapper.effect.setFloat2('uRes', engine.getRenderWidth(), engine.getRenderHeight());
		wrapper.effect.setFloat('uTime', time);
		wrapper.effect.setFloat('uSteps', steps);
		wrapper.effect.setFloat('uDither', dither);
	});

	engine.runRenderLoop(() => {
		const error = wrapper.effect.getCompilationError();
		if (error) {
			engine.stopRenderLoop();
			onError(`Babylon.js shader error: ${error}`);
			return;
		}
		time = performance.now() / 1000;
		renderer.render(wrapper);
	});
	return {
		dispose() {
			engine.stopRenderLoop();
			wrapper.dispose();
			renderer.dispose();
			engine.dispose();
			releaseContext(canvas.getContext('webgl2'));
		}
	};
};

const startPlayCanvas: StartBackend = async (canvas, shader, { signal, onError }) => {
	const pc = await import('playcanvas');
	signal.throwIfAborted();

	const device = new pc.WebglGraphicsDevice(canvas, { antialias: false });
	const program = new pc.Shader(device, {
		name: 'shader-lab',
		attributes: { aPos: pc.SEMANTIC_POSITION },
		vshader: RAW_VERTEX,
		fshader: RAW_FRAGMENT
	});
	const { steps, dither } = lookFor(shader);
	const size = new Float32Array([canvas.width, canvas.height]);
	device.scope.resolve('uRes').setValue(size);
	device.scope.resolve('uSteps').setValue(steps);
	device.scope.resolve('uDither').setValue(dither);
	const uTime = device.scope.resolve('uTime');

	const stop = loop((ms) => {
		uTime.setValue(ms / 1000);
		device.frameStart();
		pc.drawQuadWithShader(device, null, program);
		device.frameEnd();
		if (program.failed) {
			onError('PlayCanvas shader failed to compile; see the console.');
			return false;
		}
	});
	return {
		dispose() {
			stop();
			program.destroy();
			device.destroy();
			releaseContext(canvas.getContext('webgl2'));
		}
	};
};

export const BACKENDS: Record<
	BackendId,
	{ label: string; available: () => boolean; unavailable: string; start: StartBackend }
> = {
	three: {
		label: 'Three.js (WebGL)',
		available: hasWebGL2,
		unavailable: 'Three.js needs WebGL2, which this browser does not provide.',
		start: startThree
	},
	webgl2: {
		label: 'Raw WebGL2',
		available: hasWebGL2,
		unavailable: 'WebGL2 is not available in this browser.',
		start: startWebGL2
	},
	webgpu: {
		label: 'Raw WebGPU',
		available: () => typeof navigator !== 'undefined' && !!navigator.gpu,
		unavailable: `${WEBGPU_UNAVAILABLE}. Try a current Chrome or Edge on localhost or HTTPS.`,
		start: startWebGPU
	},
	canvas2d: {
		label: 'Canvas 2D (CPU)',
		available: () => true,
		unavailable: '2D canvas is not available in this browser.',
		start: startCanvas2D
	},
	babylon: {
		label: 'Babylon.js (WebGL)',
		available: hasWebGL2,
		unavailable: 'Babylon.js needs WebGL2, which this browser does not provide.',
		start: startBabylon
	},
	playcanvas: {
		label: 'PlayCanvas (WebGL)',
		available: hasWebGL2,
		unavailable: 'PlayCanvas needs WebGL2, which this browser does not provide.',
		start: startPlayCanvas
	}
};

export const BACKEND_IDS = Object.keys(BACKENDS) as BackendId[];

export function sourceFor(backend: BackendId): string {
	const glsl = `// Vertex\n${RAW_VERTEX}\n\n// Fragment\n${RAW_FRAGMENT}`;
	switch (backend) {
		case 'three':
			return '// Three.js path: src/lib/courtroom/n64/retro-shader.ts\n// makeRetroMaterial() + applyLookToMaterial(look) on a sphere.';
		case 'webgpu':
			return WGSL;
		case 'canvas2d':
			return `// CPU: shadePixels() in src/lib/shader-lab/shaders.ts\n${shadePixels.toString()}`;
		case 'babylon':
			return `// EffectWrapper fragment; Babylon supplies the fullscreen vertex shader.\n${BABYLON_FRAGMENT}`;
		default:
			return glsl;
	}
}
