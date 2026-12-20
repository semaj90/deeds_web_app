import { describe, expect, it } from 'vitest';
import { materializeCandidateOrdinalMap } from './canonical-candidate-v1.js';
import { materializeCandidateFacetBitsetsV1, compileCandidateFacetGateV1, selectCandidateFacetEligibilityV1, type CandidateFacetObservationV1 } from './candidate-facet-bitsets-v1.js';
import { buildCandidateOrdinalBitsetSelectionV1 } from './candidate-ordinal-bitset-selection-v1.js';

const rev = (c: string) => `sha256:${c.repeat(64)}`;
const map = () => materializeCandidateOrdinalMap({ workspaceRevision: rev('a'), candidateSnapshotRevision: rev('b'),
  producerRevision: 'fixture:v1', candidates: ['c', 'd', 'e'].map(c => ({ canonicalId: c, packetKey: `p:${c}`,
    treeNodeId: null, symbolVersionId: null, workspaceRevision: rev('a'), sourceRevision: rev(c), graphRevision: null,
    semanticRevision: null, degradedIdentity: false, evidenceRefs: [] })) });
const observation = (c: string, values: string[] | null): CandidateFacetObservationV1 => ({ canonicalId: c,
  sourceRevision: rev(c), facet: 'domain', values, evidenceRef: `e:${c}`, producerRevision: 'fixture:v1' });

describe('candidate facet bitsets', () => {
  it('binds known and membership masks to the same ordinal map deterministically', () => {
    const ordinalMap = map();
    const observations = [observation('c', ['graph', 'api']), observation('d', []), observation('e', null)];
    const build = (rows: CandidateFacetObservationV1[]) => materializeCandidateFacetBitsetsV1({ ordinalMap, observations: rows, recipeRevision: 'fixture:v1' });
    const result = build(observations);
    expect(build([...observations].reverse()).checksum).toBe(result.checksum);
    const facet = result.selections.get('domain')!;
    const selected = (selection: typeof facet.known) => compileCandidateFacetGateV1({ ordinalMap, selection }).filterTileOrdinals([0, 1, 2], 3);
    expect(selected(facet.known)).toEqual([0, 1]);
    expect(selected(facet.values.get('graph')!)).toEqual([0]);
    expect(result.canonicalAuthority).toBe(false);
  });
  it('rejects duplicate and stale source observations', () => {
    const build = (observations: CandidateFacetObservationV1[]) => materializeCandidateFacetBitsetsV1({ ordinalMap: map(), observations, recipeRevision: 'fixture:v1' });
    expect(() => build([observation('c', []), observation('c', [])])).toThrow('FACET_OBSERVATION_DUPLICATE');
    expect(() => build([{ ...observation('c', []), sourceRevision: rev('f') }])).toThrow('FACET_SOURCE_BINDING_INVALID');
    expect(() => materializeCandidateFacetBitsetsV1({ ordinalMap: map(), observations: [], recipeRevision: 'fixture:v1', maxMaskBytes: 1 }))
      .toThrow('FACET_MASK_BUDGET_EXCEEDED');
  });
  it('intersects requested facet unions with fresh authorization and rejects altered manifests', () => {
    const ordinalMap = map();
    const facets = materializeCandidateFacetBitsetsV1({ ordinalMap, recipeRevision: 'fixture:v1',
      observations: [observation('c', ['graph']), observation('d', ['api']), observation('e', null)] });
    const mask = (selectedOrdinals: number[]) => buildCandidateOrdinalBitsetSelectionV1({ ordinalMap, selectedOrdinals });
    const input = { ordinalMap, facets, qualified: mask([0, 1, 2]), current: mask([0, 1, 2]), authorized: mask([1]),
      filters: [{ facet: 'domain' as const, anyOf: ['graph', 'api'] }], alternativeLanes: [] };
    const select = (value: typeof input) => compileCandidateFacetGateV1({ ordinalMap,
      selection: selectCandidateFacetEligibilityV1(value) }).filterTileOrdinals([0, 1, 2], 3);
    expect(select(input)).toEqual([1]);
    expect(select({ ...input, filters: [{ facet: 'domain', anyOf: ['unknown'] }] })).toEqual([]);
    facets.selections.get('domain')!.values.set('graph', mask([1]));
    expect(() => select(input)).toThrow('FACET_FILTER_MANIFEST_MISMATCH');
  });
});
