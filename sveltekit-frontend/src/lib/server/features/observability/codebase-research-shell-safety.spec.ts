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
vi.mock('$lib/server/ollama.js', () => ({ bifrostChat: vi.fn().mockRejectedValue(new Error('off')) }));
vi.mock('$lib/server/redis.js', () => ({
	getRedis: () => ({ get: async () => null, set: async () => 'OK', setex: async () => 'OK', del: async () => 0 }),
}));
vi.mock('$lib/server/db/client.js', () => ({ pool: { query: async () => ({ rows: [] }) } }));
vi.mock('$lib/server/env.server.js', () => ({ ENV: { ROTORQUANT_CHAT_MODEL: 'test-model' } }));

import { executeCodebaseResearch } from './codebase-research.js';

describe('codebase research search safety', () => {
	beforeEach(() => {
		execFile.mockReset();
		exec.mockReset();
		execFile.mockResolvedValue({ stdout: '', stderr: '' });
	});

	it.each(['a" & echo x & "', '$(echo x)', '`echo x`', '--pre=echo'])(
		'passes a request query as one argument after -e, without a shell (%s)',
		async (query) => {
			await executeCodebaseResearch('user-1', { query, synthesize: false });
			expect(exec).not.toHaveBeenCalled();
			const call = execFile.mock.calls.find(([, args]) => args.includes(query));
			expect(call).toBeDefined();
			const [file, args] = call!;
			expect(file).toBe('rg');
			expect(args[args.indexOf(query) - 1]).toBe('-e');
			expect(args.slice(-2)).toEqual(['--', 'src/']);
		},
	);
});
