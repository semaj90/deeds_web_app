// Request body and frame matching for markers placed on a sampled video frame (MARK-03).
export type FrameBinding = { sourceRevision: string; frameIndex: number; timestampMs: number };
export type SavedFrameMarker = {
	markerId: string;
	evidenceId: string;
	label: string | null;
	revision: number;
	anchor: { kind: string; u?: number; v?: number } | null;
	videoFrame?: { sourceRevision: string; frameIndex: number; framePtsUs: number };
};

const framePtsUs = (timestampMs: number) => Math.round(timestampMs * 1000);

export function buildVideoFrameMarkerBody(
	frame: FrameBinding,
	point: { u: number; v: number },
	ids: { markerId: string; commandId: string; evidenceId: string },
	label: string
) {
	const hex = frame.sourceRevision.replace(/^sha256:/, '').toLowerCase();
	const revision = `sha256:${hex}`;
	return {
		...ids,
		label: label.trim() || null,
		position: { x: point.u, y: point.v, z: 0 },
		anchor: { kind: 'IMAGE_UV' as const, u: point.u, v: point.v },
		videoFrame: { sourceRevision: revision, frameIndex: frame.frameIndex, framePtsUs: framePtsUs(frame.timestampMs) },
		provenance: { sourceRevision: revision, sourceSha256: revision }
	};
}

/** Matches by video revision and time; the sample index can change between analysis runs. */
export function markersOnFrame(markers: SavedFrameMarker[], frame: FrameBinding): SavedFrameMarker[] {
	const hex = frame.sourceRevision.replace(/^sha256:/, '').toLowerCase();
	return markers.filter((marker) =>
		marker.anchor?.kind === 'IMAGE_UV' &&
		marker.videoFrame?.sourceRevision === `sha256:${hex}` &&
		marker.videoFrame.framePtsUs === framePtsUs(frame.timestampMs));
}
