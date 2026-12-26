/**
 * Purpose-specific SeaweedFS bucket resolution.
 *
 * - evidence: original legal uploads. Read by the document processor, which accepts only legal-evidence.
 * - parentAtlasCorpus: public coding/workstation source captures; never private legal evidence.
 * - artifacts: derived assets (Atlas backups, XGBoost artifacts, scene binaries).
 * - legalCorpus: primary general legal corpus repository.
 * - federalLaw: federal statutory, regulatory, and supreme court case law.
 * - stateLaw: state-level statutes, codes, and appellate/supreme court records.
 * - localLaw: municipal ordinances, county codes, and local jurisdiction rules.
 *
 * The shared SEAWEED_S3_BUCKET variable is no longer the evidence default. Its remaining purposes
 * resolve through resolveSharedPurposeBucket below, the only place that still reads it. Delete that
 * one fallback to retire the variable, after each purpose variable is set and its objects are moved.
 */
import { z } from 'zod';

export const EVIDENCE_BUCKET = 'legal-evidence' as const;
export const PARENT_ATLAS_CORPUS_BUCKET = 'parent-atlas-corpus' as const;
export const ARTIFACTS_BUCKET = 'atlas-artifacts' as const;
export const LEGAL_CORPUS_BUCKET = 'legal-corpus' as const;
export const FEDERAL_LAW_BUCKET = 'federal-law' as const;
export const STATE_LAW_BUCKET = 'state-law' as const;
export const LOCAL_LAW_BUCKET = 'local-law' as const;
export const CHARACTER_ASSETS_BUCKET = 'character-assets' as const;

const bucketName = z
	.string()
	.regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, 'invalid bucket name');
const optionalBucketName = z.preprocess(
	(value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
	bucketName.optional()
);

const storageEnv = z.object({
	SEAWEED_EVIDENCE_BUCKET: optionalBucketName,
	SEAWEED_PARENT_ATLAS_CORPUS_BUCKET: optionalBucketName,
	SEAWEED_ARTIFACTS_BUCKET: optionalBucketName,
	SEAWEED_LEGAL_CORPUS_BUCKET: optionalBucketName,
	SEAWEED_FEDERAL_LAW_BUCKET: optionalBucketName,
	SEAWEED_STATE_LAW_BUCKET: optionalBucketName,
	SEAWEED_LOCAL_LAW_BUCKET: optionalBucketName
});

/** Resolve buckets from an env-like record. Defaults are fixed and never fall through to each other. */
export function resolveStorageBuckets(env: Record<string, string | undefined>) {
	const parsed = storageEnv.parse(env);
	const evidence = parsed.SEAWEED_EVIDENCE_BUCKET ?? EVIDENCE_BUCKET;
	const parentAtlasCorpus = parsed.SEAWEED_PARENT_ATLAS_CORPUS_BUCKET ?? PARENT_ATLAS_CORPUS_BUCKET;
	const artifacts = parsed.SEAWEED_ARTIFACTS_BUCKET ?? ARTIFACTS_BUCKET;
	const legalCorpus = parsed.SEAWEED_LEGAL_CORPUS_BUCKET ?? LEGAL_CORPUS_BUCKET;
	const federalLaw = parsed.SEAWEED_FEDERAL_LAW_BUCKET ?? FEDERAL_LAW_BUCKET;
	const stateLaw = parsed.SEAWEED_STATE_LAW_BUCKET ?? STATE_LAW_BUCKET;
	const localLaw = parsed.SEAWEED_LOCAL_LAW_BUCKET ?? LOCAL_LAW_BUCKET;

	const all = [evidence, parentAtlasCorpus, artifacts, legalCorpus, federalLaw, stateLaw, localLaw];
	const unique = new Set(all);
	if (unique.size !== all.length) {
		throw new Error(
			'STORAGE_BUCKET_COLLISION: All storage buckets (evidence, parent-atlas-corpus, artifacts, legal-corpus, federal-law, state-law, local-law) must be distinct'
		);
	}
	return { evidence, parentAtlasCorpus, artifacts, legalCorpus, federalLaw, stateLaw, localLaw } as const;
}

const SHARED_PURPOSE_BUCKETS = {
	generalUploads: { key: 'SEAWEED_GENERAL_UPLOADS_BUCKET', older: undefined, fallback: undefined },
	documentCaptures: { key: 'SEAWEED_DOCUMENT_CAPTURES_BUCKET', older: undefined, fallback: undefined },
	aiChatImages: { key: 'SEAWEED_AI_CHAT_IMAGES_BUCKET', older: 'MINIO_AI_CHAT_IMAGES_BUCKET', fallback: 'ai-chat-images' },
	knowledgeDocs: { key: 'SEAWEED_KNOWLEDGE_DOCS_BUCKET', older: 'MINIO_BUCKET', fallback: 'knowledge-docs' }
} as const;

export type SharedPurpose = keyof typeof SHARED_PURPOSE_BUCKETS;

/**
 * Order: purpose variable, legacy shared SEAWEED_S3_BUCKET, older MINIO_* variable, fixed default.
 * With no purpose variable set this returns what each caller resolved before. The name is not
 * validated, so a bucket that already holds objects under an unusual name stays readable.
 */
export function resolveSharedPurposeBucket(
	purpose: SharedPurpose,
	env: Record<string, unknown>
): string | undefined {
	const { key, older, fallback } = SHARED_PURPOSE_BUCKETS[purpose];
	for (const name of [key, 'SEAWEED_S3_BUCKET', older]) {
		const value = name ? env[name] : undefined;
		if (typeof value === 'string' && value.trim() !== '') return value.trim();
	}
	return fallback;
}

export const storageBuckets = resolveStorageBuckets(process.env);

/** Guard for the document processor: only original evidence objects may be read through it. */
export function assertEvidenceBucket(bucket: string): void {
	if (bucket !== storageBuckets.evidence) {
		throw new Error(`EVIDENCE_BUCKET_MISMATCH: expected ${storageBuckets.evidence}, got ${bucket}`);
	}
}

/** Guard for public Parent Atlas coding/workstation captures; never case evidence or public-law corpus. */
export function assertParentAtlasCorpusBucket(bucket: string): void {
	if (bucket !== storageBuckets.parentAtlasCorpus) {
		throw new Error(`PARENT_ATLAS_CORPUS_BUCKET_MISMATCH: expected ${storageBuckets.parentAtlasCorpus}, got ${bucket}`);
	}
}

/** Guard for derived artifacts: never allow them to enter the legal-originals bucket. */
export function assertArtifactBucket(bucket: string): void {
	if (bucket === EVIDENCE_BUCKET || bucket === storageBuckets.evidence) {
		throw new Error('ARTIFACT_BUCKET_MISMATCH: evidence and derived artifacts must use separate buckets');
	}
	if (bucket !== storageBuckets.artifacts) {
		throw new Error(`ARTIFACT_BUCKET_MISMATCH: expected ${storageBuckets.artifacts}, got ${bucket}`);
	}
}

/** Guard for legal corpus: ensures general corpus objects reside in legal-corpus. */
export function assertLegalCorpusBucket(bucket: string): void {
	if (bucket !== storageBuckets.legalCorpus) {
		throw new Error(`LEGAL_CORPUS_BUCKET_MISMATCH: expected ${storageBuckets.legalCorpus}, got ${bucket}`);
	}
}

/** Guard for federal law: statutes, CFR, SCOTUS, Circuit cases. */
export function assertFederalLawBucket(bucket: string): void {
	if (bucket !== storageBuckets.federalLaw) {
		throw new Error(`FEDERAL_LAW_BUCKET_MISMATCH: expected ${storageBuckets.federalLaw}, got ${bucket}`);
	}
}

/** Guard for state law: state statutes, state supreme courts, state codes. */
export function assertStateLawBucket(bucket: string): void {
	if (bucket !== storageBuckets.stateLaw) {
		throw new Error(`STATE_LAW_BUCKET_MISMATCH: expected ${storageBuckets.stateLaw}, got ${bucket}`);
	}
}

/** Guard for local law: municipal ordinances, county codes. */
export function assertLocalLawBucket(bucket: string): void {
	if (bucket !== storageBuckets.localLaw) {
		throw new Error(`LOCAL_LAW_BUCKET_MISMATCH: expected ${storageBuckets.localLaw}, got ${bucket}`);
	}
}

/** Resolve the dedicated character-assets bucket while guaranteeing isolation from legal-evidence. */
export function resolveCharacterAssetsBucket(env: Record<string, string | undefined> = process.env): string {
	const raw = env.SEAWEED_CHARACTER_ASSETS_BUCKET;
	const resolved = raw && raw.trim() !== '' ? bucketName.parse(raw.trim()) : CHARACTER_ASSETS_BUCKET;
	if (resolved === EVIDENCE_BUCKET || resolved === storageBuckets.evidence) {
		throw new Error('CHARACTER_ASSETS_BUCKET_COLLISION: character assets must never share legal-evidence bucket');
	}
	return resolved;
}

/** Guard for character-assets: ensures synthetic/illustrative character meshes never pollute legal-evidence. */
export function assertCharacterAssetsBucket(bucket: string, env: Record<string, string | undefined> = process.env): void {
	const expected = resolveCharacterAssetsBucket(env);
	if (bucket === EVIDENCE_BUCKET || bucket === storageBuckets.evidence) {
		throw new Error('CHARACTER_ASSETS_BUCKET_MISMATCH: character assets cannot use legal-evidence bucket');
	}
	if (bucket !== expected) {
		throw new Error(`CHARACTER_ASSETS_BUCKET_MISMATCH: expected ${expected}, got ${bucket}`);
	}
}
