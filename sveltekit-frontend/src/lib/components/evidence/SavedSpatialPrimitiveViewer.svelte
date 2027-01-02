<script lang="ts">
	import { onMount } from 'svelte';
	import type { Material } from 'three';
	import { decodeSpatialArtifactV1, type SpatialBoundsV1 } from '$lib/spatial/spatial-artifact-codec-v1.js';
	import { assertSpatialArtifactResponseV1 } from '$lib/spatial/spatial-artifact-response-v1.js';
	import { SpatialBvhManagerV1 } from '$lib/splat/spatial-bvh-manager-v1.js';
	let { caseId, evidenceId, sourceRevision } = $props<{ caseId: string; evidenceId: string; sourceRevision: string | null }>();
	let host: HTMLDivElement;
	let status = $state('Loading saved relief mesh…');
	let error = $state<string | null>(null);
	let loadState = $state<'loading' | 'ok' | 'error'>('loading');
	let bvhState = $state<'loading' | 'ready' | 'error'>('loading');
	let selection = $state<{
		triangleIndex: number;
		vertexIndices: [number, number, number];
		barycentric: [number, number, number];
		localPosition: [number, number, number];
		worldPosition: [number, number, number];
		normal: [number, number, number];
		artifactRef: string;
	} | null>(null);
	onMount(() => {
		let disposed = false;
		let renderer: import('three').WebGLRenderer | undefined;
		let frame = 0;
		let resize: ResizeObserver | undefined;
		let cleanupScene: (() => void) | undefined;
		let bvh: SpatialBvhManagerV1 | undefined;
		const controller = new AbortController();
		void (async () => {
			try {
				const response = await fetch(`/api/cases/${encodeURIComponent(caseId)}/spatial-primitives/${encodeURIComponent(evidenceId)}`, { signal: controller.signal, cache: 'no-store' });
				const saved = await readSavedMesh(response, sourceRevision);
				const THREE = await import('three');
				const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
				if (disposed) return;
				const scene = new THREE.Scene(); scene.background = new THREE.Color('#171b22');
				const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 1000); camera.position.set(5, 4, 6);
				renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false }); renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
				host.replaceChildren(renderer.domElement);
				const controls = new OrbitControls(camera, renderer.domElement); controls.enableDamping = true;
				const geometry = new THREE.BufferGeometry();
				geometry.setAttribute('position', new THREE.BufferAttribute(saved.positions, 3));
				geometry.setIndex(new THREE.BufferAttribute(saved.indices, 1)); geometry.computeVertexNormals(); geometry.computeBoundingSphere();
				const material = new THREE.MeshStandardMaterial({ color: '#89b4d8', roughness: 0.8, metalness: 0, side: THREE.DoubleSide });
				const mesh = new THREE.Mesh(geometry, material); scene.add(mesh);
				const bounds = new THREE.Box3().setFromBufferAttribute(geometry.getAttribute('position') as import('three').BufferAttribute);
				const center = bounds.getCenter(new THREE.Vector3()); mesh.position.sub(center); controls.target.set(0, 0, 0);
				scene.add(new THREE.HemisphereLight(0xe3f0ff, 0x303846, 2));
				const light = new THREE.DirectionalLight(0xffffff, 2); light.position.set(4, 8, 6); scene.add(light);
				const size = Math.max(bounds.getSize(new THREE.Vector3()).length(), 0.1); camera.position.set(size * 1.25, size, size * 1.5); camera.near = size / 1000; camera.far = size * 20; camera.updateProjectionMatrix();
				bvh = new SpatialBvhManagerV1();
				const inventory = bvh.build(scene);
				if (!inventory.tlasBuilt || inventory.staticMeshCount !== 1 || inventory.indexedTriangleCount !== saved.indices.length / 3) {
					throw new Error('SPATIAL_BVH_INVENTORY_MISMATCH');
				}
				bvhState = 'ready';
				const marker = new THREE.Mesh(
					new THREE.SphereGeometry(Math.max(size * 0.018, 0.012), 14, 10),
					new THREE.MeshBasicMaterial({ color: '#ff5a4f', depthTest: true })
				);
				marker.name = 'unpersisted-surface-marker-preview';
				marker.visible = false;
				marker.renderOrder = 5;
				scene.add(marker);
				const raycaster = new THREE.Raycaster();
				const pick = (event: PointerEvent) => {
					if (event.button !== 0 || !bvh) return;
					const rect = renderer!.domElement.getBoundingClientRect();
					if (!rect.width || !rect.height) return;
					const point = new THREE.Vector2(
						((event.clientX - rect.left) / rect.width) * 2 - 1,
						-((event.clientY - rect.top) / rect.height) * 2 + 1
					);
					raycaster.setFromCamera(point, camera);
					const hit = bvh.raycast(raycaster).find((candidate) => candidate.object === mesh && candidate.face && candidate.faceIndex !== undefined);
					if (!hit?.face || hit.faceIndex === undefined) {
						marker.visible = false;
						selection = null;
						return;
					}
					mesh.updateWorldMatrix(true, false);
					const localPosition = mesh.worldToLocal(hit.point.clone());
					const a = mesh.getVertexPosition(hit.face.a, new THREE.Vector3());
					const c = mesh.getVertexPosition(hit.face.c, new THREE.Vector3());
					const b = mesh.getVertexPosition(hit.face.b, new THREE.Vector3());
					const rawWeights = THREE.Triangle.getBarycoord(localPosition, a, b, c, new THREE.Vector3());
					const weights = [rawWeights.x, rawWeights.y, rawWeights.z].map((value) => Math.max(0, value));
					const weightTotal = weights[0]! + weights[1]! + weights[2]!;
					if (!Number.isFinite(weightTotal) || weightTotal < 1e-8) {
						marker.visible = false;
						selection = null;
						return;
					}
					const normal = new THREE.Triangle(a, b, c).getNormal(new THREE.Vector3())
						.applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld)).normalize();
					marker.position.copy(hit.point).addScaledVector(normal, Math.max(size * 0.018, 0.012));
					marker.visible = true;
					selection = {
						triangleIndex: hit.faceIndex,
						vertexIndices: [hit.face.a, hit.face.b, hit.face.c],
						barycentric: [weights[0]! / weightTotal, weights[1]! / weightTotal, weights[2]! / weightTotal],
						localPosition: localPosition.toArray() as [number, number, number],
						worldPosition: hit.point.toArray() as [number, number, number],
						normal: normal.toArray() as [number, number, number],
						artifactRef: `${evidenceId}@${saved.artifactSha256}`
					};
				};
				renderer.domElement.addEventListener('pointerup', pick);
				const draw = () => { if (disposed || !renderer) return; controls.update(); renderer.render(scene, camera); frame = requestAnimationFrame(draw); };
				const fit = () => { const w = host.clientWidth, h = Math.max(260, host.clientHeight); renderer!.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); };
				resize = new ResizeObserver(fit); resize.observe(host); fit(); draw();
				cleanupScene = () => { renderer?.domElement.removeEventListener('pointerup', pick); bvh?.dispose(); controls.dispose(); geometry.dispose(); material.dispose(); marker.geometry.dispose(); (marker.material as Material).dispose(); scene.clear(); };
				status = `${(saved.positions.length / 3).toLocaleString()} vertices · ${(saved.indices.length / 3).toLocaleString()} triangles · relative depth estimate`;
				loadState = 'ok';
			} catch (cause) { bvh?.dispose(); if (!disposed) { error = cause instanceof Error ? cause.message : 'Mesh could not be loaded'; bvhState = 'error'; loadState = 'error'; } }
		})();
		return () => { disposed = true; controller.abort(); cancelAnimationFrame(frame); resize?.disconnect(); cleanupScene?.(); renderer?.dispose(); host.replaceChildren(); };
	});

	/** Errors arrive as JSON with a status code; a mesh arrives as the stored artifact bytes. */
	async function readSavedMesh(response: Response, expectedSourceRevision: string | null) {
		if (!response.ok) {
			const body = (await response.json().catch(() => null)) as { status?: unknown } | null;
			throw new Error(typeof body?.status === 'string' ? body.status : 'Mesh could not be loaded');
		}
		assertSpatialArtifactResponseV1(response.headers, expectedSourceRevision);
		const header = (name: string) => response.headers.get(`x-spatial-${name}`) ?? '';
		if (header('evidence-id') !== evidenceId) throw new Error('EVIDENCE_ID_MISMATCH');
		const bytes = new Uint8Array(await response.arrayBuffer());
		// crypto.subtle exists only in a secure context; the server has already checked the digest.
		if (globalThis.crypto?.subtle) {
			const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
			const hex = Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('');
			if (header('artifact-sha256') !== `sha256:${hex}`) throw new Error('ARTIFACT_DIGEST_MISMATCH');
		}
		const mesh = decodeSpatialArtifactV1(bytes, JSON.parse(header('bounds')) as SpatialBoundsV1);
		if (mesh.positions.length / 3 !== Number(header('vertex-count')) || mesh.indices.length / 3 !== Number(header('triangle-count'))) {
			throw new Error('GEOMETRY_COUNT_MISMATCH');
		}
		return { ...mesh, artifactSha256: header('artifact-sha256') };
	}
</script>

<section class="mesh-view" aria-label="Saved derived relief mesh" data-testid="saved-spatial-primitive">
	<div class="viewport" bind:this={host}></div>
	<p class="status" role="status" data-state={loadState}>{error ?? status}</p>
	<p class="pick-status" data-testid="spatial-bvh-status" data-state={bvhState}>
		{#if bvhState === 'ready'}BVH ready · click a visible triangle to inspect its local/world coordinates{:else if bvhState === 'error'}BVH picking unavailable{:else}Building spatial index…{/if}
	</p>
	{#if selection}
		<p class="marker-note" data-testid="spatial-marker-preview">Illustrative surface marker preview · not saved to the case</p>
		<dl class="pick-details" data-testid="spatial-pick-details">
			<div><dt>Derived asset</dt><dd>{selection.artifactRef}</dd></div>
			<div><dt>Triangle</dt><dd>{selection.triangleIndex} · vertices {selection.vertexIndices.join(', ')}</dd></div>
			<div><dt>Barycentric</dt><dd data-testid="spatial-pick-barycentric">{selection.barycentric.map((value) => value.toFixed(4)).join(', ')}</dd></div>
			<div><dt>Mesh local XYZ</dt><dd data-testid="spatial-pick-local">{selection.localPosition.map((value) => value.toFixed(4)).join(', ')}</dd></div>
			<div><dt>Scene world XYZ</dt><dd data-testid="spatial-pick-world">{selection.worldPosition.map((value) => value.toFixed(4)).join(', ')}</dd></div>
			<div><dt>Surface normal</dt><dd data-testid="spatial-pick-normal">{selection.normal.map((value) => value.toFixed(4)).join(', ')}</dd></div>
			<div><dt>Coordinate status</dt><dd>Relative depth estimate · unscaled · not persisted</dd></div>
		</dl>
	{/if}
</section>

<style>
	.mesh-view { overflow: hidden; border: 1px solid #625d57; border-radius: 4px; background: #171b22; }
	.viewport { width: 100%; height: 440px; min-height: 260px; }
	.viewport :global(canvas) { display: block; width: 100%; height: 100%; touch-action: none; }
	.mesh-view p.status { margin: 0; padding: 9px 12px; color: #f2eee8 !important; font-size: 12px; }
	.mesh-view p.pick-status { margin: 0; padding: 0 12px 9px; color: #b7c4d2; font-size: 11px; }
	.mesh-view p.marker-note { margin: 0; padding: 7px 12px; border-top: 1px solid #454c57; color: #ffb2a9; font-size: 11px; }
	.pick-details { display: grid; gap: 5px; margin: 0; padding: 9px 12px 12px; border-top: 1px solid #454c57; color: #f2eee8; font: 11px/1.4 ui-monospace, monospace; }
	.pick-details div { display: grid; grid-template-columns: 132px minmax(0, 1fr); gap: 8px; }
	.pick-details dt { color: #aeb7c2; }
	.pick-details dd { margin: 0; overflow-wrap: anywhere; }
</style>
