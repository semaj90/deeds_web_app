/**
 * TensorRT Worker Thread — Routes GPU operations to N-API addon
 *
 * Receives GPU tasks via worker message protocol and executes them on the
 * tensorrt_bridge.node N-API addon (CUDA kernels on RTX 3060 Ti).
 *
 * Message protocol:
 * IN:  { taskId, operation, embedding, embeddings, flatEmbeddings, centroids, corpus, dim, n, k, maxIters, gridSize, damping, iters }
 *   embedding      — findBMU (addon path only; see known-bug note near the dispatch switch)
 *   embeddings     — findBMU (array of per-candidate Float32Array, CPU-emulation path)
 *   flatEmbeddings — kmeans / pagerank (single flattened Float32Array: n*dim floats for
 *                    kmeans, an n*n adjacency matrix for pagerank) — NOT an array
 *   corpus         — cosine (single flattened n*dim Float32Array, NOT an array)
 * OUT: { taskId, error?, data?, duration? }
 */

import { parentPort, workerData } from 'node:worker_threads';
import { loadTensorrtBridge } from '../server/gpu/native-addon-paths.mjs';

const { addon, failures } = loadTensorrtBridge();
if (!addon) console.warn(`[Worker ${workerData?.workerId}] N-API addon not available, using CPU:`, failures.join('; '));

// Only operations whose native output matches the CPU implementation below.
// findBMU has no native export; k-means initialization has not been compared.
const isF32 = (a, len) => a instanceof Float32Array && a.length >= len;
const NATIVE = {
	cosine({ queryEmbedding, corpus, dim = 768 }) {
		const n = Math.floor((corpus?.length ?? 0) / dim);
		if (!addon?.batchCosineSimilarity || n < 1 || !isF32(queryEmbedding, dim) || !isF32(corpus, n * dim)) return null;
		const scores = new Float32Array(n);
		return addon.batchCosineSimilarity(queryEmbedding, dim, corpus, n, scores, n) === 0 ? scores : null;
	},
	attention({ queryEmbedding, keys, dim = 768 }) {
		const n = Math.floor((keys?.length ?? 0) / dim);
		if (!addon?.attentionScoreGPU || n < 1 || !isF32(queryEmbedding, dim) || !isF32(keys, n * dim)) return null;
		return new Float32Array(addon.attentionScoreGPU(queryEmbedding, dim, keys, n));
	},
	pagerank({ flatEmbeddings, n, damping, iters }) {
		if (!addon?.pageRankGPU || !(n > 0) || !isF32(flatEmbeddings, n * n)) return null;
		return new Float32Array(addon.pageRankGPU(flatEmbeddings, n, damping || 0.85, iters || 10));
	}
};

// CPU emulation fallbacks (when CUDA unavailable)
function emulateGpuOperation(task) {
	const { operation, embedding, embeddings, flatEmbeddings, centroids, queryEmbedding, keys, corpus, dim, n, k, maxIters, gridSize, damping, iters } = task;

	try {
		switch (operation) {
			case 'findBMU': {
				// CPU: find closest centroid for each embedding
				if (!embeddings || !centroids) throw new Error('Missing embeddings or centroids');
				const results = new Int32Array(embeddings.length * 2);
				for (let i = 0; i < embeddings.length; i++) {
					let minDist = Infinity;
					let bestCluster = 0;
					const emb = embeddings[i];
					for (let c = 0; c < centroids.length; c += dim) {
						let dist = 0;
						for (let d = 0; d < dim; d++) {
							const diff = emb[d] - centroids[c + d];
							dist += diff * diff;
						}
						dist = Math.sqrt(dist);
						if (dist < minDist) {
							minDist = dist;
							bestCluster = Math.floor(c / dim);
						}
					}
					results[i * 2] = bestCluster;
					results[i * 2 + 1] = Math.floor(minDist * 1000); // scale to int
				}
				return results;
			}

			case 'attention': {
				// CPU: softmax(Q @ K^T / sqrt(d))
				if (!queryEmbedding || !keys) throw new Error('Missing query or keys');
				const n_keys = Math.floor(keys.length / dim);
				const scores = new Float32Array(n_keys);
				let max_score = -Infinity;
				for (let i = 0; i < n_keys; i++) {
					let score = 0;
					for (let d = 0; d < dim; d++) {
						score += queryEmbedding[d] * keys[i * dim + d];
					}
					score /= Math.sqrt(dim);
					scores[i] = score;
					if (score > max_score) max_score = score;
				}
				// Softmax
				let sum = 0;
				for (let i = 0; i < n_keys; i++) {
					scores[i] = Math.exp(scores[i] - max_score);
					sum += scores[i];
				}
				for (let i = 0; i < n_keys; i++) scores[i] /= sum;
				return scores;
			}

			case 'cosine': {
				// CPU: ||A - B|| / (||A|| * ||B||)
				if (!queryEmbedding || !corpus) throw new Error('Missing query or corpus');
				const n_corpus = Math.floor(corpus.length / dim);
				const similarities = new Float32Array(n_corpus);
				let queryNorm = 0;
				for (let d = 0; d < dim; d++) {
					queryNorm += queryEmbedding[d] * queryEmbedding[d];
				}
				queryNorm = Math.sqrt(queryNorm) || 1;
				for (let i = 0; i < n_corpus; i++) {
					let dot = 0;
					let corpusNorm = 0;
					for (let d = 0; d < dim; d++) {
						const c = corpus[i * dim + d];
						dot += queryEmbedding[d] * c;
						corpusNorm += c * c;
					}
					corpusNorm = Math.sqrt(corpusNorm) || 1;
					similarities[i] = dot / (queryNorm * corpusNorm);
				}
				return similarities;
			}

			case 'kmeans': {
				// CPU: simple k-means (k iterations)
				if (!flatEmbeddings) throw new Error('Missing flatEmbeddings');
				const assignments = new Int32Array(n);
				const newCentroids = new Float32Array(k * dim);

				// Initialize centroids (first k embeddings)
				for (let i = 0; i < k && i < n; i++) {
					newCentroids.set(flatEmbeddings.subarray(i * dim, (i + 1) * dim), i * dim);
				}

				// Iterate
				for (let iter = 0; iter < (maxIters || 1); iter++) {
					// Assign clusters
					for (let i = 0; i < n; i++) {
						let minDist = Infinity;
						let bestCluster = 0;
						for (let c = 0; c < k; c++) {
							let dist = 0;
							for (let d = 0; d < dim; d++) {
								const diff = flatEmbeddings[i * dim + d] - newCentroids[c * dim + d];
								dist += diff * diff;
							}
							if (dist < minDist) {
								minDist = dist;
								bestCluster = c;
							}
						}
						assignments[i] = bestCluster;
					}

					// Recompute centroids
					const counts = new Int32Array(k);
					newCentroids.fill(0);
					for (let i = 0; i < n; i++) {
						const cluster = assignments[i];
						counts[cluster]++;
						for (let d = 0; d < dim; d++) {
							newCentroids[cluster * dim + d] += flatEmbeddings[i * dim + d];
						}
					}
					for (let c = 0; c < k; c++) {
						if (counts[c] > 0) {
							for (let d = 0; d < dim; d++) {
								newCentroids[c * dim + d] /= counts[c];
							}
						}
					}
				}

				// Return assignments + centroids
				const result = new Int32Array(n + k * dim);
				result.set(assignments, 0);
				for (let i = 0; i < k * dim; i++) {
					result[n + i] = Math.floor(newCentroids[i] * 1000000);
				}
				return result;
			}

			case 'pagerank': {
				// CPU: power iteration method
				if (!flatEmbeddings) throw new Error('Missing adjacency matrix (flatEmbeddings)');
				const pr = new Float32Array(n);
				pr.fill(1 / n);
				const damping_factor = damping || 0.85;
				const outDegree = new Uint32Array(n);
				for (let source = 0; source < n; source++) {
					for (let target = 0; target < n; target++) {
						if (flatEmbeddings[source * n + target] > 0) outDegree[source]++;
					}
				}

				for (let iter = 0; iter < (iters || 10); iter++) {
					let danglingMass = 0;
					for (let source = 0; source < n; source++) {
						if (outDegree[source] === 0) danglingMass += pr[source];
					}
					const new_pr = new Float32Array(n).fill((1 - damping_factor) / n + (damping_factor * danglingMass) / n);
					for (let i = 0; i < n; i++) {
						for (let source = 0; source < n; source++) {
							if (outDegree[source] > 0 && flatEmbeddings[source * n + i] > 0) {
								new_pr[i] += damping_factor * (pr[source] / outDegree[source]);
							}
						}
					}
					pr.set(new_pr);
				}
				return pr;
			}

			default:
				throw new Error(`Unknown operation: ${operation}`);
		}
	} catch (e) {
		throw new Error(`CPU emulation failed for ${operation}: ${e.message}`);
	}
}

// Main worker message handler
if (parentPort) {
	parentPort.on('message', async (task) => {
		const startTime = Date.now();
		const { taskId, operation } = task;

		try {
			// Native first; CPU when the operation or its inputs are not covered, or native throws.
			let data = null;
			try {
				data = NATIVE[operation]?.(task) ?? null;
			} catch (e) {
				console.warn(`[Worker ${workerData?.workerId}] native ${operation} failed, using CPU:`, e.message);
			}
			data ??= emulateGpuOperation(task);

			parentPort.postMessage({
				taskId,
				data,
				duration: Date.now() - startTime
			});
		} catch (error) {
			parentPort.postMessage({
				taskId,
				error: error.message,
				duration: Date.now() - startTime
			});
		}
	});
}

console.log(`[TensorRT Worker ${workerData?.workerId}] Started (native addon: ${addon ? 'loaded' : 'not loaded'})`);
