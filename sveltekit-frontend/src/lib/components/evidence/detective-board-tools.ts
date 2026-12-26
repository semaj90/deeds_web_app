/** Pure helpers for the Detective Mode demo node canvas toolbar. */

export interface BoardToolNode {
	id: string;
	title: string;
	type: string;
	x: number;
	y: number;
	w?: number;
}

export interface BoardToolLink {
	from: string;
	to: string;
}

export const DEFAULT_NODE_WIDTH = 280;

/** Add the link, or remove it if the same pair is already linked (either direction). */
export function toggleLink(links: BoardToolLink[], from: string, to: string): BoardToolLink[] {
	if (from === to) return links;
	const without = links.filter(
		(l) => !((l.from === from && l.to === to) || (l.from === to && l.to === from))
	);
	return without.length === links.length ? [...links, { from, to }] : without;
}

/** SVG cable between two cards; null when either end is not on the canvas. */
export function linkPath(nodes: BoardToolNode[], link: BoardToolLink): string | null {
	const a = nodes.find((n) => n.id === link.from);
	const b = nodes.find((n) => n.id === link.to);
	if (!a || !b) return null;
	const ax = a.x + (a.w ?? DEFAULT_NODE_WIDTH) / 2;
	const ay = a.y + 60;
	const bx = b.x + (b.w ?? DEFAULT_NODE_WIDTH) / 2;
	const by = b.y + 60;
	const mid = (ax + bx) / 2;
	return `M ${ax} ${ay} C ${mid} ${ay}, ${mid} ${by}, ${bx} ${by}`;
}

/** Deterministic grid in current node order. Rows use a fixed height; cards are not measured. */
export function autoLayout<T extends BoardToolNode>(nodes: T[], columns = 3, rowHeight = 340): T[] {
	const gap = 40;
	const columnWidth = Math.max(DEFAULT_NODE_WIDTH, ...nodes.map((n) => n.w ?? 0)) + gap;
	return nodes.map((node, i) => ({
		...node,
		x: gap + (i % columns) * columnWidth,
		y: gap + Math.floor(i / columns) * rowHeight
	}));
}

/** The exhibit the "Node" button adds: the selected one, else the first not yet on the canvas. */
export function nextExhibitForCanvas<T extends { id: string }>(
	exhibits: T[],
	nodes: { id: string }[],
	selectedId: string
): T | null {
	const placed = new Set(nodes.map((n) => n.id));
	const free = exhibits.filter((e) => !placed.has(e.id));
	return free.find((e) => e.id === selectedId) ?? free[0] ?? null;
}

function isNode(value: unknown): value is BoardToolNode {
	const n = value as Partial<BoardToolNode> | null;
	return (
		!!n &&
		typeof n.id === 'string' &&
		typeof n.title === 'string' &&
		typeof n.type === 'string' &&
		Number.isFinite(n.x) &&
		Number.isFinite(n.y)
	);
}

/**
 * Merge a saved browser layout into the current board. Built-in nodes keep their content and take
 * only the saved position; saved extra nodes are appended; links to missing nodes are dropped.
 */
export function restoreBoard<T extends BoardToolNode>(
	current: T[],
	saved: { nodes?: unknown; connections?: unknown }
): { nodes: T[]; links: BoardToolLink[] } {
	const savedNodes = (Array.isArray(saved.nodes) ? saved.nodes : []).filter(isNode);
	const byId = new Map(savedNodes.map((n) => [n.id, n]));
	const nodes = current.map((node) => {
		const match = byId.get(node.id);
		return match ? { ...node, x: match.x, y: match.y } : node;
	});
	const known = new Set(nodes.map((n) => n.id));
	for (const extra of savedNodes) {
		if (!known.has(extra.id)) {
			nodes.push(extra as T);
			known.add(extra.id);
		}
	}
	const links = (Array.isArray(saved.connections) ? saved.connections : []).filter(
		(l): l is BoardToolLink =>
			!!l && l.from !== l.to && known.has(l.from) && known.has(l.to)
	);
	return { nodes, links };
}
