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

	it('links two cards from the keyboard-reachable Link buttons', async () => {
		const { container } = render(DetectiveModeCanvas, { props: { demoMode: true, caseId: 'demo' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Link Nodes' }));
		const links = screen.getAllByRole('button', { name: /^Link card / });
		expect(links).toHaveLength(3);
		await fireEvent.click(links[0]);
		await fireEvent.click(links[2]);
		expect(container.querySelectorAll('.canvas-cables-layer path')).toHaveLength(3);
	});

	it('disables controls that have nothing behind them, with a reason', () => {
		const { container } = render(DetectiveModeCanvas, { props: { demoMode: true, caseId: 'demo' } });
		for (const name of [/Initiate Analysis/, /Synthesize Dossier/]) {
			const button = screen.getByRole('button', { name }) as HTMLButtonElement;
			expect(button.disabled).toBe(true);
			expect(button.title).toMatch(/Unavailable:/);
		}
		for (const button of container.querySelectorAll<HTMLButtonElement>('.cvt-btn, .chevron-step, .ts-btn')) {
			expect(button.disabled).toBe(true);
		}
	});
});
