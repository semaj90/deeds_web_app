/**
 * MAP-10: the attribution text a map view must show, taken only from the compiled artifact's
 * declared sources. Pure module; no view renders it yet.
 */
import type { MapArtifactV1 } from './source-to-map-contract-v1.js';

export function mapAttributionLinesV1(artifact: Pick<MapArtifactV1, 'sources'>): string[] {
	const lines = artifact.sources.map((s) => `${s.attribution} (${s.provider}, ${s.datasetVersion}; ${s.license})`);
	return [...new Set(lines)].sort();
}
