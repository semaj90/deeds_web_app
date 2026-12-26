/**
 * Support and display policy for the case Gaussian splat viewer.
 *
 * Browsers are qualified by capability, never by name. The point caps are policy choices taken from
 * the profiling ranges in the change design; they are not measured GPU limits. See
 * legal/openspec/changes/parent-atlas-spz-detective-renderer/design.md, "Viewer support policy".
 */

export type SplatViewerBackendV1 = 'WEBGPU' | 'WEBGL2';

export const SPLAT_VIEWER_POLICY_REVISION_V1 = 'splat-viewer-policy-v1';

/** WebGPU matches the server admission cap. WebGL2 stops at the top of the interactive range. */
export const SPLAT_VIEWER_MAX_POINTS_V1: Readonly<Record<SplatViewerBackendV1, number>> = Object.freeze({
	WEBGPU: 1_100_000,
	WEBGL2: 650_000
});

export type SplatViewerCapabilitiesV1 = { webgpu: boolean; webgl2: boolean; worker: boolean };

export type SplatViewerUnavailableCodeV1 = 'NO_GPU_BACKEND' | 'WORKER_UNAVAILABLE' | 'POINT_LIMIT_EXCEEDED';

export type SplatViewerDecisionV1 =
	| { kind: 'RENDER'; backend: SplatViewerBackendV1; maxPoints: number }
	| { kind: 'UNAVAILABLE'; code: SplatViewerUnavailableCodeV1; message: string };

export function decideSplatViewerV1(capabilities: SplatViewerCapabilitiesV1, pointCount?: number): SplatViewerDecisionV1 {
	if (!capabilities.worker) {
		return { kind: 'UNAVAILABLE', code: 'WORKER_UNAVAILABLE', message: 'This browser cannot run the background decoder the 3D view needs.' };
	}
	const backend = capabilities.webgpu ? 'WEBGPU' : capabilities.webgl2 ? 'WEBGL2' : null;
	if (!backend) {
		return { kind: 'UNAVAILABLE', code: 'NO_GPU_BACKEND', message: 'This browser or device has neither WebGPU nor WebGL2, so the 3D view cannot run.' };
	}
	const maxPoints = SPLAT_VIEWER_MAX_POINTS_V1[backend];
	if (pointCount !== undefined && pointCount > maxPoints) {
		return {
			kind: 'UNAVAILABLE',
			code: 'POINT_LIMIT_EXCEEDED',
			message: `This scene has ${pointCount.toLocaleString('en-US')} splats. The viewer limit on ${backend === 'WEBGPU' ? 'WebGPU' : 'WebGL2'} is ${maxPoints.toLocaleString('en-US')}.`
		};
	}
	return { kind: 'RENDER', backend, maxPoints };
}

/** Probe the current browser. `navigator.gpu` can exist with no usable adapter, so request one. */
export async function probeSplatViewerCapabilitiesV1(): Promise<SplatViewerCapabilitiesV1> {
	let webgpu = false;
	try {
		const gpu = (globalThis.navigator as (Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }) | undefined)?.gpu;
		webgpu = Boolean(gpu && (await gpu.requestAdapter()));
	} catch {
		webgpu = false;
	}
	let webgl2 = false;
	try {
		const context = globalThis.document?.createElement('canvas').getContext('webgl2') ?? null;
		webgl2 = context !== null;
		context?.getExtension('WEBGL_lose_context')?.loseContext();
	} catch {
		webgl2 = false;
	}
	return { webgpu, webgl2, worker: typeof Worker !== 'undefined' };
}

export type SplatSceneClassificationV1 = 'MEASURED_MULTI_IMAGE' | 'SINGLE_IMAGE_HYPOTHESIS' | 'UNLINKED_SCENE_HYPOTHESIS' | 'SYNTHETIC_FIXTURE';

export type SplatDisplayStatusV1 = {
	admission: 'SCENE_ADMITTED' | 'SOURCE_PREVIEW' | 'SOURCE_CHANGED_PREVIEW';
	label: string;
};

/**
 * Label what is on screen. Only an admitted manifest may contribute a classification; a source
 * preview never inherits one, so an unlinked upload cannot be shown as a measured scene.
 */
export function describeSplatDisplayV1(input: {
	admission: SplatDisplayStatusV1['admission'];
	sceneRevision?: number | null;
	classification?: SplatSceneClassificationV1 | null;
}): SplatDisplayStatusV1 {
	if (input.admission === 'SOURCE_PREVIEW') {
		return { admission: input.admission, label: 'Source preview. No saved scene covers this file, so its geometry is unclassified and is not a measured reconstruction.' };
	}
	if (input.admission === 'SOURCE_CHANGED_PREVIEW') {
		return { admission: input.admission, label: 'Source preview. The saved scene was made from a different version of this file and is not applied.' };
	}
	const revision = `Saved scene revision ${input.sceneRevision ?? 'unknown'}`;
	const meaning = {
		MEASURED_MULTI_IMAGE: 'measured from multiple images',
		SINGLE_IMAGE_HYPOTHESIS: 'hypothesis inferred from one image, not measured',
		UNLINKED_SCENE_HYPOTHESIS: 'hypothesis with no linked source evidence',
		SYNTHETIC_FIXTURE: 'synthetic test fixture, not evidence'
	} satisfies Record<SplatSceneClassificationV1, string>;
	return {
		admission: input.admission,
		label: `${revision}: ${input.classification ? meaning[input.classification] : 'geometry not classified, not a measured reconstruction'}.`
	};
}
