/**
 * GET for caller-supplied URLs: resolves the host, requires public addresses, and re-checks every redirect.
 * validateExternalUrl() alone only looks at the text of the URL. Limit: fetch() resolves the name again, so an
 * answer that changes between the two lookups is not blocked (needs connection pinning or an egress proxy).
 * Python twin: python/atlas_public_url_guard_v1.py.
 */
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { validateExternalUrl } from './url-validator.js';

const MAX_REDIRECTS = 5;

const blocked = new BlockList();
for (const [network, prefix] of [
	['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
	['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
	['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(network, prefix, 'ipv4');
// For IPv6 only global unicast (2000::/3) is allowed, minus the documentation range.
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
blocked.addSubnet('2001:db8::', 32, 'ipv6');

export function isPublicAddress(address: string): boolean {
	const family = isIP(address);
	if (family === 4) return !blocked.check(address, 'ipv4');
	if (family === 6) return globalV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
	return false;
}

type Resolve = (hostname: string) => Promise<Array<{ address: string }>>;
const resolveAll: Resolve = (hostname) => lookup(hostname, { all: true });

export async function assertPublicUrl(url: string, resolve: Resolve = resolveAll): Promise<void> {
	const check = validateExternalUrl(url);
	if (!check.valid) throw new Error(check.error ?? 'invalid_url');
	const parsed = new URL(url);
	if (parsed.username || parsed.password) throw new Error('URL_CREDENTIALS_NOT_ALLOWED');
	const host = parsed.hostname.replace(/^\[|\]$/g, '');
	const addresses = isIP(host) ? [{ address: host }] : await resolve(host);
	if (!addresses.length || !addresses.every((entry) => isPublicAddress(entry.address))) throw new Error('URL_NOT_PUBLIC');
}

export async function fetchPublicUrl(url: string, init: RequestInit = {}, resolve: Resolve = resolveAll): Promise<Response> {
	let current = url;
	for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
		await assertPublicUrl(current, resolve);
		const response = await fetch(current, { ...init, redirect: 'manual' });
		const location = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
		if (!location) return response;
		current = new URL(location, current).toString();
	}
	throw new Error('TOO_MANY_REDIRECTS');
}
