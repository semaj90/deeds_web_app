<script lang="ts">
  import { onMount } from 'svelte';
  import type { ForensicPrimitivesWireV1 } from '$lib/reconstruction/forensic-primitives-three-v1.js';

  let { primitives }: { primitives: ForensicPrimitivesWireV1 } = $props();

  let canvas: HTMLCanvasElement;
  let failure = $state<string | null>(null);
  const cited = $derived([...new Set([
    ...primitives.markers.evidenceIds,
    ...primitives.trajectoryCones.evidenceIds,
    ...primitives.cameraViews.evidenceIds,
  ].flat())]);

  // The parent remounts this per compile ({#key}), so one build per mount is enough.
  onMount(() => {
    let stop: (() => void) | undefined;
    let gone = false;
    void (async () => {
      try {
        const [THREE, { OrbitControls }, { buildForensicPrimitivesGroupV1 }] = await Promise.all([
          import('three'),
          import('three/examples/jsm/controls/OrbitControls.js'),
          import('$lib/reconstruction/forensic-primitives-three-v1.js'),
        ]);
        if (gone) return;
        const view = buildForensicPrimitivesGroupV1(primitives);
        const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
        renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
        const scene = new THREE.Scene();
        scene.background = new THREE.Color(0x14161a);
        scene.add(view.group, new THREE.GridHelper(20, 20, 0x555555, 0x2c2f36));

        const box = new THREE.Box3().setFromObject(view.group);
        const centre = box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3());
        const reach = box.isEmpty() ? 5 : Math.max(3, box.getSize(new THREE.Vector3()).length());
        const camera = new THREE.PerspectiveCamera(50, canvas.clientWidth / canvas.clientHeight, 0.05, reach * 20);
        camera.position.copy(centre).add(new THREE.Vector3(1, 0.8, 1).normalize().multiplyScalar(reach * 1.2));
        const controls = new OrbitControls(camera, canvas);
        controls.target.copy(centre);
        const draw = () => renderer.render(scene, camera);
        controls.addEventListener('change', draw);
        controls.update();
        draw();
        stop = () => {
          controls.dispose();
          view.dispose();
          renderer.dispose();
        };
      } catch (err) {
        failure = err instanceof Error ? err.message : String(err);
      }
    })();
    return () => {
      gone = true;
      stop?.();
    };
  });
</script>

<section class="forensic-preview" data-testid="forensic-primitives-preview">
  <h4>Markers, trajectory cones and camera views</h4>
  <p>Illustration, not a measurement. Cited evidence IDs were not looked up.</p>
  <canvas bind:this={canvas} aria-label="3D view of markers, trajectory cones and camera views"></canvas>
  {#if failure}<p role="alert">3D view unavailable: {failure}</p>{/if}
  <ul>
    <li>Markers: {primitives.markers.count} ({primitives.unplacedAnnotationCount} annotations have no position)</li>
    <li>Trajectory cones: {primitives.trajectoryCones.count}</li>
    <li>Camera views: {primitives.cameraViews.count}</li>
    <li>Cited evidence: {cited.length ? cited.join(', ') : 'none'}</li>
  </ul>
</section>

<style>
  canvas { display: block; width: 100%; height: 320px; }
</style>
