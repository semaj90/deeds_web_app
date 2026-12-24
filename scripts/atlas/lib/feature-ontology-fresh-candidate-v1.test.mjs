import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  normalizeFreshOntologyCandidate,
  qualifyStructuralEvidenceV1,
  verifyFreshOntologyCandidateSourceReadback,
  verifyFreshOntologySourceSpan,
} from './feature-ontology-fresh-candidate-v1.mjs';

test('verifies exact Unicode character span and derives UTF-8 byte offsets', () => {
  const source = 'const label = "🧭 concept";';
  const startChar = source.indexOf('concept');
  const result = verifyFreshOntologySourceSpan(source, startChar, startChar + 7, 'concept');
  assert.equal(result.valid, true);
  assert.equal(result.startByte, Buffer.byteLength(source.slice(0, startChar), 'utf8'));
  assert.equal(result.endByte - result.startByte, Buffer.byteLength('concept', 'utf8'));
});

test('rejects mismatched text and out-of-range character spans', () => {
  assert.deepEqual(verifyFreshOntologySourceSpan('source text', 0, 6, 'other'), {
    valid: false,
    reason: 'SPAN_TEXT_MISMATCH',
  });
  assert.equal(verifyFreshOntologySourceSpan('abc', 0, 4, 'abcd').reason, 'CHAR_SPAN_OUT_OF_RANGE');
  assert.equal(verifyFreshOntologySourceSpan('🧭', 0, 1, '\ud83e').reason, 'CHAR_SPAN_SPLITS_SURROGATE_PAIR');
});

test('grounded candidates require independently verified byte offsets', () => {
  const base = {
    candidateId: 'c1', packetKey: null, identityStatus: 'SOURCE_ONLY_UNBOUND', sourceRef: 'src/a.ts',
    sourceRevision: `sha256:${'a'.repeat(64)}`,
    workspaceRevision: `sha256:${'b'.repeat(64)}`,
    subjectId: 's1', objectId: 'concept:x', extractorRevision: 'extractor:r1',
    evidenceRefs: ['source:ref'], sourceSpanGrounded: true,
    sourceSpan: { startChar: 0, endChar: 3, text: 'foo' },
  };
  assert.throws(() => normalizeFreshOntologyCandidate(base), /verified_byte_offsets_required/);
  assert.equal(normalizeFreshOntologyCandidate({
    ...base,
    sourceSpan: { ...base.sourceSpan, startByte: 0, endByte: 3 },
  }).sourceSpan.endByte, 3);
});

test('source-only candidates never synthesize packet identity from paths', () => {
  const candidate = normalizeFreshOntologyCandidate({
    candidateId: 'c2', sourceRef: 'src/a.ts', sourceRevision: `sha256:${'a'.repeat(64)}`,
    workspaceRevision: `sha256:${'b'.repeat(64)}`, subjectId: 'src/a.ts', objectId: 'concept:x',
    extractorRevision: 'extractor:r1', evidenceRefs: ['source:ref'],
  });
  assert.equal(candidate.packetKey, null);
  assert.equal(candidate.identityStatus, 'SOURCE_ONLY_UNBOUND');
  assert.throws(() => normalizeFreshOntologyCandidate({
    candidateId: 'c3', packetKey: 'packet:invented', sourceRef: 'src/a.ts',
    sourceRevision: `sha256:${'a'.repeat(64)}`, workspaceRevision: `sha256:${'b'.repeat(64)}`,
    subjectId: 'src/a.ts', objectId: 'concept:x', extractorRevision: 'extractor:r1', evidenceRefs: ['source:ref'],
  }), /CANONICAL_IDENTITY_REQUIRES_ATLAS_JOIN/);
});

test('independent source readback checks revision and character-to-byte coordinates', () => {
  const sourceBytes = Buffer.from('const marker = "🧭 fact";', 'utf8');
  const sourceText = sourceBytes.toString('utf8');
  const startChar = sourceText.indexOf('fact');
  const startByte = Buffer.byteLength(sourceText.slice(0, startChar), 'utf8');
  const candidate = {
    sourceRevision: `sha256:${crypto.createHash('sha256').update(sourceBytes).digest('hex')}`,
    sourceSpanGrounded: true,
    sourceSpan: { startChar, endChar: startChar + 4, startByte, endByte: startByte + 4, text: 'fact' },
  };
  assert.equal(verifyFreshOntologyCandidateSourceReadback(candidate, sourceBytes).valid, true);
  assert.equal(verifyFreshOntologyCandidateSourceReadback(candidate, Buffer.from('different')).reason, 'SOURCE_BYTES_REVISION_MISMATCH');
  assert.equal(verifyFreshOntologyCandidateSourceReadback({ ...candidate, sourceSpan: { ...candidate.sourceSpan, startByte: startByte + 1 } }, sourceBytes).reason, 'SOURCE_SPAN_BYTE_OFFSETS_MISMATCH');
});

test('structural evidence is exact only for matching source, workspace and verified span', () => {
  const sourceBytes = Buffer.from('// 🧭 uses Valkey here\n', 'utf8');
  const hash = crypto.createHash('sha256').update(sourceBytes).digest('hex');
  const startChar = sourceBytes.toString('utf8').indexOf('Valkey');
  const span = verifyFreshOntologySourceSpan(sourceBytes.toString('utf8'), startChar, startChar + 6, 'Valkey');
  const workspace = `sha256:${'a'.repeat(64)}`;
  const base = {
    structural: { sourceDigest: hash, sourceRevision: `sha256:${'0'.repeat(64)}`, observationChecksum: 'sha256:x' },
    structuralWorkspaceRevision: workspace,
    candidate: { sourceRevision: `sha256:${hash}`, workspaceRevision: workspace, sourceSpanGrounded: true, sourceSpan: span },
    sourceBytes,
  };
  const status = (change = {}) => qualifyStructuralEvidenceV1({ ...base, ...change });
  assert.equal(status(), 'STRUCTURAL_EXACT');
  assert.equal(status({ structural: undefined }), 'NO_STRUCTURAL_EVIDENCE');
  assert.equal(status({ structural: { ...base.structural, sourceDigest: 'b'.repeat(64) } }), 'STALE_SOURCE');
  assert.equal(status({ structural: { ...base.structural, sourceDigest: null } }), 'INSUFFICIENT_EVIDENCE');
  assert.equal(status({ candidate: { ...base.candidate, sourceRevision: '' } }), 'INSUFFICIENT_EVIDENCE');
  assert.equal(status({ structuralWorkspaceRevision: `sha256:${'c'.repeat(64)}` }), 'WORKSPACE_MISMATCH');
  assert.equal(status({ structuralWorkspaceRevision: null }), 'INSUFFICIENT_EVIDENCE');
  assert.equal(status({ candidate: { ...base.candidate, sourceSpanGrounded: false } }), 'SPAN_UNGROUNDED');
  assert.equal(status({ candidate: { ...base.candidate, sourceSpan: { ...span, startByte: span.startByte + 1 } } }), 'SPAN_MISMATCH');
  assert.equal(status({ sourceBytes: Buffer.from('changed') }), 'STALE_SOURCE');
});
