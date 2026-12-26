import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import LocationCandidates from './LocationCandidates.svelte';

let app: ReturnType<typeof mount> | undefined;
afterEach(() => {
	if (app) unmount(app);
	vi.unstubAllGlobals();
	document.body.innerHTML = '';
});
async function press(body: unknown, ok = true) {
	const fetcher = vi.fn().mockResolvedValue({ ok, json: async () => body });
	vi.stubGlobal('fetch', fetcher);
	app = mount(LocationCandidates, { target: document.body, props: { caseId: 'c1', evidenceId: 'e1', hasText: true } });
	document.querySelector('button')!.click();
	await vi.waitFor(() => { flushSync(); expect(document.querySelector('button')!.disabled).toBe(false); });
	return fetcher;
}

it('keeps clues apart from the confirmed crime location', async () => {
	const fetcher = await press({
		status: 'CANDIDATES', captureLocationCandidate: { coordinates: { latitude: 10.5, longitude: -20.25 } },
		textMentionCandidates: [{ mention: 'Fixture Street', startChar: 10, endChar: 24 }],
	});
	expect(fetcher).toHaveBeenCalledWith('/api/cases/c1/evidence/e1/location-candidates?text=1');
	const text = document.body.textContent!;
	expect(text).toContain('Unreviewed');
	expect(text).toContain('10.5, -20.25');
	expect(text).toContain('Fixture Street');
	expect(text).toMatch(/Confirmed crime location:\s*none recorded/);
});

it('explains a hash mismatch instead of showing a location', async () => {
	await press({ status: 'SOURCE_HASH_MISMATCH', captureLocationCandidate: null, textMentionCandidates: [] });
	expect(document.body.textContent).toContain('does not match its recorded hash');
});
