import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
// Static imports: a cold transform of the 3D modal takes over 20 s and must not count against a test's timeout.
import Evidence3DModal from './Evidence3DModal.svelte';
import EvidenceSpzViewer from './EvidenceSpzViewer.svelte';

vi.mock('./DepthReliefViewer.svelte', () => ({ default: vi.fn() }));

// jsdom has no Worker, WebGPU or WebGL2, so it stands in for an unsupported browser.
describe('EvidenceSpzViewer in an unsupported browser', () => {
	afterEach(() => {
		cleanup();
		vi.unstubAllGlobals();
	});

	it('explains why, downloads nothing, and returns to image relief', async () => {
		const fetcher = vi.fn();
		vi.stubGlobal('fetch', fetcher);
		render(Evidence3DModal, { props: { imageUrl: null, embedded: true, caseId: 'case-1', evidenceId: 'evidence-1', spzSourceEligible: true } });
		await fireEvent.click(screen.getByRole('button', { name: '3D SPZ' }));
		fetcher.mockClear();

		await fireEvent.click(screen.getByRole('button', { name: 'Load verified SPZ' }));
		expect((await screen.findByRole('alert')).textContent).toMatch(/cannot run/);
		expect(fetcher).not.toHaveBeenCalled();

		await fireEvent.click(screen.getByRole('button', { name: 'Show image relief instead' }));
		expect(screen.queryByRole('region', { name: 'Case evidence Gaussian splat viewer' })).toBeNull();
	});

	it('offers no fallback when the exhibit has no image view', async () => {
		render(EvidenceSpzViewer, { props: { caseId: 'case-1', evidenceId: 'evidence-1' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Load verified SPZ' }));
		await screen.findByRole('alert');
		expect(screen.queryByRole('button', { name: 'Show image relief instead' })).toBeNull();
	});
});
