// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildRoomConceptCrosswalkV1 } from './room-concept-crosswalk-v1';

const checksum =
	'sha256:' +
	createHash('sha256').update(readFileSync(new URL('./scene-ontology-catalog-v1.json', import.meta.url))).digest('hex');

/** Synthetic 4 m x 5 m room: one door, one window, a table, two chairs, a cabinet. No case data. */
const ROOM = [
	'pa:space.structure.floor-slab',
	'pa:space.structure.wall',
	'pa:space.structure.door',
	'pa:space.structure.window',
	'pa:object.furniture.table',
	'pa:object.furniture.chair',
	'pa:geometry.composite.cabinet',
];

describe('room concept crosswalk', () => {
	it('reports each synthetic room concept against existing builders only', () => {
		const result = buildRoomConceptCrosswalkV1(ROOM, checksum);
		const status = Object.fromEntries(result.bindings.map((b) => [b.conceptId.slice(3), b.status]));
		expect(status).toEqual({
			'space.structure.floor-slab': 'PROPOSED',
			'space.structure.wall': 'PROPOSED',
			'space.structure.door': 'UNMAPPED',
			'space.structure.window': 'UNMAPPED',
			'object.furniture.table': 'PROPOSED',
			'object.furniture.chair': 'PROPOSED',
			'geometry.composite.cabinet': 'UNMAPPED',
		});
		expect(result).toMatchObject({ canonicalAuthority: false, writesPerformed: false, catalogChecksum: checksum });
	});

	it('does not manufacture concepts and keeps events non-geometric', () => {
		const result = buildRoomConceptCrosswalkV1(['pa:object.furniture.cabinet-x', 'pa:event.cue.uncertainty'], checksum);
		expect(result.bindings.map((b) => b.status)).toEqual(['UNKNOWN_CONCEPT', 'SEMANTIC_ONLY']);
	});

	it('requires a revision checksum', () => {
		expect(() => buildRoomConceptCrosswalkV1(ROOM, 'latest')).toThrow(TypeError);
	});
});
