/**
 * VR-07 proposed scene manifest. It cites the source revision, sampler and model revisions and
 * per-sample PTS. It does not write a GLB: `glb` stays null until a real producer supplies bytes.
 * Admitted scenes remain owned by `scene_document_revisions`; this is only a proposal artifact.
 */
import { z } from 'zod';
import { reconstructionBindingShape, reconstructionChecksumV1, reconstructionModelRefSchema, reconstructionPtsUsSchema, reconstructionRevisionSchema, sameReconstructionBindingV1 } from './reconstruction-common-v1.js';
import { reconstructionDepthRecordV1Schema, reconstructionMaskRecordV1Schema, type ReconstructionDepthRecordV1, type ReconstructionMaskRecordV1, type ReconstructionMotionRecordV1 } from './reconstruction-depth-motion-v1.js';
import type { ReconstructionSamplingPlanV1 } from './reconstruction-frame-sampling-plan-v1.js';
import { reconstructionTrackV1Schema, type ReconstructionTrackV1 } from './reconstruction-track-v1.js';

export const RECONSTRUCTION_SCENE_MANIFEST_SCHEMA_V1 = 'atlas.reconstruction-scene-proposal.v1' as const;
export const RECONSTRUCTION_DEMONSTRATIVE_LABEL_V1 = 'Demonstrative reconstruction — not original footage' as const;

const modelRole = z.enum(['detector', 'tracker', 'pose', 'depth', 'segmentation']);

export const reconstructionSceneManifestV1Schema = z.object({
	schema: z.literal(RECONSTRUCTION_SCENE_MANIFEST_SCHEMA_V1),
	caseId: z.string().uuid(),
	...reconstructionBindingShape,
	label: z.literal(RECONSTRUCTION_DEMONSTRATIVE_LABEL_V1),
	reviewState: z.literal('UNREVIEWED_PROPOSAL'),
	canonicalAuthority: z.literal(false),
	coordinateSpace: z.enum(['source_pixel', 'camera_2_5d_relative']),
	scale: z.literal('UNSCALED'),
	sampler: z.object({ policy: z.string().min(1), planSha256: reconstructionRevisionSchema }).strict(),
	models: z.array(z.object({ role: modelRole, model: reconstructionModelRefSchema }).strict()).max(32),
	samples: z.array(z.object({ frameIndex: z.number().int().nonnegative(), ptsUs: reconstructionPtsUsSchema }).strict()).min(1).max(60),
	tracks: z.array(z.object({ trackScopeId: z.string().min(1), trackId: z.string().min(1), sha256: reconstructionRevisionSchema }).strict()).max(256),
	motion: z.array(z.object({ trackScopeId: z.string().min(1), trackId: z.string().min(1), sha256: reconstructionRevisionSchema }).strict()).max(256),
	depthArtifacts: z.array(z.object({ frameIndex: z.number().int().nonnegative(), sha256: reconstructionRevisionSchema }).strict()).max(60),
	maskArtifacts: z.array(z.object({ frameIndex: z.number().int().nonnegative(), sha256: reconstructionRevisionSchema }).strict()).max(3_600),
	glb: z.object({ sha256: reconstructionRevisionSchema, byteLength: z.number().int().positive() }).strict().nullable(),
	manifestSha256: reconstructionRevisionSchema,
}).strict();
export type ReconstructionSceneManifestV1 = z.infer<typeof reconstructionSceneManifestV1Schema>;

export function buildReconstructionSceneManifestV1(input: {
	caseId: string;
	analysisRevision: string;
	plan: ReconstructionSamplingPlanV1;
	/** Decoded analysis frames, from `bindReconstructionSamplesToDecodedPtsV1`. */
	samples: ReadonlyArray<{ frameIndex: number; ptsUs: number }>;
	tracks?: readonly ReconstructionTrackV1[];
	motion?: readonly ReconstructionMotionRecordV1[];
	depth?: readonly ReconstructionDepthRecordV1[];
	masks?: readonly ReconstructionMaskRecordV1[];
	glb?: { sha256: string; byteLength: number } | null;
}): ReconstructionSceneManifestV1 {
	const { plan } = input;
	const binding = { evidenceId: plan.evidenceId, sourceRevision: plan.sourceRevision, analysisRevision: input.analysisRevision };
	const tracks = (input.tracks ?? []).map((t) => reconstructionTrackV1Schema.parse(t));
	const depth = (input.depth ?? []).map((d) => reconstructionDepthRecordV1Schema.parse(d));
	const masks = (input.masks ?? []).map((m) => reconstructionMaskRecordV1Schema.parse(m));
	const motion = input.motion ?? [];
	for (const record of [...tracks, ...motion, ...depth, ...masks]) {
		if (!sameReconstructionBindingV1(record, binding)) throw new RangeError('A record belongs to another source or analysis run.');
	}
	const ptsByFrame = new Map(input.samples.map((s) => [s.frameIndex, s.ptsUs]));
	if (ptsByFrame.size !== input.samples.length) throw new RangeError('Sample frame indexes must be unique.');
	// Tracks carry millisecond times, so allow less than 1 ms of difference.
	const citesSample = (frameIndex: number, ptsUs: number) => {
		const known = ptsByFrame.get(frameIndex);
		if (known === undefined || Math.abs(known - ptsUs) >= 1000) throw new RangeError('A record cites a frame time that is not in the sample list.');
	};
	for (const track of tracks) track.samples.forEach((s) => citesSample(s.frameIndex, s.ptsUs));
	for (const record of motion) {
		if (!tracks.some((t) => t.trackScopeId === record.trackScopeId && t.trackId === record.trackId)) {
			throw new RangeError('Motion record has no matching track.');
		}
		record.samples.forEach((s) => citesSample(s.frameIndex, s.ptsUs));
	}
	for (const record of [...depth, ...masks]) citesSample(record.frameIndex, record.ptsUs);

	const models = new Map<string, { role: z.infer<typeof modelRole>; model: { id: string; revision: string } }>();
	const addModel = (role: z.infer<typeof modelRole>, model: { id: string; revision: string }) =>
		models.set(`${role}|${model.id}|${model.revision}`, { role, model: { id: model.id, revision: model.revision } });
	for (const track of tracks) {
		addModel('detector', track.detector);
		addModel('tracker', track.tracker);
	}
	depth.forEach((d) => addModel('depth', d.model));
	masks.forEach((m) => addModel('segmentation', m.model));

	const body = {
		schema: RECONSTRUCTION_SCENE_MANIFEST_SCHEMA_V1,
		caseId: input.caseId,
		...binding,
		label: RECONSTRUCTION_DEMONSTRATIVE_LABEL_V1,
		reviewState: 'UNREVIEWED_PROPOSAL' as const,
		canonicalAuthority: false as const,
		coordinateSpace: depth.length ? ('camera_2_5d_relative' as const) : ('source_pixel' as const),
		scale: 'UNSCALED' as const,
		sampler: { policy: plan.policy, planSha256: plan.planSha256 },
		models: [...models.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, value]) => value),
		samples: [...input.samples].map((s) => ({ frameIndex: s.frameIndex, ptsUs: s.ptsUs })).sort((a, b) => a.frameIndex - b.frameIndex),
		tracks: tracks.map((t) => ({ trackScopeId: t.trackScopeId, trackId: t.trackId, sha256: reconstructionChecksumV1(t) })),
		motion: motion.map((m) => ({ trackScopeId: m.trackScopeId, trackId: m.trackId, sha256: reconstructionChecksumV1(m) })),
		depthArtifacts: depth.map((d) => ({ frameIndex: d.frameIndex, sha256: d.artifactSha256 })),
		maskArtifacts: masks.map((m) => ({ frameIndex: m.frameIndex, sha256: m.artifactSha256 })),
		glb: input.glb ? { sha256: input.glb.sha256, byteLength: input.glb.byteLength } : null,
	};
	return reconstructionSceneManifestV1Schema.parse({ ...body, manifestSha256: reconstructionChecksumV1(body) });
}

export function verifyReconstructionSceneManifestV1(manifest: unknown): ReconstructionSceneManifestV1 {
	const parsed = reconstructionSceneManifestV1Schema.parse(manifest);
	const { manifestSha256, ...body } = parsed;
	if (reconstructionChecksumV1(body) !== manifestSha256) throw new RangeError('Scene proposal checksum mismatch.');
	return parsed;
}
