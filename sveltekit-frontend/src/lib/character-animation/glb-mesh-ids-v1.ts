/**
 * Mesh ids for marker anchors on a GLB, shared by the server (which counts triangles from
 * the file) and the browser (which picks them in Three.js). An id is the node number and the
 * primitive number inside the file, so it is stable for a given file hash; names can repeat.
 * Pure: no database, no Three.js import.
 */
import { readGlbChunks } from './glb-clip-sampler-v1.js';

export function meshIdV1(nodeIndex: number, primitiveIndex: number): string {
	return `node:${nodeIndex}:${primitiveIndex}`;
}

/** Triangle count per mesh id for the default scene, matching what GLTFLoader turns into meshes. */
export function glbTriangleCountsV1(bytes: Uint8Array): Map<string, number> {
	const { gltf } = readGlbChunks(bytes);
	const counts = new Map<string, number>();
	const seen = new Set<number>();
	const pending: number[] = [...(gltf.scenes?.[gltf.scene ?? 0]?.nodes ?? [])];
	while (pending.length) {
		const nodeIndex = pending.pop() as number;
		const node = gltf.nodes?.[nodeIndex];
		if (!node || seen.has(nodeIndex)) continue;
		seen.add(nodeIndex);
		pending.push(...(node.children ?? []));
		const primitives: any[] = gltf.meshes?.[node.mesh]?.primitives ?? [];
		primitives.forEach((primitive, primitiveIndex) => {
			// 4 triangles (default), 5 strip, 6 fan. Points and lines have no surface to mark.
			const mode = primitive.mode ?? 4;
			if (mode !== 4 && mode !== 5 && mode !== 6) return;
			const vertices: unknown = gltf.accessors?.[primitive.indices ?? primitive.attributes?.POSITION]?.count;
			if (typeof vertices !== 'number') return;
			const triangles = mode === 4 ? Math.floor(vertices / 3) : Math.max(0, vertices - 2);
			counts.set(meshIdV1(nodeIndex, primitiveIndex), triangles);
		});
	}
	return counts;
}

type Associations = { get(object: any): { nodes?: number; meshes?: number; primitives?: number } | undefined };

/**
 * Mesh id of an object picked in a GLTFLoader scene, using `gltf.parser.associations`.
 * Needs the loader's own objects: a cloned scene has no associations.
 */
export function meshIdOfObjectV1(object: { parent: unknown }, associations: Associations): string | null {
	const primitiveIndex = associations.get(object)?.primitives;
	if (primitiveIndex === undefined) return null;
	// A single-primitive mesh is the node itself; several primitives sit under the node's group.
	for (let current: any = object; current; current = current.parent) {
		const nodeIndex = associations.get(current)?.nodes;
		if (nodeIndex !== undefined) return meshIdV1(nodeIndex, primitiveIndex);
	}
	return null;
}
