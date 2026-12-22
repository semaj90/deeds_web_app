// Controlled PowerShell executor: a fixed set of read-only operations.
// Callers choose an operation id and typed arguments. They never supply script text.
// Not registered with MCP, ACP or any route.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const SERVICE_PORTS = Object.freeze([8090, 8095, 8100, 8122, 8788]);

const OPERATIONS = Object.freeze({
	// Which process listens on a known service port.
	'port-listener': {
		args: ['port'],
		script:
			"Get-NetTCPConnection -State Listen -LocalPort ([int]$env:ATLAS_ARG_PORT) -ErrorAction SilentlyContinue | " +
			'Select-Object LocalAddress,LocalPort,OwningProcess | ConvertTo-Json -Compress',
	},
	'disk-free': {
		args: [],
		script: 'Get-PSDrive -PSProvider FileSystem | Select-Object Name,Free,Used | ConvertTo-Json -Compress',
	},
});

const VALIDATORS = { port: (value) => Number.isInteger(value) && SERVICE_PORTS.includes(value) };

const sha256 = (text) => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;

export function runControlledPowerShellV1(request, { spawn = spawnSync, timeoutMs = 15_000 } = {}) {
	const { operationId, args = {}, ...extra } = request ?? {};
	if (Object.keys(extra).length) throw new Error('PWSH_UNKNOWN_REQUEST_FIELD');
	if (!Object.hasOwn(OPERATIONS, operationId)) throw new Error('PWSH_OPERATION_NOT_ALLOWED');
	const operation = OPERATIONS[operationId];
	const names = Object.keys(args);
	if (names.length !== operation.args.length || !operation.args.every((name) => names.includes(name))) {
		throw new Error('PWSH_ARGUMENTS_MISMATCH');
	}
	// Only what PowerShell needs to start: no tokens, passwords or debugger hooks are inherited.
	const env = {};
	for (const key of ['SystemRoot', 'PATH', 'PSModulePath', 'TEMP', 'TMP']) {
		if (process.env[key]) env[key] = process.env[key];
	}
	for (const name of operation.args) {
		if (!VALIDATORS[name](args[name])) throw new Error('PWSH_ARGUMENT_REJECTED');
		env[`ATLAS_ARG_${name.toUpperCase()}`] = String(args[name]);
	}
	const result = spawn('pwsh', ['-NoProfile', '-NonInteractive', '-Command', operation.script], {
		env,
		encoding: 'utf8',
		timeout: timeoutMs,
		maxBuffer: 64 * 1024,
		windowsHide: true,
		shell: false,
	});
	const stdout = result.stdout ?? '';
	return {
		schema: 'atlas.controlled-powershell-receipt.v1',
		operationId,
		args,
		ok: !result.error && result.status === 0,
		exitCode: result.status ?? null,
		failure: result.error ? String(result.error.code ?? 'SPAWN_FAILED') : null,
		stdout,
		stdoutSha256: sha256(stdout),
		writesPerformed: false,
		canonicalAuthority: false,
	};
}
