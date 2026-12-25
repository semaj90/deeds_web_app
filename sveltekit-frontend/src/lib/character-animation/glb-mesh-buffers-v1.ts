/** Plain vertex and index arrays from a GLB, for WebGPU, C++ and Cython. OBJ and FBX files reach it through the GLB converter. */
import { Matrix3, Matrix4, Quaternion, Vector3 } from 'three';
import { readAccessor, readGlbChunks } from './glb-clip-sampler-v1.js';

export interface GlbMeshBuffersV1 {
	/** Three floats per vertex, in scene space. Skinned meshes stay in their unposed shape. */
	positions: Float32Array;
	normals: Float32Array | null;
	/** Two floats per vertex. */
	uvs: Float32Array | null;
	/** Triangle list, counter-clockwise front faces. 16-bit when every vertex fits. */
	indices: Uint16Array | Uint32Array;
	/** One range of `indices` per primitive. */
	parts: { name: string; firstIndex: number; indexCount: number; material: number | null; skinned: boolean }[];
}

export function extractGlbMeshBuffersV1(input: ArrayBuffer | Uint8Array): GlbMeshBuffersV1 {
	const { gltf, bin } = readGlbChunks(input);
	if (gltf.extensionsRequired?.length) throw new Error(`GLB_MESH_EXTENSION_UNSUPPORTED:${gltf.extensionsRequired.join(',')}`);
	if (!bin) throw new Error('GLB_MESH_NO_BINARY_CHUNK');
	const read = (index: number) => {
		const accessor = gltf.accessors[index];
		if (accessor.sparse || accessor.bufferView === undefined) throw new Error(`GLB_MESH_ACCESSOR_UNSUPPORTED:${index}`);
		return readAccessor(gltf, bin, index);
	};
	const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [];
	const parts: GlbMeshBuffersV1['parts'] = [];
	let hasNormals = true, hasUvs = true;
	const visit = (nodeIndex: number, parent: Matrix4) => {
		const node = gltf.nodes[nodeIndex];
		const local = node.matrix ? new Matrix4().fromArray(node.matrix) : new Matrix4().compose(
			new Vector3(...(node.translation ?? [0, 0, 0])), new Quaternion(...(node.rotation ?? [0, 0, 0, 1])), new Vector3(...(node.scale ?? [1, 1, 1])));
		const world = parent.clone().multiply(local);
		const skinned = node.skin !== undefined;
		// glTF ignores the node transform of a skinned mesh: its joints place it.
		const matrix = skinned ? new Matrix4() : world;
		const normalMatrix = new Matrix3().getNormalMatrix(matrix);
		const mirrored = matrix.determinant() < 0;
		for (const primitive of node.mesh === undefined ? [] : gltf.meshes[node.mesh].primitives) {
			if ((primitive.mode ?? 4) !== 4) throw new Error(`GLB_MESH_NOT_TRIANGLES:${node.name ?? nodeIndex}`);
			const xyz = read(primitive.attributes.POSITION);
			const count = xyz.length / 3;
			const { NORMAL, TEXCOORD_0 } = primitive.attributes;
			const order = primitive.indices === undefined ? Float32Array.from({ length: count }, (_, i) => i) : read(primitive.indices);
			if (order.length % 3 || order.some((i) => i >= count)) throw new Error(`GLB_MESH_BAD_INDICES:${node.name ?? nodeIndex}`);
			const base = positions.length / 3;
			parts.push({ name: node.name ?? gltf.meshes[node.mesh].name ?? `node_${nodeIndex}`, firstIndex: indices.length, indexCount: order.length, material: primitive.material ?? null, skinned });
			const point = new Vector3();
			for (let i = 0; i < count; i++) positions.push(...point.fromArray(xyz, i * 3).applyMatrix4(matrix));
			if (NORMAL === undefined) hasNormals = false;
			else {
				const source = read(NORMAL);
				for (let i = 0; i < count; i++) normals.push(...point.fromArray(source, i * 3).applyMatrix3(normalMatrix).normalize());
			}
			if (TEXCOORD_0 === undefined) hasUvs = false;
			else for (const value of read(TEXCOORD_0)) uvs.push(value);
			for (let i = 0; i < order.length; i += 3) {
				const [a, b, c] = [order[i]!, order[i + 1]!, order[i + 2]!];
				indices.push(base + a, base + (mirrored ? c : b), base + (mirrored ? b : c));
			}
		}
		for (const child of node.children ?? []) visit(child, world);
	};
	for (const root of gltf.scenes[gltf.scene ?? 0].nodes) visit(root, new Matrix4());
	if (!indices.length) throw new Error('GLB_MESH_EMPTY');
	if (positions.some((value) => !Number.isFinite(value))) throw new Error('GLB_MESH_NOT_FINITE');
	return {
		positions: new Float32Array(positions),
		normals: hasNormals ? new Float32Array(normals) : null,
		uvs: hasUvs ? new Float32Array(uvs) : null,
		indices: positions.length / 3 <= 65535 ? new Uint16Array(indices) : new Uint32Array(indices),
		parts
	};
}
