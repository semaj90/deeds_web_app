import { createHash } from 'node:crypto';
import path from 'node:path';
import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';

const TASK_ID_AT_START_RE = /^\[?([A-Z]{2,12}(?:-[A-Z]{2,12})*-\d+[A-Z]?)\]?(?:\s*(?:—|--|-|:)\s*|\s+)(.+)$/;

const hexSha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** Parse task checklist rows without inventing identity; spans are UTF-8 byte offsets. */
export function parseOpenSpecTaskFileV1({ bytes, filePath, changeId, includeChecked = false }) {
	const raw = Buffer.from(bytes);
	const fileSha256 = hexSha256(raw);
	const rows = [];
	const reviewQueue = [];
	let start = 0;
	let lineNumber = 1;

	while (start < raw.length) {
		let newline = raw.indexOf(0x0a, start);
		if (newline < 0) newline = raw.length;
		const end = newline < raw.length ? newline + 1 : newline;
		let contentEnd = newline;
		if (contentEnd > start && raw[contentEnd - 1] === 0x0d) contentEnd -= 1;
		const lineBytes = raw.subarray(start, contentEnd);
		const line = lineBytes.toString('utf8');
		const item = /^\s*[-*]\s+\[([ xX~!])\]\s+(.+)$/.exec(line);
		if (item) {
			const marker = item[1].toLowerCase();
			const checked = marker === 'x';
			if (includeChecked || !checked) {
				const title = item[2].trim();
				const identity = TASK_ID_AT_START_RE.exec(title);
				const locator = {
					filePath,
					lineNumber,
					utf8ByteStart: start,
					utf8ByteEnd: end,
					lineSha256: hexSha256(raw.subarray(start, end)),
					fileSha256,
				};
				if (!identity) {
					reviewQueue.push({
						reason: 'MISSING_EXPLICIT_TASK_ID',
						...locator,
						text: title.slice(0, 320),
					});
				}
				rows.push({
					explicitTaskId: identity ? `${changeId}:${identity[1]}` : null,
					changeId,
					title: identity ? identity[2].trim() : title,
					checked,
					checkboxMarker: marker,
					taskMarkerDisposition: marker === '~' ? 'IN_PROGRESS' : marker === '!' ? 'APPLIED_NOT_PROMOTED' : checked ? 'DONE' : 'OPEN',
					...locator,
				});
			}
		}
		start = end;
		lineNumber += 1;
	}
	return { rows, reviewQueue, fileSha256 };
}

/** Admission applies only when it names the exact latest sealed source snapshot. */
export function resolveCurrentAdmittedWorkspaceV1(admission, latestCandidate) {
	const admitted = admission?.status === 'WORKSPACE_REVISION_TOURNAMENT_ADMITTED' &&
		admission?.authority === true && typeof admission?.workspaceRevision === 'string' &&
		typeof admission?.snapshotRevision === 'string';
	const candidate = typeof latestCandidate?.snapshotRevision === 'string';
	if (!admitted || !candidate || admission.snapshotRevision !== latestCandidate.snapshotRevision) {
		return { workspaceRevision: null, status: 'BLOCKED_ADMISSION_SNAPSHOT_MISMATCH' };
	}
	return { workspaceRevision: admission.workspaceRevision, status: 'ADMITTED_SNAPSHOT_MATCH' };
}

/** Join a source/line row to the existing workboard identity owner on exact file and task revisions. */
export function resolveWorkboardTaskBindingV1({ workboard, sourcePath, lineNumber, fileSha256, checkboxMarker = null }) {
	if (workboard?.schema !== 'atlas.openspec.workboard.v1' || !Array.isArray(workboard.taskInventory) || !workboard.sourceFileHashes) {
		return { status: 'WORKBOARD_SNAPSHOT_UNAVAILABLE', task: null };
	}
	if (workboard.sourceFileHashes[sourcePath] !== `sha256:${fileSha256}`) {
		return { status: 'WORKBOARD_SOURCE_HASH_MISMATCH', task: null };
	}
	const matches = workboard.taskInventory.filter((task) => task.source === sourcePath && task.line === lineNumber);
	if (matches.length !== 1) return { status: classifyUnboundChecklistRowV1({ checkboxMarker, matchingWorkboardRows: matches.length }), task: null };
	const task = matches[0];
	if (task.state !== 'OPEN') return { status: 'WORKBOARD_TASK_NOT_OPEN', task: null };
	if (!task.taskKey || !task.stableKey || !task.taskIdentity?.taskRevision || task.taskIdentity.taskRevision !== task.blockHash) {
		return { status: 'WORKBOARD_TASK_IDENTITY_INVALID', task: null };
	}
	return { status: 'BOUND_TO_CURRENT_WORKBOARD_ROW', task };
}

/** A verified `[!]` ledger marker is a review record, not a missing open task. */
export function classifyUnboundChecklistRowV1({ checkboxMarker, matchingWorkboardRows }) {
	if (String(checkboxMarker ?? '').toLowerCase() === '!' && matchingWorkboardRows === 0) {
		return 'TASK_APPLIED_NOT_PROMOTED_REQUIRES_REVIEW';
	}
	return matchingWorkboardRows > 1 ? 'WORKBOARD_TASK_ROW_AMBIGUOUS' : 'WORKBOARD_TASK_ROW_MISSING';
}

/** Avoid replacing previous scratch generations or writing outside local Atlas scratch. */
export function assertProposalOutputPathsV1({ paths, scratchRoot }) {
	const root = path.resolve(scratchRoot);
	for (const value of paths) {
		const resolved = path.resolve(value);
		const relative = path.relative(root, resolved);
		if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
			throw new Error('PROPOSAL_OUTPUT_MUST_BE_BELOW_ATLAS_SCRATCH');
		}
	}
}

/** Stable cosine assignment; workers return disjoint row ranges, merged by ordinal. */
export async function assignCosineCentroidsParallelV1(vectors, centroids, requestedWorkers = 1) {
	const rowCount = vectors.length;
	if (rowCount === 0) return [];
	const workerCount = Math.max(1, Math.min(rowCount, 8, availableParallelism(), Math.trunc(requestedWorkers) || 1));
	if (workerCount === 1) return assignRange(vectors, centroids, 0, rowCount);

	const assignments = new Array(rowCount);
	const workers = [];
	const chunkSize = Math.ceil(rowCount / workerCount);
	try {
		for (let workerIndex = 0; workerIndex < workerCount; workerIndex += 1) {
			const start = workerIndex * chunkSize;
			const end = Math.min(rowCount, start + chunkSize);
			if (start >= end) continue;
			workers.push(new Promise((resolve, reject) => {
				const worker = new Worker(new URL('./openspec-task-proposal-kmeans-worker-v1.mjs', import.meta.url), {
					workerData: { vectors, centroids, start, end },
				});
				worker.once('message', (message) => {
					if (message?.start !== start || !Array.isArray(message?.assignments) || message.assignments.length !== end - start) {
						reject(new Error('KMEANS_WORKER_RESULT_INVALID'));
						return;
					}
					for (let i = 0; i < message.assignments.length; i += 1) assignments[start + i] = message.assignments[i];
					resolve();
				});
				worker.once('error', reject);
				worker.once('exit', (code) => {
					if (code !== 0) reject(new Error(`KMEANS_WORKER_EXIT_${code}`));
				});
			}));
		}
		await Promise.all(workers);
	} catch (error) {
		throw new Error('KMEANS_PARALLEL_ASSIGNMENT_FAILED', { cause: error });
	}
	return assignments;
}

function assignRange(vectors, centroids, start, end) {
	const assignments = [];
	for (let i = start; i < end; i += 1) {
		let bestCluster = 0;
		let bestSimilarity = -Infinity;
		for (let c = 0; c < centroids.length; c += 1) {
			let score = 0;
			for (let d = 0; d < vectors[i].length; d += 1) score += vectors[i][d] * centroids[c][d];
			if (score > bestSimilarity) {
				bestSimilarity = score;
				bestCluster = c;
			}
		}
		assignments.push(bestCluster);
	}
	return assignments;
}
