<script lang="ts">
	import * as THREE from 'three';
	import { createMotionSamplerV1, sceneMotionBindingV1Schema, type SceneMotionBindingV1 } from '$lib/reconstruction/scene-motion-v1.js';
	import { cameraSplinePointV1Schema, type CameraSplinePointV1 } from '$lib/reconstruction/scene-camera-spline-v1.js';

	type Point = [number, number, number];
	type Handle = { id: string; index: number; point: Point; label: string; color: string; timeMs?: number };
	let { camera, motions, cameras, onedit, onfinish, onseek }: {
		camera: THREE.Camera;
		motions: SceneMotionBindingV1[];
		cameras: CameraSplinePointV1[];
		onedit: (next: SceneMotionBindingV1[], keys: CameraSplinePointV1[]) => void;
		onfinish: () => void;
		onseek?: (timeMs: number) => void;
	} = $props();
	let layer: HTMLDivElement;
	let error = $state('');
	let drag: { pointer: number; handle: Handle; offset: THREE.Vector3; original: SceneMotionBindingV1[]; keys: CameraSplinePointV1[] } | null = null;
	let active = $state('');
	const handles = $derived.by(() => {
		const all: Handle[] = [];
		for (const m of motions) {
			const times = createMotionSamplerV1(m).pointTimes;
			m.path.points.forEach((point, index) => all.push({
				id: m.objectId, index, point, timeMs: times[index], label: m.objectId.slice(7), color: m.profile === 'vehicle' ? '#a32521' : '#194bb0'
			}));
		}
		cameras.forEach(({ position, t }, index) => all.push({ id: 'camera', index, point: position, timeMs: t, label: 'Camera', color: '#553394' }));
		return all.map(h => ({ ...h, screen: new THREE.Vector3(...h.point).project(camera) }));
	});

	function intersect(e: PointerEvent, height: number) {
		const r = layer.getBoundingClientRect();
		const ray = new THREE.Raycaster();
		ray.setFromCamera(new THREE.Vector2(2 * (e.clientX - r.left) / r.width - 1, 1 - 2 * (e.clientY - r.top) / r.height), camera);
		if (Math.abs(ray.ray.direction.y) < 0.001) return null;
		return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -height), new THREE.Vector3());
	}
	function begin(e: PointerEvent, h: Handle) {
		if (drag || e.button !== 0) return;
		if (h.timeMs !== undefined) onseek?.(h.timeMs);
		const hit = intersect(e, h.point[1]);
		if (!hit) { error = 'Use the overhead view to edit this point.'; return; }
		error = '';
		layer.setPointerCapture(e.pointerId);
		active = h.id + ':' + h.index;
		drag = { pointer: e.pointerId, handle: h, offset: new THREE.Vector3(...h.point).sub(hit), original: motions, keys: cameras };
	}
	function edit(h: Handle, x: number, z: number) {
		const point: Point = [Math.round(x * 100) / 100, h.point[1], Math.round(z * 100) / 100];
		error = '';
		if (h.id === 'camera') {
			const key = cameras[h.index]!;
			const next = { ...key, position: point };
			if (!cameraSplinePointV1Schema.safeParse(next).success) { error = 'Invalid camera position'; return; }
			onedit(motions, cameras.map((k, i) => i === h.index ? next : k));
		} else {
			const m = motions.find(m => m.objectId === h.id);
			if (!m) return;
			const next = { ...m, path: { ...m.path, points: m.path.points.map((p,i) => i === h.index ? point : p) } };
			const checked = sceneMotionBindingV1Schema.safeParse(next);
			if (!checked.success) { error = checked.error.issues[0]!.message; return; }
			onedit(motions.map(b => b === m ? next : b), cameras);
		}
	}
	function move(e: PointerEvent) {
		if (!drag || drag.pointer !== e.pointerId) return;
		const hit = intersect(e, drag.handle.point[1])?.add(drag.offset);
		if (hit) edit(drag.handle, hit.x, hit.z);
	}
	function finish(cancel: boolean, pointer = drag?.pointer) {
		if (!drag || pointer !== drag.pointer) return;
		const prev = drag;
		drag = null;
		active = '';
		if (layer.hasPointerCapture(prev.pointer)) layer.releasePointerCapture(prev.pointer);
		if (cancel) { error = ''; onedit(prev.original, prev.keys); }
		onfinish();
	}
	function key(e: KeyboardEvent, h: Handle) {
		if (!e.key.startsWith('Arrow') || drag) return;
		e.preventDefault();
		const step = e.shiftKey ? 1 : 0.1;
		edit(h, h.point[0] + (Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft')) * step,
			h.point[2] + (Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp')) * step);
		onfinish();
	}
</script>

<svelte:window onkeydown={(e) => { if (e.key === 'Escape') finish(true); }} onblur={() => finish(true)} />
<div bind:this={layer} class="handles" role="group" aria-label="Spline controls"
	onpointermove={move} onpointerup={(e) => finish(false, e.pointerId)}
	onpointercancel={(e) => finish(true, e.pointerId)} onlostpointercapture={(e) => finish(true, e.pointerId)}>
	{#each handles as h (h.id + ':' + h.index)}
		{@const selected = active === h.id + ':' + h.index}
		{#if selected || (Math.abs(h.screen.z) <= 1 && Math.abs(h.screen.x) <= 1 && Math.abs(h.screen.y) <= 1)}
			<button type="button" class:selected style:left={50 + h.screen.x * 50 + '%'} style:top={50 - h.screen.y * 50 + '%'}
				style:background={h.color} aria-label={h.label + ' point ' + (h.index + 1)}
				title={h.label + ' · drag or use arrow keys'} data-point={h.point.join(',')}
				onpointerdown={(e) => begin(e,h)} onkeydown={(e) => key(e,h)}>
				{h.index + 1}
				{#if h.timeMs !== undefined}<small>{(h.timeMs / 1000).toFixed(1)}s</small>{/if}
				<span>{h.label} · X {h.point[0]} · Z {h.point[2]}</span>
			</button>
		{/if}
	{/each}
	{#if error}<output>{error}</output>{/if}
</div>

<style>
	.handles { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
	.handles button { position: absolute; transform: translate(-50%,-50%); pointer-events: auto; touch-action: none;
		cursor: grab; border: 2px solid white !important; border-radius: 50% !important; width: 24px; height: 24px; padding: 0;
		font: 700 12px/1 ui-monospace, monospace; color: white !important; box-shadow: 0 1px 5px #0009; user-select: none; }
	button:is(:focus-visible,:hover,.selected) { z-index: 1; outline: 2px solid #ffc65c; }
	button.selected { cursor: grabbing; }
	small { position: absolute; left: 50%; top: 100%; transform: translateX(-50%); padding: 1px 4px; background: #17191ed9; color: #fff; font: 10px ui-monospace, monospace; pointer-events: none; }
	span, output { position: absolute; left: 50%; bottom: 130%; transform: translateX(-50%); color: white;
		background: #17191ef2; padding: 6px 9px; border-radius: 3px; white-space: nowrap; pointer-events: none; }
	span { display: none; }
	button:is(:hover,:focus-visible,.selected) span { display: block; }
	output { bottom: 8px; background: #67140f; }
</style>
