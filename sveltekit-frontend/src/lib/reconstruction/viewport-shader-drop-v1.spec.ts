import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
	VIEWPORT_SHADER_DROP_MIME_V1,
	applyShaderDropToThreeMeshV1,
	parseViewportShaderDropV1,
	resolveDropPayloadFromCatalogHitV1,
	serializeViewportShaderDropV1
} from './viewport-shader-drop-v1.js';

describe('viewport-shader-drop-v1', () => {
	it('round-trips valid shader_id/title_id/tile_id payloads and fails closed on invalid input', () => {
		expect(VIEWPORT_SHADER_DROP_MIME_V1).toBe('application/x-atlas-viewport-shader+json');
		const raw = serializeViewportShaderDropV1({
			shader_id: 'retro-n64',
			title_id: 'Retro N64',
			tile_id: 'tile:01',
			kind: 'shader'
		});
		expect(parseViewportShaderDropV1(raw)).toEqual({
			schema: 'atlas.viewport-shader-drop.v1',
			shader_id: 'retro-n64',
			title_id: 'Retro N64',
			tile_id: 'tile:01',
			kind: 'shader'
		});
		expect(parseViewportShaderDropV1('not-json')).toBeNull();
		expect(parseViewportShaderDropV1(JSON.stringify({ shader_id: 'retro-n64' }))).toBeNull();
		expect(parseViewportShaderDropV1(JSON.stringify({ title_id: 'Only Title' }))).toBeNull();
	});

	it('resolves drop payloads from shader and texture catalog hits only', () => {
		expect(
			resolveDropPayloadFromCatalogHitV1({ id: 'shader:comic-ink', label: 'Comic ink', kind: 'shader' })
		).toMatchObject({ shader_id: 'comic-ink', title_id: 'Comic ink', kind: 'shader' });
		expect(
			resolveDropPayloadFromCatalogHitV1({ id: 'texture:ocean_swell', label: 'Ocean Swell', kind: 'texture' })
		).toMatchObject({
			shader_id: 'ocean_swell',
			title_id: 'Ocean Swell',
			tile_id: 'texture:ocean_swell',
			kind: 'texture'
		});
		expect(
			resolveDropPayloadFromCatalogHitV1({ id: 'ontology:foo', label: 'Foo', kind: 'ontology' })
		).toBeNull();
	});

	it('applies shader and CI4 texture drops onto a THREE.Mesh and tags userData ids', () => {
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
		mesh.name = 'evidence_box';

		const r1 = applyShaderDropToThreeMeshV1(mesh, {
			schema: 'atlas.viewport-shader-drop.v1',
			shader_id: 'comic-ink',
			title_id: 'Comic ink',
			kind: 'shader'
		});
		expect(r1).toEqual({
			meshName: 'evidence_box',
			shader_id: 'comic-ink',
			title_id: 'Comic ink',
			tile_id: null,
			kind: 'shader'
		});
		expect(mesh.material).toBeInstanceOf(THREE.MeshToonMaterial);
		expect(mesh.userData.appliedShaderId).toBe('comic-ink');
		expect(mesh.userData.appliedTitleId).toBe('Comic ink');

		const r2 = applyShaderDropToThreeMeshV1(mesh, {
			schema: 'atlas.viewport-shader-drop.v1',
			shader_id: 'ocean_swell',
			title_id: 'Ocean Swell',
			tile_id: 'texture:ocean_swell',
			kind: 'texture'
		});
		expect(r2.tile_id).toBe('texture:ocean_swell');
		expect(mesh.material).toBeInstanceOf(THREE.MeshStandardMaterial);
		expect((mesh.material as THREE.MeshStandardMaterial).map).toBeInstanceOf(THREE.DataTexture);
		expect(mesh.userData.appliedShaderId).toBe('ocean_swell');
		expect(mesh.userData.appliedTileId).toBe('texture:ocean_swell');

		const mat = mesh.material as THREE.MeshStandardMaterial;
		mat.map?.dispose();
		mat.dispose();
		mesh.geometry.dispose();
	});

	it('applies Fourier ocean variants and Retro-PBR WebGL2 fallback with clean disposal', () => {
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
		mesh.name = 'water_plane';

		applyShaderDropToThreeMeshV1(mesh, {
			schema: 'atlas.viewport-shader-drop.v1',
			shader_id: 'ocean_mirror',
			title_id: 'Ocean Mirror (Fourier)',
			tile_id: 'texture:ocean_mirror',
			kind: 'texture'
		});
		expect(mesh.material).toBeInstanceOf(THREE.MeshStandardMaterial);
		expect((mesh.material as THREE.MeshStandardMaterial).map).toBeInstanceOf(THREE.DataTexture);
		expect(mesh.material.userData.__atlasOceanVariant).toBe('ocean_mirror');

		applyShaderDropToThreeMeshV1(mesh, {
			schema: 'atlas.viewport-shader-drop.v1',
			shader_id: 'retro-pbr-brick',
			title_id: 'Retro-PBR Brick',
			kind: 'shader'
		});
		const pbrMat = mesh.material as THREE.MeshStandardMaterial;
		expect(pbrMat).toBeInstanceOf(THREE.MeshStandardMaterial);
		expect(pbrMat.userData.atlasRetroPbrRendererPath).toBe('webgl2-unpacked-fallback');
		expect(pbrMat.map).toBeInstanceOf(THREE.DataTexture);
		expect(pbrMat.normalMap).toBeInstanceOf(THREE.DataTexture);
		expect(pbrMat.roughnessMap).toBeInstanceOf(THREE.DataTexture);
		expect(pbrMat.aoMap).toBeInstanceOf(THREE.DataTexture);

		(pbrMat.userData.__atlasShaderDropDispose as () => void)();
		mesh.geometry.dispose();
	});
});
