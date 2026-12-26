/**
 * VR-03 track contract over the existing class+IoU linker (`video-track-linker-v1.ts`).
 * A track is an unreviewed hypothesis, never a person identity.
 */
import { z } from 'zod';
import { reconstructionBindingShape, reconstructionModelRefSchema, reconstructionPtsUsSchema, type ReconstructionBindingV1, type ReconstructionModelRefV1 } from './reconstruction-common-v1.js';
import { VIDEO_TRACK_LINKER_REVISION_V1, type LinkedVideoFrameV1 } from './video-track-linker-v1.js';

export const RECONSTRUCTION_TRACK_SCHEMA_V1 = 'atlas.reconstruction-track.v1' as const;

const bboxSchema: z.ZodType<[number, number, number, number]> = z
	.array(z.number().finite())
	.length(4)
	.refine((b) => b[2]! > b[0]! && b[3]! > b[1]!, { message: 'Box must have positive width and height.' })
	.transform((b): [number, number, number, number] => [b[0]!, b[1]!, b[2]!, b[3]!]);

export const reconstructionTrackSampleV1Schema = z.object({
	frameIndex: z.number().int().nonnegative(),
	ptsUs: reconstructionPtsUsSchema,
	bboxPx: bboxSchema,
	detectionConfidence: z.number().min(0).max(1),
}).strict();

export const reconstructionTrackV1Schema = z.object({
	schema: z.literal(RECONSTRUCTION_TRACK_SCHEMA_V1),
	...reconstructionBindingShape,
	trackScopeId: z.string().min(1).max(256),
	trackId: z.string().min(1).max(128),
	label: z.string().min(1).max(128),
	detector: reconstructionModelRefSchema,
	tracker: reconstructionModelRefSchema,
	coordinateSpace: z.literal('source_pixel'),
	status: z.literal('UNREVIEWED_TRACK_HYPOTHESIS'),
	identitySemantics: z.literal('NOT_PERSON_REIDENTIFICATION'),
	samples: z.array(reconstructionTrackSampleV1Schema).min(1).max(300),
}).strict().superRefine((track, ctx) => {
	track.samples.forEach((sample, i) => {
		const previous = track.samples[i - 1];
		if (previous && (sample.frameIndex <= previous.frameIndex || sample.ptsUs <= previous.ptsUs)) {
			ctx.addIssue({ code: 'custom', message: 'Track samples must be strictly increasing.', path: ['samples', i] });
		}
	});
});
export type ReconstructionTrackV1 = z.infer<typeof reconstructionTrackV1Schema>;

/** Group linker output into one contract record per track. Frame times are millisecond precision. */
export function reconstructionTracksFromLinkedFramesV1(
	frames: readonly LinkedVideoFrameV1[],
	binding: ReconstructionBindingV1,
	detector: ReconstructionModelRefV1,
): ReconstructionTrackV1[] {
	const tracks = new Map<string, ReconstructionTrackV1>();
	for (const frame of frames) {
		for (const object of frame.objects) {
			const key = `${frame.trackScopeId}\u0000${object.trackId}`;
			let track = tracks.get(key);
			if (!track) {
				track = {
					schema: RECONSTRUCTION_TRACK_SCHEMA_V1,
					evidenceId: binding.evidenceId,
					sourceRevision: binding.sourceRevision,
					analysisRevision: binding.analysisRevision,
					trackScopeId: frame.trackScopeId,
					trackId: object.trackId,
					label: object.label,
					detector,
					tracker: { id: 'video-track-linker', revision: VIDEO_TRACK_LINKER_REVISION_V1 },
					coordinateSpace: 'source_pixel',
					status: 'UNREVIEWED_TRACK_HYPOTHESIS',
					identitySemantics: 'NOT_PERSON_REIDENTIFICATION',
					samples: [],
				};
				tracks.set(key, track);
			}
			track.samples.push({ frameIndex: frame.frameIndex as number, ptsUs: (frame.timestampMs as number) * 1000, bboxPx: object.bbox, detectionConfidence: object.confidence });
		}
	}
	return [...tracks.values()].map((track) => reconstructionTrackV1Schema.parse(track));
}
