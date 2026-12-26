<script lang="ts">
  // CR-07: competing explanations, offense elements and next inquiries.
  // Display only: nothing here records a decision or changes evidence.
  import type { CharacterTheoryV1 } from '$lib/server/reconstruction/case-reasoning/character-theory-v1.js';
  import type { ElementMatrixV1 } from '$lib/server/reconstruction/case-reasoning/offense-element-matrix-v1.js';
  import type { InquiryRecommendationV1 } from '$lib/server/reconstruction/case-reasoning/next-best-inquiry-v1.js';

  let { theory, matrix, recommendation }: {
    theory: CharacterTheoryV1;
    matrix: ElementMatrixV1;
    recommendation: InquiryRecommendationV1;
  } = $props();

  const DEFERRAL_REASONS: Record<InquiryRecommendationV1['deferred'][number]['reason'], string> = {
    OBSERVATION_LAYER_UNRESOLVED: 'Wait: what the recordings show is still unresolved',
    NOTHING_UNRESOLVED: 'Would not change any open explanation',
    UNKNOWN_HYPOTHESIS: 'Refers to an explanation that is not in this theory',
  };
  const list = (values: readonly string[]) => (values.length ? values.join(', ') : 'none');
  const words = (value: string) => value.toLowerCase().replaceAll('_', ' ');
</script>

<section class="grid gap-4" aria-labelledby="case-reasoning-title" data-testid="case-reasoning-panel">
  <h2 id="case-reasoning-title">Competing explanations</h2>
  <p role="note" data-testid="case-reasoning-notice">{recommendation.notice}</p>
  {#if theory.scenarioMode === 'SYNTHETIC_STORY'}
    <p><strong>Fictional story.</strong> Not evidence from a real case.</p>
  {/if}

  <ul class="grid gap-3">
    {#each theory.hypotheses as hypothesis (hypothesis.id)}
      <li>
        <p>{hypothesis.proposition}</p>
        <small>
          {words(hypothesis.kind)} · {words(hypothesis.reviewStatus)}
          · Supports: {list(hypothesis.supportingObservationIds)}
          · Contradicts: {list(hypothesis.contradictingObservationIds)}
          · Missing: {list(hypothesis.missingEvidence)}
        </small>
      </li>
    {/each}
  </ul>

  <h3>Offense elements</h3>
  {#if matrix.ok === true}
    <div class="overflow-x-auto">
      <table>
        <caption>{matrix.offenseCitation} ({words(matrix.authorityStatus)}). Each element stands alone; there is no overall score.</caption>
        <thead><tr><th scope="col">Element</th><th scope="col">Status</th><th scope="col">Why</th><th scope="col">Missing evidence</th></tr></thead>
        <tbody>
          {#each matrix.rows as row (row.elementId)}
            <tr>
              <th scope="row">{row.description}</th>
              <td>{words(row.proofStatus)}</td>
              <td>{row.statusReason}</td>
              <td>{list(row.missingEvidence)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {:else}
    <p role="status">Elements not assessed: {matrix.reason}</p>
  {/if}

  <h3>Suggested next inquiries</h3>
  {#if recommendation.ranked.length}
    <ol class="grid gap-2">
      {#each recommendation.ranked as inquiry (inquiry.inquiryId)}
        <li>
          {inquiry.description}
          <small>{inquiry.rationale}{inquiry.requiresHumanApproval ? ' · Needs approval first' : ''}</small>
        </li>
      {/each}
    </ol>
  {:else}
    <p>No inquiry is suggested now.</p>
  {/if}
  {#if recommendation.deferred.length}
    <h4>Deferred</h4>
    <ul>
      {#each recommendation.deferred as inquiry (inquiry.inquiryId)}
        <li>{inquiry.inquiryId}: {DEFERRAL_REASONS[inquiry.reason]}</li>
      {/each}
    </ul>
  {/if}
</section>
