import { error, redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import path from 'node:path';
import { realpath } from 'node:fs/promises';
import { resolveOpenSpecReportDirectory } from '$lib/server/atlas/openspec-board/report-reader.js';
import { loadOpenSpecWorkboardV1 } from '$lib/server/atlas/openspec-board/workboard-contract-v1.js';
import { projectDailyKanbanV1 } from '$lib/server/atlas/openspec-board/daily-kanban-v1.js';

export const load: PageServerLoad = async ({ locals, url, depends }) => {
  if (!locals.user) throw redirect(303, '/login');
  depends('atlas:openspec-board');
  try {
    const reports = await resolveOpenSpecReportDirectory();
    const root = await realpath(path.resolve(reports, '../..'));
    const artifact = process.env.ATLAS_OPENSPEC_WORKBOARD_PATH;
    const { workboard, revision } = await loadOpenSpecWorkboardV1(artifact
      ? path.resolve(root, artifact)
      : path.join(reports, 'openspec-workboard-v1.json'));
    return {
      board: projectDailyKanbanV1(workboard.taskInventory, {
        query: url.searchParams.get('q') ?? '',
        lane: url.searchParams.get('lane') ?? '',
        page: Number(url.searchParams.get('page') ?? '1'),
      }),
      snapshotChecksum: revision.workboardChecksum,
    };
  } catch {
    throw error(503, 'Workboard snapshot unavailable or incompatible. Refresh the existing workboard artifact; no fallback task states were inferred.');
  }
};
