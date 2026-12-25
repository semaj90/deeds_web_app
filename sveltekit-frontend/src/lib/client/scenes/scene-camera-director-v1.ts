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

export const SCENE_CAMERA_TRACK_MAX_KEYFRAMES_V1 = 600;
export interface SceneCameraTrackKeyframeV1 {
	sourceTimeUs: number;
	position: readonly [number, number, number];
	quaternion: readonly [number, number, number, number];
	fovDeg: number;
}
export interface SceneCameraTrackV1 {
	clockId: string;
	sourceRevision: string;
	keyframes: readonly SceneCameraTrackKeyframeV1[];
	/** Position path between keyframes. Omitted means straight lines, as before; rotation always slerps. */
	positionPath?: 'linear' | 'catmull-rom';
}
export interface EvaluatedSceneCameraPoseV1 extends SceneCameraTrackKeyframeV1 {
	interpolationAlpha: number;
}

/** Cubic through the keyframes with tangents in metres per microsecond, so uneven time gaps stay smooth. */
function catmullRomPosition(frames: readonly SceneCameraTrackKeyframeV1[], low: number, alpha: number): THREE.Vector3 {
	const a = frames[low]!;
	const b = frames[low + 1]!;
	const span = b.sourceTimeUs - a.sourceTimeUs;
	const tangent = (index: number, axis: number) => {
		const before = frames[Math.max(0, index - 1)]!;
		const after = frames[Math.min(frames.length - 1, index + 1)]!;
		return (after.position[axis]! - before.position[axis]!) / (after.sourceTimeUs - before.sourceTimeUs) * span;
	};
	const t2 = alpha * alpha;
	const t3 = t2 * alpha;
	const at = (axis: number) => (2 * t3 - 3 * t2 + 1) * a.position[axis]! + (t3 - 2 * t2 + alpha) * tangent(low, axis) +
		(3 * t2 - 2 * t3) * b.position[axis]! + (t3 - t2) * tangent(low + 1, axis);
	return new THREE.Vector3(at(0), at(1), at(2));
}

/** Evaluate an explicitly clock-bound camera track; no camera path is inferred from image content. */
export function evaluateSceneCameraTrackAtSourceTimeV1(
	track: SceneCameraTrackV1,
	clockId: string,
	sourceTimeUs: number
): EvaluatedSceneCameraPoseV1 {
	if (!track.clockId.trim() || track.clockId !== clockId || !track.sourceRevision.trim() ||
		!Number.isSafeInteger(sourceTimeUs) || sourceTimeUs < 0 ||
		track.keyframes.length < 2 || track.keyframes.length > SCENE_CAMERA_TRACK_MAX_KEYFRAMES_V1) {
		throw new Error('SCENE_CAMERA_TRACK_BINDING_INVALID');
	}
	for (let i = 0; i < track.keyframes.length; i++) {
		const frame = track.keyframes[i]!;
		if (!Number.isSafeInteger(frame.sourceTimeUs) || frame.sourceTimeUs < 0 ||
			(i > 0 && frame.sourceTimeUs <= track.keyframes[i - 1]!.sourceTimeUs) ||
			!frame.position.every(Number.isFinite) || !frame.quaternion.every(Number.isFinite) ||
			!Number.isFinite(frame.fovDeg) || frame.fovDeg <= 0 || frame.fovDeg >= 180 ||
			Math.hypot(...frame.quaternion) < 1e-8) {
			throw new Error('SCENE_CAMERA_TRACK_KEYFRAME_INVALID');
		}
	}
	const frames = track.keyframes;
	if (sourceTimeUs <= frames[0]!.sourceTimeUs) return { ...frames[0]!, sourceTimeUs, interpolationAlpha: 0 };
	if (sourceTimeUs >= frames[frames.length - 1]!.sourceTimeUs) return { ...frames[frames.length - 1]!, sourceTimeUs, interpolationAlpha: 1 };
	let low = 0;
	let high = frames.length - 1;
	while (low + 1 < high) {
		const mid = (low + high) >>> 1;
		if (frames[mid]!.sourceTimeUs <= sourceTimeUs) low = mid;
		else high = mid;
	}
	const a = frames[low]!;
	const b = frames[high]!;
	const alpha = (sourceTimeUs - a.sourceTimeUs) / (b.sourceTimeUs - a.sourceTimeUs);
	const position = track.positionPath === 'catmull-rom'
		? catmullRomPosition(frames, low, alpha)
		: new THREE.Vector3(...a.position).lerp(new THREE.Vector3(...b.position), alpha);
	const quaternion = new THREE.Quaternion(...a.quaternion).normalize()
		.slerp(new THREE.Quaternion(...b.quaternion).normalize(), alpha).normalize();
	return {
		sourceTimeUs,
		position: [position.x, position.y, position.z],
		quaternion: [quaternion.x, quaternion.y, quaternion.z, quaternion.w],
		fovDeg: THREE.MathUtils.lerp(a.fovDeg, b.fovDeg, alpha),
		interpolationAlpha: alpha
	};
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

	/** Apply a source-time pose only after the caller explicitly selected TIMELINE_CINEMATIC policy. */
	public applyTimelineQuaternionPose(camera: THREE.PerspectiveCamera, pose: EvaluatedSceneCameraPoseV1): void {
		if (this.state.policy !== 'TIMELINE_CINEMATIC') throw new Error('CAMERA_TIMELINE_POLICY_REQUIRED');
		camera.position.set(...pose.position);
		camera.quaternion.set(...pose.quaternion).normalize();
		camera.fov = pose.fovDeg;
		camera.updateProjectionMatrix();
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
