/**
 * BSP + Parent Atlas taxonomy spatial retrieval bridge.
 *
 * Connects existing `bsp-tree-v1.ts` (L1/L2 cache-budgeted XZ BSP + front-to-back traversal)
 * with taxonomy-tagged scene objects (such as `retrieval-scenes-v1/retrieval-manifest.json`).
 * Resolves "what" via `conceptId` and "where" via BSP spatial visibility + distance.
 */
import {
	buildBspTreeV1,
	inspectBspCacheBudgetV1,
	retrieveBspVisibleCandidatesV1,
	type BspCacheBudgetReportV1,
	type BspTreeV1,
	type BspViewCandidateV1
} from './bsp-tree-v1.js';

export const BSP_TAXONOMY_RETRIEVAL_REVISION_V1 = 'atlas-bsp-taxonomy-retrieval-v1' as const;

export interface TaxonomyBoundedSceneObjectV1 {
	readonly objectId: string;
	readonly conceptId: string;
	readonly bounds: {
		readonly min: readonly [number, number, number];
		readonly max: readonly [number, number, number];
	};
	readonly illustrative?: boolean;
}

export interface SceneBspTaxonomyIndexV1 {
	readonly revision: typeof BSP_TAXONOMY_RETRIEVAL_REVISION_V1;
	readonly tree: BspTreeV1;
	readonly cacheBudget: BspCacheBudgetReportV1;
	readonly objectsById: ReadonlyMap<string, TaxonomyBoundedSceneObjectV1>;
	readonly viewCandidates: readonly BspViewCandidateV1[];
}

export interface BspTaxonomyHitV1 {
	readonly objectId: string;
	readonly conceptId: string;
	readonly distance: number;
	readonly bspRank: number;
	readonly bounds: TaxonomyBoundedSceneObjectV1['bounds'];
}

export function buildSceneBspTaxonomyIndexV1(
	objects: readonly TaxonomyBoundedSceneObjectV1[]
): SceneBspTaxonomyIndexV1 {
	const objectsById = new Map<string, TaxonomyBoundedSceneObjectV1>();
	const bspItems = [];
	const viewCandidates: BspViewCandidateV1[] = [];

	for (const obj of objects) {
		if (!obj.objectId || objectsById.has(obj.objectId)) {
			throw new RangeError(`BSP_TAXONOMY_DUPLICATE_OR_EMPTY_ID:${obj.objectId}`);
		}
		const [minX, minY, minZ] = obj.bounds.min;
		const [maxX, maxY, maxZ] = obj.bounds.max;
		if (![minX, minY, minZ, maxX, maxY, maxZ].every(Number.isFinite) || minX > maxX || minY > maxY || minZ > maxZ) {
			throw new RangeError(`BSP_TAXONOMY_INVALID_BOUNDS:${obj.objectId}`);
		}
		objectsById.set(obj.objectId, obj);
		bspItems.push({
			id: obj.objectId,
			minX,
			minZ,
			maxX,
			maxZ,
			illustrative: obj.illustrative ?? true
		});
		viewCandidates.push({
			id: obj.objectId,
			position: [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2],
			size: [maxX - minX, maxY - minY, maxZ - minZ]
		});
	}

	const tree = buildBspTreeV1(bspItems);
	const cacheBudget = inspectBspCacheBudgetV1(tree);
	return {
		revision: BSP_TAXONOMY_RETRIEVAL_REVISION_V1,
		tree,
		cacheBudget,
		objectsById,
		viewCandidates
	};
}

export function querySceneObjectsByTaxonomyAndViewV1(
	index: SceneBspTaxonomyIndexV1,
	options: {
		readonly viewerPosition: readonly [number, number, number];
		readonly conceptPrefix?: string;
		readonly intersectsFrustum?: (candidate: BspViewCandidateV1) => boolean;
		readonly maxResults?: number;
	}
): BspTaxonomyHitV1[] {
	const prefix = options.conceptPrefix?.trim() ?? '';
	const frustumTest = options.intersectsFrustum ?? (() => true);
	const filteredCandidates = prefix
		? index.viewCandidates.filter((c) => {
				const obj = index.objectsById.get(c.id);
				return obj ? obj.conceptId.startsWith(prefix) : false;
			})
		: index.viewCandidates;

	const visible = retrieveBspVisibleCandidatesV1(
		index.tree,
		options.viewerPosition,
		filteredCandidates,
		frustumTest,
		options.maxResults ?? 32
	);

	return visible.map((hit) => {
		const obj = index.objectsById.get(hit.id)!;
		return {
			objectId: obj.objectId,
			conceptId: obj.conceptId,
			distance: hit.distance,
			bspRank: hit.bspRank,
			bounds: obj.bounds
		};
	});
}
