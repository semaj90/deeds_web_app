/** One still synthetic scene rendered from many known cameras, as input for a later 2D-to-splat test (RND-07). */
import * as THREE from 'three';
import { modelTriangleCountV1, createShotStageThreeV1 } from './cutscene-shots-three-v1.js';
import { worldVerticesV1, type FrameBoxV1 } from './cutscene-frames-three-v1.js';
import type { ShotV1 } from './cutscene-shots-v1.js';

export interface PinholeV1 { w: number; h: number; fl_x: number; fl_y: number; cx: number; cy: number }
export interface OrbitViewV1 { file_path: string; split: 'train' | 'test'; transform_matrix: number[][] }

const TARGET = new THREE.Vector3(0, 0.8, 0);
const FLOOR_SIZE = 9;
const RINGS = [{ height: 0.9, radius: 5 }, { height: 2.4, radius: 5 }, { height: 4.2, radius: 4 }];

export function pinholeV1(w: number, h: number, fovDeg: number): PinholeV1 {
	const focal = h / 2 / Math.tan(THREE.MathUtils.degToRad(fovDeg / 2));
	return { w, h, fl_x: focal, fl_y: focal, cx: w / 2, cy: h / 2 };
}

/** Rings of cameras facing the scene. Matrices are camera-to-world rows, OpenGL axes (looking down -Z). Every eighth view is held out. */
export function orbitViewsV1(perRing: number): OrbitViewV1[] {
	const camera = new THREE.PerspectiveCamera();
	return RINGS.flatMap(({ height, radius }, ring) => Array.from({ length: perRing }, (_, step) => {
		const angle = ((step + ring / RINGS.length) / perRing) * Math.PI * 2;
		camera.position.set(Math.cos(angle) * radius, height, Math.sin(angle) * radius);
		camera.lookAt(TARGET);
		camera.updateMatrixWorld(true);
		const index = ring * perRing + step;
		const e = camera.matrixWorld.toArray();
		return {
			file_path: `images/view-${String(index).padStart(4, '0')}.png`, split: index % 8 === 0 ? 'test' as const : 'train' as const,
			transform_matrix: [0, 1, 2, 3].map((row) => [0, 1, 2, 3].map((column) => e[column * 4 + row]!))
		};
	}));
}

/** Project with only the saved camera numbers, so a wrong matrix or focal length shows up against the pixels. */
export function projectWithSavedCameraV1(points: readonly THREE.Vector3[], view: OrbitViewV1, { w, h, fl_x, fl_y, cx, cy }: PinholeV1): FrameBoxV1 {
	const toCamera = new THREE.Matrix4().set(...(view.transform_matrix.flat() as Parameters<THREE.Matrix4['set']>)).invert();
	const box = new THREE.Box2();
	for (const point of points) {
		const { x, y, z } = point.clone().applyMatrix4(toCamera);
		if (z >= 0) throw new Error(`MULTI_VIEW_POINT_BEHIND_CAMERA:${view.file_path}`);
		box.expandByPoint(new THREE.Vector2(cx - (fl_x * x) / z, cy + (fl_y * y) / z));
	}
	box.intersect(new THREE.Box2(new THREE.Vector2(0, 0), new THREE.Vector2(w, h)));
	return [box.min.x, box.min.y, box.max.x, box.max.y];
}

/** Distance along the camera axis to the floor (y = 0) through a pixel centre, or null outside the floor. `margin` leaves out that many metres at its border. */
export function floorDepthV1(column: number, row: number, view: OrbitViewV1, { fl_x, fl_y, cx, cy }: PinholeV1, margin = 0.05): number | null {
	const direction = [(column + 0.5 - cx) / fl_x, -(row + 0.5 - cy) / fl_y, -1];
	const [x, y, z] = view.transform_matrix.slice(0, 3).map((m) => ({ step: m[0]! * direction[0]! + m[1]! * direction[1]! + m[2]! * direction[2]!, from: m[3]! }));
	const depth = -y!.from / y!.step;
	const inside = ({ step, from }: { step: number; from: number }) => Math.abs(from + step * depth) < FLOOR_SIZE / 2 - margin;
	return depth > 0 && inside(x!) && inside(z!) ? depth : null;
}

/** Seeded coloured tiles: a plain floor gives a splat trainer nothing to match between views. */
function createFloor(): THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> {
	const size = 64;
	const data = new Uint8Array(size * size * 4);
	let seed = 20261225;
	for (let i = 0; i < data.length; i++) {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		data[i] = i % 4 === 3 ? 255 : 50 + ((seed >>> 24) % 130);
	}
	const map = new THREE.DataTexture(data, size, size);
	map.colorSpace = THREE.SRGBColorSpace;
	map.magFilter = THREE.LinearFilter;
	map.minFilter = THREE.LinearMipmapLinearFilter;
	map.generateMipmaps = true;
	map.needsUpdate = true;
	const floor = new THREE.Mesh(new THREE.PlaneGeometry(FLOOR_SIZE, FLOOR_SIZE), new THREE.MeshBasicMaterial({ map }));
	floor.rotation.x = -Math.PI / 2;
	return floor;
}

/** Writes distance along the camera axis in metres. MeshDepthMaterial already handles skinned and instanced meshes. */
function createDistanceMaterial(): THREE.MeshDepthMaterial {
	const material = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
	material.onBeforeCompile = (shader) => {
		shader.fragmentShader = shader.fragmentShader.replace(/\}\s*$/, 'gl_FragColor = vec4(1.0 / gl_FragCoord.w, 0.0, 0.0, 1.0);\n}');
	};
	return material;
}

/** Browser only. Returns PNG data URLs, depth in whole millimetres (base64 uint16 little-endian, top row first, 0 = nothing there) plus, per object, the box from the saved camera and the box seen in a mask render. */
export function renderMultiViewSceneV1(shot: ShotV1, actorModel: THREE.Object3D, options: { width: number; height: number; fovDeg: number; perRing: number }) {
	const { width, height, fovDeg, perRing } = options;
	const intrinsics = pinholeV1(width, height, fovDeg);
	const stage = createShotStageThreeV1(shot.objects);
	stage.showActorModel(actorModel);
	const floor = createFloor();
	const scene = new THREE.Scene();
	const background = new THREE.Color(0x20252b);
	const sun = new THREE.DirectionalLight(0xffffff, 2);
	sun.position.set(3, 6, 4);
	scene.add(stage.group, floor, new THREE.HemisphereLight(0xffffff, 0x667788, 2), sun);
	scene.updateMatrixWorld(true);
	const propIndex = shot.objects.findIndex(({ role }) => role === 'prop');
	const prop = stage.group.children.find((child): child is THREE.InstancedMesh =>
		child instanceof THREE.InstancedMesh && (child.userData.objectIds as string[]).includes(shot.objects[propIndex]!.id))!;
	const instance = new THREE.Matrix4();
	prop.getMatrixAt((prop.userData.objectIds as string[]).indexOf(shot.objects[propIndex]!.id), instance);
	const actorPoints: THREE.Vector3[] = [];
	actorModel.traverse((node) => { if (node instanceof THREE.Mesh) actorPoints.push(...worldVerticesV1(node)); });
	const targets = [{ role: 'prop', object: prop as THREE.Object3D, points: worldVerticesV1(prop, instance) }, { role: 'actor', object: actorModel, points: actorPoints }];

	const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
	renderer.setPixelRatio(1);
	renderer.setSize(width, height, false);
	const camera = new THREE.PerspectiveCamera(fovDeg, width / height, 0.1, 100);
	const white = new THREE.MeshBasicMaterial({ color: 0xffffff });
	const pixels = new Uint8Array(width * height * 4);
	const distance = createDistanceMaterial();
	// No antialiasing: a blended edge would be a distance that exists nowhere in the scene.
	const depthTarget = new THREE.WebGLRenderTarget(width, height, { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
	const metres = new Float32Array(width * height * 4);
	const readDepth = (): string => {
		scene.background = null;
		scene.overrideMaterial = distance;
		renderer.setClearColor(0, 0);
		renderer.setRenderTarget(depthTarget);
		renderer.render(scene, camera);
		renderer.readRenderTargetPixels(depthTarget, 0, 0, width, height, metres);
		renderer.setRenderTarget(null);
		const bytes = new DataView(new ArrayBuffer(width * height * 2));
		for (let row = 0; row < height; row++) for (let column = 0; column < width; column++)
			bytes.setUint16((row * width + column) * 2, Math.round(metres[((height - 1 - row) * width + column) * 4]! * 1000), true);
		let text = '';
		for (let i = 0; i < bytes.byteLength; i += 0x8000) text += String.fromCharCode(...new Uint8Array(bytes.buffer, i, Math.min(0x8000, bytes.byteLength - i)));
		return btoa(text);
	};
	const seenBox = (): FrameBoxV1 => {
		const gl = renderer.getContext();
		gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
		const box: FrameBoxV1 = [Infinity, Infinity, -1, -1];
		for (let i = 0; i < pixels.length; i += 4) {
			if (pixels[i]! < 128) continue;
			const [x, y] = [(i / 4) % width, height - 1 - Math.floor(i / 4 / width)];
			box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x + 1); box[3] = Math.max(box[3], y + 1);
		}
		return box;
	};
	try {
		const views = orbitViewsV1(perRing).map((view) => {
			new THREE.Matrix4().set(...(view.transform_matrix.flat() as Parameters<THREE.Matrix4['set']>)).decompose(camera.position, camera.quaternion, camera.scale);
			camera.updateMatrixWorld(true);
			scene.background = background;
			scene.overrideMaterial = null;
			renderer.render(scene, camera);
			const png = renderer.domElement.toDataURL('image/png');
			const depthMm = readDepth();
			scene.background = new THREE.Color(0);
			scene.overrideMaterial = white;
			floor.visible = false;
			const boxes = targets.map(({ role, object, points }) => {
				for (const target of targets) target.object.visible = target.object === object;
				renderer.render(scene, camera);
				return { role, predicted: projectWithSavedCameraV1(points, view, intrinsics), seen: seenBox() };
			});
			floor.visible = true;
			for (const target of targets) target.object.visible = true;
			return { ...view, png, depthMm, boxes };
		});
		return { intrinsics, actorTriangles: modelTriangleCountV1(actorModel), views };
	} finally {
		actorModel.removeFromParent();
		stage.dispose();
		floor.geometry.dispose(); floor.material.map?.dispose(); floor.material.dispose(); white.dispose(); distance.dispose(); depthTarget.dispose();
		renderer.dispose();
	}
}
