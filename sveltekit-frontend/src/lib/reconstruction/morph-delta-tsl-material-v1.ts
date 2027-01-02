/**
 * WebGPU / Three.js TSL custom `positionNode` material sampling an uncompressed
 * `RGBA16F` `THREE.DataArrayTexture` morph-delta atlas (`atlas.morph-delta-tsl-material.v1`).
 *
 * Uses `three/webgpu` (`MeshStandardNodeMaterial`) and `three/tsl` verified on `three@0.186.1`:
 * - Layer `2 * t`     : Δposition.xyz (texel = `ivec2(vertexIndex % width, vertexIndex / width)`)
 * - Layer `2 * t + 1` : Δnormal.xyz
 * - Weights           : live `uniformArray(weights, 'float')` updated in-place via `setWeights()`
 *
 * Sync invariant: GPU `positionNode` displacement alone does NOT update CPU
 * `SpatialBvhManagerV1` raycasting. Keep `mesh.morphTargetInfluences` and
 * `bvhManager.refit()` synchronized on the same frame when interactive picking is active.
 */
import {
	Fn,
	Loop,
	int,
	ivec2,
	normalLocal,
	positionLocal,
	texture,
	uniformArray,
	vec3,
	vertexIndex
} from 'three/tsl';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import type { PackedMorphDeltaTextureV1 } from './morph-delta-texture-packer-v1.js';

export const MORPH_DELTA_TSL_MATERIAL_SCHEMA_V1 = 'atlas.morph-delta-tsl-material.v1' as const;

export interface MorphDeltaTslMaterialHandleV1 {
	readonly schema: typeof MORPH_DELTA_TSL_MATERIAL_SCHEMA_V1;
	readonly material: MeshStandardNodeMaterial;
	readonly targetCount: number;
	readonly weights: Float32Array;
	readonly canonicalAuthority: false;
	readonly provenance: 'DEMONSTRATIVE_ONLY';
	setWeights(next: ArrayLike<number>): void;
	dispose(): void;
}

export function createMorphDeltaTslMaterialV1(
	packed: PackedMorphDeltaTextureV1,
	options: {
		color?: number;
		roughness?: number;
		metalness?: number;
		initialWeights?: ArrayLike<number>;
		applyNormals?: boolean;
	} = {}
): MorphDeltaTslMaterialHandleV1 {
	const weights = new Float32Array(packed.targetCount);
	if (options.initialWeights) {
		const n = Math.min(weights.length, options.initialWeights.length);
		for (let i = 0; i < n; i++) weights[i] = options.initialWeights[i]!;
	}

	const weightArray = Array.from(weights);
	const uWeights = uniformArray<'float'>(weightArray, 'float');
	const texWidth = int(packed.width);
	const tCount = int(packed.targetCount);
	const texNode = texture(packed.texture);

	const positionNode = Fn(() => {
		const vIdx = int(vertexIndex);
		const tx = vIdx.mod(texWidth);
		const ty = vIdx.div(texWidth);
		const coord = ivec2(tx, ty);
		const acc = vec3(positionLocal).toVar();

		Loop(tCount, ({ i }) => {
			const w = uWeights.element(i);
			const delta = texNode.depth(i.mul(2)).load(coord).xyz;
			acc.addAssign(delta.mul(w));
		});

		return acc;
	})();

	const material = new MeshStandardNodeMaterial({
		color: options.color ?? 0xd8b499,
		roughness: options.roughness ?? 0.65,
		metalness: options.metalness ?? 0
	});
	material.positionNode = positionNode;

	if (options.applyNormals) {
		const normalNode = Fn(() => {
			const vIdx = int(vertexIndex);
			const tx = vIdx.mod(texWidth);
			const ty = vIdx.div(texWidth);
			const coord = ivec2(tx, ty);
			const nAcc = vec3(normalLocal).toVar();

			Loop(tCount, ({ i }) => {
				const w = uWeights.element(i);
				const dNorm = texNode.depth(i.mul(2).add(1)).load(coord).xyz;
				nAcc.addAssign(dNorm.mul(w));
			});

			return nAcc.normalize();
		})();
		material.normalNode = normalNode;
	}

	return {
		schema: MORPH_DELTA_TSL_MATERIAL_SCHEMA_V1,
		material,
		targetCount: packed.targetCount,
		weights,
		canonicalAuthority: false,
		provenance: 'DEMONSTRATIVE_ONLY',
		setWeights(next: ArrayLike<number>) {
			if (next.length < packed.targetCount) {
				throw new RangeError(`MORPH_TSL_WEIGHTS_TOO_SHORT:${next.length}<${packed.targetCount}`);
			}
			for (let i = 0; i < packed.targetCount; i++) {
				const v = next[i]!;
				if (!Number.isFinite(v) || v < 0 || v > 1) {
					throw new RangeError(`MORPH_TSL_WEIGHT_OUT_OF_RANGE:${v}`);
				}
				weights[i] = v;
				(uWeights.array as number[])[i] = v;
			}
		},
		dispose() {
			material.dispose();
		}
	};
}
