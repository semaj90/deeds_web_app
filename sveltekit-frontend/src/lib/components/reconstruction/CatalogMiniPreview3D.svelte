<script lang="ts">
	import * as THREE from 'three';
	import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
	import {
		applyLookToMaterial,
		makeRetroMaterial
	} from '$lib/courtroom/n64/retro-shader.js';
	import type { CatalogHitViewV1 } from '$lib/reconstruction/catalog-search-view-v1.js';
	import {
		BUNDLED_CATALOG_MODELS_V1,
		findBundledCatalogModelV1,
		formatBundledModelSizeV1
	} from '$lib/reconstruction/bundled-catalog-models-v1.js';

	let { hit }: { hit: CatalogHitViewV1 } = $props();

	let canvasEl = $state<HTMLCanvasElement | null>(null);
	let wireframe = $state(false);
	let status = $state('');
	let localLabel = $state<string | null>(null);
	let selectedBundledId = $state('');

	let scene: THREE.Scene | null = null;
	let camera: THREE.PerspectiveCamera | null = null;
	let controls: OrbitControls | null = null;
	let currentGroup: THREE.Group | null = null;
	let activeMaterials: THREE.Material[] = [];
	let activeTextures: THREE.Texture[] = [];

	/** Tiny 32×32 RGBA diagonal sheen texture (4 KB uncompressed) for low-poly blue car glass. */
	function createBlueGlassTexture(): THREE.CanvasTexture {
		const size = 32;
		const c = document.createElement('canvas');
		c.width = size;
		c.height = size;
		const ctx = c.getContext('2d');
		if (ctx) {
			const grad = ctx.createLinearGradient(0, 0, size, size);
			grad.addColorStop(0.0, 'rgba(72, 148, 214, 0.72)');
			grad.addColorStop(0.38, 'rgba(128, 198, 245, 0.80)');
			grad.addColorStop(0.46, 'rgba(228, 246, 255, 0.92)');
			grad.addColorStop(0.56, 'rgba(110, 184, 238, 0.76)');
			grad.addColorStop(1.0, 'rgba(34, 88, 148, 0.78)');
			ctx.fillStyle = grad;
			ctx.fillRect(0, 0, size, size);
		}
		const tex = new THREE.CanvasTexture(c);
		tex.colorSpace = THREE.SRGBColorSpace;
		tex.generateMipmaps = false;
		tex.minFilter = THREE.LinearFilter;
		tex.magFilter = THREE.LinearFilter;
		activeTextures.push(tex);
		return tex;
	}

	function makeGlassMat(): THREE.MeshStandardMaterial {
		const m = new THREE.MeshStandardMaterial({
			color: '#7cc4fa',
			map: createBlueGlassTexture(),
			transparent: true,
			opacity: 0.72,
			roughness: 0.14,
			metalness: 0.45,
			depthWrite: false,
			wireframe,
			side: THREE.DoubleSide
		});
		activeMaterials.push(m);
		return m;
	}

	function buildRampGeometry(): THREE.BufferGeometry {
		const shape = new THREE.Shape();
		shape.moveTo(-0.7, 0);
		shape.lineTo(0.7, 0);
		shape.lineTo(0.7, 0.85);
		shape.closePath();
		const geom = new THREE.ExtrudeGeometry(shape, { depth: 1.0, bevelEnabled: false });
		geom.translate(0, -0.425, -0.5);
		return geom;
	}

	function buildArchGeometry(): THREE.BufferGeometry {
		const outer = new THREE.Shape();
		outer.absarc(0, 0, 0.85, 0, Math.PI, false);
		outer.lineTo(-0.55, 0);
		outer.absarc(0, 0, 0.55, Math.PI, 0, true);
		outer.closePath();
		const geom = new THREE.ExtrudeGeometry(outer, { depth: 0.45, bevelEnabled: false, curveSegments: 12 });
		geom.translate(0, -0.35, -0.225);
		return geom;
	}

	function makeMat(hex: string, doubleSide = false): THREE.MeshStandardMaterial {
		const m = new THREE.MeshStandardMaterial({
			color: hex,
			roughness: 0.65,
			metalness: 0.08,
			wireframe,
			side: doubleSide ? THREE.DoubleSide : THREE.FrontSide
		});
		activeMaterials.push(m);
		return m;
	}

	function buildProceduralGroup(item: CatalogHitViewV1): THREE.Group {
		const group = new THREE.Group();
		const id = item.id.toLowerCase();

		if (item.kind === 'shader' && id.startsWith('shader:retro-')) {
			const lookKey = id.slice('shader:retro-'.length);
			const mat = makeRetroMaterial(new THREE.Color('#c9a86a'));
			applyLookToMaterial(mat, lookKey);
			mat.wireframe = wireframe;
			activeMaterials.push(mat);
			group.add(new THREE.Mesh(new THREE.TorusKnotGeometry(0.55, 0.18, 96, 16), mat));
			return group;
		}

		if (item.kind === 'blueprint') {
			if (id.includes('oak_tree')) {
				const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.18, 1.0, 6), makeMat('#6f4e37'));
				trunk.position.y = 0.05;
				group.add(trunk);
				const canopyMat = makeMat('#3a6b35', true);
				const c1 = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 1.1), canopyMat);
				c1.position.y = 0.72;
				const c2 = c1.clone();
				c2.rotation.y = Math.PI / 2;
				group.add(c1, c2);
				return group;
			}
			if (id.includes('sedan')) {
				const body = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.42, 0.9), makeMat('#8b261d'));
				body.position.y = 0.05;
				const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.34, 0.82), makeMat('#a83b31'));
				cabin.position.set(-0.08, 0.4, 0);
				group.add(body, cabin);

				// 6 low-poly blue alpha glass window quads (12 tris + one shared 32×32 = 4 KB sheen texture).
				const glassMat = makeGlassMat();
				const frontGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.66, 0.23), glassMat);
				frontGlass.rotation.y = Math.PI / 2;
				frontGlass.position.set(0.458, 0.42, 0);
				const rearGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.64, 0.22), glassMat);
				rearGlass.rotation.y = -Math.PI / 2;
				rearGlass.position.set(-0.618, 0.42, 0);
				const sideGeo = new THREE.PlaneGeometry(0.41, 0.21);
				const makeSideWindow = (x: number, z: number, rotY: number) => {
					const win = new THREE.Mesh(sideGeo, glassMat);
					win.position.set(x, 0.42, z);
					win.rotation.y = rotY;
					return win;
				};
				group.add(
					frontGlass,
					rearGlass,
					makeSideWindow(0.16, 0.423, 0),
					makeSideWindow(-0.30, 0.423, 0),
					makeSideWindow(0.16, -0.423, Math.PI),
					makeSideWindow(-0.30, -0.423, Math.PI)
				);

				const wheelGeo = new THREE.CylinderGeometry(0.19, 0.19, 0.16, 10);
				wheelGeo.rotateX(Math.PI / 2);
				const wheelMat = makeMat('#24211d');
				for (const [x, z] of [[-0.6, -0.46], [0.6, -0.46], [-0.6, 0.46], [0.6, 0.46]]) {
					const w = new THREE.Mesh(wheelGeo, wheelMat);
					w.position.set(x, -0.15, z);
					group.add(w);
				}
				return group;
			}
			if (id.includes('fox')) {
				const fur = makeMat('#c45b28');
				const torso = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.38, 0.42), fur);
				const head = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.32, 0.32), fur);
				head.position.set(0.58, 0.18, 0);
				const tail = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.55, 5), makeMat('#d9d0c1'));
				tail.rotation.z = Math.PI / 2 + 0.35;
				tail.position.set(-0.68, 0.12, 0);
				group.add(torso, head, tail);
				for (const [x, z] of [[-0.3, -0.14], [0.3, -0.14], [-0.3, 0.14], [0.3, 0.14]]) {
					const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.04, 0.42, 4), makeMat('#2f2a25'));
					leg.position.set(x, -0.34, z);
					group.add(leg);
				}
				return group;
			}
		}

		// Parametric & Three.js primitives
		const slug = id.split(':').pop() ?? id;
		let geom: THREE.BufferGeometry;
		let doubleSide = false;
		if (slug === 'quad_card') {
			geom = new THREE.PlaneGeometry(1.4, 1.4);
			doubleSide = true;
		} else if (slug === 'crossed_cards') {
			const cardMat = makeMat('#4b7a47', true);
			const a = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 1.3), cardMat);
			const b = a.clone();
			b.rotation.y = Math.PI / 2;
			group.add(a, b);
			return group;
		} else if (slug === 'tapered_prism' || slug === 'cylinder' || slug === 'cone') {
			geom = new THREE.CylinderGeometry(slug === 'cone' ? 0.02 : 0.35, 0.6, 1.35, 8);
		} else if (slug === 'wheel_disc') {
			geom = new THREE.CylinderGeometry(0.65, 0.65, 0.28, 14);
			geom.rotateX(Math.PI / 2);
		} else if (slug === 'lofted_tube' || slug === 'torus') {
			const curve = new THREE.CatmullRomCurve3([
				new THREE.Vector3(-0.7, -0.2, 0),
				new THREE.Vector3(-0.2, 0.45, 0.25),
				new THREE.Vector3(0.35, -0.25, -0.2),
				new THREE.Vector3(0.75, 0.2, 0)
			]);
			geom = new THREE.TubeGeometry(curve, 16, 0.14, 8, false);
		} else if (slug === 'wedge_ramp' || slug === 'ramp') {
			geom = buildRampGeometry();
		} else if (slug === 'icosphere_low' || slug === 'sphere') {
			geom = slug === 'icosphere_low' ? new THREE.IcosahedronGeometry(0.72, 1) : new THREE.SphereGeometry(0.68, 16, 12);
		} else if (slug === 'lathe_revolve') {
			const pts = [
				new THREE.Vector2(0.0, -0.65),
				new THREE.Vector2(0.36, -0.65),
				new THREE.Vector2(0.28, -0.1),
				new THREE.Vector2(0.45, 0.3),
				new THREE.Vector2(0.22, 0.65),
				new THREE.Vector2(0.0, 0.65)
			];
			geom = new THREE.LatheGeometry(pts, 12);
		} else if (slug === 'arch_ring') {
			geom = buildArchGeometry();
		} else if (slug === 'capsule') {
			geom = new THREE.CapsuleGeometry(0.38, 0.65, 6, 12);
		} else if (slug === 'plane' || slug === 'rectangle') {
			geom = new THREE.BoxGeometry(1.5, 0.06, 1.0);
		} else {
			geom = new THREE.BoxGeometry(1.0, 1.0, 1.0);
		}

		group.add(new THREE.Mesh(geom, makeMat('#8d7b68', doubleSide)));
		return group;
	}

	function disposeGroup(group: THREE.Group | null) {
		if (!group) return;
		group.traverse((obj) => {
			if ((obj as THREE.Mesh).isMesh) {
				const mesh = obj as THREE.Mesh;
				mesh.geometry?.dispose();
			}
		});
		for (const mat of activeMaterials) mat.dispose();
		activeMaterials = [];
		for (const tex of activeTextures) tex.dispose();
		activeTextures = [];
	}

	function fitAndReplaceGroup(next: THREE.Group) {
		if (!scene || !camera || !controls) return;
		if (currentGroup) {
			scene.remove(currentGroup);
			disposeGroup(currentGroup);
		}
		const box = new THREE.Box3().setFromObject(next);
		const center = new THREE.Vector3();
		const size = new THREE.Vector3();
		box.getCenter(center);
		box.getSize(size);
		const maxDim = Math.max(size.x, size.y, size.z, 0.01);
		const scale = 1.65 / maxDim;
		next.scale.setScalar(scale);
		next.position.sub(center.multiplyScalar(scale));
		scene.add(next);
		currentGroup = next;
		resetCamera();
	}

	function resetCamera() {
		if (!camera || !controls) return;
		camera.position.set(2.1, 1.55, 2.35);
		controls.target.set(0, 0, 0);
		controls.update();
	}

	function toggleWireframe() {
		wireframe = !wireframe;
		for (const mat of activeMaterials) {
			if ('wireframe' in mat) (mat as THREE.MeshStandardMaterial).wireframe = wireframe;
		}
	}

	function registerLoadedMaterials(root: THREE.Group) {
		root.traverse((obj) => {
			if ((obj as THREE.Mesh).isMesh) {
				const m = obj as THREE.Mesh;
				if (!m.material) {
					m.material = makeMat('#b8ab96');
					return;
				}
				const mats = Array.isArray(m.material) ? m.material : [m.material];
				for (const mat of mats) {
					if (mat && 'wireframe' in mat) (mat as THREE.MeshStandardMaterial).wireframe = wireframe;
					if (mat) activeMaterials.push(mat);
				}
			}
		});
	}

	async function loadBundledModel(id: string) {
		selectedBundledId = id;
		if (!scene) return;
		if (!id) {
			localLabel = null;
			status = '';
			fitAndReplaceGroup(buildProceduralGroup(hit));
			return;
		}
		const entry = findBundledCatalogModelV1(id);
		if (!entry) return;
		status = `Loading ${entry.label}...`;
		try {
			const res = await fetch(entry.url, { credentials: 'same-origin' });
			if (!res.ok) throw new Error(`HTTP ${res.status} loading ${entry.url}`);
			const buffer = await res.arrayBuffer();
			let loaded: THREE.Group;
			if (entry.format === 'obj') {
				const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
				loaded = new OBJLoader().parse(new TextDecoder().decode(buffer));
			} else {
				const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
				const gltf = await new GLTFLoader().parseAsync(buffer, '');
				loaded = gltf.scene;
			}
			registerLoadedMaterials(loaded);
			fitAndReplaceGroup(loaded);
			localLabel = `${entry.label} (${formatBundledModelSizeV1(entry.bytes)})`;
			status = '';
		} catch (err) {
			status = err instanceof Error ? err.message : 'Failed to load bundled 3D model.';
		}
	}

	async function handleLocalModel(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file || !scene) return;
		status = `Loading ${file.name}...`;
		try {
			const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
			const buffer = await file.arrayBuffer();
			let loaded: THREE.Group;
			if (ext === 'obj') {
				const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
				loaded = new OBJLoader().parse(new TextDecoder().decode(buffer));
			} else if (ext === 'fbx') {
				const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
				loaded = new FBXLoader().parse(buffer, '');
			} else if (ext === 'glb' || ext === 'gltf') {
				const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
				const gltf = await new GLTFLoader().parseAsync(buffer, '');
				loaded = gltf.scene;
			} else {
				status = 'Unsupported format — use .glb, .gltf, .obj, or .fbx.';
				return;
			}
			registerLoadedMaterials(loaded);
			fitAndReplaceGroup(loaded);
			selectedBundledId = '';
			localLabel = file.name;
			status = '';
		} catch (err) {
			status = err instanceof Error ? err.message : 'Failed to load local 3D file.';
		} finally {
			input.value = '';
		}
	}

	$effect(() => {
		const canvas = canvasEl;
		const currentHit = hit;
		if (!canvas) return;
		let raf = 0;
		let renderer: THREE.WebGLRenderer | null = null;
		try {
			renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
			renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
			renderer.setSize(canvas.clientWidth || 520, canvas.clientHeight || 240, false);

			scene = new THREE.Scene();
			scene.background = new THREE.Color('#23201c');
			scene.add(new THREE.HemisphereLight('#f6efe2', '#3d342c', 1.3));
			const key = new THREE.DirectionalLight('#fff5e4', 1.8);
			key.position.set(3, 5, 4);
			scene.add(key);
			const grid = new THREE.GridHelper(4, 8, '#6b6150', '#3d3730');
			grid.position.y = -0.85;
			scene.add(grid);

			camera = new THREE.PerspectiveCamera(42, (canvas.clientWidth || 520) / (canvas.clientHeight || 240), 0.1, 40);
			controls = new OrbitControls(camera, canvas);
			controls.enableDamping = true;
			controls.dampingFactor = 0.08;

			localLabel = null;
			selectedBundledId = '';
			fitAndReplaceGroup(buildProceduralGroup(currentHit));
			status = '';

			const tick = () => {
				raf = requestAnimationFrame(tick);
				controls?.update();
				if (renderer && scene && camera) renderer.render(scene, camera);
			};
			tick();
		} catch (err) {
			status = err instanceof Error ? err.message : 'WebGL preview unavailable.';
		}

		return () => {
			cancelAnimationFrame(raf);
			disposeGroup(currentGroup);
			currentGroup = null;
			controls?.dispose();
			controls = null;
			renderer?.dispose();
			scene = null;
			camera = null;
		};
	});
</script>

<div class="mini-viewer">
	<div class="viewer-bar">
		<span class="viewer-title">
			{localLabel ? `Local Preview: ${localLabel}` : 'Interactive 3D Preview (drag to orbit, scroll to zoom)'}
		</span>
		<div class="viewer-actions">
			<select
				class="mini-select"
				aria-label="Bundled static 3D model"
				value={selectedBundledId}
				onchange={(e) => void loadBundledModel((e.currentTarget as HTMLSelectElement).value)}
			>
				<option value="">Procedural preview</option>
				{#each BUNDLED_CATALOG_MODELS_V1 as model (model.id)}
					<option value={model.id}>{model.label} ({model.format.toUpperCase()} · {formatBundledModelSizeV1(model.bytes)})</option>
				{/each}
			</select>
			<button type="button" class="mini-btn" onclick={toggleWireframe}>
				{wireframe ? 'Solid' : 'Wireframe'}
			</button>
			<button type="button" class="mini-btn" onclick={resetCamera}>Reset View</button>
			<label class="mini-btn file-btn">
				Load .glb/.obj/.fbx
				<input type="file" accept=".glb,.gltf,.obj,.fbx" onchange={handleLocalModel} />
			</label>
		</div>
	</div>
	<canvas bind:this={canvasEl} class="preview-canvas" width="520" height="240"></canvas>
	{#if status}
		<p class="viewer-status" role="status">{status}</p>
	{/if}
</div>

<style>
	.mini-viewer {
		border: 1px solid var(--dossier-hairline, #1a1917);
		border-radius: 2px;
		background: #23201c;
		overflow: hidden;
	}

	.viewer-bar {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: 0.4rem;
		padding: 0.4rem 0.6rem;
		background: #f4f1ea;
		border-bottom: 1px solid var(--dossier-hairline, #1a1917);
	}

	.viewer-title {
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 0.72rem;
		font-weight: 600;
		color: #141312;
	}

	.viewer-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.35rem;
	}

	.mini-select {
		max-width: 210px;
		padding: 0.2rem 0.4rem;
		border: 1px solid #1a1917;
		border-radius: 2px;
		background: #ffffff;
		color: #141312;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 0.68rem;
	}

	.mini-btn {
		display: inline-flex;
		align-items: center;
		padding: 0.22rem 0.5rem;
		border: 1px solid #1a1917;
		border-radius: 2px;
		background: #faf8f3;
		color: #141312;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 0.68rem;
		font-weight: 600;
		cursor: pointer;
	}

	.mini-btn:hover {
		border-color: #67140f;
		color: #67140f;
	}

	.file-btn input {
		display: none;
	}

	.preview-canvas {
		display: block;
		width: 100%;
		height: 240px;
		cursor: grab;
	}

	.preview-canvas:active {
		cursor: grabbing;
	}

	.viewer-status {
		margin: 0;
		padding: 0.3rem 0.6rem;
		background: #f9eceb;
		color: #52100c;
		font-family: 'Inter', system-ui, sans-serif;
		font-size: 0.72rem;
	}
</style>
