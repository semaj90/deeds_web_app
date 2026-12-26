import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import PDFViewer from './PDFViewer.svelte';

const src = '/api/library/documents/11111111-1111-4111-8111-111111111111/pdf';
const props = { src, title: 'Penal Code', downloadHref: `${src}?download=1` };

function define(target: object, key: string, value: unknown) {
	Object.defineProperty(target, key, { configurable: true, value });
}

describe('PDFViewer', () => {
	let fullscreenElement: Element | null = null;

	beforeEach(() => {
		fullscreenElement = null;
		define(navigator, 'pdfViewerEnabled', true);
		define(document, 'fullscreenEnabled', true);
		Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => fullscreenElement });
	});

	afterEach(() => {
		cleanup();
		for (const key of ['fullscreenEnabled', 'fullscreenElement', 'exitFullscreen']) Reflect.deleteProperty(document, key);
		Reflect.deleteProperty(navigator, 'pdfViewerEnabled');
		Reflect.deleteProperty(HTMLElement.prototype, 'requestFullscreen');
	});

	it('shows the browser viewer at the start page and clears loading on load', async () => {
		render(PDFViewer, { props: { ...props, initialPage: 7 } });
		const frame = await screen.findByTitle('Penal Code');
		expect(frame.tagName).toBe('IFRAME');
		expect(frame).toHaveAttribute('src', `${src}#page=7`);
		expect(screen.getByRole('status')).toHaveTextContent('Loading PDF');

		await fireEvent.load(frame);
		expect(screen.queryByRole('status')).toBeNull();
		const open = screen.getByRole('link', { name: 'Open in new tab' });
		expect(open).toHaveAttribute('href', src);
		expect(open).toHaveAttribute('rel', 'noopener noreferrer');
		const download = screen.getByRole('link', { name: 'Download' });
		expect(download).toHaveAttribute('href', `${src}?download=1`);
		expect(download).toHaveAttribute('download');
	});

	it('shows the loading state again when the source changes', async () => {
		const view = render(PDFViewer, { props });
		await fireEvent.load(await screen.findByTitle('Penal Code'));
		expect(screen.queryByRole('status')).toBeNull();
		await view.rerender({ ...props, src: '/other.pdf' });
		expect(screen.getByRole('status')).toHaveTextContent('Loading PDF');
		expect(screen.getByTitle('Penal Code')).toHaveAttribute('src', '/other.pdf');
	});

	it('shows links and no iframe when the browser has no PDF viewer', async () => {
		define(navigator, 'pdfViewerEnabled', false);
		const { container } = render(PDFViewer, { props });
		expect(await screen.findByText(/cannot show PDFs inside a page/)).toBeInTheDocument();
		expect(container.querySelector('iframe')).toBeNull();
		expect(screen.getByRole('link', { name: 'Open in new tab' })).toBeInTheDocument();
		expect(screen.getByRole('link', { name: 'Download' })).toBeInTheDocument();
	});

	it.each([
		'https://evil.example/a.pdf',
		'//evil.example/a.pdf',
		'/\\evil.example/a.pdf',
		'javascript:alert(1)',
		'data:application/pdf;base64,AAAA',
		'blob:https://evil.example/id',
		''
	])('refuses %s', async (bad) => {
		const { container } = render(PDFViewer, { props: { src: bad, title: 'Bad' } });
		expect(await screen.findByRole('alert')).toHaveTextContent('not allowed');
		expect(container.querySelector('iframe, a')).toBeNull();
	});

	it('accepts a same-origin blob URL and never links to a cross-origin download', async () => {
		const blob = `blob:${location.origin}/a1`;
		render(PDFViewer, { props: { src: blob, title: 'Local', downloadHref: 'https://evil.example/x' } });
		expect(await screen.findByTitle('Local')).toHaveAttribute('src', blob);
		expect(screen.getByRole('link', { name: 'Download' })).toHaveAttribute('href', blob);
	});

	it('enters and leaves full screen, following the fullscreenchange event', async () => {
		const request = vi.fn(async () => {});
		const exit = vi.fn(async () => {});
		define(HTMLElement.prototype, 'requestFullscreen', request);
		define(document, 'exitFullscreen', exit);
		render(PDFViewer, { props });

		await fireEvent.click(await screen.findByRole('button', { name: 'Full screen' }));
		const region = screen.getByRole('region', { name: 'PDF viewer: Penal Code' });
		expect(request.mock.contexts[0]).toBe(region);

		fullscreenElement = region;
		await fireEvent(document, new Event('fullscreenchange'));
		await fireEvent.click(screen.getByRole('button', { name: 'Exit full screen' }));
		expect(exit).toHaveBeenCalledOnce();

		fullscreenElement = null;
		await fireEvent(document, new Event('fullscreenchange'));
		expect(screen.getByRole('button', { name: 'Full screen' })).toBeInTheDocument();
	});

	it('reports a refused full screen request', async () => {
		define(HTMLElement.prototype, 'requestFullscreen', vi.fn().mockRejectedValue(new TypeError('denied')));
		render(PDFViewer, { props });
		await fireEvent.click(await screen.findByRole('button', { name: 'Full screen' }));
		await waitFor(() => expect(screen.getByText('Full screen is not available here.')).toBeInTheDocument());
	});

	it('hides the full screen button when the API is missing', async () => {
		define(document, 'fullscreenEnabled', false);
		render(PDFViewer, { props });
		await screen.findByTitle('Penal Code');
		expect(screen.queryByRole('button', { name: 'Full screen' })).toBeNull();
	});
});
