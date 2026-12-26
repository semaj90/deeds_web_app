/**
 * Wire format and Three.js view of the compiler's forensic primitives (SCENE-NEED-03).
 *
 * Matrices travel as base64 little-endian float32, column-major 4x4. They stay in the
 * plan frame (Z up, metres); the returned group carries the one Z-up to Y-up rotation,
 * (x, y, z) -> (x, z, -y), the same floor convention as `scene-coordinate-frame-v1.ts`.
 *
 * What is drawn is illustration of supplied or annotated values, never a measurement.
 */
import * as THREE from 'three';

export interface InstanceBufferWireV1 {
	count: number;
	matricesF32LeBase64: string;
	ids: string[];
	evidenceIds: string[][];
}

export interface ForensicPrimitivesWireV1 {
	schema: 'atlas.forensic-primitives-wire.v1';
	frame: 'PLAN_Z_UP_METRES';
	label: 'ILLUSTRATION_NOT_MEASURED';
	/** The compile route has no case scope, so cited evidence ids are not looked up. */
	evidenceIdsVerified: false;
	/** Unit camera pyramid: apex, then four base corners. */
	viewPyramidVertices: readonly (readonly [number, number, number])[];
	markers: InstanceBufferWireV1;
	trajectoryCones: InstanceBufferWireV1;
	cameraViews: InstanceBufferWireV1;
	/** One unit quad (local z = 0, corners at +/-1) per camera view that states a near distance. */
	cameraNearPlanes: InstanceBufferWireV1;
	unplacedAnnotationCount: number;
}

export function decodeInstanceMatricesV1(buffer: InstanceBufferWireV1): Float32Array {
	const binary = atob(buffer.matricesF32LeBase64);
	if (binary.length !== buffer.count * 64 || buffer.ids.length !== buffer.count) {
		throw new Error('FORENSIC_BUFFER_SIZE_MISMATCH');
	}
	const view = new DataView(new ArrayBuffer(binary.length));
	for (let i = 0; i < binary.length; i += 1) view.setUint8(i, binary.charCodeAt(i));
	const out = new Float32Array(buffer.count * 16);
	for (let i = 0; i < out.length; i += 1) {
		out[i] = view.getFloat32(i * 4, true);
		if (!Number.isFinite(out[i])) throw new Error('FORENSIC_BUFFER_NOT_FINITE');
	}
	return out;
}

function instanced(
	name: string,
	geometry: THREE.BufferGeometry,
	material: THREE.Material,
	buffer: InstanceBufferWireV1,
): THREE.InstancedMesh {
	const mesh = new THREE.InstancedMesh(geometry, material, buffer.count);
	mesh.name = name;
	mesh.instanceMatrix.array.set(decodeInstanceMatricesV1(buffer));
	mesh.instanceMatrix.needsUpdate = true;
	mesh.userData = { ids: buffer.ids, evidenceIds: buffer.evidenceIds };
	mesh.computeBoundingBox();
	mesh.computeBoundingSphere();
	return mesh;
}

export interface ForensicPrimitivesViewV1 {
	group: THREE.Group;
	dispose(): void;
}

export function buildForensicPrimitivesGroupV1(
	wire: ForensicPrimitivesWireV1,
	markerRadiusM = 0.12,
): ForensicPrimitivesViewV1 {
	const pyramid = new THREE.BufferGeometry();
	pyramid.setAttribute('position', new THREE.Float32BufferAttribute(wire.viewPyramidVertices.flat(), 3));
	pyramid.setIndex([0, 2, 1, 0, 3, 2, 0, 4, 3, 0, 1, 4, 1, 2, 3, 1, 3, 4]);
	const see = (color: number, opacity: number) =>
		new THREE.MeshBasicMaterial({ color, opacity, transparent: true, depthWrite: false, side: THREE.DoubleSide });

	const group = new THREE.Group();
	group.name = 'forensic-primitives';
	group.rotation.x = -Math.PI / 2;
	const meshes = [
		instanced('markers', new THREE.SphereGeometry(markerRadiusM, 16, 12), new THREE.MeshBasicMaterial({ color: 0xf2c14e }), wire.markers),
		instanced('trajectory-cones', new THREE.ConeGeometry(1, 1, 24), see(0xe4572e, 0.3), wire.trajectoryCones),
		instanced('camera-views', pyramid, new THREE.MeshBasicMaterial({ color: 0x4ea8de, wireframe: true }), wire.cameraViews),
		instanced('camera-near-planes', new THREE.PlaneGeometry(2, 2), see(0x4ea8de, 0.35), wire.cameraNearPlanes),
	];
	group.add(...meshes);
	return {
		group,
		dispose() {
			for (const mesh of meshes) {
				mesh.geometry.dispose();
				(mesh.material as THREE.Material).dispose();
				mesh.dispose();
			}
		},
	};
}
