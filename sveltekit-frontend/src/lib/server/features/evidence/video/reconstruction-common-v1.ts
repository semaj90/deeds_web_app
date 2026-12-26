import { z } from 'zod';
import { sha256Hex, stableStringify } from '$lib/server/analysis/stable-hash.js';

/** Shared primitives for the VR-00..VR-08 video reconstruction scaffold. Pure: no I/O, no database. */
export const reconstructionRevisionSchema = z.string().regex(/^sha256:[a-f0-9]{64}$/);
export const reconstructionPtsUsSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const reconstructionModelRefSchema = z.object({
	id: z.string().min(1).max(256),
	revision: z.string().min(1).max(256),
}).strict();
export type ReconstructionModelRefV1 = z.infer<typeof reconstructionModelRefSchema>;

/** Every reconstruction record is bound to one source file and one analysis run. */
export const reconstructionBindingShape = {
	evidenceId: z.string().uuid(),
	sourceRevision: reconstructionRevisionSchema,
	analysisRevision: z.string().min(1).max(256),
};
export type ReconstructionBindingV1 = { evidenceId: string; sourceRevision: string; analysisRevision: string };

/** Key-order-independent content checksum. */
export function reconstructionChecksumV1(value: unknown): string {
	return `sha256:${sha256Hex(stableStringify(value))}`;
}

export function sameReconstructionBindingV1(a: ReconstructionBindingV1, b: ReconstructionBindingV1): boolean {
	return a.evidenceId === b.evidenceId && a.sourceRevision === b.sourceRevision && a.analysisRevision === b.analysisRevision;
}
