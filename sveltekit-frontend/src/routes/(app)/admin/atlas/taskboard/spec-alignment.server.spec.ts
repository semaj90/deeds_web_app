// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { specLinksFor } from './spec-alignment.server.js';

const link = (heading: string) => ({ heading, url: `https://www.w3.org/TR/webgpu/#${heading}` });
const byFile = {
	'sveltekit-frontend/src/lib/gpu/runner.ts': [link('buffers')],
	'sveltekit-frontend/src/routes/demo/+page.svelte': [link('canvas')],
};

describe('specLinksFor', () => {
	it('links a task that names the file', () => {
		expect(specLinksFor('Fix `src/lib/gpu/runner.ts` teardown', byFile)).toEqual([link('buffers')]);
	});

	it('does not match a longer file name that only ends the same way', () => {
		expect(specLinksFor('Fix `taau-runner.ts` teardown', byFile)).toEqual([]);
	});

	it('needs the folder for a generic SvelteKit file name', () => {
		expect(specLinksFor('Edit `+page.svelte`', byFile)).toEqual([]);
		expect(specLinksFor('Edit `routes/demo/+page.svelte`', byFile)).toEqual([link('canvas')]);
	});
});
