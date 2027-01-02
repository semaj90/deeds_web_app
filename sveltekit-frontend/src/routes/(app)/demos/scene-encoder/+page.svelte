<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import * as THREE from 'three';
	import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
	import SceneCameraPanel from '$lib/components/reconstruction/SceneCameraPanel.svelte';
	import SceneKeyframePanel from '$lib/components/reconstruction/SceneKeyframePanel.svelte';
	import SceneKeyframeAnnotations from '$lib/components/reconstruction/SceneKeyframeAnnotations.svelte';
	import ScenePathKeyframePanel from '$lib/components/reconstruction/ScenePathKeyframePanel.svelte';
	import type { ScenePathKeyframeV1 } from '$lib/reconstruction/scene-keyframe-annotation-v1.js';
	import SceneExportDrawer from '$lib/components/reconstruction/SceneExportDrawer.svelte';
	import TaauToggle from '$lib/components/reconstruction/TaauToggle.svelte';
	import {
		applyEvaluatedCameraV1, cameraKeyTimeV1, cameraPathSamplerV1, cameraPointFromViewV1, frameBoundingBoxV1,
		splineToCameraTrackV1, timedCameraPointsV1,
		type CameraProjectionV1, type CameraSplinePointV1, type EvaluatedCameraV1, type SuggestedViewV1
	} from '$lib/reconstruction/scene-camera-spline-v1.js';
	import {
		createRenderCommandV1, defaultRenderSettingsV1, renderFeatureMaskV1, resolveRenderSettingsV1,
		type RenderCapabilitiesV1, type RenderResolutionV1
	} from '$lib/reconstruction/scene-render-contract-v1.js';
	import { sceneHeaderJsonV1, type SceneRenderReportV1 } from '$lib/reconstruction/scene-render-report-v1.js';
	import { lockSceneV1, initialEncoderSettingsV1, type EncoderSettingsV1 } from '$lib/reconstruction/scene-encoder-project-v1.js';
	import { createTaauRenderPipelineV1, type TaauRenderPipelineV1 } from '$lib/webgpu/taau-render-pipeline-v1.js';
	import AssetFactoryPacketPanel from '$lib/components/reconstruction/AssetFactoryPacketPanel.svelte';
	import PoseOverlay from '$lib/components/reconstruction/PoseOverlay.svelte';
	import { bindPoseRigV1, evaluatePoseV1, type BoundPoseRigV1, type PosePointV1 } from '$lib/characters/human-pose-anchors-v1.js';
	import SceneMediaScaffoldPanel from '$lib/components/reconstruction/SceneMediaScaffoldPanel.svelte';
	import SceneAudioTracks from '$lib/components/reconstruction/SceneAudioTracks.svelte';
	import SceneAssetDropPanel from '$lib/components/reconstruction/SceneAssetDropPanel.svelte';
	import SceneReliefPanel from '$lib/components/reconstruction/SceneReliefPanel.svelte';
	import KeyframeReliefPanel from '$lib/components/reconstruction/KeyframeReliefPanel.svelte';
	import SceneMotionPanel from '$lib/components/reconstruction/SceneMotionPanel.svelte';
	import SceneSplineHandles from '$lib/components/reconstruction/SceneSplineHandles.svelte';
	import { createMotionActorsV1 } from '$lib/reconstruction/scene-motion-actors-three-v1.js';
	import { closestMotionTimeAtScreenV1 } from '$lib/reconstruction/scene-motion-drag-v1.js';
	import { focusSceneObjectV1 } from '$lib/reconstruction/scene-object-focus-lod-v1.js';
	import { createRendererV1, type SceneRendererHandleV1 } from '$lib/reconstruction/scene-browser-runtime-v1.js';
	import { motionDemoV1, retimeMotionsV1, type SceneMotionBindingV1 } from '$lib/reconstruction/scene-motion-v1.js';
	import SceneLodPanel from '$lib/components/reconstruction/SceneLodPanel.svelte';
	import { buildSceneExportFormV1, type SceneAudioSelectionV1 } from '$lib/reconstruction/scene-audio-track-v1.js';
	import { lockSceneEditorBundleV1, readSceneEditorFileV1, type SceneEditorAssetReferenceV1 } from '$lib/reconstruction/scene-editor-bundle-v1.js';
	import type { SceneKeyframeAnnotationV1 } from '$lib/reconstruction/scene-keyframe-annotation-v1.js';
	import type { LoadedSceneAssetV1 } from '$lib/components/reconstruction/scene-asset-loader-three-v1.js';
	import type { SceneReliefMetaV1 } from '$lib/components/reconstruction/SceneReliefPanel.svelte';
	import { createEncoderPickerV1, encoderObjectIdV1, type EncoderPickV1, type MotionContactV1 } from '$lib/reconstruction/scene-encoder-picking-v1.js';
	import { buildEncoderSceneV1, ENCODER_LAYERS_V1, type EncoderLayerIdV1, type EncoderMaterialLookV1 } from '$lib/reconstruction/scene-encoder-scene-three-v1.js';
	import {
		SCENE_ENCODER_PIXEL_FIXTURE_V1, applyPixelBakeCellToTextureV1, createPixelSpriteTslMaterialV1, pixelBakeManifestV1Schema,
		selectPixelBakeCellV1, setPixelRepresentationV1, sha256HexV1,
		type PixelLightingProfileV1, type PixelRepresentationModeV1
	} from '$lib/reconstruction/scene-pixel-impostor-v1.js';
	import { buildGasStationPresetV1, PromptBlockoutPlanV1Schema, type PromptBlockoutPlanV1 } from '$lib/reconstruction/prompt-blockout-v1.js';
	import {
		buildBspFromCenteredBoxesV1,
		inspectBspCacheBudgetV1,
		retrieveBspVisibleCandidatesV1,
		type BspVisibleCandidateV1,
		walkBspIdsV1
	} from '$lib/spatial/bsp-tree-v1.js';
	import {
		buildCarPrefabV1,
		classifyWorldEnvironmentV1,
		inferCarSpecFromPromptV1
	} from '$lib/reconstruction/world-scene-taxonomy-v1.js';
	import {
		ENCODER_DURATION_MS_V1, ENCODER_FPS_V1, ENCODER_KEYFRAME_NAMES_V1, ENCODER_TRACK_V1,
		buildKeyframeDocumentV1, clampFrameV1, encoderFrameCountV1, encoderPoseAtV1, formatTimecodeV1,
		frameKeyTimeV1, frameToMsV1, gzipJsonV1, isEncoderDurationV1, isEncoderFpsV1, objectTransformAtV1,
		retimeKeysV1, vehiclePositionAtV1, type EncoderFpsV1, type ObjectTransformKeyV1
	} from '$lib/reconstruction/scene-encoder-keyframes-v1.js';

	let canvas: HTMLCanvasElement;
	let showPose = $state(false);
	let poseView = $state.raw({ width: 1, height: 1, figures: [] as PosePointV1[][] });
	let poseRigCount = $state(0);
	let frame = $state(0);
	let playing = $state(false);
	let hidden = $state<EncoderLayerIdV1[]>(['tiles']);
	let hiddenBlockoutIds = $state<string[]>([]);
	let thumbnails = $state<string[]>([]);
	let encodeStatus = $state('');
	let videoUrl = $state('');
	let exporting = $state(false);
	let gradeOn = $state(false);
	let grade = $state({ saturation: 1, brightness: 0, contrast: 1 });
	let renderError = $state('');
	let rendererBackend = $state<'initializing' | 'webgpu' | 'webgl2' | 'error'>('initializing');
	let blockoutPrompt = $state('');
	let isGeneratingBlockout = $state(false);
	let blockoutError = $state('');
	let blockoutMeta = $state<{ modelId: string; elapsedMs: number } | null>(null);
	let activeBlockout = $state<PromptBlockoutPlanV1 | null>(null);
	let streetAngle = $state(false);
	let materialLook = $state<EncoderMaterialLookV1>('flat');
	let materialStats = $state({ pages: 0, packedBytes: 0, decodedBytes: 0, cachedDecodedBytes: 0 });
	let audioSelection = $state<SceneAudioSelectionV1>({ tracks: [], files: [], errors: [], ready: true });
	let editAssets = $state<SceneEditorAssetReferenceV1[]>([]);
	let keyframeAnnotations = $state<SceneKeyframeAnnotationV1[]>([]);
	let pathKeyframes = $state<ScenePathKeyframeV1[]>([]);
	let importedAssetStatus = $state('');
	let pixelFixtureLoaded = $state(false);
	let pixelFixtureStatus = $state('Pixel LOD fixture not loaded. Synthetic Blender asset only.');
	let pixelLighting = $state<PixelLightingProfileV1>('day');
	let pixelRepresentation = $state<PixelRepresentationModeV1>('mesh');
	let loadPixelFixture: (mode?: PixelRepresentationModeV1, profile?: PixelLightingProfileV1) => Promise<void> = async () => {};
	let selectedPick = $state<EncoderPickV1 | null>(null);
	let sceneForLod = $state.raw<THREE.Scene | null>(null);
	let lodRevision = $state(0);
	let attachImportedAsset: (object: THREE.Object3D, assetId: string, dispose: () => void) => void = () => {};
	let pickScene = $state<(event: MouseEvent) => void>(() => {});

	let durationMs = $state(ENCODER_DURATION_MS_V1);
	let fps = $state<EncoderFpsV1>(ENCODER_FPS_V1);
	let keyTrack = $state.raw(ENCODER_TRACK_V1.keyframes);
	let splinePoints = $state.raw<CameraSplinePointV1[]>([]);
	let splineIndex = $state(0);
	let freeCamera = $state(false);
	let projection = $state<CameraProjectionV1>('perspective');
	let objectTracks = $state.raw<Record<string, ObjectTransformKeyV1[]>>({});
	let motions = $state.raw<SceneMotionBindingV1[]>([]);
	let showMotionPaths = $state(true);
	let motionPathDragEnabled = $state(false);
	let motionPathDragActor = $state('');
	let motionPathDragStatus = $state('');
	let setMotionPathDragMode: (enabled: boolean) => void = () => {};
	let handleCamera = $state.raw<THREE.Camera | null>(null);
	let contacts = $state.raw<MotionContactV1[]>([]);
	let pins = $state.raw<{ id: string; name: string; x: number; y: number; world: string }[]>([]);
	let motionTargets = $state.raw<{ id: string; x: number; y: number }[]>([]);
	let spatialRetrievalCandidates = $state.raw<BspVisibleCandidateV1[]>([]);
	let scanNote = $state('');
	let scanContacts = () => {};
	let framePaths = () => {};
	let editCameraPath = $state(false);
	let trackTarget = $state('');
	let trackOffset = $state({ x: 0, y: 0, z: 0, turn: 0, scale: 1 });
	let timelineError = $state('');
	let renderSettings = $state(defaultRenderSettingsV1());
	let drawerOpen = $state(false);
	let taauUnavailable = $state<string | null>(null);
	let importedCount = $state(0);
	let previewShown = $state(false);
	let receiptText = $state('');

	const frameCount = $derived(encoderFrameCountV1(durationMs, fps));
	const lastFrame = $derived(frameCount - 1);
	const ms = $derived(frameToMsV1(frame, durationMs, fps));
	/** One camera path drives preview, thumbnails and export. */
	const cameraSource = $derived(streetAngle ? 'street' : splinePoints.length >= 2 ? 'spline' : 'keyframes');
	const sampleSpline = $derived(splinePoints.length >= 2 ? cameraPathSamplerV1(splinePoints, durationMs) : null);
	function poseAt(at: number): EvaluatedCameraV1 {
		if (cameraSource === 'spline') return sampleSpline!(at);
		const p = streetAngle
			? { position: [10.5, 3.2, 13.5] as [number, number, number], lookAt: [0, 1.4, -1.0] as [number, number, number], fov: 50 }
			: encoderPoseAtV1(at, keyTrack, 'cubic-in-out', durationMs);
		const m = new THREE.Matrix4().lookAt(new THREE.Vector3(...p.position), new THREE.Vector3(...p.lookAt), new THREE.Vector3(0, 1, 0));
		const q = new THREE.Quaternion().setFromRotationMatrix(m);
		return {
			position: p.position, lookAt: p.lookAt, fov: p.fov, quaternion: [q.x, q.y, q.z, q.w], near: 0.1, far: 500,
			orthoHeight: 0, projection: 'perspective', keyIndex: 0
		};
	}
	const pose = $derived(poseAt(ms));
	const activeKeys = $derived<readonly { t: number }[]>(
		cameraSource === 'spline' ? timedCameraPointsV1(splinePoints, durationMs) : keyTrack
	);
	const frameOfTime = (t: number) => clampFrameV1(Math.round((t * fps) / 1000), durationMs, fps);
	const active = $derived(activeKeys.reduce((found, k, i) => (frameOfTime(k.t) <= frame ? i : found), 0));
	/** Position on the 30 fps key grid. The last frame stands for a key at the very end. */
	const gridFrame = $derived(frame >= lastFrame ? encoderFrameCountV1(durationMs) : Math.round((ms * ENCODER_FPS_V1) / 1000));
	const capabilities = $derived<RenderCapabilitiesV1>({
		rayTraceUnavailable: importedCount
			? 'Imported meshes are not part of the ray traced scene.'
			: cameraSource === 'spline' && splinePoints.some((p) => p.projection === 'orthographic')
				? 'The ray traced export has no orthographic spline camera.'
				: null,
		taauUnavailable: taauUnavailable ?? (cameraSource === 'spline' && splinePoints.some((p) => p.projection === 'orthographic')
			? 'TAAU supports the perspective camera only.'
			: null),
		taauAcceptsRayFrames: false
	});
	const activeEnvironment = $derived(activeBlockout ? classifyWorldEnvironmentV1(activeBlockout.prompt) : null);
	const activeCarSpec = $derived(activeBlockout ? inferCarSpecFromPromptV1(activeBlockout.prompt) : null);
	const activeCarPrefab = $derived(activeCarSpec ? buildCarPrefabV1(activeCarSpec) : null);
	const bspTree = $derived(
		activeBlockout
			? buildBspFromCenteredBoxesV1(
					activeBlockout.items.map((item) => ({
						id: item.id,
						position: item.position,
						size: item.size,
						illustrative: item.illustrative
					}))
				)
			: null
	);
	const bspReport = $derived(bspTree ? inspectBspCacheBudgetV1(bspTree) : null);
	const bspFrontToBack = $derived(
		bspTree ? walkBspIdsV1(bspTree, [pose.position[0], pose.position[2]], 'frontToBack') : []
	);
	const vec = (v: readonly number[]) => v.map((n) => n.toFixed(1)).join(', ');

	let draw: () => void = () => {};
	let drawThumbnails: () => void = () => {};
	let applyLayer: (id: EncoderLayerIdV1, visible: boolean) => void = () => {};
	let applyBlockout: (plan: PromptBlockoutPlanV1 | null) => void = () => {};
	let applyMaterialLook: (look: EncoderMaterialLookV1) => void = () => {};
	let setBlockoutItemVisible: (id: string, visible: boolean) => void = () => {};
	let setSceneryVisible: (visible: boolean) => void = () => {};
	let raf = 0;
	type RenderedExport = { body: Blob; report: SceneRenderReportV1 };
	let renderExportFrames: ((plan: RenderResolutionV1) => Promise<RenderedExport>) | null = null;
	let upscalePreview: () => Promise<void> = async () => {};
	let currentView: () => CameraSplinePointV1 | null = () => null;
	let setFreeCamera: (enabled: boolean) => void = () => {};
	let focusSelectedObject = $state<() => void>(() => {});
	let setProjection: (next: CameraProjectionV1) => void = () => {};
	let suggestView: (view: SuggestedViewV1) => void = () => {};
	let findTarget: (id: string) => THREE.Object3D | null = () => null;
	/** Rest transforms of objects that carry a track, so removing the track puts them back. */
	const rest = new Map<THREE.Object3D, { p: THREE.Vector3; y: number; s: THREE.Vector3 }>();

	onMount(() => {
		let setupCancelled = false;
		let unmountCleanup = () => {};
		void (async () => {
		let renderer: SceneRendererHandleV1['renderer'];
		try {
			const rendererHandle = await createRendererV1(canvas, { antialias: true, preferWebGPU: true });
			if (setupCancelled) { rendererHandle.renderer.dispose(); return; }
			renderer = rendererHandle.renderer;
			rendererBackend = rendererHandle.backend;
			canvas.dataset.rendererBackend = rendererHandle.backend;
			if (rendererHandle.fallbackReason) canvas.dataset.rendererFallbackReason = rendererHandle.fallbackReason;
		} catch (error) {
			rendererBackend = 'error';
			renderError = `WebGPU/WebGL2 initialization failed: ${error instanceof Error ? error.message : String(error)}`;
			return;
		}
		const built = buildEncoderSceneV1();
		let picker = createEncoderPickerV1(built.scene);
		const rebuildPicker = () => {
			picker.dispose();
			picker = createEncoderPickerV1(built.scene);
		};
		const actors = createMotionActorsV1(built.scene);
		const importedAssets = new Set<() => void>();
		const poseRigs: BoundPoseRigV1[] = [];
		let pixelMesh: THREE.Object3D | null = null;
		let pixelSprite: THREE.Sprite | null = null;
		let pixelTexture: THREE.Texture | null = null;
		const updatePixelCell = () => {
			if (!pixelSprite || !pixelTexture) return;
			const world = new THREE.Vector3();
			built.vehicle.getWorldPosition(world);
			const cell = selectPixelBakeCellV1({
				profile: pixelLighting,
				cameraPosition: viewCamera.position.toArray() as [number, number, number],
				objectPosition: world.toArray() as [number, number, number],
				objectRotationY: built.vehicle.rotation.y
			});
			applyPixelBakeCellToTextureV1(pixelTexture, cell);
			pixelSprite.userData.pixelBakeCell = cell;
		};
		loadPixelFixture = async (mode = pixelRepresentation, profile = pixelLighting) => {
			if (pixelFixtureLoaded) {
				pixelRepresentation = mode;
				pixelLighting = profile;
				built.setTimeOfDay(profile);
				if (pixelMesh && pixelSprite) setPixelRepresentationV1({ anchor: built.vehicle, mesh: pixelMesh, sprite: pixelSprite, mode });
				updatePixelCell();
				draw();
				pixelFixtureStatus = `car-red · ${mode} · ${profile} · 24 directional cells · synthetic`;
				return;
			}
			pixelFixtureStatus = 'Loading synthetic Blender car and verified sprite atlas…';
			let disposePending: (() => void) | null = null;
			try {
				const [manifestResponse, glbResponse, atlasResponse] = await Promise.all([
					fetch(SCENE_ENCODER_PIXEL_FIXTURE_V1.manifestPath),
					fetch(SCENE_ENCODER_PIXEL_FIXTURE_V1.glbPath),
					fetch(SCENE_ENCODER_PIXEL_FIXTURE_V1.atlasPath)
				]);
				if (!manifestResponse.ok || !glbResponse.ok || !atlasResponse.ok) throw new Error('Pixel fixture asset fetch failed');
				const manifest = pixelBakeManifestV1Schema.parse(await manifestResponse.json());
				if (manifest.sourceObjectId !== SCENE_ENCODER_PIXEL_FIXTURE_V1.objectId || manifest.conceptId !== SCENE_ENCODER_PIXEL_FIXTURE_V1.conceptId) {
					throw new Error('Pixel fixture identity mismatch');
				}
				const [glbBytes, atlasBytes] = await Promise.all([glbResponse.arrayBuffer(), atlasResponse.arrayBuffer()]);
				const glbSha256 = await sha256HexV1(glbBytes);
				const atlasSha256 = await sha256HexV1(atlasBytes);
				if (glbSha256 !== SCENE_ENCODER_PIXEL_FIXTURE_V1.glbSha256 || atlasSha256 !== SCENE_ENCODER_PIXEL_FIXTURE_V1.atlasSha256) {
					throw new Error('Pixel fixture SHA-256 mismatch');
				}
				const { loadSceneAssetObjectV1 } = await import('$lib/components/reconstruction/scene-asset-loader-three-v1.js');
				const loaded = await loadSceneAssetObjectV1({ format: 'glb', bytes: new Uint8Array(glbBytes) });
				disposePending = loaded.dispose;
				const car = loaded.object.getObjectByName(SCENE_ENCODER_PIXEL_FIXTURE_V1.objectId);
				if (!car) { loaded.dispose(); disposePending = null; throw new Error('Fixture car-red node missing from GLB'); }
				const visibleNodes = new Set<THREE.Object3D>();
				for (let node: THREE.Object3D | null = car; node; node = node.parent) visibleNodes.add(node);
				car.traverse((node) => visibleNodes.add(node));
				loaded.object.traverse((node) => { node.visible = visibleNodes.has(node); });
				loaded.object.updateMatrixWorld(true);
				const bounds = new THREE.Box3().setFromObject(car);
				const dimensions = bounds.getSize(new THREE.Vector3());
				const fitScale = 3.2 / Math.max(dimensions.x, dimensions.y, dimensions.z, 0.001);
				const center = bounds.getCenter(new THREE.Vector3());
				loaded.object.scale.setScalar(fitScale);
				loaded.object.position.set(-center.x * fitScale, -bounds.min.y * fitScale, -center.z * fitScale);
				loaded.object.userData.sceneObjectId = SCENE_ENCODER_PIXEL_FIXTURE_V1.objectId;
				loaded.object.userData.taxonomyId = SCENE_ENCODER_PIXEL_FIXTURE_V1.conceptId;
				loaded.object.userData.provenance = 'ILLUSTRATIVE_SYNTHETIC_FIXTURE';
				for (const child of [...built.vehicle.children]) child.removeFromParent();
				built.vehicle.userData.sceneObjectId = SCENE_ENCODER_PIXEL_FIXTURE_V1.objectId;
				built.vehicle.userData.taxonomyId = SCENE_ENCODER_PIXEL_FIXTURE_V1.conceptId;
				built.vehicle.add(loaded.object);
				pixelMesh = loaded.object;
				const bitmap = await createImageBitmap(new Blob([atlasBytes], { type: 'image/png' }));
				const atlasCanvas = document.createElement('canvas');
				atlasCanvas.width = bitmap.width;
				atlasCanvas.height = bitmap.height;
				const atlasContext = atlasCanvas.getContext('2d');
				if (!atlasContext || bitmap.width !== 512 || bitmap.height !== 192) { bitmap.close(); throw new Error('Expected a 512×192 sprite atlas'); }
				atlasContext.drawImage(bitmap, 0, 0);
				bitmap.close();
				pixelTexture = new THREE.CanvasTexture(atlasCanvas);
				pixelTexture.colorSpace = THREE.SRGBColorSpace;
				pixelTexture.magFilter = THREE.NearestFilter;
				pixelTexture.minFilter = THREE.NearestFilter;
				pixelTexture.generateMipmaps = false;
				const threeWebGpu = await import('three/webgpu');
				const pixelMaterial = createPixelSpriteTslMaterialV1(threeWebGpu, pixelTexture);
				pixelSprite = new THREE.Sprite(pixelMaterial as THREE.SpriteMaterial);
				pixelSprite.name = 'car-red-directional-impostor';
				pixelSprite.userData.sceneObjectId = SCENE_ENCODER_PIXEL_FIXTURE_V1.objectId;
				pixelSprite.userData.taxonomyId = SCENE_ENCODER_PIXEL_FIXTURE_V1.conceptId;
				pixelSprite.userData.provenance = 'ILLUSTRATIVE_SYNTHETIC_FIXTURE';
				pixelSprite.position.y = Math.max(0.8, dimensions.y * fitScale * 0.5);
				pixelSprite.scale.set(3.2, 3.2, 1);
				built.vehicle.add(pixelSprite);
				setPixelRepresentationV1({ anchor: built.vehicle, mesh: pixelMesh, sprite: pixelSprite, mode });
				pixelRepresentation = mode;
				pixelLighting = profile;
				built.setTimeOfDay(profile);
				pixelFixtureLoaded = true;
				editAssets = [...editAssets.filter((asset) => asset.assetId !== glbSha256.slice(0, 32)), {
					assetId: glbSha256.slice(0, 32), source: 'local-file', format: 'glb', name: 'street_fixture.glb',
					byteLength: glbBytes.byteLength, sha256: `sha256:${glbSha256}`, placement: 'fit-5-units-center-base-v1'
				}];
				importedAssets.add(() => {
					loaded.dispose();
					pixelTexture?.dispose();
					pixelSprite?.material.dispose();
				});
				disposePending = null;
				rebuildPicker();
				lodRevision += 1;
				updatePixelCell();
				draw();
				pixelFixtureStatus = `car-red · ${mode} · ${profile} · 24 directional cells · synthetic`;
			} catch (error) {
				if (disposePending) {
					pixelMesh?.removeFromParent();
					pixelSprite?.removeFromParent();
					pixelSprite?.material.dispose();
					pixelTexture?.dispose();
					pixelMesh = null;
					pixelSprite = null;
					pixelTexture = null;
					disposePending();
				}
				pixelFixtureStatus = `Pixel fixture load failed: ${error instanceof Error ? error.message : String(error)}`;
			}
		};
		const updatePose = () => {
			if (!showPose) return;
			const { clientWidth: width, clientHeight: height } = canvas;
			poseView = { width: width || 1, height: height || 1, figures: [...poseRigs, ...actors.rigs()].map((rig) => evaluatePoseV1(rig, viewCamera, width, height, built.scene)) };
		};
		sceneForLod = built.scene;
		attachImportedAsset = (object, assetId, dispose) => {
			object.userData.sceneAssetId = assetId;
			const bounds = new THREE.Box3().setFromObject(object);
			const size = bounds.getSize(new THREE.Vector3());
			const longest = Math.max(size.x, size.y, size.z, 0.001);
			object.scale.multiplyScalar(5 / longest);
			object.updateMatrixWorld(true);
			const fitted = new THREE.Box3().setFromObject(object);
			const center = fitted.getCenter(new THREE.Vector3());
			object.position.x -= center.x;
			object.position.y -= fitted.min.y;
			object.position.z -= center.z;
			// Stand on the highest scene surface under the drop point, ignoring earlier imports.
			const down = new THREE.Raycaster(new THREE.Vector3(0, 1000, 0), new THREE.Vector3(0, -1, 0));
			const floor = down.intersectObjects(built.scene.children.filter((child) => !child.userData.sceneAssetId), true)[0];
			if (floor) object.position.y += floor.point.y;
			built.scene.add(object);
			importedAssets.add(dispose);
			importedCount = importedAssets.size;
			const rig = bindPoseRigV1(object);
			if (rig) poseRigs.push(rig);
			rebuildPicker();
			lodRevision += 1;
			draw();
		};

		findTarget = (id) => {
			const [kind, name] = id.split('/');
			if (kind !== 'blockout') return built.scene.getObjectByName(name!) ?? null;
			let found: THREE.Object3D | null = null;
			built.scene.traverse((o) => { if (o.userData.blockoutId === name) found ??= o; });
			return found;
		};
		const animate = (at: number) => {
			if (actors.sync(motions)) {
				rebuildPicker();
				lodRevision += 1;
			}
			actors.pose(at);
			built.vehicle.position.set(...vehiclePositionAtV1(at, durationMs));
			for (const [object, r] of rest) {
				object.position.copy(r.p);
				object.rotation.y = r.y;
				object.scale.copy(r.s);
			}
			for (const [id, keys] of Object.entries(objectTracks)) {
				const object = findTarget(id);
				if (!object || !keys.length) continue;
				if (!rest.has(object)) rest.set(object, { p: object.position.clone(), y: object.rotation.y, s: object.scale.clone() });
				const t = objectTransformAtV1(keys, at);
				object.position.set(...t.position);
				object.rotation.y = THREE.MathUtils.degToRad(t.rotationYDeg);
				object.scale.set(...t.scale);
			}
		};

		const perspective = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 500);
		const orthographic = new THREE.OrthographicCamera(-16, 16, 9, -9, 0.1, 500);
		let viewCamera: THREE.PerspectiveCamera | THREE.OrthographicCamera = perspective;
		let taauPipeline: TaauRenderPipelineV1 | null = null;
		if (rendererBackend === 'webgpu') {
			try {
				taauPipeline = createTaauRenderPipelineV1(renderer, built.scene, perspective, 0.5);
				taauUnavailable = null;
			} catch (error) {
				taauUnavailable = `Three.js TAAUNode could not initialize: ${error instanceof Error ? error.message.slice(0, 180) : String(error).slice(0, 180)}`;
			}
		} else {
			taauUnavailable = 'Three.js TAAUNode requires the WebGPU renderer; this session selected WebGL2.';
		}
		let controls: OrbitControls | null = null;
		const size = new THREE.Vector2();
		const keyed = (at: number) => {
			const p = poseAt(at);
			const camera = p.projection === 'orthographic' ? orthographic : perspective;
			renderer.getSize(size);
			applyEvaluatedCameraV1(camera, p, size.x || 16, size.y || 9);
			return camera;
		};
		/** `free` shows the orbit camera. Thumbnails and export always pass false. */
		const render = (at: number, free = false) => {
			animate(at);
			if (!free) viewCamera = keyed(at);
			updatePixelCell();
			if (renderSettings.taauUpscale && taauPipeline && viewCamera === perspective) {
				try {
					taauPipeline.render();
					return;
				} catch (error) {
					renderSettings.taauUpscale = false;
					taauUnavailable = `Three.js TAAUNode render failed: ${error instanceof Error ? error.message.slice(0, 180) : String(error).slice(0, 180)}`;
				}
			}
			renderer.render(built.scene, viewCamera);
		};
		draw = () => {
			previewShown = false;
			scanNote = '';
			// Path guides belong to the editor view only; thumbnails and export never show them.
			actors.paths.visible = showMotionPaths;
			render(frameToMsV1(frame, durationMs, fps), freeCamera);
			actors.paths.visible = false;
			poseRigCount = poseRigs.length + actors.rigs().length;
			handleCamera = showMotionPaths && (motions.length || splinePoints.length) ? viewCamera.clone() : null;
			contacts = picker.contacts(actors.roots());
			pins = actors.landmarks().flatMap(({ objectId, name, world }) => {
				const p = world.clone().project(viewCamera);
				if (Math.abs(p.x) > 1 || Math.abs(p.y) > 1 || Math.abs(p.z) > 1) return [];
				return [{ id: objectId, name, x: 50 + p.x * 50, y: 50 - p.y * 50, world: world.toArray().join(',') }];
			});
			if (bspTree && activeBlockout?.items.length) {
				viewCamera.updateMatrixWorld(true);
				const projectionView = new THREE.Matrix4().multiplyMatrices(viewCamera.projectionMatrix, viewCamera.matrixWorldInverse);
				const frustum = new THREE.Frustum().setFromProjectionMatrix(projectionView);
				spatialRetrievalCandidates = retrieveBspVisibleCandidatesV1(
					bspTree,
					viewCamera.position.toArray() as [number, number, number],
					activeBlockout.items.flatMap((item) =>
						item.position && item.size ? [{ id: item.id, position: item.position, size: item.size }] : []
					),
					(item) => {
						const box = new THREE.Box3().setFromCenterAndSize(
							new THREE.Vector3(...item.position),
							new THREE.Vector3(...item.size.map(Math.abs) as [number, number, number])
						);
						return frustum.intersectsBox(box);
					},
					8
				);
			} else {
				spatialRetrievalCandidates = [];
			}
			motionTargets = actors.roots().flatMap((root) => {
				const p = root.getWorldPosition(new THREE.Vector3()).project(viewCamera);
				if (Math.abs(p.x) > 1 || Math.abs(p.y) > 1 || Math.abs(p.z) > 1) return [];
				return [{ id: String(root.userData.sceneMotionId ?? root.name), x: 50 + p.x * 50, y: 50 - p.y * 50 }];
			});
			updatePose();
		};

		scanContacts = () => {
			pause();
			const roots = actors.roots();
			const start = frame;
			let found = -1;
			try {
				for (let offset = 1; offset <= frameCount; offset++) {
					const f = (start + offset) % frameCount;
					animate(frameToMsV1(f, durationMs, fps));
					if (picker.contacts(roots).length) { found = f; break; }
				}
			} finally {
				seek(found < 0 ? start : found);
			}
			scanNote = found < 0 ? 'No proxy overlap across ' + frameCount + ' frames' : 'Overlap at frame ' + found;
		};

		const target = () => controls?.target ?? new THREE.Vector3(...poseAt(frameToMsV1(frame, durationMs, fps)).lookAt);
		const openControls = (lookAt: THREE.Vector3) => {
			controls?.dispose();
			controls = new OrbitControls(viewCamera, canvas);
			controls.target.copy(lookAt);
			controls.enabled = !motionPathDragEnabled;
			controls.update();
			controls.addEventListener('change', () => { if (freeCamera) draw(); });
		};
		currentView = () => cameraPointFromViewV1(viewCamera, target());
		setFreeCamera = (enabled) => {
			editCameraPath = false;
			const lookAt = target();
			freeCamera = enabled;
			if (enabled) openControls(lookAt);
			else {
				controls?.dispose();
				controls = null;
			}
			draw();
		};
		const placeFree = (point: CameraSplinePointV1) => {
			const ortho = point.projection === 'orthographic';
			viewCamera = ortho ? orthographic : perspective;
			renderer.getSize(size);
			applyEvaluatedCameraV1(viewCamera, {
				position: point.position, lookAt: point.lookAt, fov: point.fov ?? 45, near: 0.1, far: 500,
				orthoHeight: point.orthoHeight ?? 0, projection: point.projection ?? 'perspective', keyIndex: 0,
				quaternion: point.quaternion ?? poseAt(0).quaternion
			}, size.x || 16, size.y || 9);
			viewCamera.lookAt(...point.lookAt);
			freeCamera = true;
			openControls(new THREE.Vector3(...point.lookAt));
			draw();
		};
		let activeMotionDrag: { pointerId: number; objectId: string; originalFrame: number } | null = null;
		const interactionLayer = canvas.parentElement;
		if (!interactionLayer) throw new Error('Scene canvas interaction layer is missing');
		const finishMotionDrag = (cancel: boolean, pointerId?: number) => {
			const activeDrag = activeMotionDrag;
			if (!activeDrag || (pointerId !== undefined && pointerId !== activeDrag.pointerId)) return;
			activeMotionDrag = null;
			motionPathDragActor = '';
			if (interactionLayer.hasPointerCapture(activeDrag.pointerId)) interactionLayer.releasePointerCapture(activeDrag.pointerId);
			if (cancel) {
				seek(activeDrag.originalFrame);
				motionPathDragStatus = 'Path drag cancelled; playhead restored.';
			} else {
				motionPathDragStatus = `Placed ${activeDrag.objectId.slice(7)} at frame ${frame}.`;
			}
		};
		const beginMotionDrag = (event: PointerEvent, explicitObjectId?: string) => {
			if (!motionPathDragEnabled || exporting || event.button !== 0) return;
			event.preventDefault();
			event.stopImmediatePropagation();
			const rect = canvas.getBoundingClientRect();
			const raycaster = new THREE.Raycaster();
			raycaster.setFromCamera(new THREE.Vector2(
				((event.clientX - rect.left) / rect.width) * 2 - 1,
				-((event.clientY - rect.top) / rect.height) * 2 + 1
			), viewCamera);
			picker.refit();
			const hit = picker.pick(raycaster);
			const explicitTarget = explicitObjectId ?? (event.target instanceof Element ? event.target.closest<HTMLElement>('[data-motion-id]')?.dataset.motionId : undefined);
			const binding = explicitTarget
				? motions.find((motion) => motion.objectId === explicitTarget)
				: hit && motions.find((motion) => motion.objectId === hit.id);
			if ((!hit && !explicitTarget) || !binding) {
				motionPathDragStatus = hit ? `Hit ${hit.id}; grab a moving actor to seek along its path.` : 'Grab a moving actor to seek along its path.';
				return;
			}
			pause();
			if (hit) selectedPick = hit;
			activeMotionDrag = { pointerId: event.pointerId, objectId: binding.objectId, originalFrame: frame };
			motionPathDragActor = binding.objectId;
			interactionLayer.setPointerCapture(event.pointerId);
			motionPathDragStatus = `Dragging ${binding.objectId.slice(7)} along its existing path.`;
		};
		const beginLayerMotionDrag = (event: PointerEvent) => {
			if (!(event.target instanceof Node) || !interactionLayer.contains(event.target)) return;
			const target = event.target instanceof Element
				? event.target.closest<HTMLElement>('[data-motion-id]')?.dataset.motionId
				: undefined;
			beginMotionDrag(event, target);
		};
		const moveMotionDrag = (event: PointerEvent) => {
			const activeDrag = activeMotionDrag;
			if (!motionPathDragEnabled || !activeDrag || activeDrag.pointerId !== event.pointerId) return;
			event.preventDefault();
			event.stopImmediatePropagation();
			const binding = motions.find((motion) => motion.objectId === activeDrag.objectId);
			if (!binding) return;
			const rect = canvas.getBoundingClientRect();
			const nearest = closestMotionTimeAtScreenV1({ binding, camera: viewCamera, viewport: rect, clientX: event.clientX, clientY: event.clientY });
			if (!nearest) return;
			seek(Math.round((nearest.timeMs * fps) / 1000));
			motionPathDragStatus = `Dragging ${binding.objectId.slice(7)} · ${formatTimecodeV1(nearest.timeMs)} · ${nearest.distancePixels.toFixed(0)} px from path.`;
		};
		const endMotionDrag = (event: PointerEvent) => {
			if (!activeMotionDrag || activeMotionDrag.pointerId !== event.pointerId) return;
			event.preventDefault();
			event.stopImmediatePropagation();
			finishMotionDrag(false, event.pointerId);
		};
		const cancelMotionDrag = (event: PointerEvent) => finishMotionDrag(true, event.pointerId);
		const escapeMotionDrag = (event: KeyboardEvent) => {
			if (event.key !== 'Escape' || !activeMotionDrag) return;
			event.preventDefault();
			finishMotionDrag(true);
		};
		window.addEventListener('pointerdown', beginLayerMotionDrag, true);
		interactionLayer.addEventListener('pointermove', moveMotionDrag, true);
		interactionLayer.addEventListener('pointerup', endMotionDrag, true);
		interactionLayer.addEventListener('pointercancel', cancelMotionDrag, true);
		interactionLayer.addEventListener('lostpointercapture', cancelMotionDrag, true);
		window.addEventListener('keydown', escapeMotionDrag, true);
		setMotionPathDragMode = (enabled) => {
			if (enabled === motionPathDragEnabled) return;
			if (activeMotionDrag) finishMotionDrag(true);
			pause();
			motionPathDragEnabled = enabled;
			motionPathDragStatus = enabled ? 'Drag a moving actor to scrub its authored path.' : '';
			if (controls) controls.enabled = !enabled;
		};
		framePaths = () => {
			pause();
			const bounds = new THREE.Box3();
			for (const m of motions) for (const p of m.path.points) bounds.expandByPoint(new THREE.Vector3(...p));
			for (const key of splinePoints) bounds.expandByPoint(new THREE.Vector3(...key.position));
			try {
				const top = frameBoundingBoxV1(bounds.expandByScalar(2), 'top', {
					projection: 'orthographic', aspect: canvas.clientWidth / canvas.clientHeight
				});
				showMotionPaths = true;
				editCameraPath = true;
				projection = 'orthographic';
				placeFree(top);
			} catch (error) { timelineError = String(error); }
		};
		setProjection = (next) => {
			if (projection === next) return;
			const from = currentView()!;
			projection = next;
			const distance = new THREE.Vector3(...from.position).distanceTo(new THREE.Vector3(...from.lookAt));
			const height = 2 * distance * Math.tan(THREE.MathUtils.degToRad(from.fov ?? 45) / 2);
			placeFree({ ...from, projection: next, fov: 45, orthoHeight: next === 'orthographic' ? height : undefined });
		};
		suggestView = (view) => {
			const box = new THREE.Box3().setFromObject(built.vehicle).expandByScalar(6);
			placeFree(frameBoundingBoxV1(box, view, { projection, fov: 45, aspect: 16 / 9 }));
		};
		focusSelectedObject = () => {
			const pickedId = selectedPick?.id;
			if (!pickedId) return;
			let pickedObject: THREE.Object3D | null = null;
			built.scene.traverse((object) => {
				if (encoderObjectIdV1(object) !== pickedId) return;
				if (object.parent && encoderObjectIdV1(object.parent) === pickedId) return;
				pickedObject ??= object;
			});
			if (!pickedObject) return;
			pause();
			const focus = focusSceneObjectV1(pickedObject, {
				mode: 'evidence-inspection',
				view: 'isometric',
				projection: viewCamera instanceof THREE.OrthographicCamera ? 'orthographic' : 'perspective',
				fov: viewCamera instanceof THREE.PerspectiveCamera ? viewCamera.fov : 45,
				aspect: Math.max(canvas.clientWidth, 1) / Math.max(canvas.clientHeight, 1)
			});
			placeFree(focus.shot);
		};

		drawThumbnails = () => {
			const small = document.createElement('canvas');
			small.width = 320;
			small.height = 180;
			const context = small.getContext('2d');
			if (!context) return;
			const kept = viewCamera.clone() as typeof viewCamera;
			thumbnails = activeKeys.map((k) => {
				render(frameToMsV1(frameOfTime(k.t), durationMs, fps));
				context.drawImage(renderer.domElement, 0, 0, small.width, small.height);
				return small.toDataURL('image/jpeg', 0.85);
			});
			if (freeCamera) {
				viewCamera = kept instanceof THREE.OrthographicCamera ? orthographic.copy(kept) : perspective.copy(kept);
			}
			draw();
		};
		applyLayer = built.setLayer;
		applyBlockout = (plan) => {
			rest.clear();
			objectTracks = Object.fromEntries(Object.entries(objectTracks).filter(([id]) => !id.startsWith('blockout/')));
			trackTarget = '';
			materialStats = built.applyBlockoutPlan(plan);
			rebuildPicker();
			lodRevision += 1;
		};
		applyMaterialLook = (look) => { materialStats = built.setMaterialLook(look); };
		setBlockoutItemVisible = built.setBlockoutItemVisible;
		setSceneryVisible = built.setSceneryVisible;
		pickScene = (event) => {
			const rect = canvas.getBoundingClientRect();
			const pointer = new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
			const raycaster = new THREE.Raycaster();
			raycaster.setFromCamera(pointer, viewCamera);
			picker.refit();
			selectedPick = picker.pick(raycaster);
		};
		for (const { id } of ENCODER_LAYERS_V1) applyLayer(id, !hidden.includes(id));

		const resize = () => {
			const { clientWidth: w, clientHeight: h } = canvas;
			if (!w || !h) return;
			renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
			renderer.setSize(w, h, false);
			perspective.aspect = w / h;
			perspective.updateProjectionMatrix();
			draw();
		};
		const observer = new ResizeObserver(() => { if (!exporting) resize(); });

		let unmounted = false;

		const output = () => {
			observer.disconnect();
			renderer.setPixelRatio(1);
			renderer.setSize(1280, 720, false);
		};
		const restore = () => {
			observer.observe(canvas);
			resize();
		};
		const upscaled = async (at: number) => {
			if (!taauPipeline) throw new Error(taauUnavailable ?? 'Three.js TAAUNode is not ready');
			animate(at);
			const camera = keyed(at);
			if (!(camera instanceof THREE.PerspectiveCamera)) throw new Error('TAAU supports the perspective camera only');
			// A preview/export frame is a discontinuity, so begin with fresh temporal history.
			taauPipeline.reset();
			for (let sample = 0; sample < 8; sample++) taauPipeline.render();
		};
		upscalePreview = async () => {
			output();
			try {
				await upscaled(frameToMsV1(frame, durationMs, fps));
				previewShown = false;
			} finally {
				observer.observe(canvas);
			}
		};

		renderExportFrames = async (plan) => {
			const out = document.createElement('canvas');
			out.width = 1280;
			out.height = 720;
			const context = out.getContext('2d');
			if (!context) throw new Error('2D canvas is unavailable');
			const startedAt = performance.now();
			const applied = { ...plan.applied };
			const fallbacks = [...plan.fallbacks];
			const count = frameCount;
			const rate = fps;
			const clipMs = durationMs;
			const frames: Blob[] = [];
			const polygons = { triangles: 0, drawCalls: 0 };
			const toJpeg = () => new Promise<Blob>((resolve, reject) =>
				out.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Frame capture failed'))), 'image/jpeg', 0.9));
			const measure = () => {
				polygons.triangles = Math.max(polygons.triangles, renderer.info.render.triangles);
				polygons.drawCalls = Math.max(polygons.drawCalls, renderer.info.render.calls);
			};
			const n64Look = applied.n64Textures ? 'n64' : materialLook === 'n64' ? 'flat' : materialLook;
			let body: Blob | null = null;
			output();
			try {
				applyMaterialLook(n64Look);
				for (let f = 0; f < count; f++) {
					render(frameToMsV1(f, clipMs, rate));
					measure();
					if (applied.rayTraced) break;
					if (applied.taauUpscale) {
						try {
							await upscaled(frameToMsV1(f, clipMs, rate));
							context.drawImage(renderer.domElement, 0, 0);
						} catch (error) {
							// Restart at frame 0 so one clip never mixes two renderers.
							applied.taauUpscale = false;
							fallbacks.push({ feature: 'taauUpscale', reason: String(error instanceof Error ? error.message : error).slice(0, 240) });
							frames.length = 0;
							f = -1;
							continue;
						}
					} else {
						context.drawImage(renderer.domElement, 0, 0);
					}
					frames.push(await toJpeg());
					if (f % 15 === 0) encodeStatus = `Rendering frame ${f} of ${count}…`;
				}
				if (applied.rayTraced) {
					try {
						const { renderRtExportBodyV1 } = await import('$lib/reconstruction/scene-rt-export-client-v1.js');
						const { rayTraced: _r, taauUpscale: _t, ...tracer } = applied;
						body = await renderRtExportBodyV1({
							hiddenLayers: $state.snapshot(hidden), blockoutPlan: $state.snapshot(activeBlockout),
							hiddenBlockoutIds: $state.snapshot(hiddenBlockoutIds), materialLook: n64Look,
							keyframes: cameraSource === 'spline' ? splineToCameraTrackV1(splinePoints, clipMs).keyframes : keyTrack,
							easing: cameraSource === 'spline' ? 'linear' : 'cubic-in-out',
							cameraOverride: streetAngle ? { position: [10.5, 3.2, 13.5], lookAt: [0, 1.4, -1], fov: 50 } : undefined,
							objectTransforms: Object.fromEntries(Object.entries(objectTracks).map(([id, keys]) => [id.split('/')[1]!, keys])),
							width: 1280, height: 720, durationMs: clipMs, fps: rate, settings: tracer
						}, { onProgress: () => { encodeStatus = 'Ray tracing…'; } });
					} catch (error) {
						applied.rayTraced = false;
						applied.ambientOcclusion = false;
						applied.shadows = false;
						fallbacks.push({ feature: 'rayTraced', reason: String(error instanceof Error ? error.message : error).slice(0, 240) });
						for (let f = 0; f < count; f++) {
							render(frameToMsV1(f, clipMs, rate));
							context.drawImage(renderer.domElement, 0, 0);
							frames.push(await toJpeg());
						}
					}
				}
			} finally {
				applyMaterialLook(materialLook);
				restore();
			}
			body ??= new Blob(frames, { type: 'application/octet-stream' });
			const poseRecord = (f: number) => {
				const p = poseAt(frameToMsV1(f, clipMs, rate));
				return { ptsUs: Math.round((f * 1e6) / rate), position: p.position, lookAt: p.lookAt, fov: p.fov, orthoHeight: p.orthoHeight };
			};
			const heap = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize;
			return {
				body,
				report: {
					requested: plan.requested, applied,
					requestedMask: plan.requestedMask, appliedMask: renderFeatureMaskV1(applied),
					fallbacks, durationMs: clipMs, fps: rate, frameCount: count,
					cameraSource,
					cameraKeys: streetAngle ? [] : activeKeys.map((k, index) => ({ index, framePtsUs: Math.round((frameOfTime(k.t) * 1e6) / rate) })),
					firstPose: poseRecord(0), lastPose: poseRecord(count - 1),
					polygons,
					memory: {
						geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures,
						uploadBytes: body.size, jsHeapBytes: heap ?? null
					},
					timing: { renderMs: Math.round(performance.now() - startedAt) }
				}
			};
		};
		untrack(() => {
			observer.observe(canvas);
			resize();
			drawThumbnails();
		});

		unmountCleanup = () => {
			unmounted = true;
			window.removeEventListener('pointerdown', beginLayerMotionDrag, true);
			interactionLayer.removeEventListener('pointermove', moveMotionDrag, true);
			interactionLayer.removeEventListener('pointerup', endMotionDrag, true);
			interactionLayer.removeEventListener('pointercancel', cancelMotionDrag, true);
			interactionLayer.removeEventListener('lostpointercapture', cancelMotionDrag, true);
			window.removeEventListener('keydown', escapeMotionDrag, true);
			activeMotionDrag = null;
			motionPathDragEnabled = false;
			setMotionPathDragMode = () => {};
			cancelAnimationFrame(raf);
			observer.disconnect();
			controls?.dispose();
			taauPipeline?.dispose();
			draw = drawThumbnails = () => {};
			renderExportFrames = null;
			if (videoUrl) URL.revokeObjectURL(videoUrl);
			applyLayer = () => {};
			applyBlockout = () => {};
			applyMaterialLook = () => {};
			setBlockoutItemVisible = () => {};
			setSceneryVisible = () => {};
			attachImportedAsset = () => {};
			focusSelectedObject = () => {};
			pickScene = () => {};
			picker.dispose();
			actors.dispose();
			framePaths = scanContacts = () => {};
			sceneForLod = null;
			for (const dispose of importedAssets) dispose();
			importedAssets.clear();
			poseRigs.length = 0;
			rest.clear();
			built.dispose();
			renderer.dispose();
		};
		})();
		return () => {
			setupCancelled = true;
			unmountCleanup();
		};
	});

	/** Rescales camera and object keys to the new length. A refused edit changes nothing. */
	function setDuration(next: number) {
		timelineError = '';
		if (exporting || next === durationMs) return;
		try {
			if (!isEncoderDurationV1(next)) throw Error('Duration must be 8 to 20 whole seconds');
			const scale = next / durationMs;
			const track = retimeKeysV1(keyTrack, durationMs, next);
			const points = splinePoints.length
				? timedCameraPointsV1(splinePoints, durationMs).map((p) => ({ ...p, t: cameraKeyTimeV1(p.t * scale, fps) }))
				: [];
			if (points.some((p, i) => i > 0 && p.t <= points[i - 1]!.t)) throw Error('Two camera points would share a frame');
			const tracks = Object.fromEntries(Object.entries(objectTracks).map(([id, keys]) => [id, retimeKeysV1(keys, durationMs, next)]));
			const at = ms * scale;
			pause();
			keyTrack = track;
			splinePoints = points;
			motions = retimeMotionsV1(motions, durationMs, next);
			objectTracks = tracks;
			durationMs = next;
			frame = clampFrameV1(Math.round((at * fps) / 1000), next, fps);
			drawThumbnails();
		} catch (error) {
			timelineError = error instanceof Error ? error.message : String(error);
		}
	}

	function setFps(next: number) {
		if (exporting || !isEncoderFpsV1(next)) return;
		const at = ms;
		pause();
		fps = next;
		frame = clampFrameV1(Math.round((at * next) / 1000), durationMs, next);
		drawThumbnails();
	}

	function setSpline(points: CameraSplinePointV1[]) {
		splinePoints = points;
		drawThumbnails();
	}

	/** Moves the final camera key onto the last rendered frame. Times of the frames do not change. */
	function snapLastKey() {
		timelineError = '';
		const at = (lastFrame * 1000) / fps;
		try {
			if (splinePoints.length >= 2) {
				const points = timedCameraPointsV1(splinePoints, durationMs);
				const t = Math.floor(at);
				if (t <= points[points.length - 2]!.t) throw Error('The previous camera point is at or after the last frame');
				setSpline([...points.slice(0, -1), { ...points[points.length - 1]!, t }]);
			} else {
				const t = frameKeyTimeV1(Math.floor((at * ENCODER_FPS_V1) / 1000), durationMs);
				if (t <= keyTrack[keyTrack.length - 2]!.t) throw Error('The previous keyframe is at or after the last frame');
				keyTrack = [...keyTrack.slice(0, -1), { ...keyTrack[keyTrack.length - 1]!, t }];
				drawThumbnails();
			}
		} catch (error) {
			timelineError = error instanceof Error ? error.message : String(error);
		}
	}

	/** Replaces paths and camera with the 20 s demonstration. Physics stays off. */
	function loadMotionDemo() {
		const demo = motionDemoV1();
		pause();
		if (freeCamera) setFreeCamera(false);
		showMotionPaths = true;
		setDuration(demo.durationMs);
		if (durationMs !== demo.durationMs) return;
		motions = demo.motions;
		streetAngle = false;
		setSpline(demo.camera);
	}

	function addObjectKey() {
		const object = findTarget(trackTarget);
		if (!object) return;
		const r = rest.get(object) ?? { p: object.position.clone(), y: object.rotation.y, s: object.scale.clone() };
		rest.set(object, r);
		const t = frameKeyTimeV1(gridFrame, durationMs);
		const key: ObjectTransformKeyV1 = {
			t,
			position: [r.p.x + trackOffset.x, r.p.y + trackOffset.y, r.p.z + trackOffset.z],
			rotationYDeg: THREE.MathUtils.radToDeg(r.y) + trackOffset.turn,
			scale: [r.s.x * trackOffset.scale, r.s.y * trackOffset.scale, r.s.z * trackOffset.scale]
		};
		const keys = [...(objectTracks[trackTarget] ?? []).filter((k) => k.t !== t), key].sort((a, b) => a.t - b.t);
		if (keys.length > 16) return void (timelineError = 'At most 16 keys per object');
		objectTracks = { ...objectTracks, [trackTarget]: keys };
		draw();
	}

	function removeObjectTrack(id: string) {
		objectTracks = Object.fromEntries(Object.entries(objectTracks).filter(([key]) => key !== id));
		draw();
	}

	const trackTargets = $derived(
		activeBlockout
			? activeBlockout.items.map((i) => ({ id: 'blockout/' + i.id, label: i.label }))
			: ENCODER_LAYERS_V1.filter((l) => l.id !== 'fog' && l.id !== 'tiles').map((l) => ({ id: 'demo/' + l.id, label: l.label }))
	);

	/** Carried through from an opened project; this page has no editor for them. */
	let criticalFrames: number[] = [];

	/** The one serialisation of the editor, used for the scene revision hash and for the saved project. */
	function projectSettings(): EncoderSettingsV1 {
		return {
			...initialEncoderSettingsV1(),
			frame, streetAngle, hidden: $state.snapshot(hidden), hiddenBlockoutIds: $state.snapshot(hiddenBlockoutIds),
			blockoutPlan: $state.snapshot(activeBlockout), materialLook, criticalFrames,
			camera: { beatId: ENCODER_TRACK_V1.beatId, keyframes: keyTrack },
			...(splinePoints.length >= 2 ? { cameraSpline: splinePoints } : {}),
			...(pixelFixtureLoaded ? { pixelFixture: {
				objectId: SCENE_ENCODER_PIXEL_FIXTURE_V1.objectId,
				sourceSha256: SCENE_ENCODER_PIXEL_FIXTURE_V1.glbSha256,
				atlasSha256: SCENE_ENCODER_PIXEL_FIXTURE_V1.atlasSha256,
				profile: pixelLighting,
				representation: pixelRepresentation
			} } : {}),
			easing: 'cubic-in-out',
			objectTracks: Object.entries(objectTracks).map(([id, keys]) => ({ id, keys })),
			...(motions.length ? { motions } : {}),
			durationMs, fps
		};
	}

	/** Digest of the scene revision manifest, or undefined when the saved format cannot hold this scene. */
	async function manifestSha256(): Promise<string | undefined> {
		try {
			const { sha256 } = await lockSceneV1(projectSettings());
			return sha256.replace(/^sha256:/, '');
		} catch {
			return undefined;
		}
	}

	async function previewUpscale() {
		if (exporting) return;
		exporting = true;
		pause();
		try {
			createRenderCommandV1({
				type: 'UPSCALE_PREVIEW', frame, sceneRevision: (await manifestSha256()) ?? 'unsaved',
				durationMs, fps, settings: $state.snapshot(renderSettings)
			});
			await upscalePreview();
			drawerOpen = false;
			encodeStatus = 'TAAU preview of the current frame. Any edit returns to the live view.';
		} catch (error) {
			encodeStatus = error instanceof Error ? error.message : String(error);
		} finally {
			exporting = false;
		}
	}

	function seek(next: number) {
		pause();
		frame = clampFrameV1(next, durationMs, fps);
		draw();
	}

	const seekGrid = (grid: number) => seek(Math.round((grid * fps) / ENCODER_FPS_V1));

	function stepKey(direction: -1 | 1) {
		const marks = activeKeys.map((k) => frameOfTime(k.t));
		const found = direction === 1 ? marks.find((f) => f > frame) : [...marks].reverse().find((f) => f < frame);
		seek(found ?? marks[direction === 1 ? marks.length - 1 : 0]!);
	}

	function pause() {
		playing = false;
		cancelAnimationFrame(raf);
	}

	function togglePlay() {
		if (playing) return pause();
		const from = frame >= lastFrame ? 0 : frame;
		let start: number | null = null;
		playing = true;
		const tick = (now: number) => {
			start ??= now;
			const next = clampFrameV1(from + ((now - start) * fps) / 1000, durationMs, fps);
			if (next !== frame) {
				frame = next;
				draw();
			}
			if (next >= lastFrame) playing = false;
			else raf = requestAnimationFrame(tick);
		};
		raf = requestAnimationFrame(tick);
	}

	function setHidden(next: EncoderLayerIdV1[]) {
		hidden = next;
		for (const { id } of ENCODER_LAYERS_V1) applyLayer(id, !next.includes(id));
		const hideScenery = (['trees', 'grass', 'hills', 'clouds'] as const).every((id) => next.includes(id));
		setSceneryVisible(!hideScenery);
		drawThumbnails();
	}

	async function generateBlockout(event?: SubmitEvent) {
		event?.preventDefault();
		const trimmed = blockoutPrompt.trim();
		if (trimmed.length < 3) {
			blockoutError = 'Describe the scene in at least 3 characters.';
			return;
		}
		blockoutError = '';
		isGeneratingBlockout = true;
		try {
			const res = await fetch('/api/reconstruction/blockout', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ prompt: trimmed })
			});
			const payload = (await res.json().catch(() => null)) as {
				ok?: boolean;
				modelId?: string | null;
				elapsedMs?: number;
				plan?: PromptBlockoutPlanV1 | null;
				error?: string | null;
			} | null;
			if (!res.ok || !payload?.ok || !payload.plan) {
				blockoutError = payload?.error ?? `Blockout generation failed (HTTP ${res.status}).`;
				return;
			}
			const plan = PromptBlockoutPlanV1Schema.parse(payload.plan);
			activeBlockout = plan;
			hiddenBlockoutIds = [];
			blockoutMeta = { modelId: payload.modelId ?? payload.plan.modelId, elapsedMs: payload.elapsedMs ?? 0 };
			applyBlockout(plan);
			drawThumbnails();
		} catch (err) {
			blockoutError = err instanceof Error ? err.message : 'Unable to reach /api/reconstruction/blockout.';
		} finally {
			isGeneratingBlockout = false;
		}
	}

	function loadGasStation() {
		const plan = buildGasStationPresetV1();
		activeBlockout = plan;
		blockoutError = '';
		blockoutMeta = { modelId: plan.modelId, elapsedMs: 0 };
		hiddenBlockoutIds = [];
		streetAngle = true;
		applyBlockout(plan);
		setMaterialLook('n64');
	}

	function setMaterialLook(look: EncoderMaterialLookV1) {
		materialLook = look;
		applyMaterialLook(look);
		drawThumbnails();
	}

	function resetBlockout() {
		activeBlockout = null;
		hiddenBlockoutIds = [];
		blockoutMeta = null;
		blockoutError = '';
		streetAngle = false;
		applyBlockout(null);
		drawThumbnails();
	}

	function toggleBlockoutItem(id: string) {
		const isHidden = hiddenBlockoutIds.includes(id);
		hiddenBlockoutIds = isHidden
			? hiddenBlockoutIds.filter((item) => item !== id)
			: [...hiddenBlockoutIds, id];
		setBlockoutItemVisible(id, isHidden);
		drawThumbnails();
	}

	function toggleStreetAngle() {
		streetAngle = !streetAngle;
		drawThumbnails();
	}

	const toggle = (id: EncoderLayerIdV1) =>
		setHidden(hidden.includes(id) ? hidden.filter((h) => h !== id) : [...hidden, id]);
	const illustrativeIds = ENCODER_LAYERS_V1.filter((l) => l.illustrative).map((l) => l.id);
	const sceneryOff = $derived(
		activeBlockout
			? activeBlockout.items.some((i) => i.illustrative) &&
				activeBlockout.items.filter((i) => i.illustrative).every((i) => hiddenBlockoutIds.includes(i.id))
			: illustrativeIds.every((id) => hidden.includes(id))
	);
	const toggleScenery = () => {
		if (activeBlockout) {
			const ids = activeBlockout.items.filter((i) => i.illustrative).map((i) => i.id);
			const show = sceneryOff;
			hiddenBlockoutIds = show
				? hiddenBlockoutIds.filter((id) => !ids.includes(id))
				: [...new Set([...hiddenBlockoutIds, ...ids])];
			for (const id of ids) setBlockoutItemVisible(id, show);
			drawThumbnails();
			return;
		}
		setHidden(
			sceneryOff
				? hidden.filter((id) => !(illustrativeIds as EncoderLayerIdV1[]).includes(id))
				: [...new Set([...hidden, ...illustrativeIds])]
		);
	};

	async function exportVideo() {
		if (!renderExportFrames || exporting) return;
		if (!audioSelection.ready) {
			encodeStatus = audioSelection.errors.join(' ') || 'Wait for audio files to finish loading.';
			return;
		}
		if (audioSelection.tracks.some((t) => t.offsetMs >= durationMs)) {
			encodeStatus = 'An audio track starts after the end of the clip. Move or remove it.';
			return;
		}
		exporting = true;
		drawerOpen = false;
		receiptText = '';
		pause();
		try {
			const manifest = await manifestSha256();
			const command = createRenderCommandV1({
				type: 'EXPORT_MP4', sceneRevision: manifest ?? 'unsaved', durationMs, fps,
				settings: $state.snapshot(renderSettings)
			});
			let plan = resolveRenderSettingsV1(command.settings, $state.snapshot(capabilities));
			if (plan.applied.n64Textures && !activeBlockout) {
				const applied = { ...plan.applied, n64Textures: false };
				plan = {
					...plan, applied, appliedMask: renderFeatureMaskV1(applied),
					fallbacks: [...plan.fallbacks, { feature: 'n64Textures', reason: 'N64 textures apply to blockout primitives; the built-in scene has none.' }]
				};
			}
			const { body, report } = await renderExportFrames(plan);
			encodeStatus = 'Encoding video…';
			const query = new URLSearchParams({
				durationMs: String(report.durationMs), fps: String(report.fps),
				...(gradeOn ? Object.fromEntries(Object.entries(grade).map(([key, value]) => [key, String(value)])) : {})
			});
			const headers: Record<string, string> = { 'X-Scene-Render-Report': sceneHeaderJsonV1(report) };
			if (manifest) headers['X-Scene-Manifest-Sha256'] = manifest;
			const res = await fetch(`/demos/scene-encoder/export?${query}`, {
				method: 'POST',
				...(audioSelection.tracks.length
					? { headers, body: buildSceneExportFormV1(body, audioSelection.tracks, audioSelection.files) }
					: { headers: { ...headers, 'Content-Type': 'application/octet-stream' }, body })
			});
			if (!res.ok) {
				const detail = await res.json().catch(() => null);
				throw new Error(`Export failed (HTTP ${res.status}) ${detail?.error ?? detail?.message ?? ''}`.trim());
			}
			const video = await res.blob();
			if (videoUrl) URL.revokeObjectURL(videoUrl);
			videoUrl = URL.createObjectURL(video);
			receiptText = res.headers.get('X-Scene-Export-Receipt') ?? '';
			const audioCount = audioSelection.tracks.length;
			const dropped = report.fallbacks.map((f) => f.feature).join(', ');
			encodeStatus = `Video ready: ${report.frameCount} frames · ${video.size.toLocaleString()} bytes${audioCount ? ` · ${audioCount} audio track${audioCount === 1 ? '' : 's'} mixed` : ''}${dropped ? ` · not applied: ${dropped}` : ''}${receiptText ? ' · export receipt attached' : ''}.`;
		} catch (error) {
			encodeStatus = error instanceof Error ? error.message : String(error);
		} finally {
			exporting = false;
		}
	}

	function downloadText(text: string, name: string) {
		const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
		const link = document.createElement('a');
		link.href = url;
		link.download = name;
		link.click();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}

	async function addReliefMesh(bytes: ArrayBuffer, name: string, assetId: string, meta: SceneReliefMetaV1) {
		try {
			const { loadSceneAssetObjectV1 } = await import('$lib/components/reconstruction/scene-asset-loader-three-v1.js');
			const loaded = await loadSceneAssetObjectV1({ format: 'glb', bytes: new Uint8Array(bytes) });
			attachImportedAsset(loaded.object, assetId, loaded.dispose);
			editAssets = [...editAssets, {
				assetId, source: 'depth-relief', format: 'glb', name, byteLength: bytes.byteLength,
				sha256: meta.glbSha256, placement: 'fit-5-units-center-base-v1', inputSha256: meta.inputSha256
			}];
			importedAssetStatus = `${name} added · GLB ${bytes.byteLength.toLocaleString()} bytes`;
		} catch (error) {
			importedAssetStatus = `Mesh load failed: ${error instanceof Error ? error.message : String(error)}`;
		}
	}

	async function encode() {
		try {
			if (!audioSelection.ready) throw new Error(audioSelection.errors.join(' ') || 'Wait for audio file checksums to finish.');
			const scene = {
				...buildKeyframeDocumentV1(hidden, keyTrack, durationMs, 'cubic-in-out', fps),
				...(splinePoints.length >= 2 ? { cameraSpline: splinePoints } : {}),
				...(Object.keys(objectTracks).length ? { objectTracks } : {}),
				...(motions.length ? { motions } : {}),
				...(activeBlockout ? { blockoutPlan: activeBlockout, materialLook } : {})
			};
			const { manifest, sha256 } = await lockSceneEditorBundleV1({
				scene, project: await lockSceneV1(projectSettings()), audioTracks: audioSelection.tracks, assets: editAssets, annotations: keyframeAnnotations, ...(pathKeyframes.length && { pathKeyframes })
			});
			const { blob, rawBytes } = await gzipJsonV1({ manifest, sha256 });
			const url = URL.createObjectURL(blob);
			const link = document.createElement('a');
			link.href = url;
			link.download = 'scene-edit-bundle-v1.json.gz';
			link.click();
			setTimeout(() => URL.revokeObjectURL(url), 1000);
			encodeStatus = `Downloaded ${link.download}: ${blob.size} bytes gzip from ${rawBytes} bytes JSON · ${audioSelection.tracks.length} audio references · ${editAssets.length} mesh references · source bytes stay local.`;
		} catch (error) {
			encodeStatus = `Encoding failed: ${error instanceof Error ? error.message : String(error)}`;
		}
	}

	async function openBundle(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file || exporting) return;
		try {
			const { manifest, settings: s } = await readSceneEditorFileV1(file);
			pause();
			if (freeCamera) setFreeCamera(false);
			// Draw with no tracks first so animated objects return to their rest pose.
			objectTracks = {};
			motions = [];
			draw();
			activeBlockout = s.blockoutPlan;
			blockoutMeta = s.blockoutPlan ? { modelId: s.blockoutPlan.modelId, elapsedMs: 0 } : null;
			blockoutError = '';
			applyBlockout(s.blockoutPlan);
			materialLook = s.materialLook;
			applyMaterialLook(s.materialLook);
			streetAngle = s.streetAngle;
			durationMs = s.durationMs ?? ENCODER_DURATION_MS_V1;
			fps = (s.fps ?? ENCODER_FPS_V1) as EncoderFpsV1;
			keyTrack = s.camera.keyframes;
			splinePoints = (s.cameraSpline ?? []) as CameraSplinePointV1[];
			splineIndex = 0;
			objectTracks = Object.fromEntries((s.objectTracks ?? []).map((t) => [t.id, t.keys as ObjectTransformKeyV1[]]));
			motions = (s.motions ?? []) as SceneMotionBindingV1[];
			criticalFrames = s.criticalFrames;
			frame = s.frame;
			keyframeAnnotations = manifest.annotations ?? [];
			pathKeyframes = manifest.pathKeyframes ?? [];
			setHidden(s.hidden);
			hiddenBlockoutIds = s.hiddenBlockoutIds;
			for (const item of s.blockoutPlan?.items ?? []) setBlockoutItemVisible(item.id, !s.hiddenBlockoutIds.includes(item.id));
			if (s.pixelFixture) await loadPixelFixture(s.pixelFixture.representation, s.pixelFixture.profile);
			drawThumbnails();
			encodeStatus = `Opened ${file.name}. Files are not in the bundle: re-add ${manifest.assets.length} mesh and ${manifest.audioTracks.length} audio file(s).`;
		} catch (error) {
			encodeStatus = `Could not open bundle: ${error instanceof Error ? error.message : String(error)}`;
		}
	}
</script>

<svelte:head><title>3D Scene Keyframe Animation Encoder</title></svelte:head>

<div class="se-encoder">
	<header class="se-hero">
		<div>
			<p class="se-chips"><span>Synthetic scene</span><span>Three.js · {rendererBackend === 'webgpu' ? 'WebGPU + TSL' : rendererBackend === 'webgl2' ? 'WebGL2 + TSL' : rendererBackend === 'error' ? 'Renderer unavailable' : 'Renderer initializing'}</span></p>
			<h1>3D Scene Keyframe Animation Encoder</h1>
			<p class="se-notice">
				<strong>Demonstrative reconstruction — not original footage.</strong>
				This scene is synthetic: it is built from primitives and depicts no real place, person or event.
			</p>
		</div>
		<div>
			<button type="button" class="se-primary" onclick={encode} disabled={exporting || !!renderError}>Export Edit Manifest</button>
			<label>Open edit bundle <input type="file" accept=".gz,application/gzip" disabled={exporting || !!renderError} onchange={openBundle} data-testid="open-edit-bundle" /></label>
			<button type="button" class="se-primary" onclick={exportVideo} disabled={exporting || !!renderError}>
				{exporting ? 'Exporting…' : 'Export Video'}
			</button>
			<SceneExportDrawer
				bind:open={drawerOpen} bind:settings={renderSettings} {capabilities}
				disabled={exporting || !!renderError} status={encodeStatus}
				note="Ray tracing runs on the CPU and is much slower."
				onpreview={previewUpscale} onexport={exportVideo}
			/>
		</div>
	</header>
	<p class="se-status" role="status">{encodeStatus}</p>

	<fieldset class="se-grade" disabled={exporting}>
		<label><input type="checkbox" bind:checked={gradeOn} /> Colour grade on export</label>
		{#if gradeOn}
			<label>Saturation <input type="range" min="0" max="2" step="0.05" bind:value={grade.saturation} /> {grade.saturation}</label>
			<label>Brightness <input type="range" min="-0.5" max="0.5" step="0.01" bind:value={grade.brightness} /> {grade.brightness}</label>
			<label>Contrast <input type="range" min="0" max="2" step="0.05" bind:value={grade.contrast} /> {grade.contrast}</label>
		{/if}
	</fieldset>

	<section class="se-card" data-testid="pixel-lod-fixture">
		<h2>Pixel LOD fixture <em>synthetic Blender bake</em></h2>
		<div class="se-transport">
			<button type="button" class="se-play" onclick={() => loadPixelFixture()} disabled={exporting || !!renderError} data-testid="load-pixel-fixture">
				{pixelFixtureLoaded ? 'Fixture loaded' : 'Load mesh + sprite fixture'}
			</button>
			<label>Representation
				<select aria-label="Pixel fixture representation" value={pixelRepresentation} disabled={!pixelFixtureLoaded || exporting}
					onchange={(event) => loadPixelFixture((event.currentTarget as HTMLSelectElement).value as PixelRepresentationModeV1)}>
					<option value="mesh">Full 3D mesh</option>
					<option value="sprite">Directional sprite</option>
				</select>
			</label>
			<label>Lighting profile
				<select aria-label="Pixel fixture lighting profile" value={pixelLighting} disabled={!pixelFixtureLoaded || exporting}
					onchange={(event) => loadPixelFixture(pixelRepresentation, (event.currentTarget as HTMLSelectElement).value as PixelLightingProfileV1)}>
					<option value="dawn">Dawn</option>
					<option value="day">Day</option>
					<option value="night">Night</option>
				</select>
			</label>
		</div>
		<p class="se-small" role="status" aria-live="polite" data-testid="pixel-fixture-status">{pixelFixtureStatus}</p>
		<p class="se-small">Mesh and sprite share the stable <code>car-red</code> scene anchor. The atlas selects one of 24 baked views (3 lighting profiles × 8 directions). Synthetic visual fixture; it creates no case evidence or durable scene revision.</p>
	</section>

	<SceneMediaScaffoldPanel />

	<form class="se-blockout-bar" onsubmit={generateBlockout}>
		<label class="se-blockout-label" for="blockout-prompt">Prompt → Primitive Blockout</label>
		<input
			id="blockout-prompt"
			type="text"
			bind:value={blockoutPrompt}
			placeholder="e.g. Night gas station with awning, 2 fuel pumps, parked sedan, 2 block figures, streetlight, hedges"
			maxlength="800"
			disabled={isGeneratingBlockout}
		/>
		<button type="submit" class="se-play" disabled={isGeneratingBlockout}>
			{isGeneratingBlockout ? 'Generating…' : 'Generate Blockout'}
		</button>
		<button type="button" onclick={loadGasStation} disabled={isGeneratingBlockout}>Night Gas Station</button>
		{#if activeBlockout}
			<button type="button" onclick={resetBlockout} disabled={isGeneratingBlockout}>Reset Demo</button>
		{/if}
	</form>
	{#if activeBlockout}
		<div class="se-blockout-bar">
			<label for="material-look">Material look</label>
			<select id="material-look" bind:value={() => materialLook, setMaterialLook}>
				<option value="flat">Flat colors</option>
				<option value="ps1">PS1 inspired · 32² nearest</option>
				<option value="n64">N64 inspired · 32² / 64² filtered</option>
				<option value="preview128">128² preview</option>
			</select>
			<span aria-live="polite" data-testid="scene-material-bytes">
				{materialStats.pages} active tiles · {materialStats.packedBytes.toLocaleString()} B packed estimate ·
				{materialStats.decodedBytes.toLocaleString()} B active RGBA8 · {materialStats.cachedDecodedBytes.toLocaleString()} B cached RGBA8
			</span>
		</div>
	{/if}
	{#if blockoutError}
		<p class="se-blockout-error" role="alert">{blockoutError}</p>
	{:else if activeBlockout && blockoutMeta}
		<p class="se-blockout-meta" data-testid="blockout-summary">
			<strong>{blockoutMeta.modelId}</strong> · {activeBlockout.items.length} primitives
			({activeBlockout.items.filter((item) => item.illustrative).length} illustrative) · {(blockoutMeta.elapsedMs / 1000).toFixed(1)}s —
			{activeBlockout.summary}
			{#if activeEnvironment}
				· <span>env: <strong>{activeEnvironment.id}</strong> ({activeEnvironment.conceptId})</span>
			{/if}
			{#if activeCarPrefab}
				· <span>vehicle: <strong>{activeCarPrefab.partCounts.wheels}W/{activeCarPrefab.partCounts.doors}D/{activeCarPrefab.partCounts.windows}Win</strong> ({activeCarPrefab.partCounts.totalComponents} parts · {activeCarPrefab.texture.shaderTarget})</span>
			{/if}
		</p>
	{/if}

	<div class="se-columns">
		<div class="se-main">
			<section class="se-viewport" data-testid="viewport" data-frame={frame}>
				<div class="se-viewbar">
					<span>KF-{active + 1} · {ENCODER_KEYFRAME_NAMES_V1[active] ?? `Keyframe ${active + 1}`}</span>
					<span>Camera: {cameraSource === 'spline' ? 'spline path' : cameraSource === 'street' ? 'street angle override' : 'keyframe track'}{freeCamera ? ' (viewing free camera)' : ''}</span>
					<span>FOV {pose.fov.toFixed(0)}°</span>
				</div>
				<div class="se-screen">
					<canvas bind:this={canvas} aria-label="Synthetic 3D street scene" onclick={pickScene}></canvas>
					{#if showPose && !previewShown}
						<PoseOverlay width={poseView.width} height={poseView.height} figures={poseView.figures} />
					{/if}
					{#if !previewShown && !exporting}
						{#if motionPathDragEnabled}
							{#each motionTargets as target (target.id)}
								<button type="button" class="se-motion-target" style:left={target.x + '%'} style:top={target.y + '%'} data-testid="motion-actor-target" data-motion-id={target.id} aria-label="Grab {target.id.slice(7)} and drag along its path">{target.id.slice(7)}</button>
							{/each}
						{/if}
						{#if handleCamera && !playing && !motionPathDragEnabled}
							<SceneSplineHandles onseek={(t) => seek(Math.round((t * fps) / 1000))} camera={handleCamera} {motions} cameras={editCameraPath ? splinePoints : []}
								onedit={(next, keys) => { motions = next; if (editCameraPath) splinePoints = keys; draw(); }}
								onfinish={() => drawThumbnails()} />
						{/if}
						{#each pins as pin (pin.id)}
							<span class="se-pin" style:left={pin.x + '%'} style:top={pin.y + '%'} data-testid="motion-landmark"
								data-world={pin.world}>{pin.id.slice(7)} · {pin.name.replaceAll('_', ' ')}</span>
						{/each}
					{/if}
					<span class="se-hud se-left">{formatTimecodeV1(ms)} / {formatTimecodeV1(durationMs)}</span>
					<span class="se-hud se-right">POS ({vec(pose.position)})</span>
					<span class="se-hud se-top">Synthetic · not original footage</span>
				</div>
				{#if motions.length || splinePoints.length}
					<div class="se-path-tools">
						<button type="button" disabled={exporting} aria-pressed={editCameraPath}
							onclick={() => editCameraPath ? setFreeCamera(false) : framePaths()}>
							{editCameraPath ? 'Return to camera' : 'Edit paths overhead'}
						</button>
						{#if motions.length}
							<button type="button" data-testid="motion-path-drag-toggle" disabled={exporting}
								aria-pressed={motionPathDragEnabled} onclick={() => setMotionPathDragMode(!motionPathDragEnabled)}>
								{motionPathDragEnabled ? 'Finish path drag' : 'Drag actor along path'}
							</button>
							<button type="button" disabled={exporting} onclick={() => scanContacts()}>Next collision</button>
							<output data-testid="motion-path-drag-status" aria-live="polite">{motionPathDragStatus || 'Path unchanged by actor dragging'}</output>
							<output data-testid="motion-contacts" class:contact={contacts.length > 0}>
								{scanNote || 'Frame ' + frame} · {contacts.length ? contacts.map(c => c.actor.slice(7) + ' ↔ ' + c.obstacle).join(' · ') : 'No overlap'}
							</output>
						{/if}
						<small>BVH box estimates per frame · Motion stays unchanged</small>
					</div>
				{/if}
				<label class="se-small">
					<input type="checkbox" bind:checked={showPose} onchange={() => draw()} data-testid="pose-toggle" />
					Show COCO-17 points ·
					{poseRigCount ? `${poseRigCount} figure${poseRigCount === 1 ? '' : 's'} · estimated landmarks` : 'add a humanoid or an actor GLB'}
				</label>
				<p class="se-small" aria-live="polite" data-testid="scene-pick-status">
					{selectedPick ? `BVH pick ${selectedPick.id} · ${selectedPick.distance.toFixed(2)} m` : 'BVH picking · click a visible scene object'}
				</p>
				{#if selectedPick}
					<button type="button" data-testid="focus-picked-object" onclick={focusSelectedObject}>Focus picked object</button>
				{/if}
				{#if renderError}<p class="se-error" role="alert">{renderError}</p>{/if}
			</section>

			{#if videoUrl}
				<section class="se-card">
					<h2>Exported video</h2>
					<!-- svelte-ignore a11y_media_has_caption -->
					<video src={videoUrl} controls playsinline style="width:100%"></video>
					<a href={videoUrl} download="scene-encoder-demonstrative.mp4">Download MP4</a>
					{#if receiptText}<details><summary>Export receipt (client report is unverified)</summary><pre class="se-bsp-order" data-testid="export-receipt">{receiptText}</pre></details>{/if}
				</section>
			{/if}

			<section class="se-card">
				<div class="se-transport">
					<button type="button" class="se-play" onclick={togglePlay}>{playing ? 'Pause' : 'Preview Sequence'}</button>
					<button type="button" aria-label="Previous keyframe" onclick={() => stepKey(-1)}>Prev</button>
					<button type="button" aria-label="Next keyframe" onclick={() => stepKey(1)}>Next</button>
					<button type="button" aria-pressed={streetAngle} onclick={toggleStreetAngle}>
						{streetAngle ? 'Keyframe Camera' : 'Street Angle'}
					</button>
					<span class="se-meta">{fps} FPS · {durationMs / 1000} s · {frameCount} frames · frame {frame} / {lastFrame}</span>
				</div>
				<input
					type="range" min="0" max={lastFrame} step="1" value={frame}
					aria-label="Timeline frame" oninput={(e) => seek((e.currentTarget as HTMLInputElement).valueAsNumber)}
				/>
				<div class="se-keyframes">
					{#each activeKeys as keyframe, i (i)}
						<button type="button" class="se-keyframe" class:se-active={active === i} aria-pressed={active === i} onclick={() => seek(frameOfTime(keyframe.t))}>
							{#if thumbnails[i]}<img src={thumbnails[i]} alt="Render at keyframe {i + 1}" />{/if}
							<span class="se-row"><b>KF-0{i + 1}</b><span>{formatTimecodeV1(keyframe.t)}</span></span>
							<span>{ENCODER_KEYFRAME_NAMES_V1[i] ?? `Keyframe ${i + 1}`}</span>
						</button>
					{/each}
				</div>
			</section>

			{#if timelineError}<p class="se-blockout-error" role="alert">{timelineError}</p>{/if}
			<TaauToggle bind:enabled={renderSettings.taauUpscale} shortcut="t" unavailableReason={capabilities.taauUnavailable ?? ''} />
			<SceneCameraPanel
				points={splinePoints} activeIndex={splineIndex} {freeCamera} {durationMs} {fps} {projection}
				timeMs={ms} disabled={exporting}
				getview={() => currentView()} onpoints={setSpline}
				onindex={(i) => { splineIndex = i; const p = splinePoints[i]; if (p?.t !== undefined) seek(frameOfTime(p.t)); }}
				onfreecamera={(on) => setFreeCamera(on)} onduration={setDuration} onfps={setFps}
				onprojection={(p) => setProjection(p)} onsuggest={(v) => suggestView(v)}
				onexport={(json) => downloadText(json, 'scene-camera-spline.json')}
			/>
			<SceneKeyframePanel
				keys={keyTrack} frame={gridFrame} {durationMs} disabled={exporting} pick={selectedPick}
				onchange={(keys) => { keyTrack = keys; drawThumbnails(); }} onseek={seekGrid}
				getview={() => { const v = currentView(); return v ? { position: v.position, lookAt: v.lookAt, fov: v.fov } : null; }}
			/>
			<button type="button" onclick={snapLastKey} disabled={exporting}>Snap final camera key to last frame</button>
			<section class="se-card" data-testid="scene-object-tracks">
				<h2>Object animation <em>{Object.keys(objectTracks).length} tracks</em></h2>
				<div class="se-transport">
					<select aria-label="Object to animate" bind:value={trackTarget}>
						<option value="">Choose an object</option>
						{#each trackTargets as option (option.id)}<option value={option.id}>{option.label}</option>{/each}
					</select>
					{#each ['x', 'y', 'z', 'turn', 'scale'] as const as field (field)}
						<label>{field} <input type="number" class="se-num" step="0.5" bind:value={trackOffset[field]} /></label>
					{/each}
					<button type="button" disabled={!trackTarget || exporting || !(trackOffset.scale > 0)} onclick={addObjectKey}>Add key at playhead</button>
				</div>
				{#each Object.entries(objectTracks) as [id, keys] (id)}
					<p class="se-small">{id}: {keys.map((k) => formatTimecodeV1(k.t)).join(', ')} <button type="button" disabled={exporting} onclick={() => removeObjectTrack(id)}>Remove track</button></p>
				{/each}
				<p class="se-small">Offsets and turn are from the object's starting pose.</p>
			</section>

			<SceneMotionPanel
				{motions} {durationMs} showPaths={showMotionPaths} disabled={exporting || !sceneForLod} pick={selectedPick}
				onchange={(next) => { motions = next; drawThumbnails(); }}
				onpaths={(show) => { showMotionPaths = show; draw(); }}
				ondemo={loadMotionDemo}
			/>

			<SceneAudioTracks {frame} {fps} {frameCount} onchange={(selection) => (audioSelection = selection)} />
		</div>

		<aside>
			<section class="se-card">
				<h2>Camera Transform <em>KF-{active + 1}</em></h2>
				<dl>
					<div class="se-wide"><dt>Position (x, y, z)</dt><dd data-testid="position">{vec(pose.position)}</dd></div>
					<div class="se-wide"><dt>Target (x, y, z)</dt><dd data-testid="target">{vec(pose.lookAt)}</dd></div>
					<div><dt>Timestamp</dt><dd>{formatTimecodeV1(ms)}</dd></div>
					<div><dt>Easing</dt><dd>{cameraSource === 'spline' ? 'Catmull-Rom' : 'Cubic in-out'}</dd></div>
				</dl>
			</section>
			<ScenePathKeyframePanel
				framePtsUs={Math.round((frame * 1_000_000) / fps)} {motions}
				bind:keyframes={pathKeyframes} disabled={exporting}
			/>
			<SceneKeyframeAnnotations
				framePtsUs={Math.round((frame * 1_000_000) / fps)}
				previewUrl={thumbnails[active] ?? null}
				bind:annotations={keyframeAnnotations}
				disabled={exporting}
			/>

			<section class="se-card" data-testid="scene-layers-card">
				<h2>Scene Graph Layers <em>{activeBlockout ? `${activeBlockout.items.length} PARTS` : `${ENCODER_LAYERS_V1.length} DEFAULT`}</em></h2>
				<button type="button" class="se-scenery" aria-pressed={sceneryOff} onclick={toggleScenery}>
					{sceneryOff ? 'Show illustrative scenery' : 'Hide all illustrative scenery'}
				</button>
				{#if activeBlockout}
					<ul>
						{#each activeBlockout.items as item (item.id)}
							<li>
								<label>
									<input type="checkbox" checked={!hiddenBlockoutIds.includes(item.id)} onchange={() => toggleBlockoutItem(item.id)} />
									<span class="se-name">{item.label}</span>
									<span class="se-tag" class:se-illustrative={item.illustrative}>{item.illustrative ? 'ILLUSTRATIVE' : item.layer.toUpperCase()}</span>
								</label>
							</li>
						{/each}
					</ul>
				{:else}
					<ul>
						{#each ENCODER_LAYERS_V1 as layer (layer.id)}
							<li>
								<label>
									<input type="checkbox" checked={!hidden.includes(layer.id)} onchange={() => toggle(layer.id)} />
									<span class="se-name">{layer.label}</span>
									<span class="se-tag" class:se-illustrative={layer.illustrative}>{layer.illustrative ? 'ILLUSTRATIVE' : layer.motion}</span>
								</label>
							</li>
						{/each}
					</ul>
				{/if}
			</section>

			<section class="se-card">
				<h2>Encoding Spec</h2>
				<dl>
					<div><dt>Format</dt><dd>Scene edit bundle v1 · local asset references</dd></div>
					<div><dt>Duration</dt><dd>{(durationMs / 1000).toFixed(2)} s at {fps} fps · {frameCount} frames</dd></div>
					<div><dt>Renderer</dt><dd>Three.js WebGL2</dd></div>
					<div><dt>Compression</dt><dd>gzip</dd></div>
				</dl>
				<p class="se-small">The download holds the editable project (camera, object tracks, blockout, layers) and file references, not mesh or audio bytes. Export Video makes a separate MP4.</p>
			</section>

			{#if bspReport}
				<section class="se-card" data-testid="bsp-readout">
					<h2>BSP Cache &amp; Draw Order <em data-testid="bsp-tier">{bspReport.tier}</em></h2>
					<dl>
						<div><dt>Nodes</dt><dd>{bspReport.nodeCount}</dd></div>
						<div><dt>Stride / Packed</dt><dd>{bspReport.nodeStrideBytes} B · {bspReport.packedBytes} B</dd></div>
						<div class="se-wide">
							<dt>Front-to-back from camera XZ ({pose.position[0].toFixed(1)}, {pose.position[2].toFixed(1)})</dt>
							<dd class="se-bsp-order" data-testid="bsp-order">{bspFrontToBack.slice(0, 8).join(' → ')}{bspFrontToBack.length > 8 ? ` (+${bspFrontToBack.length - 8})` : ''}</dd>
						</div>
						<div class="se-wide">
							<dt>Frustum candidates · nearest first · not occlusion proof</dt>
							<dd class="se-bsp-order" data-testid="scene-retrieval-candidates">
								{spatialRetrievalCandidates.length
									? spatialRetrievalCandidates.map((candidate) => `${candidate.id} (${candidate.distance.toFixed(1)} scene units)`).join(' → ')
									: 'No authored blockout candidates in this view'}
							</dd>
						</div>
					</dl>
					<p class="se-small">64-byte stride per node (JS ArrayBuffer; physical base alignment belongs to native C++ AlignedSlabArena).</p>
				</section>
			{/if}

			<SceneAssetDropPanel onload={(asset, loaded: LoadedSceneAssetV1) => {
				if (asset.format === 'spz') return;
				attachImportedAsset(loaded.object, asset.sha256.slice(7, 39), loaded.dispose);
				editAssets = [...editAssets, {
					assetId: asset.sha256.slice(7, 39), source: 'local-file', format: asset.format, name: asset.name,
					byteLength: asset.byteLength, sha256: asset.sha256, placement: 'fit-5-units-center-base-v1'
				}];
				importedAssetStatus = `${asset.name} added · ${asset.sha256.slice(0, 19)}…`;
			}} />
			<KeyframeReliefPanel onload={(bytes, meta) => addReliefMesh(bytes, 'keyframe-relief', meta.glbSha256.slice(7, 39), meta)} />
			<SceneReliefPanel onload={(bytes, meta) => addReliefMesh(bytes, `relief-${meta.name}`, meta.glbSha256.slice(7, 39), meta)} />
			{#if importedAssetStatus}<p class="se-small" role="status" data-testid="imported-asset-status">{importedAssetStatus}</p>{/if}
			{#if sceneForLod}
				<SceneLodPanel objects={[{ id: 'scene', object: sceneForLod, label: 'Whole scene' }]} revision={lodRevision} />
			{/if}
			<section class="se-card" data-testid="scene-splat-boundary">
				<h2>SPZ / Gaussian splats</h2>
				<p class="se-small">SPZ assets use the existing WebGPU splat viewer and placement controls. This scene encoder prefers WebGPU with a WebGL2 fallback, so it keeps SPZ loading out of this canvas.</p>
				<a href="/demos/spz-renderer">Open SPZ renderer →</a>
			</section>
			<AssetFactoryPacketPanel />
		</aside>
	</div>
</div>

<style>
	/* Image 6-8 hybrid: slim dark YoRHa hero + flat 1px #1A1917 cream dossier cards, 2px radius, no shadows. */
	.se-encoder { min-height: 100vh; padding: 0 0 24px; background: #ECE7DC; color: #141312; }
	.se-encoder :is(h1, h2, p, span, b, strong, em, dt, dd, label, li) { color: inherit; }
	.se-hero {
		display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; flex-wrap: wrap;
		padding: 14px 24px; background: linear-gradient(180deg, #161C25 0%, #1D2531 65%, #1A1917 100%);
		border-bottom: 1px solid #1A1917; box-shadow: inset 0 -1px 0 #C9A86A; color: #FAF8F3;
	}
	.se-encoder .se-hero :is(h1, p, span) { color: #FAF8F3; }
	.se-encoder .se-hero .se-notice { margin: 0; font-size: 12px; color: rgba(250, 248, 243, 0.84); }
	.se-encoder .se-hero .se-notice strong { color: #FFE59A; }
	h1 { margin: 4px 0 3px; font-family: Georgia, 'Century Schoolbook', Cambria, serif; font-size: 22px; font-weight: 700; letter-spacing: 0.01em; }
	h2 { display: flex; justify-content: space-between; align-items: center; margin: 0 0 10px; padding: 4px 8px; background: #1A1917; color: #FAF8F3; border-radius: 2px; font-family: Georgia, 'Century Schoolbook', Cambria, serif; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; font-weight: 700; }
	.se-encoder h2 { color: #FAF8F3; }
	.se-encoder h2 em { font-style: normal; color: #FFE59A; font-family: 'JetBrains Mono', ui-monospace, monospace; }
	.se-chips { display: flex; gap: 6px; margin: 0; font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 10px; letter-spacing: 0.06em; text-transform: uppercase; }
	.se-encoder .se-hero .se-chips span { padding: 1px 7px; border: 1px solid rgba(201, 168, 106, 0.65); border-radius: 2px; color: #FFE59A; }
	.se-status { min-height: 16px; margin: 6px 24px; font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 11px; color: #166534; }
	.se-blockout-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 0 24px 10px; padding: 8px 10px; background: #FAF8F3; border: 1px solid #1A1917; border-radius: 2px; }
	.se-blockout-label { font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 10px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #141312; padding: 0; border: 0; background: transparent; white-space: nowrap; }
	.se-blockout-bar input[type='text'] { flex: 1; min-width: 240px; padding: 6px 9px; border: 1px solid #1A1917; border-radius: 2px; background: #FFFFFF; color: #141312; font-size: 12px; }
	.se-blockout-meta { margin: -4px 24px 10px; padding: 5px 10px; border-left: 3px solid #67140F; background: #F4F1EA; font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 11px; color: #141312; }
	.se-blockout-error { margin: -4px 24px 10px; padding: 6px 10px; border: 1px solid #67140F; border-radius: 2px; background: #FAECEB; font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 11px; color: #67140F; }
	.se-columns { display: grid; grid-template-columns: minmax(0, 1fr) 332px; gap: 14px; align-items: start; padding: 0 24px; }
	@media (max-width: 1000px) { .se-columns { grid-template-columns: minmax(0, 1fr); } }
	.se-main, aside { display: flex; flex-direction: column; gap: 12px; }
	.se-card { padding: 12px; background: #FAF8F3; border: 1px solid #1A1917; border-radius: 2px; box-shadow: none; }
	.se-viewport { overflow: hidden; border: 1px solid #1A1917; border-radius: 2px; background: #1A1917; box-shadow: none; }
	.se-viewbar { display: flex; justify-content: space-between; padding: 6px 12px; font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 11px; letter-spacing: 0.04em; color: #FAF8F3; border-bottom: 1px solid rgba(201, 168, 106, 0.4); }
	.se-encoder .se-viewbar span { color: #FAF8F3; }
	.se-screen { position: relative; }
	.se-path-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px 10px; background: #262624; color: #fff; font: 12px ui-monospace, monospace; }
	.se-path-tools small { margin-left: auto; color: #ddd6c8; }
	.se-path-tools output.contact { color: #ffcc78; }
	.se-encoder .se-viewport .se-small {
		display: flex; align-items: center; gap: 8px; padding: 5px 12px; margin: 0;
		font-size: 13px; line-height: 1.5; border: 0; border-top: 1px solid #46433c;
		color: #faf8f3 !important; background: #262624 !important;
	}
	.se-encoder .se-pin { position: absolute; transform: translate(-50%,calc(-100% - 12px)); pointer-events: none;
		padding: 4px 6px; font: 11px ui-monospace,monospace; background: #18191cef; color: #ffe3a0; border-radius: 3px; }
	.se-encoder .se-motion-target { position:absolute; transform:translate(-50%,-50%); pointer-events:auto; z-index:2; appearance:none; cursor:grab;
		padding:2px 5px; border:2px solid #fff; border-radius:999px; color:#fff; background:#111d; box-shadow:0 0 0 2px #a32521; font:10px ui-monospace,monospace; white-space:nowrap; }
	.se-pin::after { content: ''; position: absolute; left: 50%; bottom: -12px; transform: translate(-50%,50%); width: 8px; height: 8px; border: 2px solid #161616; border-radius: 50%; background: #ffcf62; }
	.se-hud { pointer-events: none; }
	.se-num { width: 4.5rem; }
	canvas { display: block; width: 100%; aspect-ratio: 16 / 9; max-height: 44vh; }
	.se-hud { position: absolute; padding: 2px 7px; border: 1px solid rgba(201, 168, 106, 0.45); border-radius: 2px; background: rgba(20, 19, 18, 0.86); font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 11px; font-variant-numeric: tabular-nums; }
	.se-encoder .se-hud { color: #FAF8F3; }
	.se-left { left: 10px; bottom: 10px; }
	.se-right { right: 10px; bottom: 10px; }
	.se-top { right: 10px; top: 10px; }
	.se-error { margin: 0; padding: 10px; color: #ffd7d7; }
	button { padding: 6px 11px; border: 1px solid #1A1917; border-radius: 2px; background: #FAF8F3; color: #141312; font-size: 12px; font-weight: 600; cursor: pointer; box-shadow: none; }
	button:hover { background: #F4F1EA; }
	button:focus-visible, input:focus-visible { outline: 2px solid #67140F; outline-offset: 2px; }
	.se-encoder button.se-primary { background: #67140F !important; border-color: #C9A86A !important; color: #FAF8F3 !important; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; font-size: 11px; }
	.se-encoder button.se-primary:hover { background: #7D1B14 !important; }
	.se-encoder button.se-play { background: #1A1917 !important; border-color: #1A1917 !important; color: #FAF8F3 !important; min-width: 146px; }
	.se-encoder button.se-play:hover { background: #67140F !important; border-color: #67140F !important; }
	.se-transport { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
	.se-meta { margin-left: auto; font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 11px; color: #483D36; font-variant-numeric: tabular-nums; }
	input[type='range'] { width: 100%; margin: 10px 0; accent-color: #67140F; }
	.se-keyframes { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
	.se-keyframe { display: flex; flex-direction: column; gap: 3px; padding: 6px; text-align: left; background: #F4F1EA; border: 1px solid #1A1917; border-radius: 2px; }
	.se-keyframe.se-active { border: 1px solid #67140F !important; border-left: 3px solid #67140F !important; background: #1A1917 !important; color: #FAF8F3 !important; }
	.se-encoder .se-keyframe.se-active :is(b, span) { color: #FAF8F3; }
	.se-encoder .se-keyframe.se-active .se-row { color: #FFE59A; }
	.se-keyframe img { width: 100%; aspect-ratio: 16 / 9; border: 1px solid #1A1917; border-radius: 2px; display: block; }
	.se-row { display: flex; align-self: stretch; justify-content: space-between; gap: 6px; font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 10px; color: #483D36; }
	dl { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin: 0; }
	dl div { padding: 6px 8px; border: 1px solid #1A1917; border-radius: 2px; background: #F4F1EA; }
	dl .se-wide { grid-column: 1 / -1; }
	dt { font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 10px; text-transform: uppercase; color: #6B6150; }
	.se-encoder dt { color: #6B6150; }
	dd { margin: 2px 0 0; font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 12px; font-weight: 700; font-variant-numeric: tabular-nums; }
	.se-scenery { width: 100%; margin-bottom: 8px; background: #F4F1EA; }
	ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 3px; }
	label { display: flex; align-items: center; gap: 8px; padding: 4px 8px; border: 1px solid rgba(26, 25, 23, 0.35); border-radius: 2px; background: #FAF8F3; font-size: 12px; cursor: pointer; }
	label:hover { background: #F4F1EA; border-color: #1A1917; }
	.se-name { flex: 1; }
	.se-tag { font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 9px; letter-spacing: 0.04em; color: #6B6150; }
	.se-encoder .se-tag { color: #6B6150; }
	.se-encoder .se-tag.se-illustrative { color: #67140F; font-weight: 700; }
	.se-grade { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; margin: 0; padding: 0; border: 0; font-size: 11px; }
	.se-small { margin: 8px 0 0; padding-left: 8px; border-left: 3px solid #67140F; font-size: 11px; color: #483D36; }
	.se-bsp-order { font-size: 10px; line-height: 1.45; word-break: break-word; font-weight: 600; }
</style>
