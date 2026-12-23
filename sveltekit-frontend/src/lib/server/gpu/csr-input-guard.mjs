/**
 * Validates graph JSON before it reaches native `simdJsonToCSR`, which can
 * terminate Node on non-integer ids and silently accepts other bad input.
 */
const MAX_NODES = 10_000_000;
const isId = (value, limit) => Number.isSafeInteger(value) && value >= 0 && value < limit;
const fail = (reason) => {
	throw new Error(`CSR_INPUT_REJECTED: ${reason}`);
};

export function assertCsrInput(json) {
	const doc = JSON.parse(typeof json === 'string' ? json : Buffer.from(json).toString('utf8'));
	if (doc && !Array.isArray(doc) && Array.isArray(doc.edges)) {
		const declared = doc.numNodes ?? doc.num_nodes;
		if (declared !== undefined && !isId(declared, MAX_NODES + 1)) fail('numNodes');
		const limit = declared ?? MAX_NODES;
		for (const edge of doc.edges) {
			if (!Array.isArray(edge) || edge.length < 2 || edge.length > 3) fail('edge must be [u, v] or [u, v, w]');
			if (!isId(edge[0], limit) || !isId(edge[1], limit)) fail('edge endpoint');
			if (edge.length === 3 && !Number.isFinite(edge[2])) fail('edge weight');
		}
		return;
	}
	const rows = Array.isArray(doc) ? doc : doc?.adjacency;
	if (!Array.isArray(rows) || rows.length > MAX_NODES) fail('expected edges or adjacency');
	for (const row of rows) {
		if (!Array.isArray(row)) fail('adjacency row must be an array');
		for (const entry of row) {
			const [target, weight] = Array.isArray(entry) ? entry : [entry];
			if (!isId(target, rows.length)) fail('neighbor id');
			if (weight !== undefined && !Number.isFinite(weight)) fail('neighbor weight');
		}
	}
}
