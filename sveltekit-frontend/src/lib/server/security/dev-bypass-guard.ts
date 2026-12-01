/**
 * Which requests may receive the development admin identity (DEV_BYPASS_AUTH). This only narrows it: the caller
 * must still require `dev && ENV.DEV_BYPASS_AUTH`.
 * Behind a proxy the socket address can look local (Caddy -> host.docker.internal), so any proxied request is
 * refused. Requests from other web pages are refused too, so a site open in the browser cannot act as the admin.
 */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', 'host.docker.internal']);
const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const PROXY_HEADERS = ['x-forwarded-for', 'x-forwarded-host', 'x-real-ip', 'forwarded', 'via'];

export function isDevBypassRequestAllowed(input: { url: URL; headers: Headers; clientAddress: string | undefined }): boolean {
	const { url, headers, clientAddress } = input;
	if (!clientAddress || !LOOPBACK_ADDRESSES.has(clientAddress)) return false;
	if (PROXY_HEADERS.some((name) => headers.has(name))) return false;
	if (!LOCAL_HOSTS.has(url.hostname)) return false;
	if (headers.get('sec-fetch-site') === 'cross-site') return false;
	const origin = headers.get('origin');
	if (origin) {
		try {
			if (!LOCAL_HOSTS.has(new URL(origin).hostname)) return false;
		} catch {
			return false;
		}
	}
	return true;
}
