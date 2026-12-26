<script lang="ts">
	import { onMount } from 'svelte';

	interface Props {
		stateLabel?: string;
		busy?: boolean;
		confidence?: number | null;
		objUrl?: string;
	}

	let {
		stateLabel = 'Listening',
		busy = false,
		confidence = null,
		objUrl = '/models/courtroom/jester_accessories_v1.obj'
	}: Props = $props();

	let canvasEl: HTMLCanvasElement | undefined = $state();
	let containerEl: HTMLDivElement | undefined = $state();
	let status = $state<'loading' | 'ready' | 'fallback'>('loading');
	let backend = $state<'webgl2' | 'webgl' | 'none'>('none');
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
				const THREE = await import('three');
				const [{ OBJLoader }, { OrbitControls }] = await Promise.all([
					import('three/addons/loaders/OBJLoader.js'),
					import('three/addons/controls/OrbitControls.js')
				]);
				if (disposed || !canvasEl || !containerEl) return;

				const gl2 = canvasEl.getContext('webgl2', { antialias: true, alpha: false });
				const gl = gl2 ?? canvasEl.getContext('webgl', { antialias: true, alpha: false });
				if (!gl) {
					status = 'fallback';
					backend = 'none';
					errorMsg = 'WebGL unavailable';
					return;
				}
				backend = gl2 ? 'webgl2' : 'webgl';

				const width = Math.max(containerEl.clientWidth, 240);
				const height = Math.max(containerEl.clientHeight, 200);

				const renderer = new THREE.WebGLRenderer({ canvas: canvasEl, context: gl, antialias: true });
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
						if ((node as { geometry?: { dispose: () => void } }).geometry) {
							(node as { geometry: { dispose: () => void } }).geometry.dispose();
						}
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
				loaded.traverse((child) => {
					const mesh = child as { isMesh?: boolean; material?: unknown };
					if (mesh.isMesh) mesh.material = mat;
				});

				const pivot = new THREE.Group();
				pivot.position.set(0, 0, 0);
				pivot.add(loaded);
				scene.add(pivot);

				status = 'ready';

				const resizeObserver = new ResizeObserver(() => {
					if (disposed || !containerEl) return;
					const w = Math.max(containerEl.clientWidth, 160);
					const h = Math.max(containerEl.clientHeight, 160);
					camera.aspect = w / h;
					camera.updateProjectionMatrix();
					renderer.setSize(w, h, false);
				});
				resizeObserver.observe(containerEl);

				const clock = new THREE.Clock();
				const animate = () => {
					if (disposed) return;
					rafId = requestAnimationFrame(animate);
					const t = clock.getElapsedTime();
					const speed = busyRef ? 1.4 : 0.4;
					pivot.rotation.y = Math.sin(t * speed * 0.65) * 0.35;
					pivot.position.y = Math.sin(t * (busyRef ? 3.2 : 1.2)) * 0.05;
					stars.rotation.y = t * 0.015;
					controls.update();
					renderer.render(scene, camera);
				};
				animate();

				cleanup = () => {
					resizeObserver.disconnect();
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
		height: 210px;
		border-radius: 8px;
		overflow: hidden;
		background: radial-gradient(circle at 35% 30%, #1d1938 0%, #0b0c18 75%);
		border: 1px solid rgba(214, 182, 118, 0.28);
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
		padding: 0.14rem 0.45rem;
		border-radius: 999px;
		font-size: 0.65rem;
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
