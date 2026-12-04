import { parentPort, workerData } from 'node:worker_threads';

const { vectors, centroids, start, end } = workerData;
const assignments = new Array(end - start);
for (let row = start; row < end; row += 1) {
	let bestCluster = 0;
	let bestSimilarity = -Infinity;
	for (let cluster = 0; cluster < centroids.length; cluster += 1) {
		let score = 0;
		for (let dimension = 0; dimension < vectors[row].length; dimension += 1) {
			score += vectors[row][dimension] * centroids[cluster][dimension];
		}
		// Strict comparison preserves the lowest cluster ID on a tie.
		if (score > bestSimilarity) {
			bestSimilarity = score;
			bestCluster = cluster;
		}
	}
	assignments[row - start] = bestCluster;
}
parentPort?.postMessage({ start, assignments });
