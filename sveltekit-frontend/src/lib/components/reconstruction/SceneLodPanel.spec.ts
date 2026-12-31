import * as THREE from 'three';
import { render, cleanup } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import SceneLodPanel from './SceneLodPanel.svelte';

afterEach(cleanup);

describe('scene LOD panel', () => {
	it('shows measured source and labelled estimates per level', () => {
		const object = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32));
		const view = render(SceneLodPanel, { objects: [{ id: 'ball', label: 'Ball', object }] });
		const table = view.getByTestId('slp-totals').textContent!;
		expect(table).toContain('Source (measured)');
		expect(table).toContain('FAR (target)');
		expect(table).toContain('(est.)');
		expect(view.container.textContent).toContain('Ball: planned');
	});

	it('reports an empty scene and invalid input', async () => {
		const view = render(SceneLodPanel, { objects: [] });
		expect(view.container.textContent).toContain('No scene objects');
		const object = new THREE.Group();
		await view.rerender({ objects: [{ id: 'x', object }, { id: 'x', object }] });
		expect(view.getByRole('alert').textContent).toContain('SCENE_LOD_IDS_NOT_UNIQUE');
	});
});
