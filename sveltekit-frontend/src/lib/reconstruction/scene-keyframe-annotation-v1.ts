import { z } from 'zod';

export const sceneKeyframeAnnotationV1Schema = z.object({
	id: z.uuid(),
	framePtsUs: z.number().int().nonnegative().max(20_000_000),
	xNorm: z.number().min(0).max(1),
	yNorm: z.number().min(0).max(1),
	who: z.string().trim().max(500),
	what: z.string().trim().min(1).max(1000),
	why: z.string().trim().max(1000),
	how: z.string().trim().max(1000),
	status: z.literal('LOCAL_DRAFT_ONLY')
}).strict();

export type SceneKeyframeAnnotationV1 = z.infer<typeof sceneKeyframeAnnotationV1Schema>;
