import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { resolve } from 'node:path';
import { readFrozenTopologyDiagnosticV1 } from '$lib/server/atlas/tournament/frozen-topology-diagnostic-v1.js';
import { isAdminRole } from '$lib/server/auth-utils.js';

const safe = <T>(p: Promise<T>, fb: T): Promise<T> => p.catch(() => fb);

export const load: PageServerLoad = async ({ locals, fetch, url }) => {
	if (!locals.user) throw redirect(303, '/login');
	const snapshotId = url.searchParams.get('snapshotId') ?? undefined;
	const qs = snapshotId ? `?snapshotId=${snapshotId}` : '';
	const data = await safe(fetch(`/api/code-intel/topology${qs}`).then(r => r.json()), null);
	return { snapshot: data?.snapshot ?? null, nodes: data?.nodes ?? [],
		frozenDiagnostic: isAdminRole(locals.user.role)
			? await readFrozenTopologyDiagnosticV1(resolve(process.cwd(), '..'))
			: { status: 'UNAVAILABLE_OR_UNVERIFIED' as const } };
};
