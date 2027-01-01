// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildSceneSelectionBlockV1, readSceneSelectionBlockV1 } from './scene-selection-block-v1';

const objects = [
	{ id: 'table', visible: true, selected: false, picked: true, code: 7 },
	{ id: 'chair', visible: true, selected: true, picked: false, code: 15 },
	{ id: 'lamp', visible: false, selected: false, picked: false, code: 0 }
];

describe('scene selection block v1', () => {
	it('round-trips through PFB1 in sorted ordinal order', async () => {
		const built = await buildSceneSelectionBlockV1('rev-1', objects);
		expect(built.ids).toEqual(['chair', 'lamp', 'table']);
		expect(built.records[2]).toEqual({ key: 'scene:rev-1:object:2', ordinal: 2, id: 'table' });
		// 104-byte header, 9 mask bits in 2 bytes, 3 nibbles in 2 bytes
		expect(built.block.byteLength).toBe(108);
		expect(await readSceneSelectionBlockV1(built)).toEqual([objects[1], objects[2], objects[0]]);
	});

	it('refuses another revision, reordered ids, duplicates and out-of-range codes', async () => {
		const built = await buildSceneSelectionBlockV1('rev-1', objects);
		await expect(readSceneSelectionBlockV1({ ...built, sceneRevision: 'rev-2' })).rejects.toThrow('ORDINAL_MAP_MISMATCH');
		await expect(readSceneSelectionBlockV1({ ...built, ids: [...built.ids].reverse() })).rejects.toThrow('ORDINAL_MAP_MISMATCH');
		await expect(buildSceneSelectionBlockV1('rev-1', [objects[0], objects[0]])).rejects.toThrow('DUPLICATE_ID');
		await expect(buildSceneSelectionBlockV1('rev-1', [{ ...objects[0], code: 16 }])).rejects.toThrow('PFB1_NIBBLE_OUT_OF_RANGE');
	});

	it('matches the Python encoder byte for byte', async () => {
		const built = await buildSceneSelectionBlockV1('rev-1', objects);
		expect(Buffer.from(built.block).toString('hex')).toBe(
			'5046423101000000010000000300000003000000000000000900000000000000030000000000000022b4344368229a43687098401c9207fd9be7221fcd460d2da563e0b16e7d9058320e5e302b7c4c1bca9785246082b92588189893f2e8c251dea271bc0dfc885f43010f07'
		);
	});
});
