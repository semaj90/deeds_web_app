// @vitest-environment node
/** Server render only: clicking and the WebGL selection do not run here. */
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import SceneObjectList from './SceneObjectList.svelte';

describe('SceneObjectList', () => {
	const objects = [
		{ key: 'INVESTIGATOR_PAWN', label: 'Investigator Avatar Pawn', kind: 'actor' as const },
		{ key: 'MARKER_01', label: 'Evidence Tent #1', kind: 'marker' as const }
	];

	it('lists each object and marks the selected one', () => {
		const { body } = render(SceneObjectList, { props: { objects, selectedKey: 'MARKER_01', onSelect: () => {} } });
		expect(body).toContain('Objects (2)');
		expect(body).toContain('Investigator Avatar Pawn');
		expect(body.match(/aria-pressed="true"/g)).toHaveLength(1);
	});

	it('says so when the scene has nothing selectable', () => {
		const { body } = render(SceneObjectList, { props: { objects: [], onSelect: () => {} } });
		expect(body).toContain('No selectable objects');
	});
});
