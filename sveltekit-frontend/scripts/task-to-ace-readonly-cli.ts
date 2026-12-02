import { pool } from '../src/lib/server/db/client.js';
import { runTaskToAceVerticalSliceV1 } from '../src/lib/server/atlas/openspec-board/task-to-ace-vertical-slice-v1.js';
import { DETERMINISTIC_BLOCKER_RECOMMENDATIONS_V1 } from '../src/lib/server/atlas/agentic/agentic-workboard-runner-v1.js';

function getArgValue(prefix: string): string | undefined {
	const match = process.argv.find((arg) => arg.startsWith(prefix));
	return match ? match.slice(prefix.length).trim() : undefined;
}

async function main() {
	const taskKey =
		getArgValue('--task-key=') ??
		'parent-atlas-ml-graph-retrieval-convergence:ML-CPU-01';

	try {
		const slice = await runTaskToAceVerticalSliceV1({
			taskKey,
			pool
		});

		const recommendation =
			slice.status === 'BLOCKED_TASK_NOT_CURRENT'
				? DETERMINISTIC_BLOCKER_RECOMMENDATIONS_V1.BLOCKED_TASK_NOT_CURRENT
				: slice.status !== 'ADMITTED_AND_REPLAYED'
					? DETERMINISTIC_BLOCKER_RECOMMENDATIONS_V1.SOURCE_READBACK_UNAVAILABLE
					: null;

		console.log(
			JSON.stringify(
				{
					schema: 'atlas.task-to-ace-readonly-cli.v1',
					taskKey,
					status: slice.status,
					blocker: 'blocker' in slice ? slice.blocker : null,
					recommendationSource: recommendation ? 'deterministic_blocker_table_v1' : null,
					recommendation,
					provenChunkCount: slice.provenChunks.length,
					canonicalAuthority: false,
					writesPerformed: false
				},
				null,
				2
			)
		);
	} finally {
		await pool.end();
	}
}

void main();
