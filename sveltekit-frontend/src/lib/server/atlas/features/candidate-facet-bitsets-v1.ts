import { canonicalSha256V1 } from '../prefill/canonical-hash-v1.js';
import { assertCandidateOrdinalMapIntegrityV1, candidateOrdinalMapV1Schema, compareUtf8 } from './canonical-candidate-v1.js';
import { buildCandidateOrdinalBitsetSelectionV1, compileCandidateOrdinalBitsetGateV1,
  composeCandidateOrdinalEligibilityV1,
  type CandidateOrdinalBitsetSelectionArtifactV1 } from './candidate-ordinal-bitset-selection-v1.js';
import { calculateCapacityWords } from '../tensors/aligned-bitset-blob-v1.js';

export const CANDIDATE_FACETS_V1 = ['qualified', 'current', 'domain', 'concept', 'feature_label', 'cluster',
  'ast_kind', 'language', 'source_family', 'graph_member', 'model_revision'] as const;
export type CandidateFacetV1 = typeof CANDIDATE_FACETS_V1[number];
export interface CandidateFacetObservationV1 {
  canonicalId: string;
  sourceRevision: string;
  facet: CandidateFacetV1;
  /** null means unavailable, [] means observed with no memberships. */
  values: readonly string[] | null;
  evidenceRef: string;
  producerRevision: string;
}

/** Diagnostic derived masks. Observations must come from existing qualified producers.
 * No facet, including qualified/current, grants authorization. */
export function materializeCandidateFacetBitsetsV1(input: {
  ordinalMap: unknown; observations: readonly CandidateFacetObservationV1[]; recipeRevision: string; maxMaskBytes?: number;
}) {
  const map = candidateOrdinalMapV1Schema.parse(input.ordinalMap);
  assertCandidateOrdinalMapIntegrityV1(map);
  if (!input.recipeRevision.trim()) throw new Error('FACET_RECIPE_REQUIRED');
  if (input.observations.length > map.rowCount * CANDIDATE_FACETS_V1.length) throw new Error('FACET_OBSERVATION_LIMIT');
  const candidates = new Map(map.candidates.map(c => [c.canonicalId, c]));
  const seen = new Set<string>();
  const facets = new Map<CandidateFacetV1, { known: number[]; values: Map<string, number[]> }>(
    CANDIDATE_FACETS_V1.map(facet => [facet, { known: [], values: new Map() }]));
  const evidence: CandidateFacetObservationV1[] = [];
  for (const observation of input.observations) {
    const candidate = candidates.get(observation.canonicalId);
    const facet = facets.get(observation.facet);
    if (!candidate || !facet || candidate.sourceRevision !== observation.sourceRevision ||
        !observation.evidenceRef?.trim() || !observation.producerRevision?.trim()) throw new Error('FACET_SOURCE_BINDING_INVALID');
    const key = JSON.stringify([observation.canonicalId, observation.facet]);
    if (seen.has(key)) throw new Error('FACET_OBSERVATION_DUPLICATE');
    seen.add(key);
    if (observation.values !== null) {
      if (!Array.isArray(observation.values) || observation.values.length > 256 || observation.values.some(v => typeof v !== 'string' || !v.trim()) ||
          new Set(observation.values).size !== observation.values.length) throw new Error('FACET_VALUES_INVALID');
      facet.known.push(candidate.candidateOrdinal);
      for (const value of observation.values) {
        const ordinals = facet.values.get(value) ?? [];
        ordinals.push(candidate.candidateOrdinal);
        facet.values.set(value, ordinals);
      }
    }
    evidence.push({ ...observation, values: observation.values === null ? null : [...observation.values].sort(compareUtf8) });
  }
  const bytesPerMask = calculateCapacityWords(map.rowCount).totalBytes;
  const maskCount = [...facets.values()].reduce((n, facet) => n + 1 + facet.values.size, 0);
  const maxMaskBytes = input.maxMaskBytes ?? 64 * 1024 * 1024;
  if (!Number.isSafeInteger(maxMaskBytes) || maxMaskBytes < 0 || maskCount * bytesPerMask > maxMaskBytes)
    throw new Error('FACET_MASK_BUDGET_EXCEEDED');
  const mask = (selectedOrdinals: number[]) => buildCandidateOrdinalBitsetSelectionV1({ ordinalMap: map, selectedOrdinals });
  const selections = new Map<CandidateFacetV1, { known: CandidateOrdinalBitsetSelectionArtifactV1; values: Map<string, CandidateOrdinalBitsetSelectionArtifactV1> }>();
  for (const [name, facet] of facets) selections.set(name, { known: mask(facet.known),
    values: new Map([...facet.values].sort(([a], [b]) => compareUtf8(a, b)).map(([v, ordinals]) => [v, mask(ordinals)])) });
  evidence.sort((a, b) => compareUtf8(a.canonicalId, b.canonicalId) || compareUtf8(a.facet, b.facet));
  const manifest = { schema: 'atlas.candidate-facet-bitsets.v1', workspaceRevision: map.workspaceRevision,
    candidateSnapshotRevision: map.candidateSnapshotRevision, ordinalMapChecksum: map.ordinalMapChecksum,
    recipeRevision: input.recipeRevision, evidenceChecksum: canonicalSha256V1(evidence),
    facets: [...selections].map(([name, s]) => ({ name, known: s.known.manifest,
      values: [...s.values].map(([value, selection]) => ({ value, selection: selection.manifest })) })) };
  return { manifest, checksum: canonicalSha256V1(manifest), selections,
    maskBytes: maskCount * bytesPerMask, canonicalAuthority: false as const };
}

/** Resolve a membership mask through the existing checksum and ordinal gate. */
export function compileCandidateFacetGateV1(input: {
  ordinalMap: unknown; selection: CandidateOrdinalBitsetSelectionArtifactV1;
}) {
  return compileCandidateOrdinalBitsetGateV1(input);
}

/** Resolve requested facet values into the existing mandatory eligibility gate.
 * Unknown memberships never match. The caller supplies freshly authorized masks.
 */
export function selectCandidateFacetEligibilityV1(input: {
  ordinalMap: unknown;
  facets: ReturnType<typeof materializeCandidateFacetBitsetsV1>;
  qualified: CandidateOrdinalBitsetSelectionArtifactV1;
  current: CandidateOrdinalBitsetSelectionArtifactV1;
  authorized: CandidateOrdinalBitsetSelectionArtifactV1;
  filters: readonly { facet: CandidateFacetV1; anyOf: readonly string[] }[];
  alternativeLanes: readonly CandidateOrdinalBitsetSelectionArtifactV1[];
}) {
  const map = candidateOrdinalMapV1Schema.parse(input.ordinalMap);
  assertCandidateOrdinalMapIntegrityV1(map);
  if (input.facets.checksum !== canonicalSha256V1(input.facets.manifest) ||
      input.facets.manifest.ordinalMapChecksum !== map.ordinalMapChecksum ||
      input.facets.manifest.workspaceRevision !== map.workspaceRevision ||
      input.facets.manifest.candidateSnapshotRevision !== map.candidateSnapshotRevision)
    throw new Error('FACET_FILTER_MAP_MISMATCH');
  if (input.filters.length > CANDIDATE_FACETS_V1.length ||
      new Set(input.filters.map(f => f.facet)).size !== input.filters.length)
    throw new Error('FACET_FILTER_INVALID');
  const empty = () => buildCandidateOrdinalBitsetSelectionV1({ ordinalMap: map, selectedOrdinals: [] });
  const filters = input.filters.map(({ facet, anyOf }) => {
    const values = input.facets.selections.get(facet)?.values;
    const declared = input.facets.manifest.facets.find(f => f.name === facet);
    if (!values || !declared || !anyOf.length || anyOf.length > 256 || new Set(anyOf).size !== anyOf.length || anyOf.some(v => !v.trim()))
      throw new Error('FACET_FILTER_INVALID');
    for (const value of anyOf) {
      const actual = values.get(value);
      const expected = declared.values.find(v => v.value === value)?.selection;
      if (Boolean(actual) !== Boolean(expected) || (actual && canonicalSha256V1(actual.manifest) !== canonicalSha256V1(expected)))
        throw new Error('FACET_FILTER_MANIFEST_MISMATCH');
    }
    // Compose value masks as alternatives, retaining the existing map checks.
    const alternatives = anyOf.flatMap(value => values.get(value) ? [values.get(value)!] : []);
    const all = buildCandidateOrdinalBitsetSelectionV1({ ordinalMap: map,
      selectedOrdinals: map.candidates.map(c => c.candidateOrdinal) });
    if (!alternatives.length) return empty();
    return composeCandidateOrdinalEligibilityV1({ ordinalMap: map, qualified: all, current: all, authorized: all,
      requestedFilters: [], alternativeLanes: alternatives });
  });
  return composeCandidateOrdinalEligibilityV1({ ordinalMap: map, qualified: input.qualified,
    current: input.current, authorized: input.authorized, requestedFilters: filters, alternativeLanes: input.alternativeLanes });
}
