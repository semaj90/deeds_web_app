/** Validate the small response contract before decoding stored spatial bytes. */
export function assertSpatialArtifactResponseV1(
	headers: Pick<Headers, 'get'>,
	expectedSourceRevision: string | null
): void {
	if (headers.get('x-spatial-schema') !== 'atlas.spatial-primitive-read.v1') {
		throw new Error('SPATIAL_SCHEMA_MISMATCH');
	}
	if ((headers.get('content-type') ?? '').split(';', 1)[0]?.trim().toLowerCase() !== 'application/octet-stream') {
		throw new Error('SPATIAL_MEDIA_TYPE_MISMATCH');
	}
	const sourceRevision = headers.get('x-spatial-source-revision');
	if (!expectedSourceRevision || sourceRevision !== expectedSourceRevision) {
		throw new Error('SPATIAL_SOURCE_REVISION_MISMATCH');
	}
}
