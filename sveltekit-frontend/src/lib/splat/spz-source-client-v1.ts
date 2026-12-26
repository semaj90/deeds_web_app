import { evidenceSceneIdV1, fetchSceneRevisionV1, type SceneRevisionReceiptV1 } from './scene-persistence-client-v1.js';
import { describeSplatDisplayV1, type SplatDisplayStatusV1 } from './splat-viewer-policy-v1.js';

export type VerifiedSpzSourceV1 = { sourceSha256: string; downloadUrl: string; pointCount: number; byteLength: number; admission: string };

export type ResolvedSpzSourceV1 = {
	asset: VerifiedSpzSourceV1;
	/** The latest saved scene, or null. It is not proof that the scene covers this source. */
	saved: SceneRevisionReceiptV1 | null;
	savedReadFailed: boolean;
	display: SplatDisplayStatusV1;
};

/**
 * Resolve what the case viewer may show for one SPZ exhibit. The saved manifest is applied only when
 * the server admits it against the current source bytes. Otherwise the verified source is a preview.
 */
export async function resolveSpzSourceV1(input: { caseId: string; evidenceId: string; fetcher?: typeof fetch }): Promise<ResolvedSpzSourceV1> {
	const { caseId, evidenceId } = input;
	const fetcher = input.fetcher ?? fetch;
	const sceneId = await evidenceSceneIdV1(caseId, evidenceId);
	let saved: SceneRevisionReceiptV1 | null = null;
	let savedReadFailed = false;
	try {
		saved = await fetchSceneRevisionV1({ caseId, sceneId, fetcher });
	} catch {
		savedReadFailed = true;
	}

	const request = async (scope: string) => {
		const response = await fetcher(`/api/evidence/${encodeURIComponent(evidenceId)}/spz-source?caseId=${encodeURIComponent(caseId)}${scope}`, { cache: 'no-store' });
		const body = (await response.json()) as { success?: boolean; error?: string | null; asset?: VerifiedSpzSourceV1 | null };
		return { status: response.status, error: body.error ?? null, asset: response.ok && body.success ? (body.asset ?? null) : null };
	};

	const binding = saved?.manifest.evidenceSources.find((source) => source.evidenceId === evidenceId);
	if (saved && binding) {
		const admitted = await request(`&sceneId=${encodeURIComponent(sceneId)}&revision=${saved.revision}`);
		if (admitted.asset?.admission === 'SCENE_ADMITTED' && admitted.asset.sourceSha256 === binding.sourceRevision) {
			return {
				asset: admitted.asset, saved, savedReadFailed,
				display: describeSplatDisplayV1({ admission: 'SCENE_ADMITTED', sceneRevision: saved.revision, classification: saved.manifest.sceneClassification ?? null })
			};
		}
	}

	const source = await request('');
	if (source.asset?.admission !== 'SOURCE_VERIFIED') throw new Error(source.error ?? `Source admission failed (${source.status})`);
	const changed = Boolean(binding && binding.sourceRevision !== source.asset.sourceSha256);
	return { asset: source.asset, saved, savedReadFailed, display: describeSplatDisplayV1({ admission: changed ? 'SOURCE_CHANGED_PREVIEW' : 'SOURCE_PREVIEW' }) };
}
