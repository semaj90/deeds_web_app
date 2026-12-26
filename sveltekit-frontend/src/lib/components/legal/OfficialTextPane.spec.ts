import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import OfficialTextPane from './OfficialTextPane.svelte';

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

const reply = (content: string, extra = {}) =>
	new Response(JSON.stringify({ chunks: [{ id: content, content, chunkIndex: 0, ...extra }], hasMore: false }));
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

describe('OfficialTextPane', () => {
	it('fetches a section once instead of refetching forever', async () => {
		const fetchMock = vi.fn(async () => reply('fixture text'));
		vi.stubGlobal('fetch', fetchMock);
		render(OfficialTextPane, { documentId: 'doc', nodeId: 'a' });
		await screen.findByText('fixture text');
		await settle();
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it('shows only the newest section when an older response arrives late', async () => {
		let finishOld: (value: Response) => void = () => {};
		vi.stubGlobal('fetch', vi.fn((url: string) =>
			url.includes('nodeId=old')
				? new Promise<Response>((resolve) => { finishOld = resolve; })
				: Promise.resolve(reply('new section'))));
		const { rerender } = render(OfficialTextPane, { documentId: 'doc', nodeId: 'old' });
		await rerender({ documentId: 'doc', nodeId: 'new' });
		await screen.findByText('new section');
		finishOld(reply('old section'));
		await settle();
		expect(screen.queryByText('old section')).toBeNull();
		expect(screen.getByText('new section')).toBeTruthy();
	});

	it('escapes markup in document text', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => reply('before <img src=x> after')));
		const { container } = render(OfficialTextPane, { documentId: 'doc', nodeId: 'a' });
		await waitFor(() => expect(container.textContent).toContain('before <img src=x> after'));
		expect(container.querySelector('img')).toBeNull();
	});

	it('passes the clicked citation to the drawer callback', async () => {
		const onCitationClick = vi.fn();
		vi.stubGlobal('fetch', vi.fn(async () => reply('fixture text', { citations: ['Fixture Code § 1'] })));
		render(OfficialTextPane, { documentId: 'doc', nodeId: 'a', onCitationClick });
		await fireEvent.click(await screen.findByRole('button', { name: /Fixture Code § 1/ }));
		expect(onCitationClick).toHaveBeenCalledWith('Fixture Code § 1');
	});
});
