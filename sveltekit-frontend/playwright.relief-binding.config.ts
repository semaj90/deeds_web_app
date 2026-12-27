import { defineConfig } from '@playwright/test';

/** Uses the already-running dev server. No global setup (that one seeds cases) and no web server start. */
export default defineConfig({
	testDir: './tests/e2e',
	testMatch: 'evidence-relief-depth-binding.spec.ts',
	timeout: 180_000,
	workers: 1,
	reporter: 'list',
	use: { baseURL: 'http://127.0.0.1:5173', serviceWorkers: 'block' },
});
