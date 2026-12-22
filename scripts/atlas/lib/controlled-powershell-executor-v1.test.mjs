import assert from 'node:assert/strict';
import test from 'node:test';
import { runControlledPowerShellV1 } from './controlled-powershell-executor-v1.mjs';

const recorder = () => {
	const calls = [];
	const spawn = (...call) => (calls.push(call), { status: 0, stdout: '[]' });
	return { calls, spawn };
};

test('refuses anything outside the allowlist before spawning', () => {
	const { calls, spawn } = recorder();
	const refused = [
		[{ operationId: 'Stop-Process' }, /PWSH_OPERATION_NOT_ALLOWED/],
		[{ operationId: '__proto__' }, /PWSH_OPERATION_NOT_ALLOWED/],
		[{ operationId: 'disk-free', script: 'whoami' }, /PWSH_UNKNOWN_REQUEST_FIELD/],
		[{ operationId: 'disk-free', args: { port: 8090 } }, /PWSH_ARGUMENTS_MISMATCH/],
		[{ operationId: 'port-listener' }, /PWSH_ARGUMENTS_MISMATCH/],
		[{ operationId: 'port-listener', args: { port: '8090; whoami' } }, /PWSH_ARGUMENT_REJECTED/],
		[{ operationId: 'port-listener', args: { port: 5434 } }, /PWSH_ARGUMENT_REJECTED/],
	];
	for (const [request, error] of refused) assert.throws(() => runControlledPowerShellV1(request, { spawn }), error);
	assert.equal(calls.length, 0);
});

test('passes arguments through a scrubbed environment, never the script text', () => {
	const { calls, spawn } = recorder();
	process.env.ATLAS_TEST_SECRET = 'do-not-inherit';
	const receipt = runControlledPowerShellV1({ operationId: 'port-listener', args: { port: 8122 } }, { spawn });
	delete process.env.ATLAS_TEST_SECRET;
	const [command, argv, options] = calls[0];
	assert.equal(command, 'pwsh');
	assert.ok(!argv.at(-1).includes('8122'));
	assert.equal(options.env.ATLAS_ARG_PORT, '8122');
	assert.equal(options.env.ATLAS_TEST_SECRET, undefined);
	assert.equal(options.shell, false);
	assert.equal(receipt.ok, true);
	assert.equal(receipt.writesPerformed, false);
});

test('a spawn failure is reported, not treated as success', () => {
	const spawn = () => ({ status: null, error: { code: 'ETIMEDOUT' } });
	const receipt = runControlledPowerShellV1({ operationId: 'disk-free' }, { spawn });
	assert.equal(receipt.ok, false);
	assert.equal(receipt.failure, 'ETIMEDOUT');
});
