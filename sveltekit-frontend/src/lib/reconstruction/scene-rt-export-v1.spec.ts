// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createRtScene, primaryRays, raycastBvh } from '../webgpu/mbvh4-raytracer-v1.js';
import { LOOKS } from '../courtroom/n64/retro-shader.js';
import { convertSceneForRtV1 } from './scene-rt-convert-v1.js';
import { rtRayV1, rtViewFromCameraV1 } from './scene-rt-view-v1.js';
import { shadeRtFrameV1 } from './scene-rt-shade-v1.js';
import {
	SCENE_RAY_TRACE_DEFAULTS_V1,
	sceneRayTraceSettingsV1Schema,
	type SceneRayTraceSettingsV1
} from './scene-rt-settings-v1.js';
import { haltonJitter2DV1 } from '../webgpu/taau-resolve-v1.js';
import { orderedDither4V1, quantizeRetroV1, retroPostV1 } from './scene-rt-retro-post-v1.js';
import {
	createRtFrameRendererV1,
	resolveRtSizeV1,
	rtFrameRangeV1
} from './scene-rt-frame-renderer-v1.js';
import { renderRtExportBodyV1, renderRtFramesV1, type RtWorkerLikeV1 } from './scene-rt-export-client-v1.js';
import { encoderPoseAtV1 } from './scene-encoder-keyframes-v1.js';

const material = () => new THREE.MeshLambertMaterial({ color: '#ff0000' });

/** The encoder camera: 45 degrees vertical, on-screen aspect deliberately different from the output. */
function encoderCamera(at = 0) {
	const pose = encoderPoseAtV1(at);
	const camera = new THREE.PerspectiveCamera(pose.fov, 3, 0.1, 500);
	camera.position.set(...pose.position);
	camera.lookAt(...pose.lookAt);
	return camera;
}

function projectedPixel(camera: THREE.PerspectiveCamera, point: THREE.Vector3, width: number, height: number) {
	const own = camera.clone();
	own.aspect = width / height;
	own.updateProjectionMatrix();
	own.updateMatrixWorld(true);
	const ndc = point.clone().project(own);
	return { x: Math.floor(((ndc.x + 1) / 2) * width), y: Math.floor(((1 - ndc.y) / 2) * height) };
}

describe('camera conversion', () => {
	const width = 160;
	const height = 90;
	const vec = (v: readonly number[]) => new THREE.Vector3(v[0], v[1], v[2]);

	/** A parallel projection, off centre, whose extents do not match the output aspect. */
	function orthoCamera(at: number) {
		const pose = encoderPoseAtV1(at);
		const camera = new THREE.OrthographicCamera(-7, 13, 12, -8, 0.1, 500);
		camera.position.set(...pose.position);
		camera.lookAt(...pose.lookAt);
		return camera;
	}

	/** The three.js camera with the output aspect applied, independent of the module under test. */
	function outputCamera(source: THREE.PerspectiveCamera | THREE.OrthographicCamera) {
		const own = source.clone();
		if (own instanceof THREE.PerspectiveCamera) own.aspect = width / height;
		else {
			const cx = (own.left + own.right) / 2;
			const half = ((own.top - own.bottom) / 2) * (width / height);
			own.left = cx - half;
			own.right = cx + half;
		}
		own.updateProjectionMatrix();
		own.updateMatrixWorld(true);
		return own;
	}

	const cases = [0, 2500, 5000, 8000].flatMap((at) => [['perspective', at], ['orthographic', at]] as const);
	it.each(cases)('%s rays hit the pixels Vector3.project names (t=%i)', (kind, at) => {
		const source = kind === 'perspective' ? encoderCamera(at) : orthoCamera(at);
		const projection = source.projectionMatrix.clone();
		const own = outputCamera(source);
		const view = rtViewFromCameraV1(source, width, height);
		const ray = rtRayV1(view, width, height);
		const centre = vec(encoderPoseAtV1(at).lookAt);
		for (const offset of [[0.01, 0.01, 0.01], [3, 1, 0], [-4, 0, 2], [1, -1, -5]]) {
			const point = centre.clone().add(vec(offset));
			const ndc = point.clone().project(own);
			const x = Math.floor(((ndc.x + 1) / 2) * width);
			const y = Math.floor(((1 - ndc.y) / 2) * height);
			// Any point along that pixel's ray projects back onto the pixel centre.
			const { origin, dir } = ray(x + 0.5, y + 0.5);
			const back = vec(dir).multiplyScalar(20).add(vec(origin)).project(own);
			expect(((back.x + 1) / 2) * width).toBeCloseTo(x + 0.5, 6);
			expect(((1 - back.y) / 2) * height).toBeCloseTo(y + 0.5, 6);
			// And a patch a few pixels wide around the point is hit by it.
			const s = kind === 'perspective' ? point.distanceTo(own.position) * 0.03 : 0.5;
			const side = vec(view.right).multiplyScalar(s);
			const top = vec(view.up).multiplyScalar(s);
			const corner = (v: THREE.Vector3) => v.toArray() as [number, number, number];
			const patch = createRtScene([{
				a: corner(point.clone().sub(side).sub(top)),
				b: corner(point.clone().add(side).sub(top)),
				c: corner(point.clone().add(top)),
				material: 0
			}], [{ albedo: [1, 1, 1] }]);
			expect(raycastBvh(patch, origin, dir)).not.toBeNull();
		}
		expect(source.projectionMatrix.equals(projection)).toBe(true);
	});

	it('keeps orthographic rays parallel from different origins', () => {
		const ray = rtRayV1(rtViewFromCameraV1(orthoCamera(0), width, height), width, height);
		expect(ray(0, 0).dir).toEqual(ray(width, height).dir);
		expect(ray(0, 0).origin).not.toEqual(ray(width, height).origin);
	});

	it('matches the tracer pinhole for a level camera, and follows roll and straight-down views', () => {
		const pose = encoderPoseAtV1(0);
		const mine = rtRayV1(rtViewFromCameraV1(encoderCamera(0), width, height), width, height)(0.5, 0.5).dir;
		const tracer = primaryRays({ position: pose.position, target: pose.lookAt, verticalFovDegrees: pose.fov }, width, height);
		mine.forEach((v, i) => expect(v).toBeCloseTo(tracer[0]![i]!, 9));
		const down = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
		down.up.set(0, 0, -1);
		down.position.set(0, 20, 0);
		down.lookAt(0, 0, 0);
		expect(rtViewFromCameraV1(down, width, height).up[2]).toBeCloseTo(-1);
		down.rotateZ(0.5);
		expect(Math.abs(rtViewFromCameraV1(down, width, height).up[0])).toBeGreaterThan(0.4);
		expect(() => rtViewFromCameraV1(new THREE.Camera(), width, height)).toThrow('UNSUPPORTED');
	});

	it.each(['perspective', 'orthographic'])('respects near and far with reversed-Z depth (%s)', async (kind) => {
		const scene = new THREE.Scene();
		const wall = new THREE.Mesh(new THREE.PlaneGeometry(100, 100), material());
		wall.position.z = -10;
		scene.add(wall);
		const all = convertSceneForRtV1(scene, new THREE.PerspectiveCamera(), { width: 8, height: 8 });
		const rt = createRtScene(all.triangles, all.materials);
		for (const [near, far, hit] of [[0.1, 50, true], [11, 50, false], [0.1, 9, false], [9.9, 10.1, true]] as const) {
			const camera = kind === 'perspective'
				? new THREE.PerspectiveCamera(45, 1, near, far)
				: new THREE.OrthographicCamera(-5, 5, 5, -5, near, far);
			const view = rtViewFromCameraV1(camera, 8, 8);
			const out = await shade(rt, all.materials, view, view);
			// Corner pixels too: near and far are depths, not distances along the ray.
			expect([...out.depth].every((d) => (d > 0) === hit)).toBe(true);
			camera.updateMatrixWorld(true);
			const ndcZ = new THREE.Vector3(0, 0, -10).project(camera).z;
			if (hit) expect(out.depth[0]).toBeCloseTo(1 - (ndcZ * 0.5 + 0.5), 5);
		}
	});

	it('gives motion as previous minus current UV with a top-left origin', async () => {
		const scene = new THREE.Scene();
		const wall = new THREE.Mesh(new THREE.PlaneGeometry(100, 100), material());
		wall.position.z = -10;
		scene.add(wall);
		const camera = new THREE.PerspectiveCamera(90, 1, 0.1, 100);
		const all = convertSceneForRtV1(scene, camera, { width: 8, height: 8 });
		const rt = createRtScene(all.triangles, all.materials);
		const now = rtViewFromCameraV1(camera, 8, 8);
		expect((await shade(rt, all.materials, now, now)).motion.every((v) => Math.abs(v) < 1e-9)).toBe(true);
		// The camera moved right and up, so the wall moved left and down on screen.
		camera.position.set(1, 1, 0);
		const after = rtViewFromCameraV1(camera, 8, 8);
		const { motion } = await shade(rt, all.materials, after, now);
		// Half height at depth 10 is 10 units, so one unit is 0.05 of the image.
		expect(motion[0]).toBeCloseTo(0.05, 5);
		expect(motion[1]).toBeCloseTo(-0.05, 5);
	});
});

function shade(
	scene: ReturnType<typeof createRtScene>,
	materials: Parameters<typeof shadeRtFrameV1>[0]['materials'],
	view: Parameters<typeof shadeRtFrameV1>[0]['view'],
	previousView: Parameters<typeof shadeRtFrameV1>[0]['view'],
	settings: Partial<SceneRayTraceSettingsV1> = {},
	lightDirection?: [number, number, number]
) {
	return shadeRtFrameV1({
		scene, materials, view, previousView, lightDirection,
		width: 8, height: 8, sky: [0, 0, 0], jitterX: 0, jitterY: 0, seed: 1,
		settings: sceneRayTraceSettingsV1Schema.parse(settings)
	});
}

describe('settings', () => {
	it('has defaults and bounds', () => {
		expect(SCENE_RAY_TRACE_DEFAULTS_V1).toMatchObject({ shadows: true, samplesPerPixel: 1, bounces: 1 });
		for (const bad of [{ aoRadius: 0 }, { aoSamples: 33 }, { samplesPerPixel: 65 }, { bounces: 0 }, { mode: 'x' }]) {
			expect(sceneRayTraceSettingsV1Schema.safeParse(bad).success).toBe(false);
		}
	});

	it('toggles shadows, ambient occlusion, N64 textures and bounces', async () => {
		// A floor under a low ceiling, seen from between them.
		const plane = (y: number, tile?: 'speckle') => {
			const scene = new THREE.Scene();
			const mesh = new THREE.Mesh(new THREE.PlaneGeometry(40, 40).rotateX(-Math.PI / 2), material());
			mesh.position.y = y;
			scene.add(mesh);
			const camera = new THREE.PerspectiveCamera(90, 1);
			camera.position.y = y + 1;
			camera.rotation.x = -Math.PI / 2;
			return convertSceneForRtV1(scene, camera, { width: 8, height: 8, surfaceOf: () => ({ tile }) });
		};
		const floor = plane(0, 'speckle');
		const ceiling = plane(1.2);
		const triangles = [...floor.triangles, ...ceiling.triangles.map((t) => ({ ...t, material: 1 }))];
		const materials = [floor.materials[0]!, ceiling.materials[0]!];
		const rt = createRtScene(triangles, materials);
		const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
		camera.position.set(0, 1, 0);
		camera.lookAt(0, 0, -3);
		const view = rtViewFromCameraV1(camera, 8, 8);
		const red = async (settings: Partial<SceneRayTraceSettingsV1>) =>
			[...(await shade(rt, materials, view, view, { n64Textures: false, ...settings }, [0, 1, 0])).color].filter((_, i) => i % 4 === 0);
		const mean = (v: number[]) => v.reduce((a, b) => a + b) / v.length;
		const lit = mean(await red({ shadows: false }));
		const shadowed = mean(await red({}));
		expect(shadowed).toBeLessThan(lit);
		expect(mean(await red({ ambientOcclusion: true, aoRadius: 10, aoSamples: 32 }))).toBeLessThan(shadowed);
		expect(new Set(await red({ n64Textures: true, shadows: false })).size).toBeGreaterThan(1);
		expect(mean(await red({ bounces: 3, samplesPerPixel: 4 }))).not.toBe(shadowed);
	});
});

describe('scene conversion', () => {
	function fixture() {
		const scene = new THREE.Scene();
		scene.background = new THREE.Color('#102030');
		const group = new THREE.Group();
		group.position.set(1, 0, 0);
		scene.add(group);
		const instances = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.5, 2), material(), 3);
		const dummy = new THREE.Object3D();
		[[0, 0, -5], [0, 0, -40], [0, 0, -400]].forEach((at, i) => {
			dummy.position.set(at[0]!, at[1]!, at[2]!);
			dummy.updateMatrix();
			instances.setMatrixAt(i, dummy.matrix);
		});
		group.add(instances);
		const hidden = new THREE.Mesh(new THREE.BoxGeometry(), material());
		hidden.visible = false;
		scene.add(hidden);
		return { scene, instances };
	}
	const camera = () => new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 500);

	it('places instances in world space, by LOD, and accounts for every triangle', () => {
		const { scene, instances } = fixture();
		const before = instances.instanceMatrix.array.slice();
		const matrixWorld = instances.matrixWorld.clone();
		const out = convertSceneForRtV1(scene, camera(), { width: 320, height: 180 });
		const { report } = out;
		expect(report.units).toMatchObject({ total: 3, near: 1, dropped: 0 });
		expect(report.units.mid + report.units.far).toBe(2);
		const per = instances.geometry.getAttribute('position').count / 3;
		expect(report.sourceTriangles).toBe(3 * per);
		expect(report.keptTriangles).toBe(out.triangles.length);
		expect(report.keptTriangles).toBeLessThan(report.sourceTriangles);
		expect(Object.values(report.dropped).reduce((a, b) => a + b)).toBe(report.droppedTriangles);
		const xs = out.triangles.slice(0, per).flatMap((t) => [t.a[0], t.b[0], t.c[0]]);
		expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(1, 1);
		expect(instances.instanceMatrix.array).toEqual(before);
		expect(instances.matrixWorld.equals(matrixWorld)).toBe(true);
	});

	it('stays within the triangle and byte budgets and reports what was dropped', () => {
		const { scene } = fixture();
		for (const limit of [{ maxTriangles: 50 }, { maxBytes: 50 * 600 }]) {
			const { report } = convertSceneForRtV1(scene, camera(), { width: 320, height: 180, ...limit });
			expect(report.budgetTriangles).toBe(50);
			expect(report.keptTriangles).toBeLessThanOrEqual(50);
			expect(report.units.demotedForBudget + report.units.dropped).toBeGreaterThan(0);
			expect(report.keptTriangles + report.droppedTriangles).toBe(report.sourceTriangles);
		}
		const none = convertSceneForRtV1(scene, camera(), { width: 320, height: 180, maxTriangles: 0 });
		expect(none.triangles).toHaveLength(0);
		expect(none.report.dropped.budget).toBe(none.report.sourceTriangles);
	});

	it('culls off-screen objects, protects priority ones and leaves source geometry alone', () => {
		const { scene, instances } = fixture();
		const behind = new THREE.Mesh(new THREE.BoxGeometry(), material());
		behind.position.set(0, 0, 10);
		const evidence = new THREE.Mesh(new THREE.IcosahedronGeometry(0.5, 2), material());
		evidence.name = 'evidence';
		evidence.position.set(0, 0, -100);
		scene.add(behind, evidence);
		const before = instances.geometry.getAttribute('position').array.slice();
		const size = { width: 320, height: 180 };
		expect(convertSceneForRtV1(scene, camera(), { ...size, keepOffscreen: false }).report.dropped.offscreen).toBe(12);
		expect(convertSceneForRtV1(scene, camera(), size).report.dropped.offscreen).toBe(0);
		const per = evidence.geometry.getAttribute('position').count / 3;
		const isPriority = (o: THREE.Object3D) => o.name === 'evidence';
		const out = convertSceneForRtV1(scene, camera(), { ...size, isPriority, maxTriangles: per });
		expect(out.report.priority).toEqual({ units: 1, reducedOrDropped: 0 });
		expect(out.triangles).toHaveLength(per);
		expect(out.triangles[0]!.a[2]).toBeLessThan(-99);
		const tight = convertSceneForRtV1(scene, camera(), { ...size, isPriority, maxTriangles: per - 1 });
		expect(tight.report.priority.reducedOrDropped).toBe(1);
		expect(instances.geometry.getAttribute('position').array).toEqual(before);
	});

	it('gives hits on an instanced object', () => {
		const { scene } = fixture();
		const out = convertSceneForRtV1(scene, camera(), { width: 320, height: 180 });
		const rt = createRtScene(out.triangles, out.materials);
		expect(raycastBvh(rt, [1, 0, 0], [0, 0, -1])!.t).toBeCloseTo(4.5, 1);
	});
});

describe('retro post', () => {
	it('uses the LOOKS dither and leaves 32 levels', () => {
		const values = Array.from({ length: 16 }, (_, i) => orderedDither4V1(i % 4, Math.floor(i / 4)));
		expect(new Set(values).size).toBe(16);
		const flat = () => new Uint8ClampedArray(8 * 8 * 4).fill(132);
		const n64 = flat();
		quantizeRetroV1(n64, 8, 8, 'n64');
		const toon = flat();
		quantizeRetroV1(toon, 8, 8, 'toon');
		expect(LOOKS.toon.dither).toBe(0);
		expect(new Set(toon.filter((_, i) => i % 4 < 3)).size).toBe(1);
		expect(new Set(n64.filter((_, i) => i % 4 < 3)).size).toBeGreaterThan(1);
	});

	it('upscales and burns in the label; refuses frames too narrow for it', () => {
		const out = retroPostV1(new Float32Array(176 * 99 * 4), 176, 99, 320, 180, 'n64');
		expect(out).toHaveLength(320 * 180 * 4);
		expect(out.slice(-320 * 11 * 4).some((v, i) => i % 4 === 0 && v === 255)).toBe(true);
		expect(() => retroPostV1(new Float32Array(4 * 4 * 4), 4, 4, 160, 90, 'n64')).toThrow('TOO_SMALL');
	});
});

describe('frame renderer', () => {
	it('derives a low traced size from the look and validates the range', () => {
		expect(resolveRtSizeV1({})).toEqual({ width: 640, height: 360, traceWidth: 352, traceHeight: 198 });
		expect(resolveRtSizeV1({ width: 1280, height: 720, look: 'toy' })).toMatchObject({ traceWidth: 480, traceHeight: 270 });
		expect(() => resolveRtSizeV1({ width: 320, height: 181 })).toThrow('RT_INVALID_OUTPUT_SIZE');
		expect(rtFrameRangeV1({})).toHaveLength(240);
		expect(() => rtFrameRangeV1({ toFrame: 240 })).toThrow('RANGE');
	});

	it('covers clips from 8 to 20 seconds', () => {
		expect(rtFrameRangeV1({})).toHaveLength(240);
		expect(rtFrameRangeV1({ durationMs: 20000 })).toHaveLength(600);
		expect(rtFrameRangeV1({ durationMs: 8000, fps: 24 })).toHaveLength(192);
		expect(() => rtFrameRangeV1({ durationMs: 21000 })).toThrow('RT_DURATION_INVALID');
	});

	it('applies object animation before visibility, in both projections', async () => {
		const size = { width: 320, height: 180, traceWidth: 32, traceHeight: 18, settings: { shadows: false } };
		const keys = [{ t: 0, position: [5000, 0, 0] as [number, number, number], rotationYDeg: 0, scale: [1, 1, 1] as [number, number, number] }];
		const still = createRtFrameRendererV1(size);
		const away = createRtFrameRendererV1({ ...size, objectTransforms: { roads: keys } });
		const [a, b] = [(await still.render(0)).lod, (await away.render(0)).lod];
		expect(b.dropped.offscreen + b.dropped.beyondFar).toBeGreaterThan(a.dropped.offscreen + a.dropped.beyondFar);
		const flat = createRtFrameRendererV1({ ...size, orthographic: { viewHeight: 40 } });
		expect((await flat.render(30)).taau.depth.some((d) => d > 0)).toBe(true);
		expect(() => createRtFrameRendererV1({ objectTransforms: { nothing: keys } })).toThrow('UNKNOWN_TRANSFORM_TARGET');
		for (const renderer of [still, away, flat]) renderer.dispose();
	}, 60_000);

	it('renders the real encoder scene to RGBA and aborts', async () => {
		const renderer = createRtFrameRendererV1({ width: 320, height: 180, traceWidth: 32, traceHeight: 18 });
		const frame = await renderer.render(0);
		expect(frame.rgba).toHaveLength(320 * 180 * 4);
		expect(new Set(frame.rgba.slice(0, 320 * 100 * 4)).size).toBeGreaterThan(4);
		expect(frame.lod.keptTriangles).toBeLessThanOrEqual(20_000);
		expect(frame.lod.sourceTriangles).toBeGreaterThan(20_000);
		expect(frame.label).toContain('Demonstrative reconstruction');
		expect(frame.taau.color).toHaveLength(32 * 18 * 4);
		expect([frame.taau.jitterX, frame.taau.jitterY]).toEqual([0, 0]);
		expect(frame.taau.depth.some((d) => d > 0)).toBe(true);
		const jittered = createRtFrameRendererV1({
			width: 320, height: 180, traceWidth: 32, traceHeight: 18, settings: { taauUpscale: true }
		});
		const moving = (await jittered.render(30)).taau;
		expect({ jitterX: moving.jitterX, jitterY: moving.jitterY }).toEqual(haltonJitter2DV1(30));
		expect(moving.motion.some((v) => v !== 0)).toBe(true);
		expect(moving.motion.every(Number.isFinite)).toBe(true);
		jittered.dispose();
		const abort = new AbortController();
		abort.abort();
		await expect(renderer.render(1, abort.signal)).rejects.toThrow('aborted');
		renderer.dispose();
	}, 60_000);
});

describe('export client', () => {
	function fakeWorker(frames: number) {
		let sent = 0;
		const worker: RtWorkerLikeV1 & { terminated: boolean } = {
			onmessage: null,
			onerror: null,
			terminated: false,
			postMessage() {
				queueMicrotask(() => {
					const data = sent < frames ? { type: 'frame', frame: { frame: sent++ } } : { type: 'done' };
					worker.onmessage?.({ data } as MessageEvent);
				});
			},
			terminate() {
				worker.terminated = true;
			}
		};
		return worker;
	}

	it('concatenates encoded frames in order and terminates the worker', async () => {
		const worker = fakeWorker(3);
		const body = await renderRtExportBodyV1({}, {
			createWorker: () => worker,
			encode: async (f) => new Blob([String(f.frame)])
		});
		expect(await body.text()).toBe('012');
		expect(worker.terminated).toBe(true);
	});

	it('abort terminates the worker and rejects', async () => {
		const worker = fakeWorker(100);
		const abort = new AbortController();
		const seen: number[] = [];
		await expect(renderRtFramesV1({}, (f) => {
			seen.push(f.frame);
			abort.abort();
		}, { createWorker: () => worker, signal: abort.signal })).rejects.toThrow('aborted');
		expect(seen).toEqual([0]);
		expect(worker.terminated).toBe(true);
	});
});

/** `RT_MEASURE=1 npx vitest run <this file> -t measure` prints CPU seconds per frame. */
describe('measure', () => {
	it.skipIf(!process.env.RT_MEASURE)('measure real encoder scene', async () => {
		const full = { width: 320, height: 180, traceWidth: 320, traceHeight: 180 };
		const jobs = {
			'320x180 traced, defaults': full,
			'320x180 traced, no shadows, no textures': { ...full, settings: { shadows: false, n64Textures: false } },
			'320x180 traced, AO 8': { ...full, settings: { ambientOcclusion: true } },
			'320x180 traced, orthographic': { ...full, orthographic: { viewHeight: 40 } },
			'320x180 output n64 (176x99 traced)': { width: 320, height: 180 },
			'640x360 output n64 (352x198 traced, default job)': {}
		};
		for (const [name, job] of Object.entries(jobs)) {
			const renderer = createRtFrameRendererV1(job);
			await renderer.render(0);
			let total = 0;
			const frames = [0, 40, 75, 110, 150, 190, 239];
			for (const f of frames) {
				const start = performance.now();
				const out = await renderer.render(f);
				const ms = performance.now() - start;
				total += ms;
				console.log(name, 'frame', f, Math.round(ms), 'ms', JSON.stringify(out.timingsMs, (_, v) => typeof v === 'number' ? Math.round(v) : v), JSON.stringify(out.lod));
			}
			const mean = total / frames.length / 1000;
			console.log(name, `mean ${mean.toFixed(2)} s/frame; 241 frames ${((mean * 241) / 60).toFixed(1)} min`);
			renderer.dispose();
		}
	}, 900_000);
});
