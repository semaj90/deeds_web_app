import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import DetectiveModeCanvas from './DetectiveModeCanvas.svelte';
import { saveLayout } from './board-persistence.svelte.js';

vi.mock('$app/navigation', () => ({ invalidateAll: vi.fn() }));
// The gallery needs the app-level Tooltip.Provider and is unrelated to the toolbar.
vi.mock('./EvidenceCarouselGallery.svelte', () => ({ default: () => {} }));
vi.mock('./board-persistence.svelte.js', () => ({
	loadLayout: vi.fn(async () => null),
	saveLayout: vi.fn(async () => true)
}));

afterEach(cleanup);

describe('DetectiveModeCanvas demo action toolbar', () => {
	it('links, adds, arranges and commits to the browser only', async () => {
		const { container } = render(DetectiveModeCanvas, { props: { demoMode: true, caseId: 'demo' } });
		const button = (name: RegExp | string) => screen.getByRole('button', { name });
		const cards = () => container.querySelectorAll<HTMLElement>('.tactical-card');
		const cables = () => container.querySelectorAll('.canvas-cables-layer path');

		expect((button('Bounding Box') as HTMLButtonElement).disabled).toBe(true);

		await fireEvent.click(button('Link Nodes'));
		expect(cables()).toHaveLength(2);
		await fireEvent.mouseDown(cards()[0]);
		await fireEvent.mouseDown(cards()[2]);
		expect(cables()).toHaveLength(3);

		await fireEvent.click(button('Toggle Grid'));
		expect(container.querySelector('.canvas-grid-overlay')).not.toBeNull();

		await fireEvent.click(button(/^\s*Node$/));
		expect(cards()).toHaveLength(4);

		await fireEvent.click(button(/Auto-Layout/));
		expect(cards()[0].style.left).toBe('40px');

		await fireEvent.click(button(/Commit State/));
		await waitFor(() => expect(screen.getByText(/this browser only/)).toBeTruthy());
		const saved = vi.mocked(saveLayout).mock.calls[0][0];
		expect(saved.caseId).toBe('detective-demo:demo');
		expect(saved.nodes).toHaveLength(4);
		expect(saved.connections).toHaveLength(3);
	});
});
