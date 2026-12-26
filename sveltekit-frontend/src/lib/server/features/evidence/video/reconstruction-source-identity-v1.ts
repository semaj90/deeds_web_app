/**
 * VR-00 source identity gate. Pure: the caller reads the existing `evidence` row, hashes the source
 * bytes and probes/decodes the file; this only decides. Every failure is reported, nothing is defaulted.
 */
import { normalizeSha256 } from '../evidence-revision-v1.js';

export const RECONSTRUCTION_SOURCE_IDENTITY_SCHEMA_V1 = 'atlas.reconstruction-source-identity.v1' as const;

/** The existing `evidence` columns this gate reuses. `durationSeconds` is a Postgres numeric (string). */
export interface ReconstructionEvidenceRowV1 {
	id: string;
	caseId: string | null;
	hash: string | null;
	fileUrl: string | null;
	videoCodec: string | null;
	durationSeconds: string | number | null;
	frameCount: number | null;
	deletedAt?: Date | string | null;
}

/** What the decoder actually saw. `ptsUs` are decoded presentation timestamps, in order. */
export interface ReconstructionDecoderObservationV1 {
	hasVideoStream: boolean;
	codec: string | null;
	durationSeconds: number | null;
	/** Decoder-reported rate. The AV1 probe reports 0 (SCENE-26); 0 is treated as missing, never used. */
	fps: number | null;
	ptsUs: readonly number[];
}

export type ReconstructionIdentityBlockerV1 =
	| 'EVIDENCE_NOT_FOUND' | 'EVIDENCE_DELETED' | 'EVIDENCE_ID_MISMATCH' | 'EVIDENCE_CASE_MISMATCH'
	| 'SOURCE_REVISION_INVALID' | 'STORED_HASH_UNAVAILABLE' | 'STORED_HASH_MISMATCH'
	| 'OBSERVED_BYTES_HASH_UNAVAILABLE' | 'OBSERVED_BYTES_HASH_MISMATCH' | 'FILE_URL_MISSING'
	| 'VIDEO_STREAM_MISSING' | 'VIDEO_CODEC_UNKNOWN' | 'VIDEO_CODEC_MISMATCH'
	| 'DURATION_UNAVAILABLE' | 'DURATION_MISMATCH' | 'FRAME_TIMESTAMPS_UNAVAILABLE'
	| 'FRAME_TIMESTAMPS_INVALID' | 'FRAME_RATE_UNAVAILABLE';

export interface ReconstructionSourceIdentityV1 {
	schema: typeof RECONSTRUCTION_SOURCE_IDENTITY_SCHEMA_V1;
	evidenceId: string;
	caseId: string;
	sourceRevision: string;
	fileUrl: string;
	videoCodec: string;
	durationUs: number;
	fps: number;
	fpsSource: 'DECODER_REPORTED' | 'DECODED_PTS_AVERAGE';
	storedFrameCount: number | null;
	firstPtsUs: number;
	lastPtsUs: number;
}

export type ReconstructionSourceGateResultV1 =
	| { status: 'ADMITTED'; identity: ReconstructionSourceIdentityV1 }
	| { status: 'BLOCKED'; blockers: ReconstructionIdentityBlockerV1[] };

export function gateReconstructionSourceV1(input: {
	expected: { evidenceId: string; caseId: string; sourceRevision: string };
	evidence: ReconstructionEvidenceRowV1 | null;
	/** SHA-256 of the bytes the caller actually read from object storage. */
	observedBytesSha256: string | null;
	decoder: ReconstructionDecoderObservationV1;
	durationToleranceSeconds?: number;
}): ReconstructionSourceGateResultV1 {
	const { expected, evidence, decoder } = input;
	const tolerance = input.durationToleranceSeconds ?? 0.5;
	if (!Number.isFinite(tolerance) || tolerance < 0) throw new RangeError('Duration tolerance must be non-negative.');
	if (!evidence) return { status: 'BLOCKED', blockers: ['EVIDENCE_NOT_FOUND'] };

	const blockers: ReconstructionIdentityBlockerV1[] = [];
	if (evidence.deletedAt) blockers.push('EVIDENCE_DELETED');
	if (evidence.id !== expected.evidenceId) blockers.push('EVIDENCE_ID_MISMATCH');
	if (evidence.caseId !== expected.caseId) blockers.push('EVIDENCE_CASE_MISMATCH');
	const sourceRevision = normalizeSha256(expected.sourceRevision);
	if (!sourceRevision) blockers.push('SOURCE_REVISION_INVALID');
	const stored = normalizeSha256(evidence.hash);
	if (!stored) blockers.push('STORED_HASH_UNAVAILABLE');
	else if (sourceRevision && stored !== sourceRevision) blockers.push('STORED_HASH_MISMATCH');
	const observed = normalizeSha256(input.observedBytesSha256);
	if (!observed) blockers.push('OBSERVED_BYTES_HASH_UNAVAILABLE');
	else if (sourceRevision && observed !== sourceRevision) blockers.push('OBSERVED_BYTES_HASH_MISMATCH');
	if (!evidence.fileUrl) blockers.push('FILE_URL_MISSING');

	if (!decoder.hasVideoStream) blockers.push('VIDEO_STREAM_MISSING');
	const codec = decoder.codec?.trim().toLowerCase() || null;
	if (!codec) blockers.push('VIDEO_CODEC_UNKNOWN');
	else if (evidence.videoCodec && evidence.videoCodec.trim().toLowerCase() !== codec) blockers.push('VIDEO_CODEC_MISMATCH');

	const duration = decoder.durationSeconds;
	const durationOk = duration !== null && Number.isFinite(duration) && duration > 0;
	if (!durationOk) blockers.push('DURATION_UNAVAILABLE');
	else if (evidence.durationSeconds !== null && !(Math.abs(Number(evidence.durationSeconds) - duration) <= tolerance)) {
		blockers.push('DURATION_MISMATCH');
	}

	const pts = decoder.ptsUs;
	let ptsOk = false;
	if (pts.length < 2) blockers.push('FRAME_TIMESTAMPS_UNAVAILABLE');
	else {
		ptsOk = pts.every((value, i) => Number.isSafeInteger(value) && value >= 0 && (i === 0 || value > pts[i - 1]!));
		if (ptsOk && durationOk && pts[pts.length - 1]! > (duration + tolerance) * 1_000_000) ptsOk = false;
		if (!ptsOk) blockers.push('FRAME_TIMESTAMPS_INVALID');
	}

	let fps: number | null = null;
	let fpsSource: ReconstructionSourceIdentityV1['fpsSource'] = 'DECODER_REPORTED';
	if (decoder.fps !== null && Number.isFinite(decoder.fps) && decoder.fps > 0) fps = decoder.fps;
	else if (ptsOk) {
		fps = ((pts.length - 1) * 1_000_000) / (pts[pts.length - 1]! - pts[0]!);
		fpsSource = 'DECODED_PTS_AVERAGE';
	}
	if (fps === null) blockers.push('FRAME_RATE_UNAVAILABLE');

	if (blockers.length) return { status: 'BLOCKED', blockers };
	return {
		status: 'ADMITTED',
		identity: {
			schema: RECONSTRUCTION_SOURCE_IDENTITY_SCHEMA_V1,
			evidenceId: evidence.id,
			caseId: expected.caseId,
			sourceRevision: sourceRevision!,
			fileUrl: evidence.fileUrl!,
			videoCodec: codec!,
			durationUs: Math.round(duration! * 1_000_000),
			fps: fps!,
			fpsSource,
			storedFrameCount: evidence.frameCount,
			firstPtsUs: pts[0]!,
			lastPtsUs: pts[pts.length - 1]!,
		},
	};
}
