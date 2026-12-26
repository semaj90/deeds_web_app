/**
 * Durable job that re-encodes one authorized case SPZ under a byte budget.
 * PostgreSQL holds the job, its attempts and the manifest. SeaweedFS holds the derived bytes.
 * The result is a derived rendering aid; the original evidence object is only read.
 */
import { createHash } from 'node:crypto';
import { setImmediate as nextTurn } from 'node:timers/promises';
import * as zlib from 'node:zlib';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { isAdminRole } from '$lib/server/auth-utils.js';
import { authorizedCaseFilter } from '$lib/server/case-access.js';
import { db } from '$lib/server/db/client.js';
import { analysisJobs, cases, evidence, users } from '$lib/server/db/schema-postgres.js';
import { ENV } from '$lib/server/env.server.js';
import { buildEvidenceReprocessJobV1 } from '$lib/server/evidence/evidence-reprocess-job-v1.js';
import { normalizeSha256 } from '$lib/server/features/evidence/evidence-revision-v1.js';
import { SpzEvidenceSourceError, verifySpzEvidenceSourceV1 } from '$lib/server/splat/evidence-source-v1.js';
import { getFileFromSeaweed, putFileToSeaweed } from '$lib/server/storage/seaweed.js';
import { admitSceneRightsV1, sceneRightsDeclarationSchemaV1, type SceneRightsDeclarationV1 } from '$lib/splat/scene-rights-admission-v1.js';
import { encodeSpzWithinBudgetV1, SPZ_ENCODER_REVISION_V1, type SpzEncodeProfileV1 } from '$lib/splat/spz-budget-encode-v1.js';
import { spzEncodeManifestSchemaV1, SPZ_ENCODE_MANIFEST_REVISION_V1, type SpzEncodeManifestV1 } from '$lib/splat/spz-encode-manifest-v1.js';
import { parseSpz, SPZ_DEFAULT_MAX_SOURCE_BYTES } from '$lib/splat/spz-loader.js';
import { classifyEvidenceUploadFailureV1, enqueueJob, requeueAnalysisJobV1 } from './analysis-jobs.js';
import { stableStringify } from './stable-hash.js';

// Node 22.15 added this; the installed @types/node does not declare it yet.
const { zstdCompressSync } = zlib as unknown as { zstdCompressSync: (data: Uint8Array) => Uint8Array };

const TYPE = 'spz_encode' as const;
const PROCEDURE = 'spz.budget.encode.v1' as const;
export const MAX_SPZ_ENCODE_ATTEMPTS_V1 = 3;

/** The quality floor is provisional: task 3.3 leaves the measure and threshold to a reviewer. */
export const SPZ_ENCODE_PROFILES_V1: Readonly<Record<'spz-8mib-v1', SpzEncodeProfileV1>> = {
	'spz-8mib-v1': {
		profileId: 'spz-8mib-v1', byteBudget: 8 * 1024 * 1024, minimumPsnrDb: 30, maximumAttempts: 5, thresholdReview: 'UNREVIEWED',
	},
};

const digest = z.string().regex(/^sha256:[0-9a-f]{64}$/);
export const spzEncodeRequestSchemaV1 = z.object({
	profileId: z.enum(['spz-8mib-v1']),
	sourceRevision: digest,
	rights: sceneRightsDeclarationSchemaV1,
}).strict();
const jobSchema = spzEncodeRequestSchemaV1.extend({
	actorId: z.number().int().positive(), caseId: z.uuid(), evidenceId: z.uuid(), procedureId: z.literal(PROCEDURE),
}).strip();

type Request = z.infer<typeof spzEncodeRequestSchemaV1>;
type Job = z.infer<typeof jobSchema>;
type Source = Pick<Job, 'actorId' | 'caseId' | 'evidenceId'>;

export type SpzEncodeFailureCodeV1 =
	| 'SOURCE_MISSING' | 'SOURCE_HASH_MISMATCH' | 'SOURCE_CHANGED' | 'SOURCE_INVALID'
	| 'RIGHTS_BLOCKED' | 'RIGHTS_DECLARATION_FORBIDDEN' | 'JOB_MISMATCH' | 'STORAGE_TEMPORARY_FAILURE' | 'ENCODE_FAILED';
export class SpzEncodeJobErrorV1 extends Error {
	constructor(readonly code: SpzEncodeFailureCodeV1, options?: ErrorOptions) {
		super(`SPZ_ENCODE_${code}`, options);
		this.name = 'SpzEncodeJobErrorV1';
	}
}

/** Only a storage outage is worth another attempt. Every other failure repeats with the same input. */
export function classifySpzEncodeFailureV1(error: unknown): SpzEncodeFailureCodeV1 {
	if (error instanceof SpzEncodeJobErrorV1) return error.code;
	const storage = classifyEvidenceUploadFailureV1(error);
	return storage === 'SOURCE_MISSING' || storage === 'STORAGE_TEMPORARY_FAILURE' ? storage : 'ENCODE_FAILED';
}

function sha256(bytes: Uint8Array | string) {
	return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

/** Same source, profile, encoder and rights declaration give the same job, whoever asks. */
export function spzEncodeJobIdV1(input: Pick<Job, 'caseId' | 'evidenceId' | 'sourceRevision' | 'profileId' | 'rights'>) {
	const bytes = createHash('sha256').update(stableStringify([
		PROCEDURE, SPZ_ENCODER_REVISION_V1, input.caseId, input.evidenceId, input.sourceRevision,
		SPZ_ENCODE_PROFILES_V1[input.profileId], input.rights,
	])).digest().subarray(0, 16);
	bytes[6] = (bytes[6] & 15) | 0x80;
	bytes[8] = (bytes[8] & 63) | 0x80;
	const hex = bytes.toString('hex');
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

async function loadSource(input: Source) {
	const access = authorizedCaseFilter(input.caseId, input.actorId);
	if (!access) return null;
	const [row] = await db.select({
		hash: evidence.hash, fileUrl: evidence.fileUrl, fileName: evidence.fileName,
		mime: evidence.mimeType, fileType: evidence.fileType,
		caseOwnerId: cases.userId, actorRole: users.role,
	}).from(evidence).innerJoin(cases, eq(evidence.caseId, cases.id))
		.leftJoin(users, eq(users.id, input.actorId))
		.where(and(access, eq(evidence.id, input.evidenceId), isNull(evidence.deletedAt))).limit(1);
	return row ?? null;
}

/**
 * Case access allows reading a job. Declaring usage rights also needs the case owner or an admin.
 * Both facts come from PostgreSQL, so a request body or a stale session cannot supply them.
 */
function mayDeclareSceneRights(row: { caseOwnerId: number | null; actorRole: string | null }, actorId: number) {
	return row.caseOwnerId === actorId || isAdminRole(row.actorRole);
}

async function readJob(source: Source, id: string) {
	const [row] = await db.select({ status: analysisJobs.status, result: analysisJobs.result, error: analysisJobs.error })
		.from(analysisJobs)
		.where(and(eq(analysisJobs.id, id), eq(analysisJobs.evidenceId, source.evidenceId),
			eq(analysisJobs.caseId, source.caseId), eq(analysisJobs.jobType, TYPE))).limit(1);
	return row;
}

function failureCode(error: string | null | undefined): SpzEncodeFailureCodeV1 {
	const code = /^([A-Z_]+)(?::|$)/.exec(error ?? '')?.[1];
	return code === 'SOURCE_MISSING' || code === 'SOURCE_HASH_MISMATCH' || code === 'SOURCE_CHANGED' || code === 'SOURCE_INVALID' ||
		code === 'RIGHTS_BLOCKED' || code === 'RIGHTS_DECLARATION_FORBIDDEN' || code === 'JOB_MISMATCH' || code === 'STORAGE_TEMPORARY_FAILURE' ? code : 'ENCODE_FAILED';
}

export async function enqueueSpzEncodeJobV1(source: Source, request: Request) {
	const row = await loadSource(source);
	if (!row) return { status: 'NOT_FOUND' } as const;
	if (!mayDeclareSceneRights(row, source.actorId)) return { status: 'RIGHTS_DECLARATION_FORBIDDEN' } as const;
	if (normalizeSha256(row.hash) !== request.sourceRevision) return { status: 'STALE_SOURCE' } as const;
	if (!row.fileName?.toLowerCase().endsWith('.spz')) return { status: 'UNSUPPORTED_MEDIA' } as const;
	const rights = admitSceneRightsV1(request.rights as SceneRightsDeclarationV1);
	if (rights.status !== 'ADMITTED') return rights;
	const input = jobSchema.parse({ ...source, ...request, procedureId: PROCEDURE });
	const jobId = spzEncodeJobIdV1(input);
	await enqueueJob({ evidenceId: source.evidenceId, caseId: source.caseId, jobType: TYPE, reuseId: jobId, result: input });
	const existing = await readJob(source, jobId);
	if (!existing) return { status: 'JOB_CONFLICT' } as const;
	if (existing.status !== 'failed') return { status: 'ACCEPTED', jobId, jobStatus: existing.status } as const;
	// A storage outage, or a declarer who lost the right to declare, can be cleared by a new request. Other failures
	// stay final. The new request is a new declaration, so the job records who made it.
	const code = failureCode(existing.error);
	if ((code === 'STORAGE_TEMPORARY_FAILURE' || code === 'RIGHTS_DECLARATION_FORBIDDEN') &&
		await requeueAnalysisJobV1({ jobId, jobType: TYPE, from: 'failed', attemptCount: 1, actorId: source.actorId })) {
		return { status: 'ACCEPTED', jobId, jobStatus: 'queued' } as const;
	}
	return { status: 'FAILED', jobId, failureCode: code } as const;
}

function location(input: Pick<Job, 'caseId' | 'evidenceId'>, sourceRevision: string, outputSha256: string) {
	const bucket = ENV.SEAWEED_ARTIFACTS_BUCKET;
	if (!bucket) throw new Error('SPZ_ENCODE_BUCKET_UNAVAILABLE');
	return { bucket, objectKey: `evidence/${input.caseId}/${input.evidenceId}/${sourceRevision.slice(7)}/spz-${outputSha256.slice(7)}.spz` };
}

async function readArtifact(input: Pick<Job, 'caseId' | 'evidenceId'>, manifest: SpzEncodeManifestV1) {
	const { sha256: expected, byteLength } = manifest.output;
	const bytes = await getFileFromSeaweed({ ...location(input, manifest.source.sha256, expected), maximumBytes: byteLength });
	if (bytes.length !== byteLength || sha256(bytes) !== expected) throw new Error('SPZ_ENCODE_READBACK_MISMATCH');
	return bytes;
}

export async function executeSpzEncodeJobV1(evidenceId: string, metadata: Record<string, unknown>, jobId: string) {
	const input = jobSchema.parse(metadata) as Job;
	const job = await readJob(input, jobId);
	if (input.evidenceId !== evidenceId || spzEncodeJobIdV1(input) !== jobId || !job) throw new SpzEncodeJobErrorV1('JOB_MISMATCH');
	// A repeated delivery returns the finished result and writes nothing.
	if (job.status === 'completed') return job.result as Record<string, unknown>;
	if (job.status !== 'running') throw new SpzEncodeJobErrorV1('JOB_MISMATCH');
	const rights = input.rights as SceneRightsDeclarationV1;
	if (admitSceneRightsV1(rights).status !== 'ADMITTED') throw new SpzEncodeJobErrorV1('RIGHTS_BLOCKED');

	const row = await loadSource(input);
	if (!row) throw new SpzEncodeJobErrorV1('SOURCE_MISSING');
	if (!mayDeclareSceneRights(row, input.actorId)) throw new SpzEncodeJobErrorV1('RIGHTS_DECLARATION_FORBIDDEN');
	if (normalizeSha256(row.hash) !== input.sourceRevision) throw new SpzEncodeJobErrorV1('SOURCE_CHANGED');
	const locator = buildEvidenceReprocessJobV1({
		evidenceId, caseId: input.caseId, fileUrl: row.fileUrl, fileName: row.fileName,
		contentType: row.mime ?? row.fileType, sourceSha256: input.sourceRevision, uploadedBy: input.actorId,
	}).result;
	const original = await getFileFromSeaweed({ bucket: locator.object_bucket, objectKey: locator.objectKey, maximumBytes: SPZ_DEFAULT_MAX_SOURCE_BYTES });
	let admitted: ReturnType<typeof verifySpzEvidenceSourceV1>;
	try {
		admitted = verifySpzEvidenceSourceV1({ fileName: row.fileName, mimeType: row.mime, expectedSha256: input.sourceRevision, bytes: original });
	} catch (cause) {
		const mismatch = cause instanceof SpzEvidenceSourceError && cause.code === 'EVIDENCE_SOURCE_HASH_MISMATCH';
		throw new SpzEncodeJobErrorV1(mismatch ? 'SOURCE_HASH_MISMATCH' : 'SOURCE_INVALID', { cause });
	}
	const profile = SPZ_ENCODE_PROFILES_V1[input.profileId];
	const decoded = parseSpz(original, { maxPoints: admitted.pointCount });
	const encoded = await encodeSpzWithinBudgetV1(decoded, profile, {
		compress: (data) => zstdCompressSync(data), slice: () => nextTurn(),
	});
	const met = encoded.status === 'BUDGET_MET';
	const manifest = spzEncodeManifestSchemaV1.parse({
		schema: SPZ_ENCODE_MANIFEST_REVISION_V1, caseId: input.caseId, evidentiary: false,
		representation: rights.model ? 'MODEL_GENERATED_ILLUSTRATION' : 'DERIVED_FROM_CAPTURE',
		source: {
			evidenceId, sha256: input.sourceRevision, format: 'SPZ', formatVersion: 4,
			byteLength: admitted.byteLength, pointCount: admitted.pointCount, shDegree: admitted.shDegree,
		},
		rights: { ...rights, declaredBy: input.actorId },
		encoder: { revision: SPZ_ENCODER_REVISION_V1, zstdVersion: process.versions.zstd ?? 'unknown' },
		settings: { ...profile, shDegree: 0, fractionalBits: decoded.fractionalBits, antialiased: decoded.antialiased },
		output: {
			sha256: sha256(encoded.bytes), format: 'SPZ', formatVersion: 4,
			byteLength: encoded.bytes.byteLength, pointCount: encoded.pointCount, stored: met,
		},
		budgetStatus: encoded.status, quality: encoded.quality, attempts: encoded.attempts,
		eligibility: met ? 'READY_FOR_REVIEW' : 'NOT_ELIGIBLE',
	}) as SpzEncodeManifestV1;
	if (met) {
		await putFileToSeaweed({
			...location(input, input.sourceRevision, manifest.output.sha256), bytes: encoded.bytes, contentType: 'application/octet-stream',
		});
		await readArtifact(input, manifest);
	}
	const current = await loadSource(input);
	if (!current || normalizeSha256(current.hash) !== input.sourceRevision) throw new SpzEncodeJobErrorV1('SOURCE_CHANGED');
	return { ...input, manifest, manifestSha256: sha256(stableStringify(manifest)) };
}

/** Put a storage failure back in the queue while attempts remain. Returns false when the job must fail. */
export async function retrySpzEncodeJobV1(jobId: string, metadata: Record<string, unknown>, error: unknown): Promise<boolean> {
	const attempt = Number(metadata.attemptCount ?? 1);
	if (classifySpzEncodeFailureV1(error) !== 'STORAGE_TEMPORARY_FAILURE') return false;
	if (!Number.isInteger(attempt) || attempt < 1 || attempt >= MAX_SPZ_ENCODE_ATTEMPTS_V1) return false;
	return requeueAnalysisJobV1({ jobId, jobType: TYPE, from: 'running', attemptCount: attempt + 1 });
}

export async function reopenSpzEncodeJobV1(source: Source, jobId: string, download: boolean) {
	const current = await loadSource(source);
	if (!current) return { status: 'NOT_FOUND' } as const;
	const job = await readJob(source, jobId);
	const pin = jobSchema.safeParse(job?.result);
	if (!job || !pin.success || spzEncodeJobIdV1(pin.data as Job) !== jobId) return { status: 'NOT_FOUND' } as const;
	if (normalizeSha256(current.hash) !== pin.data.sourceRevision) return { status: 'STALE_SOURCE' } as const;
	if (job.status === 'failed') return { status: 'FAILED', jobStatus: job.status, failureCode: failureCode(job.error) } as const;
	if (job.status !== 'completed') return { status: 'PENDING', jobStatus: job.status } as const;
	const stored = z.object({ manifest: z.unknown(), manifestSha256: digest }).parse(job.result);
	const manifest = spzEncodeManifestSchemaV1.parse(stored.manifest) as SpzEncodeManifestV1;
	if (sha256(stableStringify(manifest)) !== stored.manifestSha256) throw new Error('SPZ_ENCODE_MANIFEST_HASH_MISMATCH');
	if (!download) return { status: 'READY', manifest, manifestSha256: stored.manifestSha256, bytes: null } as const;
	if (!manifest.output.stored) return { status: 'NOT_STORED', manifest, manifestSha256: stored.manifestSha256, bytes: null } as const;
	const bytes = await readArtifact(source, manifest);
	return { status: 'READY', manifest, manifestSha256: stored.manifestSha256, bytes } as const;
}
