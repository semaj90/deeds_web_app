/**
 * Scene picking state as a PFB1 block: which objects are visible, selected and hit by the ray.
 * Ordinals are local to one scene revision (ids sorted by code unit). They are not CandidateOrdinals
 * and carry no identity authority. Nothing here writes to a store.
 */
import {
	decodePackedFeatureBlockV1,
	encodePackedFeatureBlockV1,
	unpackBitLsb0,
	unpackNibble
} from '$lib/gpu/packed-feature-block-v1';

export const SCENE_SELECTION_FEATURES_V1 = ['visible', 'selected', 'picked'] as const;
export const SCENE_SELECTION_FEATURE_REV_V1 = 1;

export interface SceneSelectionObjectV1 {
	id: string;
	visible: boolean;
	selected: boolean;
	picked: boolean;
	/** One nibble per object, 0..15. The meaning belongs to the caller, e.g. a class or LOD code. */
	code: number;
}

export interface SceneSelectionBlockV1 {
	sceneRevision: string;
	ids: string[];
	ordinalMapSha256: string;
	block: Uint8Array;
	/** Key-value descriptors for a consumer to index. Derived, never canonical. */
	records: { key: string; ordinal: number; id: string }[];
}

async function ordinalMapSha256(sceneRevision: string, ids: readonly string[]): Promise<string> {
	const bytes = new TextEncoder().encode(JSON.stringify([sceneRevision, ids]));
	const digest = await crypto.subtle.digest('SHA-256', bytes);
	return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function buildSceneSelectionBlockV1(
	sceneRevision: string,
	objects: readonly SceneSelectionObjectV1[]
): Promise<SceneSelectionBlockV1> {
	if (!sceneRevision) throw new Error('SCENE_SELECTION_REVISION_MISSING');
	const rows = [...objects].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
	const ids = rows.map((row) => row.id);
	if (new Set(ids).size !== ids.length) throw new Error('SCENE_SELECTION_DUPLICATE_ID');
	const block = await encodePackedFeatureBlockV1({
		featureMapRev: SCENE_SELECTION_FEATURE_REV_V1,
		candidateCount: rows.length,
		featureCount: SCENE_SELECTION_FEATURES_V1.length,
		bits: rows.flatMap((row) => SCENE_SELECTION_FEATURES_V1.map((name) => row[name])),
		nibbles: rows.map((row) => row.code)
	});
	return {
		sceneRevision,
		ids,
		ordinalMapSha256: await ordinalMapSha256(sceneRevision, ids),
		block,
		records: ids.map((id, ordinal) => ({ key: `scene:${sceneRevision}:object:${ordinal}`, ordinal, id }))
	};
}

/** Decode, refusing a block whose ids or revision differ from the ones it was built with. */
export async function readSceneSelectionBlockV1(
	input: Pick<SceneSelectionBlockV1, 'sceneRevision' | 'ids' | 'ordinalMapSha256' | 'block'>
): Promise<SceneSelectionObjectV1[]> {
	const { sceneRevision, ids, block } = input;
	if ((await ordinalMapSha256(sceneRevision, ids)) !== input.ordinalMapSha256) {
		throw new Error('SCENE_SELECTION_ORDINAL_MAP_MISMATCH');
	}
	const decoded = await decodePackedFeatureBlockV1(block, SCENE_SELECTION_FEATURE_REV_V1);
	const width = SCENE_SELECTION_FEATURES_V1.length;
	if (decoded.candidateCount !== ids.length || decoded.featureCount !== width) {
		throw new Error('SCENE_SELECTION_SHAPE_MISMATCH');
	}
	return ids.map((id, ordinal) => {
		const bit = (f: number) => unpackBitLsb0(decoded.maskBytes, ordinal * width + f, decoded.logicalBitCount) === 1;
		return {
			id,
			visible: bit(0),
			selected: bit(1),
			picked: bit(2),
			code: unpackNibble(decoded.nibbleBytes, ordinal, decoded.nibbleCount)
		};
	});
}
