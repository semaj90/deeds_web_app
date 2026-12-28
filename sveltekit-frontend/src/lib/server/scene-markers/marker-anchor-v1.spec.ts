// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
	anchorRowValues,
	decideMarkerReplayV1,
	decideMarkerRevisionV1,
	markerAnchorWriteInputV1Schema,
	markerStableIdV1,
	markerWriteIdempotencyKeyV1,
	markerWritePayloadFingerprintV1,
	markerAnchorSchema,
} from './marker-anchor-v1.js';

describe('markerAnchorSchema', () => {
	it('accepts an image UV in [0, 1]', () => {
		expect(markerAnchorSchema.parse({ kind: 'IMAGE_UV', u: 0.25, v: 1 })).toEqual({ kind: 'IMAGE_UV', u: 0.25, v: 1 });
	});

	it('rejects an image UV outside [0, 1]', () => {
		expect(() => markerAnchorSchema.parse({ kind: 'IMAGE_UV', u: 1.2, v: 0.5 })).toThrow();
		expect(() => markerAnchorSchema.parse({ kind: 'IMAGE_UV', u: 0.5, v: -0.1 })).toThrow();
	});

	it('accepts a mesh anchor whose barycentric weights sum to 1', () => {
		expect(markerAnchorSchema.parse({ kind: 'MESH_SURFACE', meshId: 'mesh-1', triangleIndex: 3, barycentric: [0.5, 0.25, 0.25] })).toMatchObject({ triangleIndex: 3 });
	});

	it('rejects barycentric weights that do not sum to 1', () => {
		expect(() => markerAnchorSchema.parse({ kind: 'MESH_SURFACE', meshId: 'mesh-1', triangleIndex: 0, barycentric: [0.5, 0.5, 0.5] })).toThrow(/sum to 1/);
	});

	it('rejects a negative triangle index and unknown keys', () => {
		expect(() => markerAnchorSchema.parse({ kind: 'MESH_SURFACE', meshId: 'm', triangleIndex: -1, barycentric: [1, 0, 0] })).toThrow();
		expect(() => markerAnchorSchema.parse({ kind: 'IMAGE_UV', u: 0.5, v: 0.5, status: 'REVIEWED' })).toThrow();
	});

	it('does not accept a client-supplied review status through the anchor', () => {
		expect(() => markerAnchorSchema.parse({ kind: 'IMAGE_UV', u: 0.5, v: 0.5, anchorStatus: 'REVIEWED' })).toThrow();
	});
});

describe('anchorRowValues', () => {
	it('returns positional-only values when no anchor is given', () => {
		expect(anchorRowValues(null)).toMatchObject({ anchorKind: null, anchorU: null, meshId: null, anchorStatus: 'DRAFT' });
	});

	it('maps an image anchor to IMAGE_UV columns, always DRAFT', () => {
		expect(anchorRowValues({ kind: 'IMAGE_UV', u: 0.1, v: 0.9 })).toMatchObject({ anchorKind: 'IMAGE_UV', anchorU: 0.1, anchorV: 0.9, anchorStatus: 'DRAFT' });
	});

	it('maps a mesh anchor to MESH_SURFACE columns, always DRAFT', () => {
		expect(anchorRowValues({ kind: 'MESH_SURFACE', meshId: 'm', triangleIndex: 2, barycentric: [1, 0, 0] })).toMatchObject({
			anchorKind: 'MESH_SURFACE',
			meshId: 'm',
			triangleIndex: 2,
			barycentric: [1, 0, 0],
			anchorStatus: 'DRAFT',
		});
	});
});

const REV = `sha256:${'a'.repeat(64)}`;
const DEPTH = `sha256:${'b'.repeat(64)}`;
const writeInput = {
	caseId: 'case-1',
	sceneKey: 'scene-a',
	evidenceId: 'ev-1',
	clientRequestId: 'req-0001-abcdef',
	expectedRevision: null,
	anchor: { kind: 'IMAGE_UV' as const, u: 0.25, v: 0.75 },
	provenance: { sourceRevision: REV, depthSha256: DEPTH },
};

describe('markerAnchorWriteInputV1Schema', () => {
	it('accepts a source-bound UV write and defaults sourceSha256 to null', () => {
		const parsed = markerAnchorWriteInputV1Schema.parse(writeInput);
		expect(parsed.provenance.sourceSha256).toBeNull();
	});

	it('requires a source revision in sha256:<64 lowercase hex> form', () => {
		expect(() => markerAnchorWriteInputV1Schema.parse({ ...writeInput, provenance: { depthSha256: DEPTH } })).toThrow();
		expect(() =>
			markerAnchorWriteInputV1Schema.parse({ ...writeInput, provenance: { sourceRevision: `sha256:${'A'.repeat(64)}` } })
		).toThrow();
	});

	it('rejects non-finite or out-of-range UV values in the write input', () => {
		expect(() => markerAnchorWriteInputV1Schema.parse({ ...writeInput, anchor: { kind: 'IMAGE_UV', u: Number.NaN, v: 0.5 } })).toThrow();
		expect(() => markerAnchorWriteInputV1Schema.parse({ ...writeInput, anchor: { kind: 'IMAGE_UV', u: 0.5, v: Infinity } })).toThrow();
		expect(() => markerAnchorWriteInputV1Schema.parse({ ...writeInput, anchor: { kind: 'IMAGE_UV', u: 0.5, v: 1.0001 } })).toThrow();
	});

	it('rejects unknown top-level keys such as a client-supplied status', () => {
		expect(() => markerAnchorWriteInputV1Schema.parse({ ...writeInput, anchorStatus: 'REVIEWED' })).toThrow();
	});
});

describe('markerWriteIdempotencyKeyV1 and fingerprint', () => {
	it('is deterministic and independent of object key order', () => {
		const a = markerWriteIdempotencyKeyV1(writeInput);
		const b = markerWriteIdempotencyKeyV1({ clientRequestId: writeInput.clientRequestId, evidenceId: 'ev-1', sceneKey: 'scene-a', caseId: 'case-1' });
		expect(a).toBe(b);
		expect(a).toMatch(/^sha256:[0-9a-f]{64}$/);
	});

	it('changes when the retry scope changes', () => {
		expect(markerWriteIdempotencyKeyV1(writeInput)).not.toBe(markerWriteIdempotencyKeyV1({ ...writeInput, clientRequestId: 'req-0002-abcdef' }));
	});

	it('fingerprint ignores the retry scope but changes with the anchor', () => {
		const fp = markerWritePayloadFingerprintV1(writeInput);
		expect(fp).toBe(markerWritePayloadFingerprintV1({ ...writeInput, clientRequestId: 'req-9999-abcdef' }));
		expect(fp).not.toBe(markerWritePayloadFingerprintV1({ ...writeInput, anchor: { kind: 'IMAGE_UV', u: 0.26, v: 0.75 } }));
	});
});

describe('markerStableIdV1', () => {
	it('derives the same RFC 9562 UUIDv5 id for the same key', () => {
		const key = markerWriteIdempotencyKeyV1(writeInput);
		const id = markerStableIdV1(key);
		expect(id).toBe(markerStableIdV1(key));
		expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
	});

	it('rejects a malformed idempotency key', () => {
		expect(() => markerStableIdV1('not-a-key')).toThrow('MARKER_IDEMPOTENCY_KEY_INVALID');
	});
});

describe('decideMarkerRevisionV1', () => {
	it('accepts a matching expected revision and advances by one', () => {
		expect(decideMarkerRevisionV1(3, 3)).toEqual({ ok: true, nextRevision: 4 });
	});

	it('returns a typed conflict with the current revision on a stale write', () => {
		expect(decideMarkerRevisionV1(2, 5)).toEqual({ ok: false, code: 'MARKER_REVISION_CONFLICT', expectedRevision: 2, currentRevision: 5 });
	});

	it('treats a missing or deleted marker (null current) as a conflict, never an accept', () => {
		expect(decideMarkerRevisionV1(0, null)).toMatchObject({ ok: false, code: 'MARKER_REVISION_CONFLICT', currentRevision: null });
	});

	it('refuses malformed revisions instead of guessing', () => {
		expect(() => decideMarkerRevisionV1(-1, 0)).toThrow('MARKER_EXPECTED_REVISION_INVALID');
		expect(() => decideMarkerRevisionV1(1.5, 1)).toThrow('MARKER_EXPECTED_REVISION_INVALID');
		expect(() => decideMarkerRevisionV1(0, -2)).toThrow('MARKER_CURRENT_REVISION_INVALID');
	});
});

describe('decideMarkerReplayV1', () => {
	const key = markerWriteIdempotencyKeyV1(writeInput);
	const fp = markerWritePayloadFingerprintV1(writeInput);

	it('is NEW when nothing is stored under the key', () => {
		expect(decideMarkerReplayV1(null, { idempotencyKey: key, payloadFingerprint: fp })).toBe('NEW');
	});

	it('is REPLAY for the same key and payload', () => {
		expect(decideMarkerReplayV1({ idempotencyKey: key, payloadFingerprint: fp }, { idempotencyKey: key, payloadFingerprint: fp })).toBe('REPLAY');
	});

	it('is CONFLICT for the same key with a different payload', () => {
		expect(decideMarkerReplayV1({ idempotencyKey: key, payloadFingerprint: fp }, { idempotencyKey: key, payloadFingerprint: 'sha256:' + 'c'.repeat(64) })).toBe('CONFLICT');
	});
});
