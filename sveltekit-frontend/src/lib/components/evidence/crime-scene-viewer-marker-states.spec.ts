// @vitest-environment node
/**
 * The viewer says in words what its marker colours mean. Server render only: the WebGL
 * colouring itself does not run here.
 */
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import CrimeSceneViewer3D from './CrimeSceneViewer3D.svelte';

const at = { posX: 0, posY: 0, posZ: 0 };

describe('CrimeSceneViewer3D model marker states', () => {
	it('counts model markers by state, naming each colour', () => {
		const { body } = render(CrimeSceneViewer3D, {
			props: {
				caseMarkers: [
					{ id: '1', ...at, anchorState: 'CURRENT' as const },
					{ id: '2', ...at, anchorState: 'STALE' as const },
					{ id: '3', ...at, anchorState: 'STALE' as const },
					{ id: '4', ...at }
				]
			}
		});
		expect(body).toContain('Model markers: 1 current (green), 2 out of date (orange)');
	});

	it('says nothing when no marker is attached to a model', () => {
		const { body } = render(CrimeSceneViewer3D, { props: { caseMarkers: [{ id: '1', ...at }] } });
		expect(body).not.toContain('Model markers');
	});
});
