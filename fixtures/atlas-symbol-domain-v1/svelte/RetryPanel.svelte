<script lang="ts">
  import { retryFailedJob } from '../typescript/jobs';

  let attempts = $state(0);
  const canRetry = $derived(attempts < 3);

  function retryNow() {
    if (canRetry) retryFailedJob(attempts);
  }
</script>

{#snippet retryButton(label: string)}
  <button onclick={retryNow}>{label}</button>
{/snippet}

{@render retryButton('Retry')}
