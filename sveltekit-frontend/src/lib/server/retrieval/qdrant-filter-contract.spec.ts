import { describe, expect, it } from 'vitest';
import { ATLAS_SYSTEM_RECORD_KEY, buildAtlasQdrantFilter } from './qdrant-filter-contract.js';

describe('Qdrant administrative-record filter contract', () => {
  it('serializes a simulation jurisdiction filter as a scalar MatchInterface value', () => {
    expect(buildAtlasQdrantFilter({ jurisdiction: 'fictional-state' })).toEqual({
      must: [{ key: 'jurisdiction', match: { value: 'fictional-state' } }],
      must_not: [{ key: ATLAS_SYSTEM_RECORD_KEY, match: { value: true } }],
    });
  });

  it('always excludes atlas system records while preserving caller filters', () => {
    expect(buildAtlasQdrantFilter({ workspace_revision: 41, tags: ['ts', 'graph'] })).toEqual({
      must: [
        { key: 'workspace_revision', match: { value: 41 } },
        { key: 'tags', match: { any: ['ts', 'graph'] } },
      ],
      must_not: [{ key: ATLAS_SYSTEM_RECORD_KEY, match: { value: true } }],
    });
  });

  const exclusion = { key: ATLAS_SYSTEM_RECORD_KEY, match: { value: true } };
  const a = { key: 'a', match: { value: 1 } };
  const b = { key: 'b', match: { value: 2 } };

  it('preserves min_should next to must', () => {
    const min_should = { conditions: [a, b], min_count: 2 };
    expect(buildAtlasQdrantFilter({ must: [a], min_should })).toEqual({
      must: [a],
      min_should,
      must_not: [exclusion],
    });
  });

  it('treats a filter holding only min_should as a filter, not a payload key', () => {
    const min_should = { conditions: [a, b], min_count: 1 };
    expect(buildAtlasQdrantFilter({ min_should })).toEqual({
      must: [],
      min_should,
      must_not: [exclusion],
    });
  });

  it('accepts single-condition (non-array) clauses', () => {
    expect(buildAtlasQdrantFilter({ must: a, must_not: b })).toEqual({
      must: [a],
      must_not: [b, exclusion],
    });
  });

  it('preserves nested filters unchanged', () => {
    const nested = { should: [a, { must_not: [b] }] };
    expect(buildAtlasQdrantFilter({ must: [nested] })).toEqual({
      must: [nested],
      must_not: [exclusion],
    });
  });

  it('refuses a mix of filter clauses and bare payload keys instead of dropping the keys', () => {
    expect(() => buildAtlasQdrantFilter({ must: [a], case_id: 'c1' }))
      .toThrow('QDRANT_FILTER_MIXED_SHAPE:case_id');
  });

  it.each([undefined, null, ''])('refuses an empty scalar constraint (%s)', (value) => {
    expect(() => buildAtlasQdrantFilter({ case_id: value }))
      .toThrow('QDRANT_FILTER_VALUE_MISSING:case_id');
  });

  it('preserves pre-formed must array filters and appends system record exclusion', () => {
    const rawFilter = {
      must: [{ key: 'jurisdiction', match: { value: 'california' } }],
    };
    expect(buildAtlasQdrantFilter(rawFilter)).toEqual({
      must: [{ key: 'jurisdiction', match: { value: 'california' } }],
      must_not: [{ key: ATLAS_SYSTEM_RECORD_KEY, match: { value: true } }],
    });
  });
});

