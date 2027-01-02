import { describe, expect, it } from 'vitest';
import { assertSpatialArtifactResponseV1 } from './spatial-artifact-response-v1.js';

const sourceRevision = `sha256:${'a'.repeat(64)}`;
const validHeaders = () => new Headers({
	'content-type': 'application/octet-stream',
	'x-spatial-schema': 'atlas.spatial-primitive-read.v1',
	'x-spatial-source-revision': sourceRevision
});

describe('spatial artifact response contract', () => {
	it('accepts the expected schema, binary type, and evidence source revision', () => {
		expect(() => assertSpatialArtifactResponseV1(validHeaders(), sourceRevision)).not.toThrow();
	});

	it('rejects a missing or unexpected schema before decoding', () => {
		const headers = validHeaders();
		headers.delete('x-spatial-schema');
		expect(() => assertSpatialArtifactResponseV1(headers, sourceRevision)).toThrow('SPATIAL_SCHEMA_MISMATCH');
		headers.set('x-spatial-schema', 'atlas.spatial-primitive-read.v2');
		expect(() => assertSpatialArtifactResponseV1(headers, sourceRevision)).toThrow('SPATIAL_SCHEMA_MISMATCH');
	});

	it('rejects a source revision that does not match the current evidence', () => {
		const headers = validHeaders();
		headers.set('x-spatial-source-revision', `sha256:${'b'.repeat(64)}`);
		expect(() => assertSpatialArtifactResponseV1(headers, sourceRevision)).toThrow('SPATIAL_SOURCE_REVISION_MISMATCH');
	});
});
