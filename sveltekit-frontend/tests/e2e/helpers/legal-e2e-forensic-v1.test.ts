import assert from 'node:assert/strict';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import { attachForensicCaptureV1, checkRamGuardV1 } from './legal-e2e-forensic-v1.ts';

test('LEGAL-E2E-03 captures console, pageerror, request, >=400 response, requestfailed, and null failing step', async () => {
	const fakePage = new EventEmitter();
	const { report, runStep } = attachForensicCaptureV1(fakePage, 'journey-smoke', { minFreeRamBytes: 1 });

	fakePage.emit('console', { type: () => 'error', text: () => 'boom-console' });
	fakePage.emit('console', { type: () => 'info', text: () => 'ignored' });
	fakePage.emit('pageerror', new Error('boom-page'));
	fakePage.emit('request', {});
	fakePage.emit('response', { status: () => 200, url: () => '/ok', request: () => ({ method: () => 'GET' }) });
	fakePage.emit('response', { status: () => 504, url: () => '/slow', request: () => ({ method: () => 'GET' }) });
	fakePage.emit('requestfailed', {
		url: () => '/net',
		method: () => 'POST',
		failure: () => ({ errorText: 'net::ERR_CONNECTION_REFUSED' }),
	});

	const okStep = await runStep('open-route', async () => ({ status: 200 }));
	const badStep = await runStep('analyze', async () => {
		throw new Error('BACKEND_503');
	});

	assert.equal(okStep.ok, true);
	assert.deepEqual(okStep.value, { status: 200 });
	assert.equal(badStep.ok, false);
	assert.equal(badStep.value, null);
	assert.equal(badStep.reason, 'BACKEND_503');

	assert.deepEqual(report.consoleErrors, ['boom-console']);
	assert.deepEqual(report.pageErrors, ['boom-page']);
	assert.equal(report.requestsCount, 1);
	assert.equal(report.httpFailures.length, 1);
	assert.equal(report.httpFailures[0]?.status, 504);
	assert.equal(report.requestFailures.length, 1);
	assert.equal(report.requestFailures[0]?.failure, 'net::ERR_CONNECTION_REFUSED');
	assert.equal(report.ramGuard.ok, true);
	assert.equal(checkRamGuardV1(Number.MAX_SAFE_INTEGER).ok, false);
});
