import { describe, expect, it, vi } from 'vitest';

const queryMock = vi.fn();
vi.mock('$lib/server/db/client.js', () => ({ pool: { query: (...args: unknown[]) => queryMock(...args) } }));

const FIXED_UPDATED_AT = new Date('2026-06-29T00:00:00.000Z');

function seedRows() {
  return [
    {
      group_id: 'devops',
      group_label: 'DevOps & Infrastructure',
      parent_group_id: null,
      examples: ['docker-compose', 'CI/CD', 'Kubernetes'],
      updated_at: FIXED_UPDATED_AT,
    },
    {
      group_id: 'devops.env-config',
      group_label: 'Environment Configuration',
      parent_group_id: 'devops',
      examples: ['.env files', 'docker compose', 'config loading', 'secrets'],
      updated_at: FIXED_UPDATED_AT,
    },
    {
      group_id: 'retrieval',
      group_label: 'Information Retrieval',
      parent_group_id: null,
      examples: ['Qdrant', 'BM25', 'vector search'],
      updated_at: FIXED_UPDATED_AT,
    },
  ];
}

describe('OAKLIB-equivalent resolution boundary (ontology-resolution-boundary-postgres)', () => {
  it('resolves a known label via alias match (spec.md: known label resolves)', async () => {
    queryMock.mockClear();
    queryMock.mockResolvedValue({ rows: seedRows() });
    const { resolveOntologyLabelV1 } = await import('./ontology-resolution-boundary-postgres.js');

    const result = await resolveOntologyLabelV1({
      schemaVersion: 'atlas.ontology-resolution-request.v1',
      label: 'vector search',
    });

    expect(result.resolutionState).toBe('RESOLVED');
    expect(result.conceptId).toBe('concept:retrieval');
    expect(result.matchMethod).toBe('alias');
  });

  it('resolves the SvelteKit and Drizzle package display labels through exact ontology aliases', async () => {
    queryMock.mockClear();
    queryMock.mockResolvedValue({ rows: [
      ...seedRows(),
      {
        group_id: 'database',
        group_label: 'Database & Persistence',
        parent_group_id: null,
        examples: ['Postgres', 'Drizzle ORM', 'pgvector', 'migrations'],
        updated_at: FIXED_UPDATED_AT,
      },
      {
        group_id: 'frontend.sveltekit',
        group_label: 'SvelteKit / Svelte',
        parent_group_id: 'frontend',
        examples: ['SvelteKit', 'Svelte', 'Svelte 5', 'runes'],
        updated_at: FIXED_UPDATED_AT,
      },
      {
        group_id: 'frontend',
        group_label: 'Frontend & UI',
        parent_group_id: null,
        examples: ['Svelte', 'SvelteKit', 'UI components'],
        updated_at: FIXED_UPDATED_AT,
      },
    ] });
    const { resolveOntologyLabelV1 } = await import('./ontology-resolution-boundary-postgres.js');

    const [drizzle, sveltekit] = await Promise.all(['Drizzle ORM', 'SvelteKit'].map((label) =>
      resolveOntologyLabelV1({ schemaVersion: 'atlas.ontology-resolution-request.v1', label })
    ));

    expect(drizzle).toMatchObject({ resolutionState: 'RESOLVED', conceptId: 'concept:database', matchMethod: 'alias' });
    expect(sveltekit).toMatchObject({ resolutionState: 'AMBIGUOUS', conceptId: null, candidateConceptIds: ['concept:frontend', 'concept:frontend.sveltekit'] });
  });

  it('does not invent a concept for an unknown label (spec.md: unknown label does not resolve)', async () => {
    queryMock.mockClear();
    queryMock.mockResolvedValue({ rows: seedRows() });
    const { resolveOntologyLabelV1 } = await import('./ontology-resolution-boundary-postgres.js');

    const result = await resolveOntologyLabelV1({
      schemaVersion: 'atlas.ontology-resolution-request.v1',
      label: 'quantum blockchain nft',
    });

    expect(result.resolutionState).toBe('UNRESOLVED');
    expect(result.conceptId).toBeNull();
    expect(result.matchMethod).toBe('none');
    // no new vocabulary row was written as a side effect
    expect(queryMock).not.toHaveBeenCalledWith(expect.stringContaining('INSERT'));
  });

  it('walks the real parent_group_id ancestor chain (spec.md: ancestor walk)', async () => {
    queryMock.mockClear();
    queryMock.mockResolvedValue({ rows: seedRows() });
    const { resolveOntologyAncestorsV1 } = await import('./ontology-resolution-boundary-postgres.js');

    const result = await resolveOntologyAncestorsV1({
      schemaVersion: 'atlas.ontology-ancestor-request.v1',
      conceptId: 'concept:devops.env-config',
    });

    expect(result.resolutionState).toBe('RESOLVED');
    expect(result.ancestorConceptIds).toEqual(['concept:devops']);
  });

  it('treats a caller-supplied packetKey as passthrough only, never validated or minted', async () => {
    queryMock.mockClear();
    queryMock.mockResolvedValue({ rows: seedRows() });
    const { resolveOntologyLabelV1 } = await import('./ontology-resolution-boundary-postgres.js');

    const result = await resolveOntologyLabelV1({
      schemaVersion: 'atlas.ontology-resolution-request.v1',
      label: 'vector search',
      callerContext: { packetKey: 'packet:not-a-real-packet-key' },
    });

    expect(result.callerContext?.packetKey).toBe('packet:not-a-real-packet-key');
    // the resolver never queries anything keyed by packetKey
    for (const call of queryMock.mock.calls) {
      expect(String(call[0])).not.toContain('packet_key');
    }
  });

  it('returns RESOLUTION_UNAVAILABLE (not a fabricated match) when the boundary is unreachable', async () => {
    queryMock.mockClear();
    queryMock.mockRejectedValue(new Error('connection refused'));
    const { resolveOntologyLabelV1 } = await import('./ontology-resolution-boundary-postgres.js');

    const result = await resolveOntologyLabelV1({
      schemaVersion: 'atlas.ontology-resolution-request.v1',
      label: 'vector search',
    });

    expect(result.resolutionState).toBe('RESOLUTION_UNAVAILABLE');
    expect(result.conceptId).toBeNull();
  });

  it('returns AMBIGUOUS rather than silently picking one match', async () => {
    queryMock.mockClear();
    queryMock.mockResolvedValue({
      rows: [
        ...seedRows(),
        {
          group_id: 'retrieval.dup',
          group_label: 'Duplicate Retrieval Concept',
          parent_group_id: 'retrieval',
          examples: ['vector search'],
          updated_at: FIXED_UPDATED_AT,
        },
      ],
    });
    const { resolveOntologyLabelV1 } = await import('./ontology-resolution-boundary-postgres.js');

    const result = await resolveOntologyLabelV1({
      schemaVersion: 'atlas.ontology-resolution-request.v1',
      label: 'vector search',
    });

    expect(result.resolutionState).toBe('AMBIGUOUS');
    expect(result.conceptId).toBeNull();
    expect(result.candidateConceptIds.sort()).toEqual(['concept:retrieval', 'concept:retrieval.dup']);
  });

  it('annotates a tuple candidate from its existing label and keeps identity fields passthrough-only', async () => {
    queryMock.mockClear();
    queryMock.mockResolvedValue({ rows: seedRows() });
    const { annotateFeatureOntologyTupleWithResolutionV1 } = await import('./ontology-resolution-boundary-postgres.js');

    const result = await annotateFeatureOntologyTupleWithResolutionV1({
      objectId: 'surface:untrusted',
      objectLabel: 'vector search',
      packetKey: 'packet:caller-owned',
      sourceRef: 'docs/retrieval.md',
    });

    expect(result).toMatchObject({
      schemaVersion: 'atlas.feature-ontology-tuple-resolution.v1',
      label: 'vector search',
      resolvedConceptId: 'concept:retrieval',
      resolutionState: 'RESOLVED',
    });
    expect(String(queryMock.mock.calls[0]?.[0])).not.toContain('packet_key');
  });

  it('leaves blank and unresolved tuple candidates unpromoted without inventing a concept ID', async () => {
    queryMock.mockClear();
    queryMock.mockResolvedValue({ rows: seedRows() });
    const { annotateFeatureOntologyTupleWithResolutionV1 } = await import('./ontology-resolution-boundary-postgres.js');

    const blank = await annotateFeatureOntologyTupleWithResolutionV1({ objectId: '  ', objectLabel: ' ' });
    const unknown = await annotateFeatureOntologyTupleWithResolutionV1({ objectId: 'concept:not-in-registry' });

    expect(blank).toMatchObject({ resolutionState: 'UNRESOLVED', resolvedConceptId: null, ontologyRevision: null });
    expect(unknown).toMatchObject({ resolutionState: 'UNRESOLVED', resolvedConceptId: null });
    expect(queryMock).toHaveBeenCalledTimes(1);
  });

  it('does not attach a concept when tuple-label resolution is ambiguous or unavailable', async () => {
    queryMock.mockClear();
    queryMock.mockResolvedValue({
      rows: [
        ...seedRows(),
        { group_id: 'retrieval.dup', group_label: 'Duplicate Retrieval', parent_group_id: 'retrieval', examples: ['vector search'], updated_at: FIXED_UPDATED_AT },
      ],
    });
    const { annotateFeatureOntologyTupleWithResolutionV1 } = await import('./ontology-resolution-boundary-postgres.js');
    const ambiguous = await annotateFeatureOntologyTupleWithResolutionV1({ objectId: 'vector search' });

    queryMock.mockRejectedValue(new Error('connection refused'));
    const unavailable = await annotateFeatureOntologyTupleWithResolutionV1({ objectId: 'vector search' });

    expect(ambiguous).toMatchObject({ resolutionState: 'AMBIGUOUS', resolvedConceptId: null });
    expect(unavailable).toMatchObject({ resolutionState: 'RESOLUTION_UNAVAILABLE', resolvedConceptId: null });
  });

  it('derives a deterministic SHA-256 ontologyRevision from ordered concepts, aliases, and parent links', async () => {
    const base = seedRows();
    const reversed = [...base].reverse();
    const aliasMutated = base.map((row) =>
      row.group_id === 'retrieval' ? { ...row, examples: ['Qdrant', 'BM25', 'vector search', 'RRF'] } : row
    );
    const { resolveOntologyLabelV1 } = await import('./ontology-resolution-boundary-postgres.js');

    queryMock.mockResolvedValueOnce({ rows: base });
    const r1 = await resolveOntologyLabelV1({ schemaVersion: 'atlas.ontology-resolution-request.v1', label: 'vector search' });

    queryMock.mockResolvedValueOnce({ rows: reversed });
    const r2 = await resolveOntologyLabelV1({ schemaVersion: 'atlas.ontology-resolution-request.v1', label: 'vector search' });

    queryMock.mockResolvedValueOnce({ rows: aliasMutated });
    const r3 = await resolveOntologyLabelV1({ schemaVersion: 'atlas.ontology-resolution-request.v1', label: 'vector search' });

    expect(r1.ontologyRevision).toMatch(/^atlas-domain-ontology:v2:sha256:[0-9a-f]{64}$/);
    expect(r2.ontologyRevision).toBe(r1.ontologyRevision);
    expect(r3.ontologyRevision).not.toBe(r1.ontologyRevision);
  });
});
