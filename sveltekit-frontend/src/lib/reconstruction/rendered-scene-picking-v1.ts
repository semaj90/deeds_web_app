/** Browser check for RND-06: do ray picks on the scene's GLB agree with the depth the renderer drew? Synthetic scenes only. */
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { objectObservationSchemaV1 } from '$lib/splat/object-observation-v1.js';
import { bindObservationToPlaceholderV1 } from '$lib/splat/observation-placeholder-binding-v1.js';
import { buildPlaceholderProxyV1 } from '$lib/splat/scene-placeholder-proxy-v1.js';
import { SpatialBvhManagerV1 } from '$lib/splat/spatial-bvh-manager-v1.js';
import { createShotStageThreeV1, loadShotActorModelV1 } from './cutscene-shots-three-v1.js';
import type { ShotV1 } from './cutscene-shots-v1.js';
import { floorDepthV1, renderMultiViewSceneV1, type OrbitViewV1, type PinholeV1 } from './multi-view-scene-three-v1.js';

const EDGE_PX = 0.1;

const cameraToWorld = (view: OrbitViewV1) => new THREE.Matrix4().set(...(view.transform_matrix.flat() as Parameters<THREE.Matrix4['set']>));

/** A ray through a pixel position, built only from the saved camera numbers. `axis` turns ray distance into camera-axis distance. */
function pixelRay(x: number, y: number, matrix: THREE.Matrix4, { fl_x, fl_y, cx, cy }: PinholeV1) {
	const local = new THREE.Vector3((x - cx) / fl_x, -(y - cy) / fl_y, -1);
	const axis = 1 / local.length();
	const origin = new THREE.Vector3().setFromMatrixPosition(matrix);
	return { raycaster: new THREE.Raycaster(origin, local.transformDirection(matrix)), axis };
}

export async function checkRenderedScenePickingV1(shot: ShotV1, options: { width: number; height: number; fovDeg: number; perRing: number; step: number }) {
	const model = await loadShotActorModelV1();
	const { intrinsics, views } = renderMultiViewSceneV1(shot, model, options);
	const stage = createShotStageThreeV1(shot.objects);
	stage.showActorModel(model);
	// onlyVisible is the default, so the hidden prism is left out and the GLB holds what was drawn.
	const glb = (await new GLTFExporter().parseAsync(stage.group, { binary: true })) as ArrayBuffer;
	stage.dispose();
	const { scene } = await new GLTFLoader().parseAsync(glb, '');
	scene.updateMatrixWorld(true);

	const bvh = new SpatialBvhManagerV1();
	const floorAt = (x: number, y: number, view: OrbitViewV1) => (floorDepthV1(x, y, view, intrinsics, 0) ?? Infinity) * 1000;
	const rays = views.flatMap((view) => {
		const depth = new DataView(Uint8Array.from(atob(view.depthMm), (c) => c.charCodeAt(0)).buffer);
		const matrix = cameraToWorld(view);
		const pixels = new Set<number>();
		for (const { predicted: [x0, y0, x1, y1] } of view.boxes)
			for (let y = Math.max(0, Math.floor(y0) - 4); y < Math.min(options.height, y1 + 4); y += options.step)
				for (let x = Math.max(0, Math.floor(x0) - 4); x < Math.min(options.width, x1 + 4); x += options.step) pixels.add(y * options.width + x);
		return [...pixels].map((pixel) => {
			const [x, y] = [pixel % options.width, Math.floor(pixel / options.width)];
			return { x, y, view, matrix, ...pixelRay(x + 0.5, y + 0.5, matrix, intrinsics), drawnMm: depth.getUint16(pixel * 2, true), floorMm: floorAt(x, y, view) };
		});
	});
	const plain = rays.map(({ raycaster }) => raycaster.intersectObject(scene, true)[0]?.distance ?? null);
	const inventory = bvh.build(scene);
	let objectHits = 0, bvhDisagrees = 0, edgePixels = 0;
	const depthDisagrees: { view: string; x: number; y: number; drawnMm: number; pickedMm: number }[] = [];
	const depthAt = (x: number, y: number, view: OrbitViewV1, matrix: THREE.Matrix4): number => {
		const { raycaster, axis } = pixelRay(x + 0.5, y + 0.5, matrix, intrinsics);
		return Math.min((bvh.raycast(raycaster)[0]?.distance ?? Infinity) * axis * 1000, floorAt(x, y, view));
	};
	rays.forEach(({ x, y, view, matrix, raycaster, axis, drawnMm, floorMm }, i) => {
		const hit = bvh.raycast(raycaster)[0]?.distance ?? null;
		if (hit === null ? plain[i] !== null : plain[i] === null || Math.abs(hit - plain[i]!) > 1e-5) bvhDisagrees++;
		if (hit !== null) objectHits++;
		const picked = Math.min(hit === null ? Infinity : hit * axis * 1000, floorMm);
		const drawn = drawnMm || Infinity;
		if (picked === drawn || Math.abs(picked - drawn) <= 5) return;
		// On an edge or steep face the answer changes within a fraction of a pixel. Elsewhere this is a real disagreement.
		const nearby = [picked, ...[-EDGE_PX, 0, EDGE_PX].flatMap((dx) => [-EDGE_PX, 0, EDGE_PX].map((dy) => depthAt(x + dx, y + dy, view, matrix)))];
		if (drawn >= Math.min(...nearby) - 5 && drawn <= Math.max(...nearby) + 5) edgePixels++;
		else depthDisagrees.push({ view: view.file_path, x, y, drawnMm, pickedMm: picked });
	});
	bvh.dispose();

	// Placeholders from each view's known boxes. The known distance supplies the scale the binding refuses to guess.
	const placeholders = { placed: 0, picked: 0, behindAnother: 0, wrong: 0, worstSidewaysM: 0 };
	const positions = Object.fromEntries(shot.objects.map(({ role, position }) => [role, new THREE.Vector3(...position)]));
	for (const view of views) {
		const matrix = cameraToWorld(view);
		const frame = new THREE.Group();
		frame.applyMatrix4(matrix);
		const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(view.png)));
		const meshes = view.boxes.map(({ role, predicted: box }, index) => {
			const truth = positions[role]!.clone().applyMatrix4(matrix.clone().invert());
			const observation = objectObservationSchemaV1.parse({
				observationId: `00000000-0000-4000-8000-00000000000${index + 1}`, evidenceId: '00000000-0000-4000-8000-000000000000',
				sourceSha256: `sha256:${[...digest].map((b) => b.toString(16).padStart(2, '0')).join('')}`, framePtsMs: 0,
				imageWidth: options.width, imageHeight: options.height, classLabel: role, detectionConfidence: 1, bboxXYXY: box,
				depthType: null, coordinateFrame: 'image', status: 'estimated'
			});
			const bound = bindObservationToPlaceholderV1(observation, { metresPerPixel: -truth.z / intrinsics.fl_x, groundContactPxY: box[3] });
			const { vertices, indices } = buildPlaceholderProxyV1(bound.radiusM, bound.depthM);
			const geometry = new THREE.BufferGeometry();
			geometry.setAttribute('position', new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(vertices, 8), 3, 0));
			geometry.setIndex(new THREE.BufferAttribute(indices, 1));
			const mesh = new THREE.Mesh(geometry);
			mesh.position.set(bound.position.xM, bound.position.yM! + bound.radiusM, truth.z);
			mesh.userData.observationId = bound.observationId;
			frame.add(mesh);
			placeholders.worstSidewaysM = Math.max(placeholders.worstSidewaysM, Math.abs(bound.position.xM - truth.x));
			return mesh;
		});
		bvh.build(frame);
		for (const mesh of meshes) {
			placeholders.placed++;
			const { x, y, z } = mesh.position;
			const { raycaster } = pixelRay(intrinsics.cx - (intrinsics.fl_x * x) / z, intrinsics.cy + (intrinsics.fl_y * y) / z, matrix, intrinsics);
			const found = bvh.raycast(raycaster)[0]?.object;
			if (found?.userData.observationId === mesh.userData.observationId) placeholders.picked++;
			else if (found && found.position.z > z) placeholders.behindAnother++;
			else placeholders.wrong++;
		}
		bvh.dispose();
		for (const mesh of meshes) mesh.geometry.dispose();
	}
	return { glbBytes: glb.byteLength, inventory, views: views.length, rays: rays.length, objectHits, bvhDisagrees, edgePixels, depthDisagrees, placeholders };
}
