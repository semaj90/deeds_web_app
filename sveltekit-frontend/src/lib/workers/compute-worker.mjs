/**
 * Compute Worker — runs CPU-bound tasks off the main event loop.
 *
 * Handles: kmeans, som, forensics, silhouette, similarity, langextract.extract
 *           chunk, hash, metadata, qdrant_payload
 *
 * Protocol: receives { taskId, type, payload }, sends back { taskId, result } or { taskId, error }
 */

import { parentPort } from 'worker_threads';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertCsrInput } from '../server/gpu/csr-input-guard.mjs';

const require = createRequire(import.meta.url);
const __dirname = dirname(fileURLToPath(import.meta.url));

let nativeBridge = null;
function getNativeBridge() {
	if (nativeBridge !== null) return nativeBridge;
	const candidates = [
		process.env.TENSORRT_BRIDGE_NODE_PATH,
		resolve(__dirname, '../../../../simd-bridge/cpp/build-x64-fallback/Release/tensorrt_bridge.node'),
		resolve(__dirname, '../../../../simd-bridge/cpp/build-x64-cuda/Release/tensorrt_bridge.node'),
		resolve(__dirname, '../../../../simd-bridge/cpp/build/Release/tensorrt_bridge.node')
	].filter(Boolean);

	for (const p of candidates) {
		try {
			if (existsSync(p)) {
				nativeBridge = require(p);
				break;
			}
		} catch {
			// continue
		}
	}
	return nativeBridge;
}

let atlasNativeCore = null;
let atlasNativeCoreLoadAttempted = false;
function getAtlasNativeCore() {
	if (atlasNativeCoreLoadAttempted) return atlasNativeCore;
	atlasNativeCoreLoadAttempted = true;
	const explicitPath = process.env.ATLAS_NATIVE_CORE_NODE_PATH;
	const candidates = explicitPath
		? [explicitPath]
		: process.platform === 'win32'
			? [
				resolve(__dirname, '../../../../packages/atlas-native-core/build/Release/atlas_native_core.node'),
				resolve(__dirname, '../../../../packages/atlas-native-core/build/atlas_native_core.node'),
			]
			: [resolve(__dirname, '../../../../packages/atlas-native-core/build/atlas_native_core.node')];
	for (const addonPath of candidates) {
		if (!existsSync(addonPath)) continue;
		try {
			const addon = require(addonPath);
			if (typeof addon.scoreHamming128Batch === 'function'
				|| typeof addon.radixSortSomCandidateIndicesV1 === 'function') {
				atlasNativeCore = addon;
				break;
			}
		} catch {
			// Continue to the next platform-specific build location.
		}
	}
	return atlasNativeCore;
}

// ═══════════════════════════════════════════════════════════════
// MATH PRIMITIVES
// ═══════════════════════════════════════════════════════════════

function euclideanDistance(a, b) {
	let sum = 0;
	for (let i = 0; i < a.length; i++) {
		const d = a[i] - b[i];
		sum += d * d;
	}
	return Math.sqrt(sum);
}

// ═══════════════════════════════════════════════════════════════
// K-MEANS CLUSTERING
// ═══════════════════════════════════════════════════════════════

function kmeansInit(data, k) {
	const centroids = [];
	const indices = new Set();
	const firstIdx = Math.floor(Math.random() * data.length);
	centroids.push([...data[firstIdx]]);
	indices.add(firstIdx);

	for (let c = 1; c < k; c++) {
		const distances = new Float32Array(data.length);
		for (let i = 0; i < data.length; i++) {
			if (indices.has(i)) { distances[i] = 0; continue; }
			let minDist = Infinity;
			for (const centroid of centroids) {
				const d = euclideanDistance(data[i], centroid);
				if (d < minDist) minDist = d;
			}
			distances[i] = minDist * minDist;
		}
		const sumDist = distances.reduce((a, b) => a + b, 0);
		if (sumDist === 0) {
			let randIdx;
			do { randIdx = Math.floor(Math.random() * data.length); } while (indices.has(randIdx));
			centroids.push([...data[randIdx]]);
			indices.add(randIdx);
		} else {
			let cum = 0;
			const threshold = Math.random() * sumDist;
			for (let i = 0; i < data.length; i++) {
				if (!indices.has(i)) {
					cum += distances[i];
					if (cum >= threshold) {
						centroids.push([...data[i]]);
						indices.add(i);
						break;
					}
				}
			}
		}
	}
	return centroids;
}

function kmeansAssign(data, centroids) {
	const assignments = new Array(data.length);
	for (let i = 0; i < data.length; i++) {
		let minDist = Infinity;
		let best = 0;
		for (let c = 0; c < centroids.length; c++) {
			const d = euclideanDistance(data[i], centroids[c]);
			if (d < minDist) { minDist = d; best = c; }
		}
		assignments[i] = best;
	}
	return assignments;
}

function kmeansUpdate(data, assignments, k, dims) {
	const centroids = Array.from({ length: k }, () => new Array(dims).fill(0));
	const counts = new Array(k).fill(0);
	for (let i = 0; i < data.length; i++) {
		const c = assignments[i];
		counts[c]++;
		for (let d = 0; d < dims; d++) centroids[c][d] += data[i][d];
	}
	for (let c = 0; c < k; c++) {
		if (counts[c] > 0) {
			for (let d = 0; d < centroids[c].length; d++) centroids[c][d] /= counts[c];
		}
	}
	return centroids;
}

function centroidShift(old, cur) {
	let sum = 0;
	for (let c = 0; c < old.length; c++) {
		for (let d = 0; d < old[c].length; d++) {
			const diff = old[c][d] - cur[c][d];
			sum += diff * diff;
		}
	}
	return Math.sqrt(sum);
}

function computeInertia(data, assignments, centroids) {
	let inertia = 0;
	for (let i = 0; i < data.length; i++) {
		const d = euclideanDistance(data[i], centroids[assignments[i]]);
		inertia += d * d;
	}
	return inertia;
}

function computeSilhouette(data, assignments, k) {
	const groups = Array.from({ length: k }, () => []);
	for (let i = 0; i < data.length; i++) groups[assignments[i]].push(i);

	const scores = new Array(data.length);
	for (let i = 0; i < data.length; i++) {
		const cluster = assignments[i];
		const members = groups[cluster];
		let a = 0;
		if (members.length > 1) {
			for (const j of members) { if (i !== j) a += euclideanDistance(data[i], data[j]); }
			a /= members.length - 1;
		}
		let bMin = Infinity;
		for (let c = 0; c < k; c++) {
			if (c === cluster || groups[c].length === 0) continue;
			let bSum = 0;
			for (const j of groups[c]) bSum += euclideanDistance(data[i], data[j]);
			bMin = Math.min(bMin, bSum / groups[c].length);
		}
		if (bMin === Infinity) { scores[i] = 0; }
		else { const denom = Math.max(a, bMin); scores[i] = denom > 0 ? (bMin - a) / denom : 0; }
	}
	return { scores, mean: scores.reduce((a, b) => a + b, 0) / data.length };
}

function runKMeans({ embeddings, k = 15, maxIterations = 100, epsilon = 1e-4 }) {
	if (embeddings.length === 0) throw new Error('Empty dataset');
	const actualK = Math.min(k, Math.max(1, embeddings.length - 1));
	const dims = embeddings[0].length;
	let centroids = kmeansInit(embeddings, actualK);
	let assignments = kmeansAssign(embeddings, centroids);
	let iterations = 0;
	while (iterations < maxIterations) {
		const newCentroids = kmeansUpdate(embeddings, assignments, actualK, dims);
		const shift = centroidShift(centroids, newCentroids);
		centroids = newCentroids;
		assignments = kmeansAssign(embeddings, centroids);
		iterations++;
		if (shift < epsilon) break;
	}
	const inertia = computeInertia(embeddings, assignments, centroids);
	const sil = computeSilhouette(embeddings, assignments, actualK);
	return { clusters: assignments, centroids, silhouetteScore: sil.mean, iterations, inertia };
}

// ═══════════════════════════════════════════════════════════════
// SOM (SELF-ORGANIZING MAP)
// ═══════════════════════════════════════════════════════════════

function runSOM({ embeddings, gridWidth = 5, gridHeight = 5, maxIterations = 100, learningRate = 0.5, radius }) {
	if (embeddings.length === 0) throw new Error('Empty dataset');
	const dims = embeddings[0].length;
	const initRadius = radius ?? Math.sqrt(gridWidth * gridWidth + gridHeight * gridHeight) / 2;

	// Init grid with random weights
	const grid = [];
	for (let x = 0; x < gridWidth; x++) {
		grid[x] = [];
		for (let y = 0; y < gridHeight; y++) {
			const w = new Array(dims);
			for (let d = 0; d < dims; d++) w[d] = Math.random() * 0.1 - 0.05;
			grid[x][y] = w;
		}
	}

	function findBMU(input) {
		let minD = Infinity, bx = 0, by = 0;
		for (let x = 0; x < gridWidth; x++) {
			for (let y = 0; y < gridHeight; y++) {
				const d = euclideanDistance(input, grid[x][y]);
				if (d < minD) { minD = d; bx = x; by = y; }
			}
		}
		return [bx, by];
	}

	// Training
	for (let iter = 0; iter < maxIterations; iter++) {
		const progress = iter / maxIterations;
		const lr = learningRate * (1 - progress);
		const r = initRadius * (1 - progress);
		const rSq = r * r;

		// Shuffle indices
		const indices = Array.from({ length: embeddings.length }, (_, i) => i);
		for (let i = indices.length - 1; i > 0; i--) {
			const j = Math.floor(Math.random() * (i + 1));
			[indices[i], indices[j]] = [indices[j], indices[i]];
		}

		for (const idx of indices) {
			const input = embeddings[idx];
			const [bx, by] = findBMU(input);
			for (let x = 0; x < gridWidth; x++) {
				for (let y = 0; y < gridHeight; y++) {
					const gdist = Math.abs(x - bx) + Math.abs(y - by);
					const influence = Math.exp(-(gdist * gdist) / (2 * rSq));
					if (influence < 0.001) continue;
					for (let d = 0; d < dims; d++) {
						grid[x][y][d] += lr * influence * (input[d] - grid[x][y][d]);
					}
				}
			}
		}
	}

	// Assign clusters
	const clusters = [];
	let totalQE = 0, topoErrors = 0;
	for (const input of embeddings) {
		const [bx, by] = findBMU(input);
		clusters.push(by * gridWidth + bx);
		totalQE += euclideanDistance(input, grid[bx][by]);
		// Topographic error
		let secD = Infinity, sx = 0, sy = 0;
		for (let x = 0; x < gridWidth; x++) {
			for (let y = 0; y < gridHeight; y++) {
				if (x === bx && y === by) continue;
				const d = euclideanDistance(input, grid[x][y]);
				if (d < secD) { secD = d; sx = x; sy = y; }
			}
		}
		if (Math.abs(bx - sx) + Math.abs(by - sy) > 1) topoErrors++;
	}

	return {
		clusters,
		grid,
		gridWidth,
		gridHeight,
		quantizationError: totalQE / embeddings.length,
		iterations: maxIterations,
		topographicError: topoErrors / embeddings.length,
	};
}

// ═══════════════════════════════════════════════════════════════
// FORENSICS (REGEX PATTERN DETECTION)
// ═══════════════════════════════════════════════════════════════

const LEGAL_KEYWORDS = [
	{ re: 'non[-\\s]?compete', type: 'non_compete', severity: 'medium', desc: 'Non-compete clause' },
	{ re: 'arbitration', type: 'arbitration', severity: 'medium', desc: 'Arbitration mentioned' },
	{ re: 'indemnif(?:y|ication)', type: 'indemnification', severity: 'medium', desc: 'Indemnification' },
	{ re: 'attorney[- ]client', type: 'attorney_client', severity: 'medium', desc: 'Attorney-client privilege' },
	{ re: 'work product', type: 'work_product', severity: 'medium', desc: 'Work product doctrine' },
	{ re: 'settlement', type: 'settlement', severity: 'medium', desc: 'Settlement mentioned' },
	{ re: 'deposition', type: 'deposition', severity: 'low', desc: 'Deposition mentioned' },
	{ re: 'testimony', type: 'testimony', severity: 'low', desc: 'Testimony mentioned' },
	{ re: 'plaintiff', type: 'plaintiff', severity: 'low', desc: 'Plaintiff mentioned' },
	{ re: 'defendant', type: 'defendant', severity: 'low', desc: 'Defendant mentioned' },
	{ re: 'indictment', type: 'indictment', severity: 'medium', desc: 'Indictment mentioned' },
	{ re: 'subpoena', type: 'subpoena', severity: 'medium', desc: 'Subpoena mentioned' },
	{ re: 'warrant', type: 'warrant', severity: 'medium', desc: 'Warrant mentioned' },
	{ re: 'probable cause', type: 'probable_cause', severity: 'medium', desc: 'Probable cause' },
	{ re: 'confidential(?:ity)?', type: 'confidential', severity: 'low', desc: 'Confidentiality' },
	{ re: 'privileged', type: 'privileged', severity: 'low', desc: 'Privileged communication' },
	{ re: 'termination', type: 'termination', severity: 'low', desc: 'Termination mentioned' },
];
const COMPILED_KEYWORDS = LEGAL_KEYWORDS.map((kw) => ({
	...kw,
	compiled: new RegExp('\\b' + kw.re + '\\b', 'i'),
}));

function runForensics({ text }) {
	if (!text || text.trim().length === 0) return [];
	const flags = [];

	// PII: SSN
	const ssnMatches = Array.from(text.matchAll(/\b\d{3}-\d{2}-\d{4}\b/g)).slice(0, 20).map((m) => m[0]);
	if (ssnMatches.length > 0 || /\b(?:ssn|social security number)\b/i.test(text)) {
		flags.push({ type: 'PII_SSN', description: 'Document may contain Social Security Numbers', severity: 'high', metadata: { matches: ssnMatches } });
	}

	// PII: Credit card
	const ccMatches = Array.from(text.matchAll(/\b(?:\d[ -]*?){13,19}\b/g)).slice(0, 20).map((m) => m[0]).filter((s) => {
		const digits = s.replace(/\D/g, '');
		return digits.length >= 13 && digits.length <= 19;
	});
	if (ccMatches.length > 0) {
		flags.push({ type: 'PII_CREDIT_CARD', description: 'Document may contain credit card numbers', severity: 'high', metadata: { matches: ccMatches } });
	}

	// PII: Banking
	if (/\b(?:routing|account)\s*(?:number|no\.?)\b/i.test(text)) {
		flags.push({ type: 'PII_BANKING', description: 'Possible banking details', severity: 'medium' });
	}

	// Emails
	const emails = text.match(/[\w.-]+@[\w.-]+\.[A-Za-z]{2,6}/g);
	if (emails && emails.length > 5) {
		flags.push({ type: 'many_emails', description: `Contains ${emails.length} email addresses`, severity: 'medium', metadata: { count: emails.length } });
	}

	// Phones
	const phones = text.match(/(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/g);
	if (phones && phones.length > 3) {
		flags.push({ type: 'many_phones', description: `Contains ${phones.length} phone numbers`, severity: 'medium', metadata: { count: phones.length } });
	}

	// Dates
	const dates = text.match(/\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b/g);
	if (dates && dates.length > 5) {
		flags.push({ type: 'date_cluster', description: `Contains ${dates.length} dates`, severity: 'low', metadata: { count: dates.length } });
	}

	// Legal keywords
	const found = [];
	for (const kw of COMPILED_KEYWORDS) {
		if (kw.compiled.test(text)) found.push({ type: kw.type, desc: kw.desc, severity: kw.severity });
	}
	if (found.length > 0) {
		const maxSev = found.some((k) => k.severity === 'high') ? 'high' : found.some((k) => k.severity === 'medium') ? 'medium' : 'low';
		flags.push({ type: 'legal_keywords', description: `Contains ${found.length} legal term(s): ${found.map((k) => k.type).join(', ')}`, severity: maxSev, metadata: { keywords: found } });
	}

	// Large dollar amounts
	const amounts = text.match(/\$[\d,]+(?:\.\d{2})?/g);
	if (amounts) {
		const large = amounts.filter((a) => parseFloat(a.replace(/[$,]/g, '')) >= 10000);
		if (large.length > 0) {
			flags.push({ type: 'large_amounts', description: `${large.length} amount(s) >= $10,000`, severity: 'medium', metadata: { amounts: large } });
		}
	}

	// Driver's license
	if (/\b(?:driver'?s?\s*license|DL|state\s*ID)\s*(?:no\.?|number|#)?\s*:?\s*[A-Z]?\d{5,12}\b/i.test(text)) {
		flags.push({ type: 'PII_DRIVERS_LICENSE', description: "Possible driver's license", severity: 'high' });
	}

	// Passport
	if (/\bpassport\s*(?:no\.?|number|#)?\s*:?\s*[A-Z]?\d{6,9}\b/i.test(text)) {
		flags.push({ type: 'PII_PASSPORT', description: 'Possible passport number', severity: 'high' });
	}

	// Sealed
	if (/\bunder\s+seal\b|\bsealed\b|\bFILED\s+UNDER\s+SEAL\b/i.test(text)) {
		flags.push({ type: 'sealed_document', description: 'Document may be under seal', severity: 'high' });
	}

	// Expungement
	if (/\bexpung(?:e|ed|ement)\b/i.test(text)) {
		flags.push({ type: 'expungement', description: 'Expungement reference', severity: 'medium' });
	}

	return flags;
}

// ═══════════════════════════════════════════════════════════════
// BATCH COSINE SIMILARITY — cache-blocked CPU fallback
//
// TILE = 128 floats (512 bytes) — fits comfortably in L2 D-cache.
// Inner loop unrolled 8× for SIMD auto-vectorization.
//
// SharedArrayBuffer protocol (zero-copy IPC):
//   payload.sharedQuery   → SharedArrayBuffer (dim floats, query vector)
//   payload.sharedCorpus  → SharedArrayBuffer (n * dim floats, candidate pool)
//   payload.sharedScores  → SharedArrayBuffer (n floats, output — written by worker)
//   payload.n             → number of candidates
//   payload.dim           → vector dimension (typically 768)
//
// If sharedQuery/sharedCorpus are absent, falls back to plain arrays.
// ═══════════════════════════════════════════════════════════════

const TILE = 128;

function runSimilarity({ sharedQuery, sharedCorpus, sharedScores, query, corpus, n, dim }) {
	// Zero-copy path: caller passed SharedArrayBuffers (no serialization overhead)
	const q = sharedQuery
		? new Float32Array(sharedQuery)
		: new Float32Array(query);
	const C = sharedCorpus
		? new Float32Array(sharedCorpus)
		: new Float32Array(corpus);
	const scores = sharedScores
		? new Float32Array(sharedScores) // write in-place, zero-copy return
		: new Float32Array(n);

	// Pre-compute query L2 norm (single pass, cache-warm)
	let qNormSq = 0;
	for (let d = 0; d < dim; d++) qNormSq += q[d] * q[d];
	const qNorm = Math.sqrt(qNormSq) || 1e-12;

	// Score each candidate
	for (let i = 0; i < n; i++) {
		const off = i * dim;

		// Candidate L2 norm + dot product in blocked passes (L2-cache-friendly)
		let dot = 0;
		let cNormSq = 0;

		for (let b = 0; b < dim; b += TILE) {
			const end = Math.min(b + TILE, dim);

			// Unrolled 8× within the tile
			let k = b;
			for (; k + 8 <= end; k += 8) {
				const c0 = C[off + k],     c1 = C[off + k + 1], c2 = C[off + k + 2], c3 = C[off + k + 3];
				const c4 = C[off + k + 4], c5 = C[off + k + 5], c6 = C[off + k + 6], c7 = C[off + k + 7];
				dot     += q[k]*c0     + q[k+1]*c1 + q[k+2]*c2 + q[k+3]*c3
				         + q[k+4]*c4  + q[k+5]*c5 + q[k+6]*c6 + q[k+7]*c7;
				cNormSq += c0*c0 + c1*c1 + c2*c2 + c3*c3 + c4*c4 + c5*c5 + c6*c6 + c7*c7;
			}
			for (; k < end; k++) {
				dot     += q[k] * C[off + k];
				cNormSq += C[off + k] * C[off + k];
			}
		}

		scores[i] = dot / (qNorm * (Math.sqrt(cNormSq) || 1e-12));
	}

	// If using SharedArrayBuffer, scores are already written — return n + dim for ack
	return sharedScores ? { n, dim, shared: true } : { scores: Array.from(scores), n, dim };
}

// ═══════════════════════════════════════════════════════════════
// MESSAGE HANDLER
// ═══════════════════════════════════════════════════════════════

// Inline regex-based langextract — duplicated from native.ts to keep this worker
// self-contained (no TS resolver inside worker_threads). Kept in sync via the
// langextract-native unit tests.
const LE_PATTERNS = [
	{ type: 'citation',   re: /\b(\d{1,4})\s+(U\.?S\.?|F\.?\d?d?|S\.?\s*Ct\.?|L\.?\s*Ed\.?\s*\d?d?|N\.?E\.?\d?d?|N\.?W\.?\d?d?|S\.?E\.?\d?d?|S\.?W\.?\d?d?|P\.?\d?d?|A\.?\d?d?)\s+(\d{1,5})(?:\s*\((\d{4})\))?/g, conf: 0.95 },
	{ type: 'statute',    re: /\b(\d{1,3})\s+(U\.?S\.?C\.?|C\.?F\.?R\.?)\s*§+\s*(\d+(?:[a-z](?:-\d+)?)?(?:\([a-z0-9]+\))*)/gi, conf: 0.95 },
	{ type: 'case_name',  re: /\b([A-Z][A-Za-z.&'-]+(?:\s+[A-Z][A-Za-z.&'-]+){0,3})\s+v\.?\s+([A-Z][A-Za-z.&'-]+(?:\s+[A-Z][A-Za-z.&'-]+){0,3})\b/g, conf: 0.85 },
	{ type: 'monetary',   re: /\$\s?\d{1,3}(?:,\d{3})*(?:\.\d+)?\s*(?:million|billion|thousand|M|B|K)?\b/gi, conf: 0.90 },
	{ type: 'date',       re: /\b\d{4}-\d{2}-\d{2}\b|\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},?\s+\d{4}\b/g, conf: 0.95 },
	{ type: 'person',     re: /\b(?:Justice|Judge|Chief Justice|Senator|Representative|Attorney General|Mr\.|Ms\.|Mrs\.|Dr\.|Prof\.)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)/g, conf: 0.80 },
	{ type: 'organization', re: /\b(?:ACLU|FBI|CIA|DOJ|EPA|FTC|SEC|IRS|DEA|ATF|Department\s+of\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*)\b/g, conf: 0.85 },
];

function runLangExtract({ text, documentId, documentType }) {
	const entities = [];
	const seen = new Set();
	for (const { type, re, conf } of LE_PATTERNS) {
		re.lastIndex = 0;
		let m;
		let count = 0;
		while ((m = re.exec(text)) !== null && count < 50) {
			const start = m.index;
			const end = start + m[0].length;
			const key = `${type}:${start}:${end}`;
			if (seen.has(key)) continue;
			seen.add(key);
			entities.push({ type, text: m[0], start, end, confidence: conf });
			count++;
		}
	}
	entities.sort((a, b) => a.start - b.start || a.type.localeCompare(b.type));
	return {
		doc_id: documentId,
		documentType,
		sections: [],   // Section detection stays on main thread (heuristic is cheap)
		entities,
		extraction_confidence: entities.length > 0 ? 0.85 : 0.4,
	};
}

// ═══════════════════════════════════════════════════════════════
// INDEXER PIPELINE TASKS (chunk / hash / metadata / qdrant_payload)
// ═══════════════════════════════════════════════════════════════

/**
 * Split file text into overlapping chunks for embedding.
 * Uses line-count boundaries with a sliding window to keep context.
 *
 * Input:  { text, filePath, maxLines?, overlap? }
 * Output: Array<{ text, startLine, endLine, chunkIndex, sizeBytes }>
 */
function runChunk({ text, filePath, maxLines = 80, overlap = 10 }) {
	if (!text || typeof text !== 'string') return [];
	const lines = text.split('\n');
	const total = lines.length;
	const chunks = [];
	let idx = 0;

	for (let start = 0; start < total; start += maxLines - overlap) {
		const end = Math.min(start + maxLines, total);
		const slice = lines.slice(start, end).join('\n');
		if (slice.trim().length === 0) continue;
		chunks.push({
			text: slice,
			startLine: start,
			endLine: end - 1,
			chunkIndex: idx++,
			sizeBytes: Buffer.byteLength(slice, 'utf8'),
			filePath,
		});
		if (end >= total) break;
	}
	return chunks;
}

/**
 * Compute SHA-256 hex digest of content.
 *
 * Input:  { text }
 * Output: { hash }
 */
function runHash({ text }) {
	const hash = createHash('sha256').update(text ?? '', 'utf8').digest('hex');
	return { hash };
}

function runHamming128Proposal({ query, packedCandidates, candidateOrdinals }) {
	if (!(query instanceof Uint8Array) || query.byteLength !== 16
		|| !(packedCandidates instanceof Uint8Array)
		|| !(candidateOrdinals instanceof Uint32Array)
		|| packedCandidates.byteLength !== candidateOrdinals.length * 16
		|| candidateOrdinals.length > 4096) {
		throw new Error('HAMMING128_PROPOSAL_SHAPE_INVALID');
	}
	let distances;
	let backend;
	const addon = getAtlasNativeCore();
	if (addon) {
		const result = addon.scoreHamming128Batch(query, packedCandidates);
		if (result?.schema !== 'atlas.hamming128.batch-result.v1'
			|| result?.authority !== 'PROPOSAL_ONLY'
			|| result?.candidateCount !== candidateOrdinals.length
			|| !(result?.distances instanceof Uint16Array)
			|| result.distances.length !== candidateOrdinals.length) {
			throw new Error('HAMMING128_NATIVE_RESULT_INVALID');
		}
		distances = result.distances;
		backend = result.backend.startsWith('avx2') ? 'AVX2'
			: result.backend.startsWith('avx512') ? 'AVX512' : 'SCALAR';
	} else {
		distances = new Uint16Array(candidateOrdinals.length);
		for (let candidateIndex = 0; candidateIndex < candidateOrdinals.length; candidateIndex += 1) {
			let distance = 0;
			const offset = candidateIndex * 16;
			for (let byteIndex = 0; byteIndex < 16; byteIndex += 1) {
				let value = query[byteIndex] ^ packedCandidates[offset + byteIndex];
				while (value !== 0) {
					distance += 1;
					value &= value - 1;
				}
			}
			distances[candidateIndex] = distance;
		}
		backend = 'SCALAR';
	}
	return {
		schema: 'atlas.hamming128.worker-result.v1',
		authority: 'PROPOSAL_ONLY',
		backend,
		candidateOrdinals,
		distances,
	};
}

function runSomRadixOrderProposal({ kmeansClusterIds, somBmuIds, candidateOrdinals }) {
	if (!(kmeansClusterIds instanceof Uint16Array)
		|| !(somBmuIds instanceof Uint16Array)
		|| !(candidateOrdinals instanceof Uint32Array)) {
		throw new Error('SOM_RADIX_ARRAY_TYPES_INVALID');
	}
	const count = kmeansClusterIds.length;
	if (somBmuIds.length !== count || candidateOrdinals.length !== count) {
		throw new Error('SOM_RADIX_ARRAY_LENGTH_MISMATCH');
	}
	if (count > 65_536) throw new Error('SOM_RADIX_CANDIDATE_LIMIT_EXCEEDED');
	const seenOrdinals = new Set();
	for (let index = 0; index < count; index += 1) {
		if (somBmuIds[index] >= 400) throw new Error('SOM_BMU_ID_OUT_OF_RANGE');
		if (seenOrdinals.has(candidateOrdinals[index])) {
			throw new Error('SOM_RADIX_CANDIDATE_ORDINALS_MUST_BE_UNIQUE');
		}
		seenOrdinals.add(candidateOrdinals[index]);
	}
	const addon = getAtlasNativeCore();
	let sourceIndices;
	let backend = 'JS_REFERENCE';
	if (typeof addon?.radixSortSomCandidateIndicesV1 === 'function') {
		sourceIndices = addon.radixSortSomCandidateIndicesV1(kmeansClusterIds, somBmuIds, candidateOrdinals);
		backend = 'NAPI_RADIX';
	} else {
		const indices = Array.from({ length: count }, (_, index) => index);
		indices.sort((left, right) => kmeansClusterIds[left] - kmeansClusterIds[right]
			|| somBmuIds[left] - somBmuIds[right]
			|| candidateOrdinals[left] - candidateOrdinals[right]);
		sourceIndices = Uint32Array.from(indices);
	}
	if (!(sourceIndices instanceof Uint32Array) || sourceIndices.length !== count) {
		throw new Error('SOM_RADIX_NATIVE_RESULT_SHAPE_INVALID');
	}
	const resultSeen = new Uint8Array(count);
	const sortedCandidateOrdinals = new Uint32Array(count);
	for (let out = 0; out < count; out += 1) {
		const sourceIndex = sourceIndices[out];
		if (sourceIndex >= count || resultSeen[sourceIndex] !== 0) {
			throw new Error('SOM_RADIX_NATIVE_RESULT_PERMUTATION_INVALID');
		}
		resultSeen[sourceIndex] = 1;
		sortedCandidateOrdinals[out] = candidateOrdinals[sourceIndex];
	}
	return {
		schema: 'atlas.som-radix-order.worker-result.v1',
		authority: 'PROPOSAL_ONLY',
		backend: count === 0 ? 'EMPTY' : backend,
		sourceIndices,
		sortedCandidateOrdinals,
	};
}

/**
 * Extract lightweight metadata envelope from source text.
 * Regex-based (no AST) — runs ~1ms for a 1000-line file.
 *
 * Input:  { text, filePath }
 * Output: { imports, exports, lineCount, sizeBytes, language, hasDefaultExport, hasTypes }
 */
function runMetadata({ text, filePath }) {
	if (!text || typeof text !== 'string') {
		return { imports: [], exports: [], lineCount: 0, sizeBytes: 0, language: 'unknown', hasDefaultExport: false, hasTypes: false };
	}

	const ext = (filePath ?? '').split('.').pop()?.toLowerCase() ?? '';
	const language = ext === 'ts' || ext === 'tsx' ? 'typescript'
	               : ext === 'js' || ext === 'mjs' || ext === 'cjs' ? 'javascript'
	               : ext === 'svelte' ? 'svelte'
	               : ext === 'py' ? 'python'
	               : 'unknown';

	const lines = text.split('\n');
	const imports = [];
	const exports = [];
	let hasDefaultExport = false;
	let hasTypes = false;

	// Import extraction: covers static ESM + require
	const importRe = /(?:import\s+(?:type\s+)?(?:[\w*{},\s]+\s+from\s+)?['"]([^'"]+)['"]|require\s*\(\s*['"]([^'"]+)['"]\s*\))/g;
	let m;
	const seen = new Set();
	while ((m = importRe.exec(text)) !== null) {
		const mod = m[1] || m[2];
		if (mod && !seen.has(mod)) { seen.add(mod); imports.push(mod); }
		if (imports.length >= 200) break;
	}

	// Export extraction: named + default
	const exportRe = /^export\s+(?:async\s+)?(?:function|class|const|let|var|type|interface|enum)\s+(\w+)/gm;
	const expSeen = new Set();
	while ((m = exportRe.exec(text)) !== null) {
		if (!expSeen.has(m[1])) { expSeen.add(m[1]); exports.push(m[1]); }
	}
	hasDefaultExport = /export\s+default\s/.test(text);
	hasTypes = /^export\s+(?:type|interface)\s/m.test(text) || /:\s*(?:string|number|boolean|void|Record|Array|Promise)\b/.test(text);

	return {
		imports,
		exports,
		lineCount: lines.length,
		sizeBytes: Buffer.byteLength(text, 'utf8'),
		language,
		hasDefaultExport,
		hasTypes,
	};
}

/**
 * Build a Qdrant-ready payload object from a chunk + metadata envelope.
 * Normalises field names to match existing codebase_chunks_768 payload schema.
 *
 * Input:  { chunk: { text, startLine, endLine, chunkIndex, filePath }, metadata, contentHash }
 * Output: Qdrant payload Record<string, unknown>
 */
function runQdrantPayload({ chunk, metadata, contentHash }) {
	const { text, startLine, endLine, chunkIndex, filePath } = chunk ?? {};
	const {
		imports = [], exports: exps = [], lineCount = 0, sizeBytes = 0,
		language = 'unknown', hasDefaultExport = false, hasTypes = false,
	} = metadata ?? {};

	// Derive relative path: strip leading slash or drive letter
	const relative = (filePath ?? '').replace(/^[A-Za-z]:[/\\]/, '').replace(/\\/g, '/');

	return {
		path:              filePath ?? '',
		relative_path:     relative,
		content:           text ?? '',
		content_hash:      contentHash ?? createHash('sha256').update(text ?? '').digest('hex'),
		chunk_index:       chunkIndex ?? 0,
		start_line:        startLine ?? 0,
		end_line:          endLine ?? 0,
		line_count:        lineCount,
		size_bytes:        sizeBytes,
		language,
		has_default_export: hasDefaultExport,
		has_types:         hasTypes,
		imports:           imports.slice(0, 50),
		exports:           exps.slice(0, 50),
		// Scores/topology fields — caller fills these in after embedding
		graph_authority_score: null,
		som_cluster:       null,
		topo_class:        null,
		manifold4_x:       null,
		manifold4_y:       null,
		manifold4_z:       null,
		manifold4_w:       null,
	};
}

function toInt32(arr) {
	return arr instanceof Int32Array ? arr : new Int32Array(arr);
}

function toFloat32(arr) {
	return arr instanceof Float32Array ? arr : new Float32Array(arr);
}

function runGraphBFS({ rowPtr, colIndices, startNode, maxNodes }) {
	const bridge = getNativeBridge();
	if (!bridge?.graphBFS) throw new Error('NATIVE_BRIDGE_UNAVAILABLE: graphBFS');
	const rp = toInt32(rowPtr);
	const ci = toInt32(colIndices);
	const res = bridge.graphBFS(rp, ci, startNode, maxNodes ?? 4096);
	return Array.from(res);
}

function runGraphBFSExtended({ rowPtr, colIndices, startNode, maxDepth, maxVisited, maxEdgesScanned }) {
	const bridge = getNativeBridge();
	if (!bridge?.graphBFSExtended) throw new Error('NATIVE_BRIDGE_UNAVAILABLE: graphBFSExtended');
	const rp = toInt32(rowPtr);
	const ci = toInt32(colIndices);
	const numNodes = rp.length - 1;
	const res = bridge.graphBFSExtended(
		rp,
		ci,
		startNode,
		maxDepth ?? 1000000,
		maxVisited ?? numNodes,
		maxEdgesScanned ?? 0
	);
	return {
		visited: Array.from(res.visited),
		distances: Array.from(res.distances),
		predecessors: Array.from(res.predecessors),
		truncated: Boolean(res.truncated),
		edgesScanned: res.edgesScanned
	};
}

function runGraphAStar({ rowPtr, colIndices, edgeWeights, heuristics, start, goal, maxExpansions }) {
	const bridge = getNativeBridge();
	if (!bridge?.graphAStar) throw new Error('NATIVE_BRIDGE_UNAVAILABLE: graphAStar');
	const rp = toInt32(rowPtr);
	const ci = toInt32(colIndices);
	const ew = toFloat32(edgeWeights);
	const h = heuristics ? toFloat32(heuristics) : null;
	const res = bridge.graphAStar(rp, ci, ew, h, start, goal, maxExpansions ?? 100000);
	return Array.from(res);
}

function runGraphGreedy({ rowPtr, colIndices, heuristics, start, goal, maxExpansions }) {
	const bridge = getNativeBridge();
	if (!bridge?.graphGreedySearch) throw new Error('NATIVE_BRIDGE_UNAVAILABLE: graphGreedySearch');
	const rp = toInt32(rowPtr);
	const ci = toInt32(colIndices);
	const h = toFloat32(heuristics);
	const res = bridge.graphGreedySearch(rp, ci, h, start, goal, maxExpansions ?? 100000);
	return Array.from(res);
}

function runAstTraverse({ firstChild, nextSibling, startNode, maxDepth, maxNodes }) {
	const bridge = getNativeBridge();
	if (!bridge?.traverseAstLinkedList) throw new Error('NATIVE_BRIDGE_UNAVAILABLE: traverseAstLinkedList');
	const fc = toInt32(firstChild);
	const ns = toInt32(nextSibling);
	const res = bridge.traverseAstLinkedList(fc, ns, startNode, maxDepth ?? 1000, maxNodes ?? fc.length);
	return Array.from(res);
}

function runForestPredict({ features, nRows, nCols, featureIndices, thresholds, leftChildren, rightChildren, leafValues, treeRoots }) {
	const bridge = getNativeBridge();
	if (!bridge?.forestPredict) throw new Error('NATIVE_BRIDGE_UNAVAILABLE: forestPredict');
	const res = bridge.forestPredict(
		toFloat32(features),
		nRows,
		nCols,
		toInt32(featureIndices),
		toFloat32(thresholds),
		toInt32(leftChildren),
		toInt32(rightChildren),
		toFloat32(leafValues),
		toInt32(treeRoots)
	);
	return Array.from(res);
}

function runManifoldSlerp({ v1, v2, t }) {
	const bridge = getNativeBridge();
	if (!bridge?.slerpEmbeddings) throw new Error('NATIVE_BRIDGE_UNAVAILABLE: slerpEmbeddings');
	const res = bridge.slerpEmbeddings(toFloat32(v1), toFloat32(v2), t);
	return Array.from(res);
}

function runManifoldInterpolate4D({ coords4D, embeddings, n, dim, query4D, epsilon }) {
	const bridge = getNativeBridge();
	if (!bridge?.manifoldInterpolate4D) throw new Error('NATIVE_BRIDGE_UNAVAILABLE: manifoldInterpolate4D');
	const res = bridge.manifoldInterpolate4D(
		toFloat32(coords4D),
		toFloat32(embeddings),
		n,
		dim,
		toFloat32(query4D),
		epsilon ?? 2.0
	);
	return Array.from(res);
}

function runJsonToCSR({ json }) {
	const bridge = getNativeBridge();
	if (!bridge?.simdJsonToCSR) throw new Error('NATIVE_BRIDGE_UNAVAILABLE: simdJsonToCSR');
	assertCsrInput(json);
	const res = bridge.simdJsonToCSR(json);
	return {
		numNodes: res.numNodes,
		numEdges: res.numEdges,
		rowPtr: Array.from(res.rowPtr),
		colIndices: Array.from(res.colIndices),
		edgeWeights: res.edgeWeights ? Array.from(res.edgeWeights) : null
	};
}

// ═══════════════════════════════════════════════════════════════
// SCHEMA ENCODER (FEATURE SCORING / EMBEDDING METRIC)
// ═══════════════════════════════════════════════════════════════

function runSchemaEncode({ sharedFeatures, sharedScores, features, docs, n }) {
	let count = n;
	let featArr;
	if (sharedFeatures) {
		featArr = new Float32Array(sharedFeatures);
		count = count ?? Math.floor(featArr.length / 5);
	} else if (features) {
		featArr = new Float32Array(features);
		count = count ?? Math.floor(featArr.length / 5);
	} else if (docs && Array.isArray(docs)) {
		count = docs.length;
		featArr = new Float32Array(count * 5);
		for (let i = 0; i < count; i++) {
			const off = i * 5;
			featArr[off + 0] = docs[i].trustTier ?? 0;
			featArr[off + 1] = docs[i].somCluster ?? 0;
			featArr[off + 2] = docs[i].karpathyBlend ?? 0;
			featArr[off + 3] = docs[i].pagerank ?? 0;
			featArr[off + 4] = docs[i].riskScore ?? 0;
		}
	} else {
		throw new Error('SCHEMA_ENCODE_INVALID_INPUT: missing features or docs');
	}

	const scores = sharedScores ? new Float32Array(sharedScores) : new Float32Array(count);
	for (let i = 0; i < count; i++) {
		const off = i * 5;
		const trustTier = featArr[off + 0];
		const karpathyBlend = featArr[off + 2];
		const riskScore = featArr[off + 4];
		scores[i] = (trustTier * 0.3) + (karpathyBlend * 0.5) + ((1.0 - riskScore) * 0.2);
	}

	return sharedScores ? { n: count, shared: true } : { scores: Array.from(scores), n: count };
}

const ALLOWED_VERIFIER_COMMAND_PREFIXES = [
	'npm exec -- vitest run',
	'npx vitest run',
	'node --test',
	'node scripts/atlas/verify-',
	'node scripts/atlas/audit-',
	'npm run check',
	'npm run test',
	'pytest',
	'ctest',
];

function runVerifierCommandValidate(payload) {
	const command = typeof payload?.command === 'string' ? payload.command.trim() : '';
	const makeRes = (valid, prefix, reason) => ({
		schema: 'atlas.verifier-command-validate.v1',
		valid,
		command,
		prefix,
		reason,
		canonicalWritesAllowed: false,
	});
	if (!command) return makeRes(false, null, 'EMPTY_VERIFIER_CMD');
	if (/[;&|`$><\r\n]/.test(command)) return makeRes(false, null, 'SHELL_METACHARACTERS_FORBIDDEN');
	if (/(?:^|\s)--(?:apply|write|execute|force|live)(?:\s|$)/i.test(command)) {
		return makeRes(false, null, 'MUTATION_FLAG_FORBIDDEN');
	}
	if (/(?:^|\s)(?:-e|-c|--eval)(?:\s|$)/i.test(command)) {
		return makeRes(false, null, 'INLINE_EXEC_FLAG_FORBIDDEN');
	}
	const prefix = ALLOWED_VERIFIER_COMMAND_PREFIXES.find((p) => command.startsWith(p)) ?? null;
	if (!prefix) return makeRes(false, null, 'VERIFIER_RUNNER_NOT_ALLOWLISTED');
	return makeRes(true, prefix, 'VALID_ALLOWLISTED_VERIFIER');
}

function runVerifierTierClassify(payload) {
	const taskKey = typeof payload?.taskKey === 'string' ? payload.taskKey : '';
	const isCheckbox = payload?.isCheckbox !== false;
	const makeRes = (tier, verifierValid, reason) => ({
		schema: 'atlas.verifier-tier-classify.v1',
		taskKey,
		tier,
		verifierValid,
		reason,
		canonicalWritesAllowed: false,
	});
	if (!isCheckbox) {
		return makeRes('STALE_NON_CHECKBOX_LOCATOR', false, 'TARGET_LINE_NOT_A_MARKDOWN_CHECKBOX');
	}
	if (payload?.runnableCommand) {
		const cmdCheck = runVerifierCommandValidate({ command: payload.runnableCommand });
		if (cmdCheck.valid) {
			return makeRes('T0_RUNNABLE_VERIFIER', true, cmdCheck.reason);
		}
	}
	if (Array.isArray(payload?.specFilesOnDisk) && payload.specFilesOnDisk.length > 0) {
		return makeRes('T1_SPEC_FILE_ON_DISK', false, 'SPEC_FILE_EXISTS_WITHOUT_RUNNABLE_T0_COMMAND');
	}
	return makeRes('T2_DIAGNOSE_ONLY', false, 'NO_RUNNABLE_VERIFIER_OR_SPEC_TARGET');
}

function runNesLutFilterMask(payload) {
	const rawLut = payload?.lut;
	const lut = rawLut instanceof Uint8Array
		? rawLut
		: Array.isArray(rawLut)
			? Uint8Array.from(rawLut)
			: null;
	if (!lut) throw new Error('NES_LUT_UINT8ARRAY_REQUIRED');
	const domainMask = Number(payload?.domainMask);
	if (!Number.isSafeInteger(domainMask) || domainMask < 0 || domainMask > 0xffff) {
		throw new Error('NES_LUT_DOMAIN_MASK_INVALID');
	}
	const sanitizedMask = domainMask & ~1; // bit 0 (unknown byte 0x00) never matches
	if (lut.length === 0 || sanitizedMask === 0) {
		return { indices: [], count: 0, backend: 'js_oracle', canonicalAuthority: false };
	}
	const bridge = getNativeBridge();
	const mode = payload?.mode === 'avx2' || payload?.mode === 'scalar' ? payload.mode : 'auto';
	const fn = mode === 'avx2'
		? bridge?.nesLutFilterMaskAvx2
		: mode === 'scalar'
			? bridge?.nesLutFilterMaskScalar
			: bridge?.nesLutFilterMask;
	if (bridge && typeof fn === 'function') {
		const res = fn(lut, sanitizedMask);
		return {
			indices: Array.from(res.indices),
			count: res.count,
			backend: res.backend === 'avx2' ? 'avx2' : 'scalar',
			canonicalAuthority: false,
		};
	}
	const indices = [];
	for (let i = 0; i < lut.length; i++) {
		const b = lut[i];
		if (b >= 1 && b <= 15 && ((sanitizedMask >>> b) & 1) === 1) indices.push(i);
	}
	return { indices, count: indices.length, backend: 'js_oracle', canonicalAuthority: false };
}

const HANDLERS = {
	kmeans:                   runKMeans,
	som:                      runSOM,
	forensics:                runForensics,
	silhouette:               ({ embeddings, assignments, k }) => computeSilhouette(embeddings, assignments, k),
	similarity:               runSimilarity,
	'langextract.extract':    runLangExtract,
	chunk:                    runChunk,
	hash:                     runHash,
	metadata:                 runMetadata,
	qdrant_payload:           runQdrantPayload,
	'graph.bfs':              runGraphBFS,
	'graph.bfs_extended':     runGraphBFSExtended,
	'graph.astar':            runGraphAStar,
	'graph.greedy':           runGraphGreedy,
	'graph.ast_traverse':     runAstTraverse,
	'tree.predict':           runForestPredict,
	'manifold.slerp':         runManifoldSlerp,
	'manifold.interpolate4d': runManifoldInterpolate4D,
	'graph.json_to_csr':      runJsonToCSR,
	'schema.encode':          runSchemaEncode,
	'hamming128.proposal':    runHamming128Proposal,
	'som.radix-order.proposal': runSomRadixOrderProposal,
	'nes_lut.filter_mask':    runNesLutFilterMask,
	'verifier.command.validate': runVerifierCommandValidate,
	'verifier.tier.classify': runVerifierTierClassify,
};

parentPort?.on('message', (msg) => {
	const { taskId, type, payload } = msg;
	try {
		const handler = HANDLERS[type];
		if (!handler) throw new Error(`Unknown task type: ${type}`);
		const result = handler(payload);
		parentPort?.postMessage({ taskId, result });
	} catch (err) {
		parentPort?.postMessage({ taskId, error: err.message || String(err) });
	}
});
