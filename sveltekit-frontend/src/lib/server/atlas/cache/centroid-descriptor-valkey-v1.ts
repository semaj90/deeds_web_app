import { createHash } from 'node:crypto';
import { z } from 'zod';
import { getValkeyClient } from '$lib/server/cache/valkey-client.js';
import {
	CacheDescriptorV1Schema,
	buildCentroidLookupKeyV1,
	type CacheDescriptorV1,
	type CentroidHashNamespaceV1,
} from './ace-bitfrost-cache-identity-v1.js';
import {
	assertCentroidManifestV1,
	type CentroidManifestV1,
} from './centroid-artifact-v1.js';

export const MAX_CENTROID_DESCRIPTOR_BATCH_V1 = 128;
export const MAX_CENTROID_DESCRIPTOR_TTL_SECONDS_V1 = 7 * 24 * 60 * 60;
/** ACEPKT-12: 4096 UTF-8 bytes per Valkey descriptor/centroid locator (distinct from 4096-token ACE budget). */
export const MAX_VALKEY_DESCRIPTOR_BYTES_V1 = 4096;

const FORBIDDEN_CENTROID_CACHE_KEYS_V1 = new Set([
	'kv_cache',
	'kvCache',
	'token_state',
	'tokenState',
	'hiddenThoughts',
	'hidden_thoughts',
	'chainOfThought',
	'chain_of_thought',
	'tensor',
	'tensors',
	'vector',
	'vectors',
	'rawVector',
	'raw_vector',
	'embedding',
	'embeddings',
	'centroidVector',
	'centroid_vector',
]);

export interface CentroidValkeyWriteAuthorizationV1 {
	authorized: boolean;
	authorizedBy: string;
	scope: string;
}

export function measureAndAssertCentroidDescriptor4096V1(payload: unknown): {
	serialized: string;
	utf8Bytes: number;
	headroomBytes: number;
	sha256: string;
} {
	const inspect = (val: unknown, at = '$'): void => {
		if (val === null || val === undefined) return;
		if (ArrayBuffer.isView(val) || val instanceof ArrayBuffer) {
			throw new Error(`CENTROID_DESCRIPTOR_FORBIDDEN_BINARY:${at}`);
		}
		if (Array.isArray(val)) {
			if (val.length >= 8 && val.every((x) => typeof x === 'number' && Number.isFinite(x))) {
				throw new Error(`CENTROID_DESCRIPTOR_FORBIDDEN_RAW_VECTOR:${at}`);
			}
			for (let i = 0; i < val.length; i += 1) inspect(val[i], `${at}[${i}]`);
			return;
		}
		if (typeof val === 'object') {
			for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
				if (FORBIDDEN_CENTROID_CACHE_KEYS_V1.has(k)) {
					throw new Error(`CENTROID_DESCRIPTOR_FORBIDDEN_FIELD:${at}.${k}`);
				}
				inspect(v, `${at}.${k}`);
			}
		}
	};
	inspect(payload);
	const serialized = JSON.stringify(payload);
	const utf8Bytes = Buffer.byteLength(serialized, 'utf8');
	if (utf8Bytes < 1 || utf8Bytes > MAX_VALKEY_DESCRIPTOR_BYTES_V1) {
		throw new Error(`CENTROID_DESCRIPTOR_EXCEEDS_4096_BYTES:${utf8Bytes}`);
	}
	const sha256 = `sha256:${createHash('sha256').update(serialized, 'utf8').digest('hex')}`;
	return { serialized, utf8Bytes, headroomBytes: MAX_VALKEY_DESCRIPTOR_BYTES_V1 - utf8Bytes, sha256 };
}

export const CentroidDescriptorLookupRequestV1Schema = CacheDescriptorV1Schema.omit({ centroidId: true }).strict();
export type CentroidDescriptorLookupRequestV1 = z.infer<typeof CentroidDescriptorLookupRequestV1Schema>;

export interface CentroidDescriptorValkeyClientV1 {
	mget(...keys: string[]): Promise<Array<string | null>>;
	set(key: string, value: string, expiryMode: 'EX', ttlSeconds: number): Promise<unknown>;
}

export type CentroidDescriptorLookupResultV1 =
	| { status: 'HIT'; request: CentroidDescriptorLookupRequestV1; descriptor: CacheDescriptorV1 }
	| { status: 'MISS' | 'STALE' | 'UNAVAILABLE'; request: CentroidDescriptorLookupRequestV1; descriptor: null };

function assertBoundedBatch(length: number): void {
	if (length > MAX_CENTROID_DESCRIPTOR_BATCH_V1) {
		throw new Error('CENTROID_DESCRIPTOR_BATCH_LIMIT_EXCEEDED');
	}
}

function descriptorMatchesRequest(
	descriptor: CacheDescriptorV1,
	request: CentroidDescriptorLookupRequestV1,
): boolean {
	return descriptor.namespace === request.namespace
		&& descriptor.lookupHash === request.lookupHash
		&& descriptor.workspaceRevision === request.workspaceRevision
		&& descriptor.candidateSnapshotRevision === request.candidateSnapshotRevision
		&& descriptor.ordinalMapChecksum === request.ordinalMapChecksum
		&& descriptor.representationRevision === request.representationRevision
		&& descriptor.artifactChecksum === request.artifactChecksum;
}

/** Build a cacheable locator only from a checksum-verified, revision-bound manifest. */
export function buildCentroidDescriptorFromManifestV1(input: {
	manifest: CentroidManifestV1;
	namespace: CentroidHashNamespaceV1;
	lookupHash: string;
	centroidId: string;
}): CacheDescriptorV1 {
	const manifest = assertCentroidManifestV1(input.manifest);
	const centroid = manifest.centroids.find((item) => item.centroidId === input.centroidId);
	if (!centroid) throw new Error('CENTROID_DESCRIPTOR_NOT_IN_MANIFEST');
	return CacheDescriptorV1Schema.parse({
		namespace: input.namespace,
		lookupHash: input.lookupHash,
		centroidId: centroid.centroidId,
		workspaceRevision: manifest.workspaceRevision,
		candidateSnapshotRevision: manifest.candidateSnapshotRevision,
		ordinalMapChecksum: manifest.ordinalMapChecksum,
		representationRevision: manifest.representationRevision,
		artifactChecksum: centroid.artifactChecksum,
	});
}

/**
 * Read only a caller-supplied, bounded set of exact revisioned keys. Invalid or
 * mismatched cache values are STALE misses; this function never enumerates keys,
 * falls back to Postgres, or deletes a questionable entry.
 */
export async function lookupCentroidDescriptorsV1(
	client: Pick<CentroidDescriptorValkeyClientV1, 'mget'>,
	input: readonly CentroidDescriptorLookupRequestV1[],
): Promise<CentroidDescriptorLookupResultV1[]> {
	assertBoundedBatch(input.length);
	const requests = input.map((request) => CentroidDescriptorLookupRequestV1Schema.parse(request));
	if (requests.length === 0) return [];

	const keys = requests.map((request) => buildCentroidLookupKeyV1(request));
	const uniqueKeys = [...new Set(keys)];
	let values: Array<string | null>;
	try {
		values = await client.mget(...uniqueKeys);
	} catch {
		return requests.map((request) => ({ status: 'UNAVAILABLE', request, descriptor: null }));
	}
	if (values.length !== uniqueKeys.length) {
		return requests.map((request) => ({ status: 'UNAVAILABLE', request, descriptor: null }));
	}

	const valueByKey = new Map(uniqueKeys.map((key, index) => [key, values[index] ?? null]));
	return requests.map((request, index) => {
		const key = keys[index]!;
		const raw = valueByKey.get(key);
		if (raw == null) return { status: 'MISS', request, descriptor: null };
		try {
			const descriptor = CacheDescriptorV1Schema.parse(JSON.parse(raw));
			if (!descriptorMatchesRequest(descriptor, request) || buildCentroidLookupKeyV1(descriptor) !== key) {
				return { status: 'STALE', request, descriptor: null };
			}
			return { status: 'HIT', request, descriptor };
		} catch {
			return { status: 'STALE', request, descriptor: null };
		}
	});
}

/**
 * Store descriptor-only values after an independently admitted manifest is
 * available. This API is injectable for tests and intentionally has no caller
 * here; production warming remains gated on an owner/readback decision.
 */
export async function cacheCentroidDescriptorsV1(input: {
	client: Pick<CentroidDescriptorValkeyClientV1, 'set'> & Partial<Pick<CentroidDescriptorValkeyClientV1, 'mget'>>;
	manifest: CentroidManifestV1;
	descriptors: readonly CacheDescriptorV1[];
	ttlSeconds: number;
	authorization?: CentroidValkeyWriteAuthorizationV1;
}): Promise<{ writesPerformed: true; writtenCount: number }> {
	if (input.authorization !== undefined) {
		if (
			input.authorization.authorized !== true
			|| !input.authorization.authorizedBy?.trim()
			|| !input.authorization.scope?.trim()
		) {
			throw new Error('CENTROID_DESCRIPTOR_WRITE_UNAUTHORIZED');
		}
	}
	for (const rawDesc of input.descriptors) {
		measureAndAssertCentroidDescriptor4096V1(rawDesc);
	}
	const manifest = assertCentroidManifestV1(input.manifest);
	assertBoundedBatch(input.descriptors.length);
	if (!Number.isInteger(input.ttlSeconds) || input.ttlSeconds < 1 || input.ttlSeconds > MAX_CENTROID_DESCRIPTOR_TTL_SECONDS_V1) {
		throw new Error('CENTROID_DESCRIPTOR_TTL_INVALID');
	}
	const descriptors = input.descriptors.map((value) => CacheDescriptorV1Schema.parse(value));
	for (const descriptor of descriptors) {
		const centroid = manifest.centroids.find((item) => item.centroidId === descriptor.centroidId);
		if (!centroid
			|| descriptor.workspaceRevision !== manifest.workspaceRevision
			|| descriptor.candidateSnapshotRevision !== manifest.candidateSnapshotRevision
			|| descriptor.ordinalMapChecksum !== manifest.ordinalMapChecksum
			|| descriptor.representationRevision !== manifest.representationRevision
			|| descriptor.artifactChecksum !== centroid.artifactChecksum) {
			throw new Error('CENTROID_DESCRIPTOR_MANIFEST_BINDING_MISMATCH');
		}
	}
	const keys = descriptors.map((descriptor) => buildCentroidLookupKeyV1(descriptor));
	if (new Set(keys).size !== keys.length) throw new Error('CENTROID_DESCRIPTOR_DUPLICATE_KEY');
	const measured = descriptors.map((d) => measureAndAssertCentroidDescriptor4096V1(d));
	for (let index = 0; index < descriptors.length; index += 1) {
		await input.client.set(keys[index]!, measured[index]!.serialized, 'EX', input.ttlSeconds);
	}
	if (typeof input.client.mget === 'function' && keys.length > 0) {
		const readbackValues = await input.client.mget(...keys);
		if (readbackValues.length !== keys.length) {
			throw new Error('CENTROID_DESCRIPTOR_READBACK_COUNT_MISMATCH');
		}
		for (let index = 0; index < keys.length; index += 1) {
			const raw = readbackValues[index];
			if (typeof raw !== 'string') throw new Error('CENTROID_DESCRIPTOR_READBACK_MISSING');
			const bytes = Buffer.byteLength(raw, 'utf8');
			if (bytes > MAX_VALKEY_DESCRIPTOR_BYTES_V1) throw new Error(`CENTROID_DESCRIPTOR_READBACK_EXCEEDS_4096_BYTES:${bytes}`);
			const digest = `sha256:${createHash('sha256').update(raw, 'utf8').digest('hex')}`;
			if (digest !== measured[index]!.sha256) throw new Error('CENTROID_DESCRIPTOR_READBACK_CHECKSUM_MISMATCH');
		}
	}
	return { writesPerformed: true, writtenCount: descriptors.length };
}

/**
 * ACEPKT-12 authorized writer: requires explicit authorization grant + full client with `mget`
 * independent readback verification and returns measured UTF-8 byte lengths (<= 4096 bytes each).
 */
export async function writeAuthorizedCentroidDescriptorsWithReadbackV1(input: {
	client: CentroidDescriptorValkeyClientV1;
	manifest: CentroidManifestV1;
	descriptors: readonly CacheDescriptorV1[];
	ttlSeconds: number;
	authorization: CentroidValkeyWriteAuthorizationV1;
}): Promise<{
	writesPerformed: true;
	writtenCount: number;
	readbackVerified: true;
	maxBytesPerDescriptor: typeof MAX_VALKEY_DESCRIPTOR_BYTES_V1;
	byteLengths: number[];
}> {
	if (
		!input.authorization
		|| input.authorization.authorized !== true
		|| !input.authorization.authorizedBy?.trim()
		|| !input.authorization.scope?.trim()
	) {
		throw new Error('CENTROID_DESCRIPTOR_WRITE_UNAUTHORIZED');
	}
	const byteLengths = input.descriptors.map((d) => measureAndAssertCentroidDescriptor4096V1(d).utf8Bytes);
	const res = await cacheCentroidDescriptorsV1(input);
	return {
		...res,
		readbackVerified: true,
		maxBytesPerDescriptor: MAX_VALKEY_DESCRIPTOR_BYTES_V1,
		byteLengths,
	};
}

/** Production client seam; no connection is opened until this function is called. */
export async function lookupCentroidDescriptorsFromValkeyV1(
	input: readonly CentroidDescriptorLookupRequestV1[],
): Promise<CentroidDescriptorLookupResultV1[]> {
	return lookupCentroidDescriptorsV1(getValkeyClient(), input);
}

