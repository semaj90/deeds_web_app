/**
 * COMP-02 identity guard: keeps `catalogAssetId`, `previewAssetId`, and
 * `sceneInstanceId` strictly distinct so a bundled/local preview model or
 * preview FX can never overwrite the catalog asset identity when saved.
 */
export interface CatalogPreviewIdentityV1 {
	readonly catalogAssetId: string;
	readonly previewAssetId: string | null;
	readonly previewFx: string;
	readonly sceneInstanceId: null;
	readonly previewDiffersFromCatalog: boolean;
}

export function resolveCatalogPreviewIdentityV1(input: {
	catalogAssetId: string;
	selectedBundledId?: string | null;
	localModelLabel?: string | null;
	fxMode?: string | null;
}): CatalogPreviewIdentityV1 {
	const catalogAssetId = input.catalogAssetId.trim();
	const bundled = input.selectedBundledId?.trim() || '';
	const local = input.localModelLabel?.trim() || '';
	const previewAssetId = bundled ? `bundled:${bundled}` : local ? `local:${local}` : null;
	const previewFx = input.fxMode?.trim() || 'none';
	return {
		catalogAssetId,
		previewAssetId,
		previewFx,
		// Preview modals never hold a saved sceneInstanceId; placing allocates a fresh UUID.
		sceneInstanceId: null,
		previewDiffersFromCatalog: previewAssetId !== null
	};
}
