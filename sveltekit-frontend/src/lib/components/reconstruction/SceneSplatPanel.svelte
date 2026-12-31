<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { alignSplatAssets, type SplatAssetAlignmentInput } from '$lib/splat/calibration.js';
	import { createSpzDecodeClient, type SpzDecodeClient } from '$lib/splat/spz-decode-client.js';
	import { parseSpz, sha256Hex, SPZ_DEFAULT_MAX_SOURCE_BYTES, type SpzData } from '$lib/splat/spz-loader.js';
	import {
		identitySplatPlacementV1,
		parseSplatAnchorTextV1,
		placementToSimilarityV1,
		similarityToPlacementV1,
		type SplatPlacementFieldsV1
	} from '$lib/splat/scene-splat-placement-v1.js';
	import {
		createSceneSplatSetV1,
		type SceneSplatResidentV1,
		type SceneSplatScopeV1
	} from '$lib/splat/scene-splat-set-v1.js';
	import type { SceneSplatPlacementV1 } from '$lib/splat/scene-splat-three-v1.js';

	interface Props {
		/** Build and attach the renderer object. A rejection removes the asset again. */
		onadd: (resident: SceneSplatResidentV1) => void | Promise<void>;
		onremove: (assetId: string) => void;
		onchange: (assetId: string, placement: SceneSplatPlacementV1) => void;
		/** Read once. The default is a local-browser scope: files never leave the page. */
		scope?: SceneSplatScopeV1;
		maxAssets?: number;
		disabled?: boolean;
	}

	let { onadd, onremove, onchange, scope, maxAssets, disabled = false }: Props = $props();

	interface Row {
		id: string;
		name: string;
		sha256: string;
		points: number;
		visible: boolean;
		fields: SplatPlacementFieldsV1;
		relativeTo: string;
		anchors: string;
		fit: { pass: boolean; applied: boolean; text: string } | null;
		error: string;
	}

	const uid = $props.id();
	let rows = $state<Row[]>([]);
	let toleranceM = $state(0.02);
	let status = $state('');
	let errors = $state<string[]>([]);
	let dragOver = $state(false);
	let busy = $state(false);

	const files = new Map<string, File>();
	/** Fitted transforms, kept outside state: plain tuples the page receives unchanged. */
	const fitted = new Map<string, NonNullable<SceneSplatPlacementV1['transform']>>();
	let decoder: SpzDecodeClient | null = null;
	let destroyed = false;

	async function decode(bytes: Uint8Array): Promise<SpzData> {
		if (typeof Worker === 'undefined') return parseSpz(bytes);
		decoder ??= createSpzDecodeClient();
		// The client transfers its input, so hand it a copy.
		return decoder.decode(bytes.slice().buffer as ArrayBuffer).result;
	}

	const set = untrack(() =>
		createSceneSplatSetV1({
			scope: scope ?? {
				authorizationScopeId: 'local-browser',
				caseId: '00000000-0000-0000-0000-000000000000',
				sceneId: '00000000-0000-0000-0000-000000000000',
				sceneRevision: 1,
				rendererBackend: 'webgl2'
			},
			maxAssets,
			fetchBytes: async (asset) => new Uint8Array(await files.get(asset.assetId)!.arrayBuffer()),
			decode,
			onDispose: (resident) => onremove(resident.assetId)
		})
	);

	onMount(() => () => {
		destroyed = true;
		set.dispose();
		decoder?.dispose();
		files.clear();
	});

	const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

	async function addFile(file: File): Promise<string> {
		if (!/\.spz$/i.test(file.name)) throw new Error('Only .spz files are accepted.');
		if (file.size > SPZ_DEFAULT_MAX_SOURCE_BYTES) throw new Error('File is larger than the 64 MiB SPZ limit.');
		const sha256 = await sha256Hex(new Uint8Array(await file.arrayBuffer()));
		const id = `spz-${sha256}`;
		if (rows.some((row) => row.id === id)) return `${file.name} is already loaded.`;
		files.set(id, file);
		try {
			const resident = await set.load({ assetId: id, sha256, sourceBinding: null });
			if (!resident || destroyed) return '';
			try {
				await onadd(resident);
			} catch (error) {
				set.remove(id);
				throw error;
			}
			rows.push({
				id,
				name: file.name,
				sha256,
				points: resident.pointCount,
				visible: true,
				fields: identitySplatPlacementV1(),
				relativeTo: '',
				anchors: '',
				fit: null,
				error: ''
			});
			return `Added ${file.name}.`;
		} finally {
			files.delete(id);
		}
	}

	async function addFiles(list: File[]) {
		if (disabled || busy) return;
		busy = true;
		errors = [];
		const done: string[] = [];
		for (const file of list) {
			if (destroyed) return;
			status = `Reading ${file.name}…`;
			try {
				done.push(await addFile(file));
			} catch (error) {
				errors.push(`${file.name}: ${message(error)}`);
			}
		}
		status = done.join(' ');
		busy = false;
	}

	function handlePick(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const list = Array.from(input.files ?? []);
		input.value = '';
		if (list.length) void addFiles(list);
	}

	const carriesFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files') ?? false;

	function handleDragOver(event: DragEvent) {
		if (disabled || !carriesFiles(event)) return;
		event.preventDefault();
		dragOver = true;
	}

	function handleDrop(event: DragEvent) {
		if (!carriesFiles(event)) return;
		event.preventDefault();
		dragOver = false;
		void addFiles(Array.from(event.dataTransfer?.files ?? []));
	}

	function publish(row: Row) {
		const transform = row.fit?.applied
			? (fitted.get(row.id) ?? null)
			: placementToSimilarityV1($state.snapshot(row.fields) as SplatPlacementFieldsV1);
		onchange(row.id, { transform, visible: row.visible });
	}

	function setField(row: Row, key: 'position' | 'rotationDeg' | 'scale', axis: number, event: Event) {
		const value = (event.currentTarget as HTMLInputElement).valueAsNumber;
		if (!Number.isFinite(value) || (key === 'scale' && value <= 0)) {
			row.error = key === 'scale' ? 'Scale must be a number above 0.' : 'Enter a number.';
			return;
		}
		if (key === 'scale') row.fields.scale = value;
		else row.fields[key][axis] = value;
		row.error = '';
		// A manual edit is no longer the fitted transform.
		row.fit = null;
		publish(row);
	}

	function resetPlacement(row: Row) {
		row.fields = identitySplatPlacementV1();
		row.fit = null;
		row.error = '';
		publish(row);
	}

	function remove(row: Row) {
		rows = rows.filter((r) => r.id !== row.id);
		for (const other of rows) if (other.relativeTo === row.id) other.relativeTo = '';
		invalidateFits();
		fitted.delete(row.id);
		set.remove(row.id);
		status = `Removed ${row.name}.`;
	}

	/** Anchor, link or tolerance edits make every earlier verdict stale. Placements stay where they are. */
	function invalidateFits() {
		for (const row of rows) row.fit = null;
	}

	/** The asset plus the reference chain it is linked through. */
	function chain(row: Row): SplatAssetAlignmentInput[] {
		const inputs: SplatAssetAlignmentInput[] = [];
		const seen = new Set<string>();
		let current: Row | undefined = row;
		while (current && !seen.has(current.id)) {
			seen.add(current.id);
			const anchors = parseSplatAnchorTextV1(current.anchors);
			if (anchors.fitAnchors.length < 3) throw new Error(`${current.name} needs at least three "fit" anchors.`);
			inputs.push({ assetId: current.id, relativeTo: current.relativeTo || undefined, ...anchors });
			current = rows.find((r) => r.id === current!.relativeTo);
		}
		return inputs;
	}

	function align(row: Row) {
		row.error = '';
		try {
			const result = alignSplatAssets(chain(row), toleranceM).get(row.id)!;
			fitted.set(row.id, result.transform);
			const verdict = result.pass
				? 'PASS'
				: `FAIL (${result.referencePass ? result.failureReason : 'the reference asset does not pass'})`;
			row.fit = {
				pass: result.pass,
				applied: false,
				text: `${verdict}. Max residual ${result.maxResidualM.toFixed(4)} m, RMS ${result.rmsResidualM.toFixed(4)} m, ${result.independentCheckCount} independent check anchor(s), scale ${result.transform.scale.toFixed(4)}.`
			};
			if (result.pass) applyFit(row);
		} catch (error) {
			row.fit = null;
			row.error = message(error);
		}
	}

	function applyFit(row: Row) {
		const transform = fitted.get(row.id);
		if (!transform || !row.fit) return;
		row.fields = similarityToPlacementV1(transform);
		row.fit.applied = true;
		publish(row);
	}
</script>

<section class="ssp" aria-labelledby="{uid}-title">
	<h2 id="{uid}-title">Gaussian splats</h2>

	<div
		class="ssp-zone"
		class:over={dragOver}
		role="group"
		aria-label="Drop zone for SPZ files"
		ondragover={handleDragOver}
		ondragleave={() => (dragOver = false)}
		ondrop={handleDrop}
	>
		<p>Drop .spz files here.</p>
		<label class="ssp-pick">
			{busy ? 'Reading…' : 'Choose SPZ files'}
			<input type="file" accept=".spz" multiple disabled={disabled || busy} onchange={handlePick} />
		</label>
		<p class="ssp-hint">Files stay in this browser. SPZ v4 only.</p>
	</div>

	<p class="ssp-hint" role="status">{status}</p>
	{#if errors.length}<p class="ssp-error" role="alert">{errors.join(' ')}</p>{/if}

	{#if rows.length}
		<p class="ssp-hint">
			{rows.length} asset(s), {rows.reduce((sum, r) => sum + r.points, 0).toLocaleString()} splats. Each asset is
			depth-sorted on its own, so overlapping assets may blend in the wrong order.
		</p>
		<label class="ssp-inline">
			Alignment tolerance (m)
			<input type="number" min="0.001" max="0.5" step="0.001" bind:value={toleranceM} oninput={invalidateFits} {disabled} />
		</label>
	{/if}

	<ul class="ssp-list">
		{#each rows as row (row.id)}
			<li aria-label={row.name}>
				<div class="ssp-head">
					<strong>{row.name}</strong>
					<button type="button" aria-label="Remove {row.name}" onclick={() => remove(row)} {disabled}>Remove</button>
				</div>
				<p class="ssp-hint" title={row.sha256}>{row.points.toLocaleString()} splats · sha256 {row.sha256.slice(0, 16)}…</p>
				<label class="ssp-inline">
					<input type="checkbox" bind:checked={row.visible} onchange={() => publish(row)} {disabled} /> Visible
				</label>

				<fieldset {disabled}>
					<legend>Transform</legend>
					{#each [['position', 'Position (m)'], ['rotationDeg', 'Rotation (deg)']] as const as [key, label] (key)}
						<div class="ssp-xyz">
							<span>{label}</span>
							{#each ['X', 'Y', 'Z'] as axisName, axis (axisName)}
								<input
									type="number"
									step={key === 'position' ? 0.1 : 1}
									aria-label="{row.name} {label} {axisName}"
									value={row.fields[key][axis]}
									onchange={(event) => setField(row, key, axis, event)}
								/>
							{/each}
						</div>
					{/each}
					<div class="ssp-xyz">
						<span>Scale</span>
						<input
							type="number"
							step="0.05"
							min="0.0001"
							aria-label="{row.name} scale"
							value={row.fields.scale}
							onchange={(event) => setField(row, 'scale', 0, event)}
						/>
						<button type="button" onclick={() => resetPlacement(row)}>Reset</button>
					</div>
				</fieldset>

				<details>
					<summary>Alignment from anchors</summary>
					{#if rows.length > 1}
						<label class="ssp-inline">
							World points are in
							<select bind:value={row.relativeTo} onchange={invalidateFits} {disabled}>
								<option value="">scene metres</option>
								{#each rows.filter((r) => r.id !== row.id) as other (other.id)}
									<option value={other.id}>splat coordinates of {other.name}</option>
								{/each}
							</select>
						</label>
					{/if}
					<label class="ssp-anchors">
						One per line: fit|check sx sy sz wx wy wz
						<textarea rows="5" bind:value={row.anchors} oninput={invalidateFits} {disabled}></textarea>
					</label>
					<button type="button" onclick={() => align(row)} {disabled}>Solve alignment</button>
					{#if row.fit}
						<p class={row.fit.pass ? 'ssp-hint' : 'ssp-error'} data-testid="ssp-fit">
							{row.fit.text}
							{row.fit.applied ? (row.fit.pass ? 'Applied.' : 'Applied as an uncalibrated preview.') : 'Not applied.'}
						</p>
						{#if !row.fit.applied}
							<button type="button" onclick={() => applyFit(row)} {disabled}>Apply anyway (uncalibrated)</button>
						{/if}
					{/if}
				</details>

				{#if row.error}<p class="ssp-error" role="alert">{row.error}</p>{/if}
			</li>
		{/each}
	</ul>
</section>

<style>
	.ssp {
		display: grid;
		gap: 0.5rem;
		padding: 0.75rem;
		border: 1px solid currentColor;
		border-radius: 6px;
	}
	h2 {
		margin: 0;
		font-size: 1rem;
	}
	p {
		margin: 0;
	}
	.ssp-zone {
		display: grid;
		gap: 0.4rem;
		justify-items: center;
		padding: 1rem;
		border: 2px dashed currentColor;
		border-radius: 6px;
	}
	.ssp-zone.over {
		border-style: solid;
		background: rgb(127 127 127 / 0.18);
	}
	.ssp-pick {
		cursor: pointer;
		padding: 0.3rem 0.7rem;
		border: 1px solid currentColor;
		border-radius: 4px;
	}
	.ssp-pick:focus-within {
		outline: 2px solid currentColor;
		outline-offset: 2px;
	}
	.ssp-pick input {
		position: absolute;
		width: 1px;
		height: 1px;
		opacity: 0;
	}
	.ssp-hint {
		font-size: 0.8rem;
		opacity: 0.8;
	}
	.ssp-error {
		color: #b3261e;
		font-size: 0.85rem;
	}
	.ssp-list {
		display: grid;
		gap: 0.5rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.ssp-list li {
		display: grid;
		gap: 0.35rem;
		padding: 0.5rem;
		border: 1px solid rgb(127 127 127 / 0.45);
		border-radius: 4px;
	}
	.ssp-head,
	.ssp-inline,
	.ssp-xyz {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem;
	}
	.ssp-head {
		justify-content: space-between;
		overflow-wrap: anywhere;
	}
	.ssp-xyz span {
		min-width: 6.5rem;
		font-size: 0.8rem;
	}
	.ssp-xyz input {
		width: 5rem;
	}
	.ssp-anchors {
		display: grid;
		gap: 0.2rem;
		font-size: 0.8rem;
	}
	textarea {
		width: 100%;
		font-family: monospace;
	}
</style>
