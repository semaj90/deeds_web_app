import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import ReaderPage from './+page.svelte';

const id = '11111111-1111-4111-8111-111111111111';
const data = {
	document: { id, title: 'Penal Code', mimeType: 'application/pdf' },
	toc: [],
	initialChunks: [],
	selectedNodeId: null,
	loadError: null
};

describe('library reader PDF dialog', () => {
	beforeEach(() => {
		Object.defineProperty(navigator, 'pdfViewerEnabled', { configurable: true, value: true });
		vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ chunks: [] }))));
	});

	afterEach(() => {
		cleanup();
		vi.unstubAllGlobals();
		Reflect.deleteProperty(navigator, 'pdfViewerEnabled');
	});

	it('requests no PDF until opened, and returns focus to the opener when closed', async () => {
		render(ReaderPage, { props: { data } as never });
		const opener = screen.getByRole('button', { name: 'Preview PDF' });
		expect(document.querySelector('iframe')).toBeNull();
		expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('/pdf'))).toBe(false);

		opener.focus();
		await fireEvent.click(opener);
		const dialog = await screen.findByRole('dialog', { name: 'Penal Code' });
		expect(dialog).toHaveAccessibleDescription(/Original PDF/);
		const frame = await screen.findByTitle('PDF preview: Penal Code');
		expect(frame).toHaveAttribute('src', `/api/library/documents/${id}/pdf`);
		expect(dialog).toContainElement(frame);
		await waitFor(() => expect(opener).not.toHaveFocus());
		await waitFor(() => expect(document.body.style.overflow).toBe('hidden'));

		await fireEvent.click(screen.getByRole('button', { name: 'Close PDF preview' }));
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		await waitFor(() => expect(opener).toHaveFocus());
		// Bits UI restores page scrolling on a timer after the dialog closes.
		await waitFor(() => expect(document.body.style.overflow).not.toBe('hidden'));
		expect(document.querySelector('iframe')).toBeNull();
	});
});
