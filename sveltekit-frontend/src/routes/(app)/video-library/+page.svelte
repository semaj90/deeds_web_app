<script lang="ts">
	import { Switch } from 'bits-ui';
	import { onMount } from 'svelte';

	interface Job {
		id: string;
		status: string;
		fileName: string;
		createdAt: string;
		steps: { name: string; status: string; detail: string }[];
	}

	const STEP_LABELS: Record<string, string> = {
		file: 'Filed in library',
		transcript: 'Transcript',
		keyframes: 'Keyframes',
		search: 'Search',
	};
	const switches = [
		{ key: 'keyframes', label: 'Save keyframes', hint: 'Keeps the distinct frames as images.' },
		{ key: 'ocr', label: 'Read on-screen text', hint: 'Slower: several seconds for each frame.' },
	] as const;

	let files = $state<FileList>();
	const file = $derived(files?.[0] ?? null);
	let options = $state({ keyframes: false, ocr: false });
	let sent = $state<number | null>(null);
	let message = $state('');
	let jobs = $state<Job[]>([]);

	async function refresh() {
		try {
			const response = await fetch('/api/video-library/jobs');
			if (response.ok) jobs = (await response.json()).jobs;
		} catch {
			// the next poll tries again
		}
	}

	onMount(() => {
		void refresh();
		const timer = setInterval(refresh, 3000);
		return () => clearInterval(timer);
	});

	// XMLHttpRequest rather than fetch: it reports how much of the body has been sent.
	function upload(event: SubmitEvent) {
		event.preventDefault();
		if (!file) return;
		const request = new XMLHttpRequest();
		request.open('POST', '/api/video-library/upload');
		request.setRequestHeader('content-type', 'application/octet-stream');
		request.setRequestHeader('x-video-file-name', encodeURIComponent(file.name));
		request.setRequestHeader('x-video-keyframes', String(options.keyframes));
		request.setRequestHeader('x-video-ocr', String(options.ocr));
		request.upload.onprogress = (progress) => {
			if (progress.lengthComputable) sent = Math.round((progress.loaded / progress.total) * 100);
		};
		request.onloadend = () => {
			sent = null;
			let body: { ok?: boolean; error?: string } = {};
			try {
				body = JSON.parse(request.responseText);
			} catch {
				// not a JSON reply
			}
			message = body.ok ? 'Uploaded. The job is listed below.' : (body.error ?? 'Upload failed.');
			void refresh();
		};
		sent = 0;
		message = '';
		request.send(file);
	}
</script>

<svelte:head><title>Video library</title></svelte:head>

<main class="mx-auto max-w-3xl p-6 text-neutral-900">
	<h1 class="text-2xl font-semibold">Video library</h1>
	<p class="mt-1 text-sm opacity-70">
		Upload a coding video to transcribe it and make it searchable. Not for case evidence.
	</p>

	<form class="mt-6 space-y-4" onsubmit={upload}>
		<label class="block">
			<span class="text-sm">Video file, up to 2 GB</span>
			<input
				class="mt-1 block w-full"
				type="file"
				accept=".webm,.mkv,.mp4,.mov,.avi,.m4v"
				bind:files
			/>
		</label>

		{#each switches as item (item.key)}
			<div class="flex items-center gap-3">
				<Switch.Root
					id={item.key}
					bind:checked={options[item.key]}
					class="h-6 w-11 shrink-0 rounded-full border border-neutral-500 bg-neutral-300 p-0.5 data-[state=checked]:bg-blue-700"
				>
					<Switch.Thumb class="block h-4 w-4 rounded-full bg-white shadow transition-transform data-[state=checked]:translate-x-5" />
				</Switch.Root>
				<label for={item.key}>{item.label} <span class="text-sm opacity-70">{item.hint}</span></label>
			</div>
		{/each}

		<button class="rounded border border-neutral-500 bg-white px-4 py-2 disabled:opacity-50" disabled={!file || sent !== null}>
			{sent === null ? 'Upload' : `Uploading ${sent}%`}
		</button>
		<p role="status" class="text-sm">{message}</p>
	</form>

	<h2 class="mt-8 text-lg font-semibold">Jobs</h2>
	{#if jobs.length === 0}
		<p class="mt-2 text-sm opacity-70">No uploads yet.</p>
	{/if}
	<ul class="mt-2 space-y-3">
		{#each jobs as job (job.id)}
			<li class="rounded border border-neutral-300 bg-white p-3">
				<div class="flex justify-between gap-3">
					<span class="truncate">{job.fileName}</span>
					<span class="text-sm">{job.status}</span>
				</div>
				<ul class="mt-2 text-sm opacity-80">
					{#each job.steps as step (step.name)}
						<li>{STEP_LABELS[step.name] ?? step.name}: {step.status}{step.detail ? `, ${step.detail}` : ''}</li>
					{/each}
				</ul>
			</li>
		{/each}
	</ul>
</main>
