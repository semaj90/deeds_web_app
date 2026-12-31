import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import TaskScopedProposalReviewPanel from './TaskScopedProposalReviewPanel.svelte';

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

const requestFields = {
	'OpenSpec task key': 'parent-atlas-retrieval-fusion-reachability:1601',
	'Workspace ID': '625743d2-092b-4fa8-abe0-9dc094920c80',
	'Repository ID': 'repo:root',
	'Search query': 'qualified source readback',
};

async function fillRequest() {
	for (const [label, value] of Object.entries(requestFields)) {
		await fireEvent.input(screen.getByLabelText(label), { target: { value } });
	}
}

describe('TaskScopedProposalReviewPanel', () => {
	it('submits a task-scoped request and renders only the returned qualified citation', async () => {
		const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
			schema: 'atlas.admin-batch-error-fix-response.v1',
			status: 'PROPOSAL_ONLY',
			blocker: null,
			taskId: requestFields['OpenSpec task key'],
			workspaceRevision: `sha256:${'a'.repeat(64)}`,
			proposal: {
				taskId: requestFields['OpenSpec task key'],
				relativePath: 'src/example.ts',
				errorSignature: 'TS2345 fixture',
				recommendedFixActions: ['Review the exact source span'],
				laneAlignment: { lanePhase: 'PHASE_3_ACP_A2A_PROPOSAL_AND_CONTEXT_MANIFEST' },
			},
			retrieval: {
				hits: [{
					id: 'chunk:1', sourceRef: 'src/example.ts', sourceRevision: `sha256:${'b'.repeat(64)}`,
					startByte: 12, endByte: 90, text: 'const qualified source readback = true;\n<img src=x onerror=alert(1)>',
					spanChecksum: `sha256:${'c'.repeat(64)}`, score: 0.02, rank: 1, lanes: ['bm25'],
				}],
				qualifiedLanes: ['bm25'], degradedLanes: ['eg2', 'graph_snapshot'],
			},
			completionAllowed: false,
			dispatchAuthorized: false,
			canonicalAuthority: false,
			writesPerformed: false,
		}), { status: 200, headers: { 'content-type': 'application/json' } }));
		vi.stubGlobal('fetch', fetchMock);
		const { container } = render(TaskScopedProposalReviewPanel);
		await fillRequest();
		await fireEvent.click(screen.getByRole('button', { name: 'Review task evidence' }));

		await waitFor(() => expect(screen.getByRole('region', { name: 'Task proposal result' })).toBeTruthy());
		expect(fetchMock).toHaveBeenCalledWith('/api/admin/atlas/batch-error-fix', expect.objectContaining({
			method: 'POST',
			body: JSON.stringify({
				taskKey: requestFields['OpenSpec task key'],
				workspaceId: requestFields['Workspace ID'],
				repositoryId: requestFields['Repository ID'],
				query: requestFields['Search query'],
			}),
		}));
		expect(screen.getByText('src/example.ts')).toBeTruthy();
		const evidence = container.querySelector('article.evidence');
		expect(evidence?.textContent).toContain('const qualified source readback = true;');
		expect([...evidence!.querySelectorAll('mark')].map((mark) => mark.textContent)).toEqual(['qualified', 'source', 'readback']);
		expect(evidence!.querySelector('img')).toBeNull();
		expect(evidence!.textContent).toContain('<img src=x onerror=alert(1)>');
		expect(screen.getByText(/span sha256:/)).toBeTruthy();
		expect(screen.getByText(/Dispatch: disabled · Completion: disabled/)).toBeTruthy();
	});

	it('rejects a malformed response instead of rendering unvalidated evidence', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
			schema: 'atlas.admin-batch-error-fix-response.v1', status: 'PROPOSAL_ONLY',
			completionAllowed: true,
		}), { status: 200, headers: { 'content-type': 'application/json' } })));
		render(TaskScopedProposalReviewPanel);
		await fillRequest();
		await fireEvent.click(screen.getByRole('button', { name: 'Review task evidence' }));
		expect(await screen.findByRole('alert')).toHaveTextContent('response did not match the proposal contract');
		expect(screen.queryByRole('region', { name: 'Task proposal result' })).toBeNull();
	});

	it('renders only rechecked citations on the taskboard and records a local decision', async () => {
		const digest = `sha256:${'a'.repeat(64)}`;
		const hit = { id: 'valid', sourceRef: 'src/valid.ts', sourceRevision: digest, startByte: 0, endByte: 4,
			text: 'safe', spanChecksum: digest, rank: 1, score: 1, lanes: ['postgres_fts'] };
		const { rank: _rank, score: _score, lanes: _lanes, ...citation } = hit;
		const fetch = vi.fn().mockResolvedValue(Response.json({
			schema: 'atlas.admin-batch-error-fix-response.v1', status: 'PROPOSAL_ONLY', blocker: null,
			reviewEvidence: { producerRevision: 'proposal-v1', proposalId: digest, citations: [{ ...citation, spanSha256: digest }] },
			retrieval: { hits: [hit, { ...hit, id: 'stale', text: 'stale excerpt', rank: 2 }], qualifiedLanes: [], degradedLanes: [] },
			completionAllowed: false, dispatchAuthorized: false, canonicalAuthority: false, writesPerformed: false,
		}));
		vi.stubGlobal('fetch', fetch);
		render(TaskScopedProposalReviewPanel, { props: { multimodal: true } });
		await fillRequest();
		await fireEvent.click(screen.getByRole('button', { name: 'Review task evidence' }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Useful' }));
		expect(screen.getByRole('status')).toHaveTextContent('Unsaved recommendation draft');
		expect(screen.queryByText('stale excerpt')).toBeNull();
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it.each(['image_observation', 'temporal_observation'] as const)('loads %s and drafts without a write', async (lane) => {
		const caseId = '10000000-0000-4000-8000-000000000001';
		const evidenceId = '20000000-0000-4000-8000-000000000002';
		const eventId = '30000000-0000-4000-8000-000000000003';
		const sourceRevision = `sha256:${'a'.repeat(64)}`;
		const item = { caseId, evidenceId, sourceRevision, lane, producerRevision: 'analysis-v1', reviewStatus: 'Ready',
			...(lane === 'image_observation'
				? { observationRevision: sourceRevision, width: 64, height: 48,
					detections: [{ id: sourceRevision, bbox: [0, 0, 12, 14], label: 'Sign' }], masks: [] }
				: { eventId, label: 'Frame observation', startMs: 1000, endMs: 1001,
					frames: [{ frameIndex: 0, timestampMs: 1000, sha256: sourceRevision }] }),
		};
		const fetch = vi.fn().mockResolvedValue(Response.json({ status: 'VERIFIED', item, error: null }));
		vi.stubGlobal('fetch', fetch);
		render(TaskScopedProposalReviewPanel, { props: { multimodal: true } });
		await fireEvent.change(screen.getByLabelText('Review lane'), { target: { value: lane } });
		const fields = { 'Case ID': caseId, 'Evidence ID': evidenceId, 'Source revision': sourceRevision,
			...(lane === 'temporal_observation' ? { 'Video event ID': eventId } : {}) };
		for (const [label, value] of Object.entries(fields)) {
			await fireEvent.input(screen.getByLabelText(label), { target: { value } });
		}
		await fireEvent.click(screen.getByRole('button', { name: 'Verify media evidence' }));
		await screen.findByRole('region', { name: 'Verified media review' });
		if (lane === 'image_observation') {
			await fireEvent.change(screen.getByLabelText('Image annotation'), { target: { value: sourceRevision } });
		} else {
			expect(screen.getByRole('link', { name: 'Frame 0 · 1000 ms' })).toHaveAttribute('href', expect.stringContaining('timestampMs=1000'));
		}
		await fireEvent.change(screen.getByLabelText('Decision'), { target: { value: 'Correct' } });
		const label = lane === 'image_observation' ? 'Corrected class' : 'Corrected event label';
		await fireEvent.input(screen.getByLabelText(label), { target: { value: 'Reviewed example' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Draft judgment' }));
		expect(screen.getByRole('status')).toHaveTextContent(/Unsaved review draft.*Reviewed example/);
		expect(fetch).toHaveBeenCalledTimes(1);
	});
});
