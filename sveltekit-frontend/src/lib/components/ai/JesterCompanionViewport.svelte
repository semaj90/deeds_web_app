<script lang="ts">
	import { onMount } from 'svelte';

	interface Props {
		stateLabel?: string;
		busy?: boolean;
		confidence?: number | null;
		objUrl?: string;
		/** Wander across the canvas with holographic sprite particles. */
		roam?: boolean;
		/** Draw with Three's WebGPU renderer. Read once on mount; remount to change it. */
		gpu?: boolean;
	}

	// Closed loop control points: x is a fraction of the visible half-width, y and z are scene units.
	const ROAM_POINTS: [number, number, number][] = [
		[-1, -0.1, 0],
		[-0.5, 0.2, -0.7],
		[0, -0.05, 0.4],
		[0.5, 0.25, -0.5],
		[1, -0.1, 0],
		[0.45, -0.2, 0.5],
		[-0.45, 0.1, 0.3]
	];
	const ROAM_SECONDS = 14;

	let {
		stateLabel = 'Listening',
		busy = false,
		confidence = null,
		objUrl = '/models/courtroom/jester_accessories_v1.obj',
		roam = false,
		gpu = false
	}: Props = $props();

	let canvasEl: HTMLCanvasElement | undefined = $state();
	let containerEl: HTMLDivElement | undefined = $state();
	let status = $state<'loading' | 'ready' | 'fallback'>('loading');
	let taauCanvas: HTMLCanvasElement | undefined = $state();
	let taauOn = $state(false);
	let taauNote = $state('');
	let toggleTaau = $state<(() => Promise<void>) | null>(null);
	let backend = $state<'webgpu' | 'webgl2' | 'webgl' | 'none'>('none');
	let errorMsg = $state<string | null>(null);

	let rimLightRef: { color: { setHex: (hex: number) => void } } | null = null;
	let busyRef = false;

	const moodColor = $derived.by(() => {
		const label = stateLabel.toLowerCase();
		if (busy || label.includes('analyz') || label.includes('process') || label.includes('query')) return 0x38bdf8;
		if (label.includes('verif') || label.includes('ready') || label.includes('conclud')) return 0x34d399;
		if (label.includes('risk') || label.includes('contradict') || label.includes('alert')) return 0xf87171;
		return 0xd6b676; // champagne gold — Listening / idle
	});

	$effect(() => {
		busyRef = busy;
		if (rimLightRef) rimLightRef.color.setHex(moodColor);
	});

	onMount(() => {
		if (!canvasEl || !containerEl) return;
		let disposed = false;
		let rafId = 0;
		let cleanup: (() => void) | null = null;

		(async () => {
			try {
				const webgpu = gpu ? await import('three/webgpu') : null;
				const THREE = (webgpu ?? (await import('three'))) as typeof import('three');
				const [{ OBJLoader }, { OrbitControls }] = await Promise.all([
					import('three/addons/loaders/OBJLoader.js'),
					import('three/addons/controls/OrbitControls.js')
				]);
				if (disposed || !canvasEl || !containerEl) return;


				const width = Math.max(containerEl.clientWidth, 240);
				const height = Math.max(containerEl.clientHeight, 200);

				let renderer: import('three').WebGLRenderer;
				if (webgpu) {
					const made = new webgpu.WebGPURenderer({ canvas: canvasEl, antialias: true });
					await made.init();
					// Three falls back to WebGL2 by itself; report what actually started.
					backend = (made.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'webgpu' : 'webgl2';
					renderer = made as unknown as import('three').WebGLRenderer;
					if (disposed) return renderer.dispose();
				} else {
					const gl2 = canvasEl.getContext('webgl2', { antialias: true, alpha: false });
					const gl = gl2 ?? canvasEl.getContext('webgl', { antialias: true, alpha: false });
					if (!gl) {
						status = 'fallback';
						backend = 'none';
						errorMsg = 'WebGL unavailable';
						return;
					}
					backend = gl2 ? 'webgl2' : 'webgl';
					renderer = new THREE.WebGLRenderer({ canvas: canvasEl, context: gl, antialias: true });
				}
				renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
				renderer.setSize(width, height, false);
				renderer.setClearColor(0x0b0c18, 1);

				const scene = new THREE.Scene();
				scene.fog = new THREE.FogExp2(0x0b0c18, 0.08);

				const camera = new THREE.PerspectiveCamera(38, width / height, 0.1, 100);
				camera.position.set(0, 0.15, 3.8);

				const controls = new OrbitControls(camera, canvasEl);
				controls.enableDamping = true;
				controls.enablePan = false;
				controls.minDistance = 1.6;
				controls.maxDistance = 8.0;
				controls.target.set(0, 0, 0);

				// Subtle starfield backdrop
				const starCount = 260;
				const starPos = new Float32Array(starCount * 3);
				for (let i = 0; i < starCount; i++) {
					starPos[i * 3] = (Math.random() - 0.5) * 28;
					starPos[i * 3 + 1] = (Math.random() - 0.5) * 18;
					starPos[i * 3 + 2] = -3 - Math.random() * 14;
				}
				const starGeo = new THREE.BufferGeometry();
				starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
				const starMat = new THREE.PointsMaterial({ color: 0xf5ebd6, size: 0.06, transparent: true, opacity: 0.72 });
				const stars = new THREE.Points(starGeo, starMat);
				scene.add(stars);

				// Warm studio + state-reactive rim lighting
				const hemi = new THREE.HemisphereLight(0xf6efe2, 0x1b1630, 0.85);
				scene.add(hemi);
				const keyLight = new THREE.DirectionalLight(0xffe7c2, 1.4);
				keyLight.position.set(3, 5, 4);
				scene.add(keyLight);
				const rimLight = new THREE.DirectionalLight(moodColor, 1.9);
				rimLight.position.set(-4, 2.5, -2);
				scene.add(rimLight);
				rimLightRef = rimLight;

				// Load existing jester companion mesh
				const loader = new OBJLoader();
				const loaded = await loader.loadAsync(objUrl);
				if (disposed) {
					loaded.traverse((node) => {
						const mesh = node as unknown as { geometry?: { dispose: () => void } };
						mesh.geometry?.dispose();
					});
					return;
				}

				const box = new THREE.Box3().setFromObject(loaded);
				const size = new THREE.Vector3();
				const center = new THREE.Vector3();
				box.getSize(size);
				box.getCenter(center);
				const maxDim = Math.max(size.x, size.y, size.z, 0.001);
				const scale = 2.2 / maxDim;
				loaded.scale.setScalar(scale);
				loaded.position.copy(center).multiplyScalar(-scale);

				const mat = new THREE.MeshStandardMaterial({
					color: 0xe6dcc8,
					roughness: 0.42,
					metalness: 0.18
				});
				// Roaming jester wears a harlequin diamond texture drawn here, sampled without filtering.
				if (roam) {
					const tile = document.createElement('canvas');
					tile.width = tile.height = 256;
					const paint = tile.getContext('2d');
					if (paint) {
						// Drawn in 64-unit coordinates, at four times the resolution for clean edges.
						paint.scale(4, 4);
						paint.fillStyle = '#7a1f3d';
						paint.fillRect(0, 0, 64, 64);
						paint.fillStyle = '#e0b45a';
						for (const [x, y] of [[16, 16], [48, 48]]) {
							paint.beginPath();
							paint.moveTo(x, y - 16);
							paint.lineTo(x + 16, y);
							paint.lineTo(x, y + 16);
							paint.lineTo(x - 16, y);
							paint.fill();
						}
						const map = new THREE.CanvasTexture(tile);
						map.colorSpace = THREE.SRGBColorSpace;
						map.wrapS = map.wrapT = THREE.RepeatWrapping;
						map.magFilter = THREE.NearestFilter;
						map.repeat.set(3, 3);
						mat.map = map;
						mat.color.set(0xffffff);
					}
				}
				loaded.traverse((child) => {
					const mesh = child as { isMesh?: boolean; material?: unknown };
					if (mesh.isMesh) mesh.material = mat;
				});

				const pivot = new THREE.Group();
				pivot.position.set(0, 0, 0);
				pivot.add(loaded);
				if (roam) pivot.scale.setScalar(0.75);
				scene.add(pivot);

				status = 'ready';

				let taau: { render: (s: typeof scene, c: typeof camera) => Promise<void>; dispose: () => void } | null = null;
				let taauPending = false;
				const stopTaau = (note = '') => {
					taauOn = false;
					taauNote = note;
					taau?.dispose();
					taau = null;
				};
				toggleTaau = async () => {
					if (taauOn) return stopTaau();
					if (!taauCanvas || !containerEl) return;
					taauNote = 'Starting TAAU…';
					const { createTaauViewV1 } = await import('$lib/webgpu/taau-three-capture-v1.js');
					const ratio = renderer.getPixelRatio();
					const made = await createTaauViewV1(renderer, taauCanvas, {
						width: Math.round(containerEl.clientWidth * ratio),
						height: Math.round(containerEl.clientHeight * ratio),
						scale: 1.5
					});
					if (made.ok === false) return stopTaau(made.reason);
					if (disposed) return made.dispose();
					taau = made;
					taauOn = true;
					taauNote = '';
				};

				// Click dents the companion mesh, double-click restores it. Toy only: never used on evidence.
				type Mesh = import('three').Mesh;
				const rest = new Map<Mesh, Float32Array>();
				const raycaster = new THREE.Raycaster();
				let downAt = [0, 0];
				const onDown = (e: PointerEvent) => (downAt = [e.clientX, e.clientY]);
				const onUp = (e: PointerEvent) => {
					// A drag orbits the camera and must not dent.
					if (!roam || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 4) return;
					const box = canvasEl!.getBoundingClientRect();
					raycaster.setFromCamera(
						new THREE.Vector2(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2),
						camera
					);
					const hit = raycaster.intersectObject(loaded, true)[0];
					if (!hit) return;
					const mesh = hit.object as Mesh;
					const position = mesh.geometry.getAttribute('position');
					if (!rest.has(mesh)) rest.set(mesh, Float32Array.from(position.array));
					const toLocal = mesh.matrixWorld.clone().invert();
					const centre = hit.point.clone().applyMatrix4(toLocal);
					// World-space brush size and depth, expressed in the mesh's own units.
					const unit = 1 / mesh.getWorldScale(new THREE.Vector3()).x;
					const push = raycaster.ray.direction.clone().transformDirection(toLocal).multiplyScalar(0.14 * unit);
					const radius = 0.3 * unit;
					const vertex = new THREE.Vector3();
					for (let i = 0; i < position.count; i++) {
						vertex.fromBufferAttribute(position, i);
						const reach = 1 - vertex.distanceTo(centre) / radius;
						if (reach <= 0) continue;
						vertex.addScaledVector(push, reach * reach * (3 - 2 * reach));
						position.setXYZ(i, vertex.x, vertex.y, vertex.z);
					}
					position.needsUpdate = true;
					mesh.geometry.computeVertexNormals();
					mesh.geometry.computeBoundingSphere();
				};
				const onReset = () => {
					for (const [mesh, original] of rest) {
						const position = mesh.geometry.getAttribute('position');
						(position.array as Float32Array).set(original);
						position.needsUpdate = true;
						mesh.geometry.computeVertexNormals();
						mesh.geometry.computeBoundingSphere();
					}
				};
				canvasEl.addEventListener('pointerdown', onDown);
				canvasEl.addEventListener('pointerup', onUp);
				canvasEl.addEventListener('dblclick', onReset);
				const listening = canvasEl;

				const resizeObserver = new ResizeObserver(() => {
					if (disposed || !containerEl) return;
					const w = Math.max(containerEl.clientWidth, 160);
					const h = Math.max(containerEl.clientHeight, 160);
					camera.aspect = w / h;
					camera.updateProjectionMatrix();
					renderer.setSize(w, h, false);
					// The upscaler has a fixed output size; turn it off rather than stretch it.
					if (taau) stopTaau('TAAU off after resize');
				});
				resizeObserver.observe(containerEl);

				const clock = new THREE.Clock();
				let path: InstanceType<typeof THREE.CatmullRomCurve3> | null = null;
				let pathReach = -1;
				const heading = new THREE.Vector3();
				const stillMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
				const animate = () => {
					if (disposed) return;
					rafId = requestAnimationFrame(animate);
					const t = clock.getElapsedTime();
					const speed = busyRef ? 1.4 : 0.4;
					pivot.rotation.y = Math.sin(t * speed * 0.65) * 0.35;
					pivot.position.y = Math.sin(t * (busyRef ? 3.2 : 1.2)) * 0.05;
					if (roam && !stillMotion) {
						// Visible half-width at the model's depth, so the path stays on screen.
						const reach = Math.max(Math.tan((camera.fov * Math.PI) / 360) * camera.position.z * camera.aspect - 0.8, 0);
						// Rebuilt only on resize, so arc-length speed stays even at any width.
						if (reach !== pathReach) {
							pathReach = reach;
							path = new THREE.CatmullRomCurve3(
								ROAM_POINTS.map(([x, y, z]) => new THREE.Vector3(x * reach, y, z)),
								true,
								'centripetal'
							);
						}
						const u = (t / ROAM_SECONDS) % 1;
						path!.getPointAt(u, pivot.position);
						path!.getTangentAt(u, heading);
						pivot.rotation.y = heading.x * 0.9;
					}
					stars.rotation.y = t * 0.015;
					controls.update();
					if (!taau) renderer.render(scene, camera);
					else if (!taauPending) {
						taauPending = true;
						taau.render(scene, camera)
							.catch((err) => stopTaau(err instanceof Error ? err.message : 'TAAU failed'))
							.finally(() => (taauPending = false));
					}
				};
				animate();

				cleanup = () => {
					resizeObserver.disconnect();
					listening.removeEventListener('pointerdown', onDown);
					listening.removeEventListener('pointerup', onUp);
					listening.removeEventListener('dblclick', onReset);
					taau?.dispose();
					mat.map?.dispose();
					controls.dispose();
					starGeo.dispose();
					starMat.dispose();
					mat.dispose();
					loaded.traverse((node) => {
						const mesh = node as { geometry?: { dispose: () => void } };
						mesh.geometry?.dispose();
					});
					renderer.dispose();
					rimLightRef = null;
				};
			} catch (err) {
				if (disposed) return;
				status = 'fallback';
				errorMsg = err instanceof Error ? err.message : 'Companion viewport unavailable';
			}
		})();

		return () => {
			disposed = true;
			cancelAnimationFrame(rafId);
			cleanup?.();
		};
	});
</script>

<div class="jester-viewport" bind:this={containerEl}>
	<canvas bind:this={canvasEl} class="jester-canvas" aria-label="3D AI Contextual Assistant companion"></canvas>

	{#if roam}
		<canvas bind:this={taauCanvas} class="taau-out" class:on={taauOn} aria-hidden="true"></canvas>
		<button type="button" class="taau-btn" aria-pressed={taauOn} disabled={status !== 'ready' || gpu} title={gpu ? 'TAAU capture needs the WebGL renderer' : undefined} onclick={() => toggleTaau?.()}>
			{taauOn ? 'TAAU on' : 'TAAU off'}{taauNote ? ` · ${taauNote}` : ''}
		</button>
		<div class="holo" aria-hidden="true">
			{#each { length: 28 } as _, i}
				<span
					style:left="{(i * 37) % 100}%"
					style:--size="{6 + (i % 5) * 3}px"
					style:--dur="{4 + (i % 7)}s"
					style:--delay="{-(i % 11)}s"
					style:--hue="{170 + ((i * 29) % 150)}"
				></span>
			{/each}
		</div>
	{/if}

	<div class="viewport-hud top">
		<span class="badge state" data-busy={busy}>{stateLabel}</span>
		<span class="badge muted">backend={backend}</span>
	</div>

	<div class="viewport-hud bottom">
		<span class="badge subtle">NON-EVIDENCE COMPANION</span>
		{#if confidence !== null}
			<span class="badge subtle">{confidence}% conf</span>
		{/if}
	</div>

	{#if status === 'loading'}
		<div class="overlay">Loading 3D companion...</div>
	{:else if status === 'fallback'}
		<div class="overlay fallback">
			<strong>3D companion offline</strong>
			<span>{errorMsg ?? 'WebGL unavailable'}</span>
		</div>
	{/if}
</div>

<style>
	.jester-viewport {
		position: relative;
		width: 100%;
		height: 310px;
		border-radius: 10px;
		overflow: hidden;
		background: radial-gradient(circle at 35% 30%, #1d1938 0%, #0b0c18 75%);
		border: 1px solid rgba(214, 182, 118, 0.36);
	}

	.holo {
		position: absolute;
		inset: 0;
		pointer-events: none;
		mix-blend-mode: screen;
	}

	.holo span {
		position: absolute;
		top: 100%;
		width: var(--size);
		height: var(--size);
		background: linear-gradient(135deg, hsl(var(--hue) 100% 75%), transparent 45%, hsl(calc(var(--hue) + 90) 100% 70%));
		clip-path: polygon(50% 0, 62% 38%, 100% 50%, 62% 62%, 50% 100%, 38% 62%, 0 50%, 38% 38%);
		filter: drop-shadow(0 0 5px hsl(var(--hue) 100% 65%));
		animation: holo-rise var(--dur) linear var(--delay) infinite;
	}

	@keyframes holo-rise {
		0% { transform: translate(0, 0) rotate(0deg) scale(0.6); opacity: 0; }
		15% { opacity: 0.95; }
		50% { transform: translate(18px, -160px) rotate(180deg) scale(1.15); }
		100% { transform: translate(-12px, -320px) rotate(360deg) scale(0.5); opacity: 0; filter: hue-rotate(180deg); }
	}

	@media (prefers-reduced-motion: reduce) {
		.holo {
			display: none;
		}
	}

	.taau-out {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		pointer-events: none;
		visibility: hidden;
	}

	.taau-out.on {
		visibility: visible;
	}

	.taau-btn {
		position: absolute;
		right: 0.5rem;
		bottom: 0.45rem;
		z-index: 1;
		padding: 0.2rem 0.6rem;
		border-radius: 999px;
		border: 1px solid rgba(214, 182, 118, 0.45);
		background: rgba(15, 23, 42, 0.75);
		color: #f6e7c6;
		font: 0.72rem ui-monospace, SFMono-Regular, monospace;
		cursor: pointer;
	}

	.jester-canvas {
		width: 100%;
		height: 100%;
		display: block;
	}

	.viewport-hud {
		position: absolute;
		left: 0.5rem;
		right: 0.5rem;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.35rem;
		pointer-events: none;
	}

	.viewport-hud.top {
		top: 0.45rem;
	}

	.viewport-hud.bottom {
		bottom: 0.45rem;
	}

	.badge {
		padding: 0.2rem 0.6rem;
		border-radius: 999px;
		font-size: 0.72rem;
		font-family: ui-monospace, SFMono-Regular, monospace;
		letter-spacing: 0.03em;
		backdrop-filter: blur(4px);
	}

	.badge.state {
		background: rgba(214, 182, 118, 0.2);
		color: #f6e7c6;
		border: 1px solid rgba(214, 182, 118, 0.45);
	}

	.badge.state[data-busy='true'] {
		background: rgba(56, 189, 248, 0.2);
		color: #bae6fd;
		border-color: rgba(56, 189, 248, 0.5);
	}

	.badge.muted {
		background: rgba(15, 23, 42, 0.65);
		color: #cbd5e1;
		border: 1px solid rgba(148, 163, 184, 0.25);
	}

	.badge.subtle {
		background: rgba(15, 23, 42, 0.62);
		color: rgba(226, 232, 240, 0.8);
		border: 1px solid rgba(148, 163, 184, 0.2);
	}

	.overlay {
		position: absolute;
		inset: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 0.25rem;
		font-size: 0.72rem;
		color: #e2e8f0;
		background: rgba(11, 12, 24, 0.72);
		pointer-events: none;
	}

	.overlay.fallback span {
		font-size: 0.65rem;
		color: #94a3b8;
	}
</style>
