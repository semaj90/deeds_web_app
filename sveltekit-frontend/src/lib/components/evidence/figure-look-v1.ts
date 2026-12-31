/**
 * Looks for a demonstrative figure: its own texture, the scene's lights, stepped toon light, or comic ink.
 * Toon comes from the retro look owner; comic ink is a screen pass over the figure only,
 * so the rest of the scene keeps its normal rendering. N64 is a screen pass over the whole scene.
 * Parts colors triangles by their proposed concept labels.
 * Every look draws a contact shadow under the figure; Lit also adds a soft rim.
 */
import * as THREE from 'three';
import { LOOKS, applyLookToMaterial, makeRetroMaterial, makeRetroScreenMaterial } from '$lib/courtroom/n64/retro-shader.js';
import comicInkFragment from '$lib/gpu/shaders/comic-ink.frag.glsl?raw';
import { partIndexPerTriangleV1, type MeshConceptLabelsV1 } from '$lib/reconstruction/mesh-concept-labels-v1.js';

export type FigureLook = 'texture' | 'lit' | 'toon' | 'comic' | 'n64' | 'parts';

export interface FigurePart {
	name: string;
	color: string;
}

const PART_COLORS = ['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#42d4f4', '#f032e6', '#ffe119', '#bfef45', '#469990'];
const UNLABELLED_COLOR = '#808080';

/** A faint cool edge on the lit figure, so its outline separates from a dark scene. */
function addRim(material: THREE.MeshStandardMaterial): void {
	material.onBeforeCompile = (shader) => {
		shader.fragmentShader = shader.fragmentShader.replace(
			'#include <emissivemap_fragment>',
			`#include <emissivemap_fragment>
			totalEmissiveRadiance += vec3(0.18, 0.55, 0.65) * 0.35 * pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 3.0);`
		);
	};
	material.customProgramCacheKey = () => 'figure-rim-v1';
}

/**
 * A soft dark disc on the floor (y = 0) under the figure. It is a drawing aid, not a cast shadow:
 * it follows the figure's footprint and fades as the figure is lifted.
 */
function createContactShadow() {
	const side = 64;
	const pixels = new Uint8Array(side * side * 4);
	for (let y = 0; y < side; y++) {
		for (let x = 0; x < side; x++) {
			const radius = Math.hypot((x + 0.5) / side - 0.5, (y + 0.5) / side - 0.5) * 2;
			pixels[(y * side + x) * 4 + 3] = Math.round(255 * Math.max(0, 1 - radius) ** 1.5);
		}
	}
	const texture = new THREE.DataTexture(pixels, side, side);
	texture.magFilter = THREE.LinearFilter;
	texture.minFilter = THREE.LinearFilter;
	texture.needsUpdate = true;
	const mesh = new THREE.Mesh(
		new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
		new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false })
	);
	mesh.renderOrder = -1;
	const box = new THREE.Box3();
	const size = new THREE.Vector3();
	const center = new THREE.Vector3();

	return {
		update(model: THREE.Object3D, scene: THREE.Scene): void {
			let node: THREE.Object3D | null = model;
			while (node && node !== scene && node.visible) node = node.parent;
			mesh.visible = node === scene;
			if (!mesh.visible) return;
			if (mesh.parent !== scene) scene.add(mesh);
			box.setFromObject(model);
			box.getSize(size);
			box.getCenter(center);
			mesh.position.set(center.x, 0.012, center.z);
			mesh.scale.set(Math.max(size.x, 0.25) * 1.3, 1, Math.max(size.z, 0.25) * 1.3);
			mesh.material.opacity = 0.65 * Math.max(0, 1 - Math.max(0, box.min.y) / 1.5);
		},

		dispose(): void {
			mesh.removeFromParent();
			mesh.geometry.dispose();
			mesh.material.dispose();
			texture.dispose();
		}
	};
}

/** Camera layer that holds only the figure while the comic look is on. */
const COMIC_LAYER = 1;

export function createFigureLook(model: THREE.Object3D, labels: MeshConceptLabelsV1 | null = null) {
	const meshes: { mesh: THREE.Mesh; texture: THREE.Material; lit: THREE.MeshStandardMaterial; toon: THREE.ShaderMaterial }[] = [];
	model.traverse((object) => {
		const mesh = object as THREE.Mesh;
		if (!mesh.isMesh) return;
		const texture = mesh.material as THREE.MeshBasicMaterial;
		if (!mesh.geometry.getAttribute('normal')) mesh.geometry.computeVertexNormals();
		const toon = makeRetroMaterial(new THREE.Color('#ffffff'), texture.map);
		applyLookToMaterial(toon, 'toon');
		toon.side = THREE.DoubleSide;
		// Lit: the scene's own lights and fog on the mesh normals.
		const lit = new THREE.MeshStandardMaterial({ map: texture.map, emissive: '#ffffff', emissiveMap: texture.map, emissiveIntensity: 0.4, roughness: 0.9, metalness: 0, side: THREE.DoubleSide });
		addRim(lit);
		meshes.push({ mesh, texture, lit, toon });
	});

	// Parts: one flat color per labelled concept, on a copy of the geometry (triangle order is kept).
	const concepts = [...new Set(
		(labels?.labels ?? []).flatMap((label) => (label.scope === 'triangles' ? [label.conceptId] : []))
	)];
	const colorOf = (part: number) => (part < 0 ? UNLABELLED_COLOR : PART_COLORS[part % PART_COLORS.length]);
	const parts: FigurePart[] = concepts.map((id, index) => ({
		name: id.slice(id.lastIndexOf('.') + 1).replaceAll('-', ' '),
		color: colorOf(index)
	}));
	if (parts.length) parts.push({ name: 'unlabelled', color: UNLABELLED_COLOR });
	const originals = meshes.map(({ mesh }) => mesh.geometry);
	const painted: THREE.BufferGeometry[] = [];
	const partsMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false });

	function paint(primitive: number): THREE.BufferGeometry {
		const source = originals[primitive];
		const geometry = source.index ? source.toNonIndexed() : source.clone();
		const triangles = geometry.getAttribute('position').count / 3;
		const partOf = partIndexPerTriangleV1(labels!, concepts, primitive, triangles);
		const colors = new Float32Array(triangles * 9);
		const color = new THREE.Color();
		for (let triangle = 0; triangle < triangles; triangle++) {
			color.set(colorOf(partOf[triangle]));
			for (let corner = 0; corner < 3; corner++) color.toArray(colors, triangle * 9 + corner * 3);
		}
		geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
		return geometry;
	}

	const shadow = createContactShadow();
	let look: FigureLook = 'texture';
	let target: THREE.WebGLRenderTarget | null = null;
	const size = new THREE.Vector2();
	const ink = new THREE.ShaderMaterial({
		defines: { COMIC_OVERLAY: '' },
		vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
		fragmentShader: comicInkFragment,
		uniforms: {
			uColor: { value: null }, uDepth: { value: null }, uNear: { value: 0.1 }, uFar: { value: 100 },
			uFocal: { value: 1 }, uLineWidth: { value: 1 }, uCreaseTan: { value: 8 }, uSteps: { value: 4 },
			uShade: { value: new THREE.Vector2(0.32, 0.14) }
		}
	});
	const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), ink);
	quad.frustumCulled = false;
	const quadCamera = new THREE.Camera();
	const screen = makeRetroScreenMaterial('n64');
	const screenQuad = new THREE.Mesh(quad.geometry, screen);
	screenQuad.frustumCulled = false;
	let lowTarget: THREE.WebGLRenderTarget | null = null;

	return {
		/** Legend for the parts look; empty when the figure has no part labels. */
		parts,

		set(next: FigureLook): void {
			if (next === 'parts' && !parts.length) return;
			look = next;
			meshes.forEach((entry, primitive) => {
				const showParts = next === 'parts';
				entry.mesh.geometry = showParts ? (painted[primitive] ??= paint(primitive)) : originals[primitive];
				entry.mesh.material = showParts ? partsMaterial : next === 'toon' ? entry.toon : next === 'lit' ? entry.lit : entry.texture;
				entry.mesh.layers.set(next === 'comic' ? COMIC_LAYER : 0);
			});
		},

		/** Draws one frame. `overlay` (the transform handles) stays on top of the inked figure. */
		render(
			renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera,
			overlay?: THREE.Object3D | null
		): void {
			shadow.update(model, scene);
			if (look === 'n64') {
				renderer.getDrawingBufferSize(size);
				const width = Math.max(1, Math.round(size.x * LOOKS.n64.scale));
				const height = Math.max(1, Math.round(size.y * LOOKS.n64.scale));
				if (!lowTarget || lowTarget.width !== width || lowTarget.height !== height) {
					lowTarget?.dispose();
					lowTarget = new THREE.WebGLRenderTarget(width, height, {
						type: THREE.HalfFloatType,
						magFilter: THREE.NearestFilter,
						minFilter: THREE.NearestFilter
					});
				}
				const handlesVisible = overlay?.visible ?? false;
				if (overlay) overlay.visible = false;
				renderer.setRenderTarget(lowTarget);
				renderer.render(scene, camera);
				renderer.setRenderTarget(null);
				screen.uniforms.uColor.value = lowTarget.texture;
				screen.uniforms.uSourceSize.value.set(width, height);
				renderer.render(screenQuad, quadCamera);
				if (overlay) {
					overlay.visible = handlesVisible;
					if (handlesVisible) {
						const clear = renderer.autoClear;
						renderer.autoClear = false;
						renderer.render(overlay, camera);
						renderer.autoClear = clear;
					}
				}
				return;
			}
			if (look !== 'comic') {
				renderer.render(scene, camera);
				return;
			}
			renderer.getDrawingBufferSize(size);
			if (!target || target.width !== size.x || target.height !== size.y) {
				target?.depthTexture?.dispose();
				target?.dispose();
				target = new THREE.WebGLRenderTarget(size.x, size.y, {
					type: THREE.HalfFloatType,
					depthTexture: new THREE.DepthTexture(size.x, size.y)
				});
			}
			const overlayVisible = overlay?.visible ?? false;
			if (overlay) overlay.visible = false;
			renderer.render(scene, camera);

			const mask = camera.layers.mask;
			const background = scene.background;
			camera.layers.set(COMIC_LAYER);
			scene.background = null;
			renderer.setRenderTarget(target);
			renderer.render(scene, camera);
			renderer.setRenderTarget(null);
			camera.layers.mask = mask;
			scene.background = background;

			ink.uniforms.uColor.value = target.texture;
			ink.uniforms.uDepth.value = target.depthTexture;
			ink.uniforms.uNear.value = camera.near;
			ink.uniforms.uFar.value = camera.far;
			ink.uniforms.uFocal.value = (0.5 * size.y) / Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
			const autoClear = renderer.autoClear;
			renderer.autoClear = false;
			renderer.render(quad, quadCamera);
			if (overlay) {
				overlay.visible = overlayVisible;
				if (overlayVisible) renderer.render(overlay, camera);
			}
			renderer.autoClear = autoClear;
		},

		dispose(): void {
			target?.depthTexture?.dispose();
			target?.dispose();
			ink.dispose();
			screen.dispose();
			lowTarget?.dispose();
			quad.geometry.dispose();
			for (const entry of meshes) {
				entry.toon.dispose();
				entry.lit.dispose();
			}
			for (const geometry of painted) geometry?.dispose();
			partsMaterial.dispose();
			shadow.dispose();
		}
	};
}
