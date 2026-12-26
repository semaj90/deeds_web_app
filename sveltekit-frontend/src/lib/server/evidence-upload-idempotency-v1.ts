import { createHash } from 'node:crypto';
import { z } from 'zod';

const idempotencyKeySchema = z.string().regex(/^[A-Za-z0-9._:-]{8,128}$/);
const NAMESPACE = 'atlas.evidence-upload.idempotency.v1';

/** UUIDv5-shaped so it passes the repo's version 1-5 checks; the digest input is the scoped key. */
function scopedUuid(role: 'evidence' | 'job', parts: readonly string[]): string {
	const bytes = createHash('sha1').update(JSON.stringify([NAMESPACE, role, ...parts])).digest().subarray(0, 16);
	bytes[6] = (bytes[6] & 0x0f) | 0x50;
	bytes[8] = (bytes[8] & 0x3f) | 0x80;
	const hex = Buffer.from(bytes).toString('hex');
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function parseUploadIdempotencyKey(header: string | null): string | null {
	return header === null ? null : idempotencyKeySchema.parse(header.trim());
}

/** The same key from another user or for another case gives different IDs, so it cannot reveal a record. */
export function uploadIdentityFromKey(actorId: number, caseId: string, key: string) {
	const parts = [String(actorId), caseId.toLowerCase(), key];
	return { evidenceId: scopedUuid('evidence', parts), jobId: scopedUuid('job', parts) };
}

export type UploadReplay =
	| { kind: 'EXISTING'; status: string }
	| { kind: 'CONFLICT'; error: 'IDEMPOTENCY_KEY_REUSED' | 'UPLOAD_IN_PROGRESS' };

/** Decide what a repeated key means, from the stored evidence row and its job. */
export function classifyUploadReplay(input: {
	storedHash: string | null;
	deleted: boolean;
	requestHash: string;
	evidenceId: string;
	caseId: string;
	job: { evidenceId: string | null; caseId: string | null; jobType: string; status: string } | null;
}): UploadReplay {
	if (input.deleted || input.storedHash !== input.requestHash) return { kind: 'CONFLICT', error: 'IDEMPOTENCY_KEY_REUSED' };
	const { job } = input;
	if (!job) return { kind: 'CONFLICT', error: 'UPLOAD_IN_PROGRESS' };
	if (job.jobType !== 'upload_pipeline' || job.evidenceId !== input.evidenceId || job.caseId !== input.caseId) {
		return { kind: 'CONFLICT', error: 'IDEMPOTENCY_KEY_REUSED' };
	}
	return { kind: 'EXISTING', status: job.status };
}
