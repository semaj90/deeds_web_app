/**
 * Pack Three.js BufferGeometry morph targets into an uncompressed `RGBA16F`
 * `THREE.DataArrayTexture` (`VK_FORMAT_R16G16B16A16_SFLOAT`-equivalent layout).
 *
 * Layer convention (bypasses WebGL/WebGPU 8-attribute vertex cap):
 * - Layer `2 * t`     : Δposition.xyz (w = 0)
 * - Layer `2 * t + 1` : Δnormal.xyz   (w = 0)
 * - Texel `(x, y)`    : `(v % width, floor(v / width))`
 *
 * Why uncompressed RGBA16F (not lossy BasisU/UASTC)?
 * Signed floating-point vertex deltas clip/distort under 8-bit LDR block compression,
 * breaking parity with CPU `SpatialBvhManagerV1` raycasting.
 */
import * as THREE from 'three';

export const MORPH_DELTA_TEXTURE_SCHEMA_V1 = 'atlas.morph-delta-texture.v1' as const;

export interface PackedMorphDeltaTextureV1 {
	readonly schema: typeof MORPH_DELTA_TEXTURE_SCHEMA_V1;
	readonly format: 'RGBA16F';
	readonly compression: 'UNCOMPRESSED_FLOAT16';
	readonly width: number;
	readonly height: number;
	readonly vertexCount: number;
	readonly targetCount: number;
	readonly layerCount: number;
	readonly byteLength: number;
	readonly rawFp32EquivalentBytes: number;
	readonly targetNames: readonly string[];
	readonly texture: THREE.DataArrayTexture;
	readonly data: Uint16Array;
	readonly canonicalAuthority: false;
	readonly provenance: 'DEMONSTRATIVE_ONLY';
	dispose(): void;
}

/**
 * Bake `geometry.morphAttributes.position` (and optional `.normal`) into a
 * `THREE.DataArrayTexture` (`RGBAFormat`, `HalfFloatType`).
 */
export function packMorphTargetsToDataArrayTextureV1(
	geometry: THREE.BufferGeometry,
	targetDictionary?: Record<string, number>,
	options: { width?: number } = {}
): PackedMorphDeltaTextureV1 {
	const basePos = geometry.getAttribute('position');
	if (!basePos) throw new RangeError('MORPH_TEX_MISSING_POSITION_ATTR');
	const morphPos = geometry.morphAttributes.position ?? [];
	const targetCount = morphPos.length;
	if (targetCount === 0) throw new RangeError('MORPH_TEX_NO_MORPH_TARGETS');

	const morphNorm = geometry.morphAttributes.normal ?? [];
	const baseNorm = geometry.getAttribute('normal');
	const isRelative = geometry.morphTargetsRelative === true;
	const vertexCount = basePos.count;

	const width = options.width ?? Math.max(1, Math.min(2048, Math.ceil(Math.sqrt(vertexCount))));
	if (!Number.isInteger(width) || width <= 0) {
		throw new RangeError(`MORPH_TEX_INVALID_WIDTH:${width}`);
	}
	const height = Math.max(1, Math.ceil(vertexCount / width));
	const layerCount = targetCount * 2;
	const floatsPerLayer = width * height * 4;
	const data = new Uint16Array(floatsPerLayer * layerCount);

	for (let t = 0; t < targetCount; t++) {
		const posAttr = morphPos[t]!;
		const normAttr = morphNorm[t];
		const posLayerOff = t * 2 * floatsPerLayer;
		const normLayerOff = (t * 2 + 1) * floatsPerLayer;

		for (let v = 0; v < vertexCount; v++) {
			const texelOff = v * 4;
			const dx = isRelative ? posAttr.getX(v) : posAttr.getX(v) - basePos.getX(v);
			const dy = isRelative ? posAttr.getY(v) : posAttr.getY(v) - basePos.getY(v);
			const dz = isRelative ? posAttr.getZ(v) : posAttr.getZ(v) - basePos.getZ(v);

			data[posLayerOff + texelOff + 0] = THREE.DataUtils.toHalfFloat(dx);
			data[posLayerOff + texelOff + 1] = THREE.DataUtils.toHalfFloat(dy);
			data[posLayerOff + texelOff + 2] = THREE.DataUtils.toHalfFloat(dz);
			data[posLayerOff + texelOff + 3] = 0;

			if (normAttr) {
				const nx = isRelative || !baseNorm ? normAttr.getX(v) : normAttr.getX(v) - baseNorm.getX(v);
				const ny = isRelative || !baseNorm ? normAttr.getY(v) : normAttr.getY(v) - baseNorm.getY(v);
				const nz = isRelative || !baseNorm ? normAttr.getZ(v) : normAttr.getZ(v) - baseNorm.getZ(v);
				data[normLayerOff + texelOff + 0] = THREE.DataUtils.toHalfFloat(nx);
				data[normLayerOff + texelOff + 1] = THREE.DataUtils.toHalfFloat(ny);
				data[normLayerOff + texelOff + 2] = THREE.DataUtils.toHalfFloat(nz);
				data[normLayerOff + texelOff + 3] = 0;
			}
		}
	}

	const texture = new THREE.DataArrayTexture(data, width, height, layerCount);
	texture.format = THREE.RGBAFormat;
	texture.type = THREE.HalfFloatType;
	texture.minFilter = THREE.NearestFilter;
	texture.magFilter = THREE.NearestFilter;
	texture.generateMipmaps = false;
	texture.needsUpdate = true;

	const targetNames: string[] = new Array(targetCount).fill('');
	if (targetDictionary) {
		for (const [name, idx] of Object.entries(targetDictionary)) {
			if (idx >= 0 && idx < targetCount) targetNames[idx] = name;
		}
	}
	for (let t = 0; t < targetCount; t++) {
		if (!targetNames[t]) targetNames[t] = `target_${t}`;
	}

	return {
		schema: MORPH_DELTA_TEXTURE_SCHEMA_V1,
		format: 'RGBA16F',
		compression: 'UNCOMPRESSED_FLOAT16',
		width,
		height,
		vertexCount,
		targetCount,
		layerCount,
		byteLength: data.byteLength,
		rawFp32EquivalentBytes: vertexCount * layerCount * 4 * 4,
		targetNames,
		texture,
		data,
		canonicalAuthority: false,
		provenance: 'DEMONSTRATIVE_ONLY',
		dispose() {
			texture.dispose();
		}
	};
}

/**
 * CPU oracle matching the WGSL/TSL vertex shader formula:
 *   `p(v) = basePos(v) + sum_t weights[t] * halfFloatDecode(tex[2*t, v % width, floor(v / width)].xyz)`
 */
export function evaluateMorphDeltaTextureAtVertexV1(
	packed: PackedMorphDeltaTextureV1,
	basePos: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
	vertexIndex: number,
	weights: ArrayLike<number>,
	out = new THREE.Vector3()
): THREE.Vector3 {
	if (vertexIndex < 0 || vertexIndex >= packed.vertexCount) {
		throw new RangeError(`MORPH_TEX_VERTEX_OUT_OF_RANGE:${vertexIndex}`);
	}
	if (weights.length < packed.targetCount) {
		throw new RangeError(`MORPH_TEX_WEIGHTS_TOO_SHORT:${weights.length}<${packed.targetCount}`);
	}
	const x = vertexIndex % packed.width;
	const y = Math.floor(vertexIndex / packed.width);
	const texelOff = (y * packed.width + x) * 4;
	const floatsPerLayer = packed.width * packed.height * 4;

	let px = basePos.getX(vertexIndex);
	let py = basePos.getY(vertexIndex);
	let pz = basePos.getZ(vertexIndex);

	for (let t = 0; t < packed.targetCount; t++) {
		const w = weights[t]!;
		if (w === 0) continue;
		const off = t * 2 * floatsPerLayer + texelOff;
		px += w * THREE.DataUtils.fromHalfFloat(packed.data[off + 0]!);
		py += w * THREE.DataUtils.fromHalfFloat(packed.data[off + 1]!);
		pz += w * THREE.DataUtils.fromHalfFloat(packed.data[off + 2]!);
	}
	return out.set(px, py, pz);
}
