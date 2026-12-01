// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assertPublicUrl, fetchPublicUrl, isPublicAddress } from './public-fetch.js';

const resolvesTo = (...addresses: string[]) => async () => addresses.map((address) => ({ address }));

describe('public fetch', () => {
	afterEach(() => vi.unstubAllGlobals());

	it.each(['127.0.0.1', '10.0.0.5', '172.17.0.1', '192.168.65.254', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '2001:db8::1', 'not-an-ip'])('rejects %s', (address) => {
		expect(isPublicAddress(address)).toBe(false);
	});

	it('accepts public addresses', () => {
		expect(['93.184.216.34', '2606:4700::1111'].map(isPublicAddress)).toEqual([true, true]);
	});

	it('rejects a public-looking name that resolves inside the network', async () => {
		await expect(assertPublicUrl('https://looks-public.example/', resolvesTo('93.184.216.34', '10.0.0.1'))).rejects.toThrow('URL_NOT_PUBLIC');
	});

	it('does not follow a redirect to an internal address', async () => {
		const fetchMock = vi.fn(async () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1:8095/health' } }));
		vi.stubGlobal('fetch', fetchMock);
		await expect(fetchPublicUrl('https://public.example/', {}, resolvesTo('93.184.216.34'))).rejects.toThrow(/not allowed|URL_NOT_PUBLIC/);
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it('follows a public redirect and stops a loop', async () => {
		const replies = [new Response(null, { status: 301, headers: { location: '/next' } }), new Response('done')];
		vi.stubGlobal('fetch', vi.fn(async () => replies.shift()!));
		await expect(fetchPublicUrl('https://public.example/', {}, resolvesTo('93.184.216.34')).then((r) => r.text())).resolves.toBe('done');
		vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 302, headers: { location: '/again' } })));
		await expect(fetchPublicUrl('https://public.example/', {}, resolvesTo('93.184.216.34'))).rejects.toThrow('TOO_MANY_REDIRECTS');
	});
});
