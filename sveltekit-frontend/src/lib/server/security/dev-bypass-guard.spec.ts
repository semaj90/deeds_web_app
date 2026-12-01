// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { isDevBypassRequestAllowed } from './dev-bypass-guard.js';

const allowed = (headers: Record<string, string> = {}, url = 'http://127.0.0.1:5173/api/auth/me', clientAddress: string | undefined = '127.0.0.1') =>
	isDevBypassRequestAllowed({ url: new URL(url), headers: new Headers(headers), clientAddress });

describe('dev bypass request guard', () => {
	it('allows direct local requests, including the browser on localhost and local containers', () => {
		expect(allowed()).toBe(true);
		expect(allowed({ origin: 'http://localhost:5173', 'sec-fetch-site': 'same-origin' }, 'http://localhost:5173/x', '::1')).toBe(true);
		expect(allowed({}, 'http://host.docker.internal:5173/x')).toBe(true);
	});

	it.each(['x-forwarded-for', 'x-forwarded-host', 'x-real-ip', 'forwarded', 'via'])(
		'refuses a proxied request (%s), even when it looks local', (header) => {
			expect(allowed({ [header]: '127.0.0.1' }, 'https://localhost:5178/x')).toBe(false);
		});

	it('refuses remote or unknown caller addresses and non-local host names', () => {
		expect(allowed({}, undefined, '192.168.1.20')).toBe(false);
		expect(isDevBypassRequestAllowed({ url: new URL('http://localhost/x'), headers: new Headers(), clientAddress: undefined })).toBe(false);
		expect(allowed({}, 'http://attacker.example:5173/x')).toBe(false);
	});

	it.each<Record<string, string>>([
		{ origin: 'https://attacker.example' }, { origin: 'null' }, { 'sec-fetch-site': 'cross-site' },
	])('refuses a request made by another web page %o', (headers) => {
		expect(allowed(headers)).toBe(false);
	});
});
