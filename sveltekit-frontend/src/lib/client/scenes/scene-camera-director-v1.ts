/**
 * SceneCameraDirectorV1, deterministic `typewriterAtSourceTime`, and `makeBillboard` (v1).
 *
 * Six mutually exclusive camera policies:
 * - FOLLOW_ACTOR: smooth root-anchored tracking with wall collision pull-forward
 * - FIXED_ZONE: room-specific preset poses with explicit blend duration
 * - ORBIT_EDITOR: free OrbitControls / TransformControls editing
 * - ORTHOGRAPHIC: fixed-scale isometric room inspection
 * - SOURCE_LOCKED: reviewed source-camera intrinsics/extrinsics (never silently switches to cinematic)
 * - TIMELINE_CINEMATIC: deterministic clock-driven scripted camera motion
 */
import * as THREE from 'three';

export type SceneCameraPolicyV1 =
	| 'FOLLOW_ACTOR'
	| 'FIXED_ZONE'
	| 'ORBIT_EDITOR'
	| 'ORTHOGRAPHIC'
	| 'SOURCE_LOCKED'
	| 'TIMELINE_CINEMATIC';

export interface CameraPresetV1 {
	zoneId: string;
	position: [number, number, number];
	target: [number, number, number];
	fovDeg?: number;
}

export interface SceneCameraDirectorStateV1 {
	policy: SceneCameraPolicyV1;
	activeZoneId: string | null;
	sourcePoseCalibrated: boolean;
	sourcePoseLabel: string;
}

export class SceneCameraDirectorV1 {
	public state: SceneCameraDirectorStateV1;
	private readonly presets = new Map<string, CameraPresetV1>();
	private readonly focus = new THREE.Vector3();
	private readonly desired = new THREE.Vector3();
	private readonly direction = new THREE.Vector3();
	private readonly raycaster = new THREE.Raycaster();
	private readonly up = new THREE.Vector3(0, 1, 0);

	constructor(initialPolicy: SceneCameraPolicyV1 = 'ORBIT_EDITOR', presets: readonly CameraPresetV1[] = []) {
		this.state = {
			policy: initialPolicy,
			activeZoneId: null,
			sourcePoseCalibrated: false,
			sourcePoseLabel: 'UNREVIEWED_VIEWPORT',
		};
		for (const p of presets) this.presets.set(p.zoneId, p);
	}

	public setPolicy(nextPolicy: SceneCameraPolicyV1, options?: { allowExitSourceLock?: boolean }): void {
		if (this.state.policy === 'SOURCE_LOCKED' && nextPolicy === 'TIMELINE_CINEMATIC' && !options?.allowExitSourceLock) {
			throw new Error('SOURCE_LOCKED_CANNOT_SILENTLY_SWITCH_TO_CINEMATIC');
		}
		this.state.policy = nextPolicy;
	}

	public applySourceLockedPose(
		camera: THREE.PerspectiveCamera,
		pose: { position: [number, number, number]; target: [number, number, number]; calibrated: boolean; label: string },
	): void {
		this.state.policy = 'SOURCE_LOCKED';
		this.state.sourcePoseCalibrated = pose.calibrated;
		this.state.sourcePoseLabel = pose.calibrated ? pose.label : `UNCALIBRATED:${pose.label}`;
		camera.position.set(...pose.position);
		camera.lookAt(...pose.target);
		camera.updateMatrixWorld();
	}

	public applyFixedZone(camera: THREE.PerspectiveCamera, zoneId: string, blendAlpha = 1): void {
		const preset = this.presets.get(zoneId);
		if (!preset) throw new Error(`CAMERA_ZONE_NOT_FOUND:${zoneId}`);
		this.state.policy = 'FIXED_ZONE';
		this.state.activeZoneId = zoneId;
		const alpha = Math.max(0, Math.min(1, blendAlpha));
		this.desired.set(...preset.position);
		camera.position.lerp(this.desired, alpha);
		camera.lookAt(...preset.target);
	}

	public updateFollowCamera(
		camera: THREE.PerspectiveCamera,
		actorRoot: THREE.Object3D,
		colliders: readonly THREE.Object3D[],
		dt: number,
		yaw: number,
		options?: { deterministicSeek?: boolean },
	): void {
		actorRoot.getWorldPosition(this.focus);
		this.focus.y += 1.5;
		this.desired.set(0, 2.0, 4.5).applyAxisAngle(this.up, yaw).add(this.focus);
		this.direction.subVectors(this.desired, this.focus);
		const distance = this.direction.length();
		if (distance > 1e-6) {
			this.direction.normalize();
			this.raycaster.set(this.focus, this.direction);
			this.raycaster.far = distance;
			const hit = this.raycaster.intersectObjects([...colliders], true)[0];
			if (hit) {
				this.desired.copy(this.focus).addScaledVector(this.direction, Math.max(0.35, hit.distance - 0.2));
			}
		}
		if (options?.deterministicSeek) {
			camera.position.copy(this.desired);
		} else {
			const alpha = 1 - Math.exp(-8 * Math.min(Math.max(dt, 0), 0.05));
			camera.position.lerp(this.desired, alpha);
		}
		camera.lookAt(this.focus);
	}
}

export function makeBillboard(texture: THREE.Texture, width = 1, height = 1.4): THREE.Sprite {
	texture.colorSpace = THREE.SRGBColorSpace;
	const material = new THREE.SpriteMaterial({
		map: texture,
		transparent: true,
		depthTest: true,
		depthWrite: false,
	});
	const sprite = new THREE.Sprite(material);
	sprite.scale.set(width, height, 1);
	sprite.center.set(0.5, 0);
	return sprite;
}

export function typewriterAtSourceTime(
	text: string,
	sourceTimeMs: number,
	startMs: number,
	msPerCharacter = 40,
): string {
	const count = Math.max(0, Math.min(text.length, Math.floor((sourceTimeMs - startMs) / msPerCharacter)));
	return text.slice(0, count);
}
