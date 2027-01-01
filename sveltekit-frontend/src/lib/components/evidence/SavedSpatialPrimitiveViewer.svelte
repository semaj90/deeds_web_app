<script lang="ts">
	import { onMount } from 'svelte';
	let { caseId, evidenceId } = $props<{ caseId: string; evidenceId: string }>();
	let host: HTMLDivElement;
	let status = $state('Loading saved relief mesh…');
	let error = $state<string | null>(null);
	onMount(() => {
		let disposed = false;
		let renderer: import('three').WebGLRenderer | undefined;
		let frame = 0;
		let resize: ResizeObserver | undefined;
		let cleanupScene: (() => void) | undefined;
		const controller = new AbortController();
		void (async () => {
			try {
				const response = await fetch(`/api/cases/${encodeURIComponent(caseId)}/spatial-primitives/${encodeURIComponent(evidenceId)}`, { signal: controller.signal, cache: 'no-store' });
				const body: unknown = await response.json();
				if (!response.ok || !isSpatialPrimitiveResponse(body, evidenceId)) {
					const reason = typeof body === 'object' && body !== null && 'status' in body && typeof body.status === 'string' ? body.status : 'Mesh could not be loaded';
					throw new Error(reason);
				}
				const THREE = await import('three');
				const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
				if (disposed) return;
				const scene = new THREE.Scene(); scene.background = new THREE.Color('#171b22');
				const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 1000); camera.position.set(5, 4, 6);
				renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false }); renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
				host.replaceChildren(renderer.domElement);
				const controls = new OrbitControls(camera, renderer.domElement); controls.enableDamping = true;
				const geometry = new THREE.BufferGeometry();
				geometry.setAttribute('position', new THREE.Float32BufferAttribute(body.primitive.positions, 3));
				geometry.setIndex(body.primitive.indices); geometry.computeVertexNormals(); geometry.computeBoundingSphere();
				const material = new THREE.MeshStandardMaterial({ color: '#89b4d8', roughness: 0.8, metalness: 0, side: THREE.DoubleSide });
				const mesh = new THREE.Mesh(geometry, material); scene.add(mesh);
				const bounds = new THREE.Box3().setFromBufferAttribute(geometry.getAttribute('position') as import('three').BufferAttribute);
				const center = bounds.getCenter(new THREE.Vector3()); mesh.position.sub(center); controls.target.set(0, 0, 0);
				scene.add(new THREE.HemisphereLight(0xe3f0ff, 0x303846, 2));
				const light = new THREE.DirectionalLight(0xffffff, 2); light.position.set(4, 8, 6); scene.add(light);
				const size = Math.max(bounds.getSize(new THREE.Vector3()).length(), 0.1); camera.position.set(size * 1.25, size, size * 1.5); camera.near = size / 1000; camera.far = size * 20; camera.updateProjectionMatrix();
				const draw = () => { if (disposed || !renderer) return; controls.update(); renderer.render(scene, camera); frame = requestAnimationFrame(draw); };
				const fit = () => { const w = host.clientWidth, h = Math.max(260, host.clientHeight); renderer!.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); };
				resize = new ResizeObserver(fit); resize.observe(host); fit(); draw();
				cleanupScene = () => { controls.dispose(); geometry.dispose(); material.dispose(); scene.clear(); };
				status = `${body.primitive.vertexCount.toLocaleString()} vertices · ${body.primitive.triangleCount.toLocaleString()} triangles · relative depth estimate`;
			} catch (cause) { if (!disposed) error = cause instanceof Error ? cause.message : 'Mesh could not be loaded'; }
		})();
		return () => { disposed = true; controller.abort(); cancelAnimationFrame(frame); resize?.disconnect(); cleanupScene?.(); renderer?.dispose(); host.replaceChildren(); };
	});

	function isSpatialPrimitiveResponse(value: unknown, expectedEvidenceId: string): value is {
		status: 'OK'; evidenceId: string; primitive: { positions: number[]; indices: number[]; vertexCount: number; triangleCount: number };
	} {
		if (typeof value !== 'object' || value === null || !('status' in value) || value.status !== 'OK' ||
			!('evidenceId' in value) || value.evidenceId !== expectedEvidenceId || !('primitive' in value) ||
			typeof value.primitive !== 'object' || value.primitive === null) return false;
		const primitive = value.primitive;
		if (!('positions' in primitive) || !Array.isArray(primitive.positions) || !('indices' in primitive) ||
			!Array.isArray(primitive.indices) || !('vertexCount' in primitive) || !Number.isInteger(primitive.vertexCount) ||
			!('triangleCount' in primitive) || !Number.isInteger(primitive.triangleCount)) return false;
		return primitive.positions.length === (primitive.vertexCount as number) * 3 &&
			primitive.indices.length === (primitive.triangleCount as number) * 3 &&
			primitive.positions.length <= 300_000 && primitive.indices.length <= 900_000 &&
			primitive.positions.every((n) => typeof n === 'number' && Number.isFinite(n)) &&
			primitive.indices.every((n) => Number.isInteger(n) && n >= 0 && n < (primitive.vertexCount as number));
	}
</script>

<section class="mesh-view" aria-label="Saved derived relief mesh" data-testid="saved-spatial-primitive">
	<div class="viewport" bind:this={host}></div>
	<p class="status" role="status">{error ?? status}</p>
</section>

<style>
	.mesh-view { overflow: hidden; border: 1px solid #625d57; border-radius: 4px; background: #171b22; }
	.viewport { width: 100%; height: 440px; min-height: 260px; }
	.viewport :global(canvas) { display: block; width: 100%; height: 100%; touch-action: none; }
	.status { margin: 0; padding: 9px 12px; color: #f2eee8; font-size: 12px; }
</style>
