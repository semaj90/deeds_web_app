// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const exec = vi.hoisted(() => vi.fn());
// The fake replaces the shell entirely: no command is ever executed by this spec.
vi.mock('child_process', async () => {
	const { promisify } = await import('node:util');
	const fake = Object.assign(() => {}, { [promisify.custom]: exec });
	return { exec: fake, default: { exec: fake } };
});

import { LinterService } from './linter-service.js';

const FIXED_COMMAND = 'npx svelte-check --threshold error';

describe('LinterService.verifySvelteFile', () => {
	beforeEach(() => {
		exec.mockReset();
		exec.mockResolvedValue({ stdout: '', stderr: '' });
	});

	it.each(['src/a".ts', 'src/a" & echo x & ".ts', 'src/$(echo x).ts', 'src/a`echo x`.ts', 'src/a|b.ts'])(
		'never puts a caller-supplied name in the command (%s)',
		async (filePath) => {
			await LinterService.verifySvelteFile(filePath);
			expect(exec).toHaveBeenCalledTimes(1);
			expect(exec.mock.calls[0][0]).toBe(FIXED_COMMAND);
		},
	);

	it('reports only the lines for the requested file when the check finds errors', async () => {
		exec.mockRejectedValue(
			Object.assign(new Error('exit 1'), {
				code: 1,
				stdout: 'ERROR: src/Other.svelte bad\nERROR: src/Target.svelte bad\n',
				stderr: '',
			}),
		);
		const result = await LinterService.verifySvelteFile('src/Target.svelte');
		expect(result).toMatchObject({ success: false, hasErrors: true, errorCount: 1 });
		expect(result.output).not.toContain('Other.svelte');
	});

	it('passes a file with no errors even when other files fail', async () => {
		exec.mockRejectedValue(
			Object.assign(new Error('exit 1'), { code: 1, stdout: 'ERROR: src/Other.svelte bad\n', stderr: '' }),
		);
		const result = await LinterService.verifySvelteFile('src/Target.svelte');
		expect(result).toMatchObject({ success: true, hasErrors: false, errorCount: 0 });
	});

	it.each([
		['timeout', { killed: true, code: null, stdout: 'partial' }],
		['launch failure', { code: 'ENOENT' }],
		['no output', { code: 1, stdout: '' }],
	])('does not report success after a %s', async (_label, extra) => {
		exec.mockRejectedValue(Object.assign(new Error('boom'), extra));
		const result = await LinterService.verifySvelteFile('src/Target.svelte');
		expect(result).toMatchObject({ success: false, hasErrors: true, error: 'boom' });
	});
});
