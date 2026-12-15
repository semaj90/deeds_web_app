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
	client: Pick<CentroidDescriptorValkeyClientV1, 'set'>;
	manifest: CentroidManifestV1;
	descriptors: readonly CacheDescriptorV1[];
	ttlSeconds: number;
}): Promise<{ writesPerformed: true; writtenCount: number }> {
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
	for (let index = 0; index < descriptors.length; index += 1) {
		await input.client.set(keys[index]!, JSON.stringify(descriptors[index]), 'EX', input.ttlSeconds);
	}
	return { writesPerformed: true, writtenCount: descriptors.length };
}

/** Production client seam; no connection is opened until this function is called. */
export async function lookupCentroidDescriptorsFromValkeyV1(
	input: readonly CentroidDescriptorLookupRequestV1[],
): Promise<CentroidDescriptorLookupResultV1[]> {
	return lookupCentroidDescriptorsV1(getValkeyClient(), input);
}

