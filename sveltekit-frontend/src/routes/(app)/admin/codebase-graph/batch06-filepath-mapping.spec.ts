import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('BATCH-06: codebase graph pages map API path -> filePath', () => {
	const pages = [
		'src/routes/(app)/command-center/codebase/graph/+page.svelte',
		'src/routes/(app)/admin/codebase-graph/+page.svelte',
	];

	it.each(pages)('%s maps n.path to filePath', (relPath) => {
		const src = readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
		expect(src).toContain('filePath: n.path');
	});
});
