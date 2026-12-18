import { describe, expect, it, vi } from 'vitest';
import { extractAstGrepStructuralCandidates } from './ast-grep-structural-topk.js';
import { enrichAstCandidateWithTsMorph } from './ts-morph-semantic-enrichment.js';

// TypeScript project loading costs ~5-9 s per test alone; full-suite load pushed it past the 30 s lane limit.
vi.setConfig({ testTimeout: 90_000 });

async function candidateFor(code: string, name: string) {
  const candidates = await extractAstGrepStructuralCandidates({
    schema: 'atlas.ast-grep-structural-extraction-input.v1',
    code,
    filePath: '/workspace/example.ts',
    sourceRef: 'src:example.ts',
    language: 'TYPESCRIPT',
    workspaceRevision: 'ws-1',
    sourceRevision: 'src-1',
    producerRevision: 'ast-test',
  });
  const candidate = candidates.find((row) => row.name === name);
  if (!candidate) throw new Error(`candidate not found: ${name}`);
  return candidate;
}

describe('ts-morph semantic enrichment bridge', { timeout: 90_000 }, () => {
  it('enriches a structural function candidate with compiler type and return type', async () => {
    const code = `
      export function scoreCandidate(value: number): number {
        return value + 1;
      }

      const next = scoreCandidate(4);
    `;
    const candidate = await candidateFor(code, 'scoreCandidate');
    const result = enrichAstCandidateWithTsMorph({
      schema: 'atlas.ts-morph-semantic-enrichment-input.v1',
      candidate,
      code,
      filePath: '/workspace/example.ts',
      tsConfigFilePath: null,
      semanticEngineRevision: 'ts-morph-27-test',
      producerRevision: 'semantic-test',
    });

    expect(result.matchedIdentifier.text).toBe('scoreCandidate');
    expect(result.returnTypeText).toContain('number');
    expect(result.referenceCount).toBeGreaterThanOrEqual(1);
    expect(result.semanticEvidence.engine).toBe('TS_MORPH');
    expect(result.semanticEvidence.authority).toBe('COMPILER_SEMANTIC_OBSERVATION');
    expect(result.semanticEvidence.relationKind).toBe('TYPE_OF');
    expect(result.semanticEvidence.requiresCanonicalPromotion).toBe(true);
  });

  it('preserves unresolved canonical structural identity instead of fabricating it', async () => {
    const code = `export const rerank = (value: string) => value.length;`;
    const candidate = await candidateFor(code, 'rerank');
    expect(candidate.treeNodeId).toBeNull();
    expect(candidate.symbolVersionId).toBeNull();

    const result = enrichAstCandidateWithTsMorph({
      schema: 'atlas.ts-morph-semantic-enrichment-input.v1',
      candidate,
      code,
      filePath: '/workspace/example.ts',
      tsConfigFilePath: null,
      semanticEngineRevision: 'ts-morph-27-test',
      producerRevision: 'semantic-test',
    });

    expect(result.semanticEvidence.coordinate.treeNodeId).toBeNull();
    expect(result.semanticEvidence.coordinate.symbolVersionId).toBeNull();
    expect(result.semanticEvidence.subjectCanonicalId).toBeNull();
    expect(result.treeNodeIdentityInheritedOnly).toBe(true);
    expect(result.canonicalWritesAllowed).toBe(false);
    expect(result.logicalLaneVoteAdded).toBe(false);
  });

  it('projects UTF-8 byte coordinates into TypeScript UTF-16 character coordinates', async () => {
    const code = `const label = 'π';\nexport function café(value: number) { return value; }`;
    const candidate = await candidateFor(code, 'café');
    const result = enrichAstCandidateWithTsMorph({
      schema: 'atlas.ts-morph-semantic-enrichment-input.v1',
      candidate,
      code,
      filePath: '/workspace/example.ts',
      tsConfigFilePath: null,
      semanticEngineRevision: 'ts-morph-27-test',
      producerRevision: 'semantic-test',
    });

    expect(result.sourceCoordinateMatchedByByteToUtf16Projection).toBe(true);
    expect(result.semanticEvidence.coordinate.startByte).toBe(candidate.startByte);
    expect(result.semanticEvidence.coordinate.startChar).toBeLessThan(candidate.startByte);
  });

  it('refuses to enrich a candidate against a different file path', async () => {
    const code = `export function alpha() { return 1; }`;
    const candidate = await candidateFor(code, 'alpha');

    expect(() => enrichAstCandidateWithTsMorph({
      schema: 'atlas.ts-morph-semantic-enrichment-input.v1',
      candidate,
      code,
      filePath: '/workspace/other.ts',
      tsConfigFilePath: null,
      semanticEngineRevision: 'ts-morph-27-test',
      producerRevision: 'semantic-test',
    })).toThrow(/TS_MORPH_FILE_PATH_MISMATCH/);
  });

  it('refuses candidate metadata paired with changed source bytes', async () => {
    const original = `export function alpha() { return 1; }`;
    const candidate = await candidateFor(original, 'alpha');

    expect(() => enrichAstCandidateWithTsMorph({
      schema: 'atlas.ts-morph-semantic-enrichment-input.v1',
      candidate,
      code: `export function alpha() { return 2; }`,
      filePath: '/workspace/example.ts',
      tsConfigFilePath: null,
      semanticEngineRevision: 'ts-morph-27-test',
      producerRevision: 'semantic-test',
    })).toThrow(/TS_MORPH_SOURCE_CONTENT_HASH_MISMATCH/);
  });

  it('rejects a same-name identifier outside the candidate byte range', async () => {
    const code = `export function alpha() { return 1; }\nalpha();`;
    const candidate = await candidateFor(code, 'alpha');
    const bodyTokenStart = Buffer.byteLength(code.slice(0, code.indexOf('return')), 'utf8');
    const bodyTokenEnd = bodyTokenStart + Buffer.byteLength('return', 'utf8');
    const misplacedCandidate = { ...candidate, startByte: bodyTokenStart, endByte: bodyTokenEnd };

    expect(() => enrichAstCandidateWithTsMorph({
      schema: 'atlas.ts-morph-semantic-enrichment-input.v1',
      candidate: misplacedCandidate,
      code,
      filePath: '/workspace/example.ts',
      tsConfigFilePath: null,
      semanticEngineRevision: 'ts-morph-27-test',
      producerRevision: 'semantic-test',
    })).toThrow(/TS_MORPH_IDENTIFIER_NOT_FOUND_IN_CANDIDATE_RANGE/);
  });

  it('rejects a same-name reference within a wider range instead of treating it as the declaration', async () => {
    const code = `export function alpha() { return alpha(); }`;
    const candidate = await candidateFor(code, 'alpha');
    const startByte = Buffer.byteLength(code.slice(0, code.lastIndexOf('alpha')), 'utf8');
    const misplacedCandidate = { ...candidate, startByte };
    expect(() => enrichAstCandidateWithTsMorph({
      schema: 'atlas.ts-morph-semantic-enrichment-input.v1',
      candidate: misplacedCandidate,
      code,
      filePath: '/workspace/example.ts',
      tsConfigFilePath: null,
      semanticEngineRevision: 'ts-morph-27-test',
      producerRevision: 'semantic-test',
    })).toThrow(/TS_MORPH_IDENTIFIER_NOT_FOUND_IN_CANDIDATE_RANGE/);
  });

  it('refuses legacy candidates without a source content digest', async () => {
    const code = `export function alpha() { return 1; }`;
    const candidate = await candidateFor(code, 'alpha');
    const legacyCandidate = { ...candidate };
    delete legacyCandidate.sourceContentSha256;

    expect(() => enrichAstCandidateWithTsMorph({
      schema: 'atlas.ts-morph-semantic-enrichment-input.v1',
      candidate: legacyCandidate,
      code,
      filePath: '/workspace/example.ts',
      tsConfigFilePath: null,
      semanticEngineRevision: 'ts-morph-27-test',
      producerRevision: 'semantic-test',
    })).toThrow(/TS_MORPH_SOURCE_CONTENT_HASH_MISSING/);
  });
});
