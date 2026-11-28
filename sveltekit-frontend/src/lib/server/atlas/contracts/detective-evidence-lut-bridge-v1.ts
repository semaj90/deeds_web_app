/**
 * Detective Mode Evidence Graph (Homeomorphically-Irreducible + BFS Layout)
 * & SSR-to-CSR NES LUT Binary Shorttable Bridge (v1).
 *
 * Bridges:
 * 1. Uploaded evidence observations -> degree-2 path-compressed irreducible tree/graph
 *    with deterministic BFS layer coordinates (`nodesPerLayer`, `(x, y)`).
 * 2. Ranked inquiry/evidence candidates -> compact aligned binary LUT shorttable
 *    (`DLUT` header + `Uint32` ordinals + `Uint16` quantized scores + flags byte)
 *    for bounded SSR -> CSR transfer.
 */
import type { RankedInquiryV1 } from './character-theory-v1.js';

export interface EvidenceGraphNodeInputV1 {
	id: string;
	label: string;
	kind: 'OBSERVATION' | 'HYPOTHESIS' | 'ELEMENT';
}

export interface EvidenceGraphEdgeInputV1 {
	from: string;
	to: string;
	relation: 'SUPPORTS' | 'CONTRADICTS' | 'LINKS';
}

export interface IrreducibleEvidenceNodeV1 extends EvidenceGraphNodeInputV1 {
	degree: number;
	bfsLayer: number;
	x: number;
	y: number;
	contractedPassThroughIds: string[];
}

export interface IrreducibleEvidenceGraphV1 {
	schema: 'atlas.irreducible-evidence-graph.v1';
	rootId: string;
	originalNodeCount: number;
	irreducibleNodeCount: number;
	nodesPerLayer: number[];
	nodes: IrreducibleEvidenceNodeV1[];
	edges: EvidenceGraphEdgeInputV1[];
}

/**
 * Contracts degree-2 pass-through nodes (preserving provenance in `contractedPassThroughIds`)
 * and assigns deterministic BFS-layer coordinates (`bfs_layout` style) from `rootId`.
 */
export function compressEvidenceGraphToIrreducibleV1(input: {
	rootId: string;
	nodes: readonly EvidenceGraphNodeInputV1[];
	edges: readonly EvidenceGraphEdgeInputV1[];
	protectedNodeIds?: readonly string[];
}): IrreducibleEvidenceGraphV1 {
	const nodeMap = new Map<string, EvidenceGraphNodeInputV1>(input.nodes.map((n) => [n.id, n]));
	if (!nodeMap.has(input.rootId)) {
		throw new Error(`IRREDUCIBLE_GRAPH_ROOT_MISSING:${input.rootId}`);
	}
	const protectedSet = new Set<string>(input.protectedNodeIds ?? []);

	const adj = new Map<string, Set<string>>();
	const edgeRel = new Map<string, EvidenceGraphEdgeInputV1['relation']>();
	const edgeKey = (a: string, b: string) => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`);

	for (const id of nodeMap.keys()) adj.set(id, new Set());
	for (const e of input.edges) {
		if (!nodeMap.has(e.from) || !nodeMap.has(e.to) || e.from === e.to) continue;
		adj.get(e.from)!.add(e.to);
		adj.get(e.to)!.add(e.from);
		edgeRel.set(edgeKey(e.from, e.to), e.relation);
	}

	const contractedInto = new Map<string, string[]>();
	for (const id of nodeMap.keys()) contractedInto.set(id, []);

	// Iteratively contract degree-2 pass-through nodes (never contracting the root).
	let changed = true;
	while (changed) {
		changed = false;
		for (const [id, neighbors] of adj.entries()) {
			if (id === input.rootId || protectedSet.has(id) || neighbors.size !== 2) continue;
			const [u, v] = Array.from(neighbors);
			const r1 = edgeRel.get(edgeKey(u, id));
			const r2 = edgeRel.get(edgeKey(v, id));
			if ((r1 === 'SUPPORTS' && r2 === 'CONTRADICTS') || (r1 === 'CONTRADICTS' && r2 === 'SUPPORTS')) {
				continue; // preserve disputed/conflicting boundary nodes
			}
			adj.delete(id);
			adj.get(u)!.delete(id);
			adj.get(v)!.delete(id);
			if (u !== v) {
				adj.get(u)!.add(v);
				adj.get(v)!.add(u);
				if (!edgeRel.has(edgeKey(u, v))) {
					edgeRel.set(edgeKey(u, v), edgeRel.get(edgeKey(u, id)) ?? 'LINKS');
				}
			}
			const carried = contractedInto.get(id) ?? [];
			contractedInto.get(u)!.push(id, ...carried);
			changed = true;
			break;
		}
	}

	// Deterministic BFS from rootId
	const layerOf = new Map<string, number>();
	const queue: string[] = [input.rootId];
	layerOf.set(input.rootId, 0);
	for (let qi = 0; qi < queue.length; qi++) {
		const cur = queue[qi];
		const curLayer = layerOf.get(cur)!;
		const nbrs = Array.from(adj.get(cur) ?? []).sort();
		for (const nxt of nbrs) {
			if (!layerOf.has(nxt)) {
				layerOf.set(nxt, curLayer + 1);
				queue.push(nxt);
			}
		}
	}

	const layers: string[][] = [];
	for (const id of Array.from(adj.keys()).sort()) {
		const lyr = layerOf.get(id) ?? 0;
		while (layers.length <= lyr) layers.push([]);
		layers[lyr].push(id);
	}

	const nodes: IrreducibleEvidenceNodeV1[] = [];
	for (let lyr = 0; lyr < layers.length; lyr++) {
		const ids = layers[lyr];
		for (let idx = 0; idx < ids.length; idx++) {
			const id = ids[idx];
			const meta = nodeMap.get(id)!;
			const x = ids.length === 1 ? 0.5 : (idx + 0.5) / ids.length;
			const y = layers.length <= 1 ? 0.5 : lyr / (layers.length - 1);
			nodes.push({
				...meta,
				degree: adj.get(id)!.size,
				bfsLayer: lyr,
				x: Number(x.toFixed(4)),
				y: Number(y.toFixed(4)),
				contractedPassThroughIds: contractedInto.get(id) ?? [],
			});
		}
	}

	const edges: EvidenceGraphEdgeInputV1[] = [];
	for (const [u, nbrs] of adj.entries()) {
		for (const v of nbrs) {
			if (u < v) {
				edges.push({
					from: u,
					to: v,
					relation: edgeRel.get(edgeKey(u, v)) ?? 'LINKS',
				});
			}
		}
	}

	return {
		schema: 'atlas.irreducible-evidence-graph.v1',
		rootId: input.rootId,
		originalNodeCount: input.nodes.length,
		irreducibleNodeCount: nodes.length,
		nodesPerLayer: layers.map((l) => l.length),
		nodes,
		edges,
	};
}

const DLUT_MAGIC_0 = 0x44; // 'D'
const DLUT_MAGIC_1 = 0x4c; // 'L'
const DLUT_MAGIC_2 = 0x55; // 'U'
const DLUT_MAGIC_3 = 0x54; // 'T'
const DLUT_HEADER_BYTES = 8;
const DLUT_RECORD_BYTES = 8; // 4B uint32 ordinal + 2B uint16 score + 1B flags + 1B reserved (8B aligned)
export const MAX_DLUT_BYTES_V1 = 262_144; // 256 KiB cap

export interface DecodedLutRecordV1 {
	ordinal: number;
	quantizedScore: number;
	requiresHumanApproval: boolean;
	prerequisiteVerifyAction: boolean;
}

/**
 * Packs ranked inquiry candidates into an 8-byte-aligned binary NES-style LUT shorttable (`DLUT`).
 * Suitable for compact SSR-to-CSR payload transfer.
 */
export function packDetectiveLutShorttableV1(
	ranked: readonly RankedInquiryV1[],
): Uint8Array {
	const count = ranked.length;
	const totalBytes = DLUT_HEADER_BYTES + count * DLUT_RECORD_BYTES;
	if (totalBytes > MAX_DLUT_BYTES_V1) {
		throw new Error(`DLUT_BYTE_BUDGET_EXCEEDED:${totalBytes}>${MAX_DLUT_BYTES_V1}`);
	}
	const buf = new ArrayBuffer(totalBytes);
	const u8 = new Uint8Array(buf);
	const view = new DataView(buf);

	u8[0] = DLUT_MAGIC_0;
	u8[1] = DLUT_MAGIC_1;
	u8[2] = DLUT_MAGIC_2;
	u8[3] = DLUT_MAGIC_3;
	view.setUint16(4, 1, true); // version = 1
	view.setUint16(6, count, true);

	for (let i = 0; i < count; i++) {
		const item = ranked[i];
		const base = DLUT_HEADER_BYTES + i * DLUT_RECORD_BYTES;
		const clamped = Math.max(0, Math.min(1, item.utilityScore));
		const q16 = Math.round(clamped * 65535);
		const flags =
			(item.requiresHumanApproval ? 1 : 0) |
			(item.prerequisiteVerifyAction ? 2 : 0);

		view.setUint32(base, i, true);
		view.setUint16(base + 4, q16, true);
		u8[base + 6] = flags;
		u8[base + 7] = 0;
	}
	return u8;
}

export function unpackDetectiveLutShorttableV1(bytes: Uint8Array): {
	version: number;
	records: DecodedLutRecordV1[];
} {
	if (bytes.byteLength < DLUT_HEADER_BYTES) {
		throw new Error('DLUT_TRUNCATED_HEADER');
	}
	if (
		bytes[0] !== DLUT_MAGIC_0 ||
		bytes[1] !== DLUT_MAGIC_1 ||
		bytes[2] !== DLUT_MAGIC_2 ||
		bytes[3] !== DLUT_MAGIC_3
	) {
		throw new Error('DLUT_INVALID_MAGIC');
	}
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const version = view.getUint16(4, true);
	const count = view.getUint16(6, true);
	if (bytes.byteLength !== DLUT_HEADER_BYTES + count * DLUT_RECORD_BYTES) {
		throw new Error('DLUT_LENGTH_MISMATCH');
	}

	const records: DecodedLutRecordV1[] = [];
	for (let i = 0; i < count; i++) {
		const base = DLUT_HEADER_BYTES + i * DLUT_RECORD_BYTES;
		const ordinal = view.getUint32(base, true);
		const q16 = view.getUint16(base + 4, true);
		const flags = bytes[base + 6];
		records.push({
			ordinal,
			quantizedScore: Number((q16 / 65535).toFixed(6)),
			requiresHumanApproval: (flags & 1) !== 0,
			prerequisiteVerifyAction: (flags & 2) !== 0,
		});
	}
	return { version, records };
}
