<script lang="ts">
	import JesterMouthCurvePreview from '$lib/components/reconstruction/JesterMouthCurvePreview.svelte';
</script>

<svelte:head>
	<title>Jester Mouth-Curve &amp; BVH Preview</title>
</svelte:head>

<main class="page">
	<JesterMouthCurvePreview />
</main>

<style>
	.page {
		min-height: 100vh;
		background: #020617;
		padding: 1rem 0 2.5rem;
	}
</style>
