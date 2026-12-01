// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const execFile = vi.hoisted(() => vi.fn());
const exec = vi.hoisted(() => vi.fn());
// Both process launchers are faked: nothing is executed by this spec.
vi.mock('child_process', async () => {
	const { promisify } = await import('node:util');
	const fake = (target: unknown) => Object.assign(() => {}, { [promisify.custom]: target });
	const mocked = { execFile: fake(execFile), exec: fake(exec) };
	return { ...mocked, default: mocked };
});

import { scanRepoHandler } from './scanRepo.js';

const scan = (pattern: string, paths: string[] = ['src']) =>
	scanRepoHandler({
		run_id: 'run-00000001',
		patterns: [{ pattern, type: 'regex' }],
		paths,
		excludes: ['dist & echo x'],
	});

describe('scan_repo process safety', () => {
	beforeEach(() => {
		execFile.mockReset();
		exec.mockReset();
		execFile.mockResolvedValue({ stdout: '', stderr: '' });
	});

	it.each(['a" & echo x & "', '$(echo x)', 'a; echo x', '--pre=echo'])(
		'passes the pattern as one argument after -e (%s)',
		async (pattern) => {
			await scan(pattern);
			expect(exec).not.toHaveBeenCalled();
			const [file, args] = execFile.mock.calls[0];
			expect(file).toBe('rg');
			expect(args[args.indexOf(pattern) - 1]).toBe('-e');
			expect(args.slice(args.indexOf('--') + 1)).toEqual(['src']);
		},
	);

	it.each(['..', '../outside', 'src/../../outside', '.env', 'src/.hidden/x', 'C:/Windows', 'D:/other'])(
		'refuses a scan target outside the app or hidden (%s)',
		async (target) => {
			await expect(scan('x', [target])).rejects.toThrow('SCAN_PATH_NOT_ALLOWED');
			expect(execFile).not.toHaveBeenCalled();
		},
	);

	it('allows the app directory itself', async () => {
		await scan('x', ['.']);
		const args = execFile.mock.calls[0][1];
		expect(args.slice(args.indexOf('--') + 1)).toEqual(['.']);
	});
});
