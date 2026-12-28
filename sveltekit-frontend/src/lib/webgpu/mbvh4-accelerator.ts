/**
 * 4-Wide Quad BVH (QBVH / MBVH4) Struct-of-Arrays (SoA) Accelerator
 * & Stackless Nibble-Bitmask Traversal Reference.
 *
 * Bridges:
 *  1. `courtroom-scene.svelte.ts` — 3D courtroom evidence stand & character ray-picking / frustum culling
 *  2. `N64TextureLODSystem.ts`    — 4KB page LOD tier promotion based on ray intersection distance
 *  3. `shaders/mbvh4_traversal.wgsl` — 128-byte (2 x 64B GPU cache line) storage buffer packer
 */

export const MBVH4_NODE_STRIDE_BYTES = 128 as const;
export const MBVH4_NODE_WORDS_32 = 32 as const;
/** Two u32 words hold sixteen 4-bit sibling masks. */
export const MBVH4_MAX_SUPPORTED_DEPTH = 16 as const;

export type Vec3 = readonly [number, number, number];
export type Vec4 = readonly [number, number, number, number];

export interface MBVH4NodeInput {
  bminX: Vec4;
  bmaxX: Vec4;
  bminY: Vec4;
  bmaxY: Vec4;
  bminZ: Vec4;
  bmaxZ: Vec4;
  /** `< 0` encodes leaf/primitive index as `~leafId`; `>= 0` encodes internal node index */
  childIndices: readonly [number, number, number, number];
  /** Parent node index (`0` for root) */
  parentIndex: number;
  /** 4-bit active child mask (`0b0001`..`0b1111`) */
  validChildMask: number;
  /** N64 Texture LOD tier (`0` = highest resolution .. `3` = lowest 4KB LOD) */
  lodTier: number;
  /** Reserved bitmask metadata flags */
  flags?: number;
}

export interface HitMask4 {
  /** 4-bit bitmask (`bits 0..3`) of hit children */
  mask: number;
  /** Distance `t_enter` for each of the 4 child lanes */
  tEnter: [number, number, number, number];
}

export interface Mbvh4TraversalResult {
  hitLeafId: number;
  closestT: number;
  promotedLodTier: number;
  nodesVisited: number;
  allHitLeaves: number[];
}

/**
 * WGSL `firstTrailingBit(x)` equivalent for non-zero 32-bit unsigned integers (0..31).
 */
export function firstTrailingBitU32(x: number): number {
  const u = x >>> 0;
  if (u === 0) return 32;
  return 31 - Math.clz32(u & -u);
}

/**
 * WGSL `firstLeadingBit(x)` equivalent for non-zero 32-bit unsigned integers (0..31).
 */
export function firstLeadingBitU32(x: number): number {
  const u = x >>> 0;
  if (u === 0) return 32;
  return 31 - Math.clz32(u);
}

/** Validate the rooted internal-node tree before either CPU or GPU traversal. */
export function assertMbvh4SupportedDepth(nodes: readonly MBVH4NodeInput[]): void {
  if (nodes.length === 0) return;
  const active = new Set<number>();
  const seen = new Set<number>();
  const visit = (nodeIndex: number, depth: number): void => {
    if (!Number.isInteger(nodeIndex) || nodeIndex < 0 || nodeIndex >= nodes.length) {
      throw new RangeError(`MBVH4_INVALID_CHILD_INDEX:${nodeIndex}`);
    }
    if (active.has(nodeIndex)) throw new Error(`MBVH4_CYCLE_DETECTED:${nodeIndex}`);
    if (seen.has(nodeIndex)) throw new Error(`MBVH4_MULTIPLE_PARENTS:${nodeIndex}`);
    if (depth >= MBVH4_MAX_SUPPORTED_DEPTH) {
      throw new RangeError(`MBVH4_MAX_DEPTH_EXCEEDED:${MBVH4_MAX_SUPPORTED_DEPTH}`);
    }
    active.add(nodeIndex);
    seen.add(nodeIndex);
    const node = nodes[nodeIndex]!;
    for (let lane = 0; lane < 4; lane++) {
      if ((node.validChildMask & (1 << lane)) === 0) continue;
      const child = node.childIndices[lane]!;
      if (child >= 0) {
        if (active.has(child)) throw new Error(`MBVH4_CYCLE_DETECTED:${child}`);
        if (nodes[child]?.parentIndex !== nodeIndex) {
          throw new Error(`MBVH4_PARENT_LINK_MISMATCH:${nodeIndex}->${child}`);
        }
        visit(child, depth + 1);
      }
    }
    active.delete(nodeIndex);
  };
  visit(0, 0);
}

function getSiblingMask(stack: readonly [number, number], depth: number): number {
  const word = depth < 8 ? stack[0] : stack[1];
  const shift = (depth % 8) * 4;
  return (word >>> shift) & 0x0f;
}

function setSiblingMask(stack: [number, number], depth: number, mask: number): void {
  const wordIndex = depth < 8 ? 0 : 1;
  const shift = (depth % 8) * 4;
  const word = stack[wordIndex]!;
  stack[wordIndex] = ((word & ~(0x0f << shift)) | ((mask & 0x0f) << shift)) >>> 0;
}

function highestSiblingDepth(stack: readonly [number, number]): number {
  if (stack[1] !== 0) return 8 + Math.floor(firstLeadingBitU32(stack[1]) / 4);
  if (stack[0] !== 0) return Math.floor(firstLeadingBitU32(stack[0]) / 4);
  return -1;
}

/**
 * Packs an array of `MBVH4NodeInput` nodes into a contiguous 128-byte-aligned `ArrayBuffer`
 * matching `struct MBVH4Node` in `shaders/mbvh4_traversal.wgsl`.
 */
export function packMbvh4Nodes(nodes: readonly MBVH4NodeInput[]): ArrayBuffer {
  const buffer = new ArrayBuffer(nodes.length * MBVH4_NODE_STRIDE_BYTES);
  const f32 = new Float32Array(buffer);
  const i32 = new Int32Array(buffer);
  const u32 = new Uint32Array(buffer);

  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!;
    const base = i * MBVH4_NODE_WORDS_32;

    // 6 x vec4<f32> = 24 floats (96 bytes)
    f32.set(n.bminX, base + 0);
    f32.set(n.bmaxX, base + 4);
    f32.set(n.bminY, base + 8);
    f32.set(n.bmaxY, base + 12);
    f32.set(n.bminZ, base + 16);
    f32.set(n.bmaxZ, base + 20);

    // child_indices: vec4<i32> (16 bytes)
    i32[base + 24] = n.childIndices[0];
    i32[base + 25] = n.childIndices[1];
    i32[base + 26] = n.childIndices[2];
    i32[base + 27] = n.childIndices[3];

    // meta: vec4<u32> (16 bytes)
    u32[base + 28] = n.parentIndex >>> 0;
    u32[base + 29] = (n.validChildMask & 0x0f) >>> 0;
    u32[base + 30] = n.lodTier >>> 0;
    u32[base + 31] = (n.flags ?? 0) >>> 0;
  }

  return buffer;
}

/**
 * Vectorized 4-Wide Slab Intersection test (exact CPU counterpart to `intersect_mbvh4_node` in WGSL).
 */
export function intersectMbvh4Node(
  node: MBVH4NodeInput,
  rayOrigin: Vec3,
  rayInvDir: Vec3,
  tMin: number,
  tMax: number
): HitMask4 {
  const tEnter: [number, number, number, number] = [0, 0, 0, 0];
  let rawMask = 0;

  for (let lane = 0; lane < 4; lane++) {
    const tx0 = (node.bminX[lane]! - rayOrigin[0]) * rayInvDir[0];
    const tx1 = (node.bmaxX[lane]! - rayOrigin[0]) * rayInvDir[0];
    const ty0 = (node.bminY[lane]! - rayOrigin[1]) * rayInvDir[1];
    const ty1 = (node.bmaxY[lane]! - rayOrigin[1]) * rayInvDir[1];
    const tz0 = (node.bminZ[lane]! - rayOrigin[2]) * rayInvDir[2];
    const tz1 = (node.bmaxZ[lane]! - rayOrigin[2]) * rayInvDir[2];

    const enter = Math.max(
      Math.min(tx0, tx1),
      Math.min(ty0, ty1),
      Math.min(tz0, tz1),
      tMin
    );
    const exit = Math.min(
      Math.max(tx0, tx1),
      Math.max(ty0, ty1),
      Math.max(tz0, tz1),
      tMax
    );

    tEnter[lane] = enter;
    if (enter <= exit) {
      rawMask |= 1 << lane;
    }
  }

  return {
    mask: (rawMask & (node.validChildMask & 0x0f)) >>> 0,
    tEnter,
  };
}

/**
 * Stackless 4-bit nibble-bitmask walk that hands every box-hit leaf to `onLeaf`.
 * `onLeaf` returns the new closest distance, which prunes the rest of the walk; a caller
 * with real primitives tests them there. Returns the number of node visits.
 *
 * Does not validate the tree: call `assertMbvh4SupportedDepth(nodes)` once first.
 */
export function traverseMbvh4Leaves(
  nodes: readonly MBVH4NodeInput[],
  rayOrigin: Vec3,
  rayDir: Vec3,
  tMin: number,
  tMax: number,
  onLeaf: (leafId: number, tEnter: number, closestT: number, node: MBVH4NodeInput) => number
): number {
  if (nodes.length === 0) return 0;

  const rayInvDir: Vec3 = [
    1 / (Math.abs(rayDir[0]) < 1e-12 ? (rayDir[0] >= 0 ? 1e-12 : -1e-12) : rayDir[0]),
    1 / (Math.abs(rayDir[1]) < 1e-12 ? (rayDir[1] >= 0 ? 1e-12 : -1e-12) : rayDir[1]),
    1 / (Math.abs(rayDir[2]) < 1e-12 ? (rayDir[2] >= 0 ? 1e-12 : -1e-12) : rayDir[2]),
  ];

  let closestT = tMax;
  let nodesVisited = 0;

  let depth = 0;
  const bitstack: [number, number] = [0, 0];
  let nodeIdx = 0;

  while (true) {
    nodesVisited++;
    const node = nodes[nodeIdx]!;
    const hit = intersectMbvh4Node(node, rayOrigin, rayInvDir, tMin, closestT);

    if (hit.mask !== 0) {
      const firstChildLane = firstTrailingBitU32(hit.mask);
      const remainingSiblings = (hit.mask & (hit.mask - 1)) >>> 0;

      setSiblingMask(bitstack, depth, remainingSiblings);

      const nextId = node.childIndices[firstChildLane]!;
      if (nextId >= 0) {
        nodeIdx = nextId;
        depth++;
        continue;
      } else {
        closestT = onLeaf(~nextId, hit.tEnter[firstChildLane]!, closestT, node);
      }
    }

    // Backtrack using bitstack alone (zero array stack reads)
    let descendedToInternal = false;
    while (bitstack[0] !== 0 || bitstack[1] !== 0) {
      const targetDepth = highestSiblingDepth(bitstack);

      while (depth > targetDepth) {
        nodeIdx = nodes[nodeIdx]!.parentIndex;
        depth--;
      }

      const levelMask = getSiblingMask(bitstack, depth);
      const siblingLane = firstTrailingBitU32(levelMask);

      const clearedLevelMask = levelMask & (levelMask - 1);
      setSiblingMask(bitstack, depth, clearedLevelMask);

      const parentNode = nodes[nodeIdx]!;
      const siblingId = parentNode.childIndices[siblingLane]!;
      if (siblingId >= 0) {
        nodeIdx = siblingId;
        depth++;
        descendedToInternal = true;
        break;
      } else {
        const siblingHit = intersectMbvh4Node(parentNode, rayOrigin, rayInvDir, tMin, closestT);
        if ((siblingHit.mask & (1 << siblingLane)) !== 0) {
          closestT = onLeaf(~siblingId, siblingHit.tEnter[siblingLane]!, closestT, parentNode);
        }
      }
    }

    if (!descendedToInternal && bitstack[0] === 0 && bitstack[1] === 0) {
      break;
    }
  }

  return nodesVisited;
}

/**
 * AABB-leaf picking over an `MBVH4NodeInput[]` hierarchy: the hit distance is the leaf box
 * entry distance, not a primitive intersection. Uses zero per-ray array stack allocations.
 */
export function traverseMbvh4Stackless(
  nodes: readonly MBVH4NodeInput[],
  rayOrigin: Vec3,
  rayDir: Vec3,
  tMin = 0,
  tMax = Number.POSITIVE_INFINITY
): Mbvh4TraversalResult {
  assertMbvh4SupportedDepth(nodes);

  let bestT = tMax;
  let bestLeafId = -1;
  let bestLodTier = 3;
  const allHitLeaves: number[] = [];

  const nodesVisited = traverseMbvh4Leaves(
    nodes,
    rayOrigin,
    rayDir,
    tMin,
    tMax,
    (leafId, laneT, closestT, node) => {
      allHitLeaves.push(leafId);
      if (laneT > closestT) return closestT;
      bestT = laneT;
      bestLeafId = leafId;
      bestLodTier = node.lodTier;
      return laneT;
    }
  );

  return {
    hitLeafId: bestLeafId,
    closestT: bestT,
    promotedLodTier: bestLodTier,
    nodesVisited,
    allHitLeaves,
  };
}

/** Outward padding, so f32 storage and flat (zero-thickness) triangles never shrink a box. */
function padBound(value: number, direction: -1 | 1): number {
  return Math.fround(value + direction * Math.max(1e-4, Math.abs(value) * 1e-6));
}

/**
 * Deterministic median-split builder over a triangle soup (9 numbers per triangle).
 * Each leaf lane holds one triangle: `leafId` is the triangle index.
 */
export function buildMbvh4FromTriangles(positions: ArrayLike<number>): MBVH4NodeInput[] {
  if (positions.length % 9 !== 0) {
    throw new RangeError(`MBVH4_TRIANGLE_SOUP_LENGTH:${positions.length}`);
  }
  for (let i = 0; i < positions.length; i++) {
    if (!Number.isFinite(positions[i])) throw new RangeError(`MBVH4_NON_FINITE_POSITION:${i}`);
  }
  const count = positions.length / 9;
  const nodes: MBVH4NodeInput[] = [];
  if (count === 0) return nodes;

  const centroid = (id: number, axis: number): number =>
    positions[id * 9 + axis]! + positions[id * 9 + 3 + axis]! + positions[id * 9 + 6 + axis]!;

  const split = (ids: number[]): [number[], number[]] => {
    let axis = 0;
    let widest = -1;
    for (let a = 0; a < 3; a++) {
      let lo = Infinity;
      let hi = -Infinity;
      for (const id of ids) {
        const c = centroid(id, a);
        if (c < lo) lo = c;
        if (c > hi) hi = c;
      }
      if (hi - lo > widest) {
        widest = hi - lo;
        axis = a;
      }
    }
    const sorted = [...ids].sort((a, b) => centroid(a, axis) - centroid(b, axis) || a - b);
    const mid = sorted.length >> 1;
    return [sorted.slice(0, mid), sorted.slice(mid)];
  };

  const build = (ids: number[], parentIndex: number): number => {
    const groups = ids.length <= 4 ? ids.map((id) => [id]) : split(ids).flatMap(split);
    const nodeIndex = nodes.length;
    const lo = [0, 1, 2].map(() => [0, 0, 0, 0] as [number, number, number, number]);
    const hi = [0, 1, 2].map(() => [0, 0, 0, 0] as [number, number, number, number]);
    const childIndices: [number, number, number, number] = [-1, -1, -1, -1];
    nodes.push({
      bminX: lo[0]!,
      bmaxX: hi[0]!,
      bminY: lo[1]!,
      bmaxY: hi[1]!,
      bminZ: lo[2]!,
      bmaxZ: hi[2]!,
      childIndices,
      parentIndex,
      validChildMask: (1 << groups.length) - 1,
      lodTier: 0,
    });

    groups.forEach((group, lane) => {
      for (let axis = 0; axis < 3; axis++) {
        let min = Infinity;
        let max = -Infinity;
        for (const id of group) {
          for (let corner = 0; corner < 3; corner++) {
            const v = positions[id * 9 + corner * 3 + axis]!;
            if (v < min) min = v;
            if (v > max) max = v;
          }
        }
        lo[axis]![lane] = padBound(min, -1);
        hi[axis]![lane] = padBound(max, 1);
      }
      childIndices[lane] = group.length === 1 ? ~group[0]! : build(group, nodeIndex);
    });
    return nodeIndex;
  };

  build(
    Array.from({ length: count }, (_, i) => i),
    0
  );
  return nodes;
}
