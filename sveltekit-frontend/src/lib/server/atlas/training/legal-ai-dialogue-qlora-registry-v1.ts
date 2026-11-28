/**
 * Legal-AI & Parent Atlas Contextual Assistant Dialogue/Recommendation QLoRA Registry (v1).
 *
 * Distinct from `server/reconstruction/behaviour-training/behaviour-training-registry-v1.ts`
 * (which is strictly for observable 17-joint skeleton actions without `DIALOGUE`):
 * this registry handles `DIALOGUE`, `RECOMMENDATION`, and `CITATION_VERIFY` QLoRA
 * instruction-tuning examples for the agentic contextual assistant, enforcing:
 * - Second-person review (`reviewerId !== labelerId`, `reviewState === 'REVIEWED'`)
 * - SPDX commercial-safe license gate (`SPDX_LICENSE_POLICY_V1`)
 * - Source-SHA-keyed 70/15/15 train/validation/test split (no leakage)
 * - No hidden thoughts / KV cache / ungrounded citations (`citedRefs` subset of `admittedRefs`)
 * - 200-example / 30-per-class readiness floor before QLoRA export.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { SPDX_LICENSE_POLICY_V1 } from '$lib/reconstruction/video-clip-motion-classifier-v1.js';

export const DIALOGUE_QLORA_MODES_V1 = ['DIALOGUE', 'RECOMMENDATION', 'CITATION_VERIFY'] as const;
export type DialogueQloraModeV1 = (typeof DIALOGUE_QLORA_MODES_V1)[number];

export const DIALOGUE_QLORA_READINESS_FLOOR_V1 = { total: 200, perClass: 30 } as const;

const sha256 = z.string().regex(/^sha256:[a-f0-9]{64}$/);

export const DialogueQloraExampleV1Schema = z.object({
	exampleId: z.string().min(1),
	domain: z.enum(['legal_ai', 'parent_atlas_helper']),
	mode: z.enum(DIALOGUE_QLORA_MODES_V1),
	sourceSha256: sha256,
	spdxLicense: z.string().min(1),
	query: z.string().min(1),
	admittedRefs: z.array(z.string().min(1)).min(1),
	citedRefs: z.array(z.string().min(1)).min(1),
	assistantResponse: z.string().min(1),
	labelerId: z.string().min(1),
	reviewerId: z.string().min(1).nullable(),
	reviewState: z.enum(['UNREVIEWED', 'REVIEWED', 'REJECTED']),
	containsHiddenThoughts: z.literal(false),
}).strict();

export type DialogueQloraExampleV1 = z.infer<typeof DialogueQloraExampleV1Schema>;

export function dialogueSplitForSourceV1(sourceSha256: string, splitSeed: string): 'train' | 'validation' | 'test' {
	const hex = createHash('sha256').update(`${splitSeed}\u0000${sourceSha256}`).digest('hex');
	const bucket = parseInt(hex.slice(0, 8), 16) % 100;
	return bucket < 70 ? 'train' : bucket < 85 ? 'validation' : 'test';
}

export function buildDialogueQloraRegistryV1(
	rawExamples: readonly unknown[],
	options?: { splitSeed?: string },
) {
	const splitSeed = options?.splitSeed ?? 'atlas-dialogue-qlora-v1';
	const approvedLicenses = SPDX_LICENSE_POLICY_V1.approved_licenses as readonly string[];
	const seenIds = new Set<string>();

	const admitted: Array<{
		exampleId: string;
		domain: DialogueQloraExampleV1['domain'];
		mode: DialogueQloraModeV1;
		split: 'train' | 'validation' | 'test';
		sourceSha256: string;
		instruction: string;
		input: { query: string; admittedRefs: string[] };
		output: { assistantResponse: string; citedRefs: string[] };
	}> = [];
	const rejected: Array<{ exampleId: string; reason: string }> = [];
	const modeCounts: Record<DialogueQloraModeV1, number> = {
		DIALOGUE: 0,
		RECOMMENDATION: 0,
		CITATION_VERIFY: 0,
	};

	for (const raw of rawExamples) {
		const parsed = DialogueQloraExampleV1Schema.safeParse(raw);
		if (!parsed.success) {
			const id = typeof (raw as any)?.exampleId === 'string' ? (raw as any).exampleId : 'unknown';
			rejected.push({ exampleId: id, reason: 'SCHEMA_INVALID' });
			continue;
		}
		const ex = parsed.data;
		if (seenIds.has(ex.exampleId)) {
			rejected.push({ exampleId: ex.exampleId, reason: 'DUPLICATE_EXAMPLE_ID' });
			continue;
		}
		seenIds.add(ex.exampleId);

		if (ex.reviewState !== 'REVIEWED' || !ex.reviewerId) {
			rejected.push({ exampleId: ex.exampleId, reason: 'LABEL_NOT_REVIEWED' });
			continue;
		}
		if (ex.reviewerId === ex.labelerId) {
			rejected.push({ exampleId: ex.exampleId, reason: 'SELF_REVIEW' });
			continue;
		}
		if (!approvedLicenses.includes(ex.spdxLicense)) {
			rejected.push({ exampleId: ex.exampleId, reason: `SPDX_LICENSE_BLOCKED:${ex.spdxLicense}` });
			continue;
		}
		const allowed = new Set(ex.admittedRefs);
		if (ex.citedRefs.some((r) => !allowed.has(r))) {
			rejected.push({ exampleId: ex.exampleId, reason: 'UNGROUNDED_CITATION' });
			continue;
		}

		modeCounts[ex.mode] += 1;
		admitted.push({
			exampleId: ex.exampleId,
			domain: ex.domain,
			mode: ex.mode,
			split: dialogueSplitForSourceV1(ex.sourceSha256, splitSeed),
			sourceSha256: ex.sourceSha256,
			instruction: `Provide a grounded ${ex.domain} ${ex.mode.toLowerCase()} response citing only admittedRefs.`,
			input: { query: ex.query, admittedRefs: ex.admittedRefs },
			output: { assistantResponse: ex.assistantResponse, citedRefs: ex.citedRefs },
		});
	}

	const meetsFloor =
		admitted.length >= DIALOGUE_QLORA_READINESS_FLOOR_V1.total &&
		DIALOGUE_QLORA_MODES_V1.every((m) => modeCounts[m] >= DIALOGUE_QLORA_READINESS_FLOOR_V1.perClass);

	const manifestSha256 =
		'sha256:' + createHash('sha256').update(JSON.stringify({ splitSeed, admitted })).digest('hex');

	return {
		schema: 'atlas.dialogue-qlora-registry.v1' as const,
		splitSeed,
		admitted,
		rejected,
		modeCounts,
		readiness: {
			status: meetsFloor ? ('MEETS_FLOOR' as const) : ('BELOW_FLOOR' as const),
			admittedTotal: admitted.length,
		},
		manifestSha256,
		hiddenThoughtsPersisted: false as const,
		canonicalAuthority: false as const,
	};
}
