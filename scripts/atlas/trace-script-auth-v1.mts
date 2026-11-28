/**
 * Read-only auth trace for scripts that call the app's /api routes.
 *
 * For each tracked script that names the dev server (5173/5178): which /api paths it
 * mentions, what the shared gate requires for each, and which credential the file appears
 * to send. Text matching only: a credential supplied by an imported helper is missed, and
 * a path built from variables may be missed. Nothing is executed.
 *
 *   cd sveltekit-frontend && npx tsx ../scripts/atlas/trace-script-auth-v1.mts [--probe]
 *
 * --probe sends one cookie-less GET /api/auth/session to loopback to report the identity
 * an anonymous caller gets right now.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateApiRouteAccess, isPublicApiPath } from '../../sveltekit-frontend/src/lib/server/auth/api-route-access.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SELF = 'scripts/atlas/trace-script-auth-v1.mts';
const APP_HOST = /(localhost|127\.0\.0\.1):(5173|5178)/;

const CREDENTIALS = {
	sessionCookie: /auth_session|storageState|['"]?cookie['"]?\s*:|set-cookie|-b\s+\$|--cookie/i,
	login: /\/api\/auth\/(login|demo-login)|\/api\/dev\/login-demo/,
	serviceKey: /x-service-key/i,
	authorizationHeader: /['"]?authorization['"]?\s*:/i,
};

export type Gate = 'PUBLIC' | 'SIGNED_IN' | 'ADMIN';
export function gateFor(path: string): Gate {
	if (isPublicApiPath(path)) return 'PUBLIC';
	return evaluateApiRouteAccess(path, { role: 'user' }) ? 'ADMIN' : 'SIGNED_IN';
}

export function apiPaths(source: string): string[] {
	const found = source.match(/\/api\/[A-Za-z0-9_\-./]*(?:\$\{[^}]*\}[A-Za-z0-9_\-./]*)*/g) ?? [];
	return [...new Set(found.map((p) => p.replace(/\$\{[^}]*\}/g, 'x').replace(/[./]+$/, '')))].filter((p) => p.length > 5).sort();
}

export function traceSource(source: string) {
	const credentials = Object.entries(CREDENTIALS).filter(([, pattern]) => pattern.test(source)).map(([name]) => name);
	const paths = apiPaths(source).map((path) => ({ path, gate: gateFor(path) }));
	const needsIdentity = paths.some((p) => p.gate !== 'PUBLIC');
	// The shared gate reads only the session identity, so a service key or bearer header alone does not pass it.
	const sendsSession = credentials.includes('sessionCookie') || credentials.includes('login');
	const verdict = !needsIdentity ? 'PUBLIC_PATHS_ONLY' : sendsSession ? 'HAS_SESSION_REFERENCE' : 'NEEDS_BYPASS';
	return { credentials, paths, verdict };
}

async function probe() {
	try {
		const response = await fetch('http://127.0.0.1:5173/api/auth/session', { signal: AbortSignal.timeout(60_000), redirect: 'manual' });
		const body = (await response.json()) as { authenticated?: boolean; session?: { id?: string }; user?: { role?: string } };
		return {
			status: response.status,
			anonymousIsAuthenticated: body.authenticated === true,
			anonymousRole: body.user?.role ?? null,
			isDevBypassSession: body.session?.id === 'dev-bypass-session',
		};
	} catch (error) {
		return { status: null, error: (error as Error).message };
	}
}

async function main() {
	const files = execFileSync('git', ['ls-files', 'scripts', 'sveltekit-frontend/scripts', 'sveltekit-frontend/tests/e2e'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
		.split('\n')
		.filter((f) => /\.(m?[jt]s|cjs|py|sh|ps1)$/.test(f) && !/backups?\//.test(f) && f !== SELF && !f.endsWith('.test.mjs'));
	// Typed explicitly: with strict mode off an untyped empty array is inferred as never[].
	const rows: Array<{ file: string } & ReturnType<typeof traceSource>> = [];
	for (const file of files) {
		let source: string;
		try { source = readFileSync(join(ROOT, file), 'utf8'); } catch { continue; }
		if (!APP_HOST.test(source) || !source.includes('/api/')) continue;
		const trace = traceSource(source);
		if (trace.paths.length) rows.push({ file, ...trace });
	}
	const count = (values: string[]) => values.reduce<Record<string, number>>((out, v) => ({ ...out, [v]: (out[v] ?? 0) + 1 }), {});
	const receipt = {
		schema: 'atlas.script-auth-trace.v1',
		createdAt: new Date().toISOString(),
		writesPerformed: false,
		caveat: 'Text matching over tracked files. NEEDS_BYPASS means no session credential was seen in the file itself.',
		liveProbe: process.argv.includes('--probe') ? await probe() : 'NOT_RUN',
		scripts: rows.length,
		byVerdict: count(rows.map((r) => r.verdict)),
		byCredential: count(rows.flatMap((r) => (r.credentials.length ? r.credentials : ['none_seen']))),
		needsBypassWithAdminPaths: rows.filter((r) => r.verdict === 'NEEDS_BYPASS' && r.paths.some((p) => p.gate === 'ADMIN')).length,
		rows,
	};
	const out = join(ROOT, '.tmp/review', `script-auth-trace-v1-${receipt.createdAt.replace(/[:.]/g, '-')}.json`);
	mkdirSync(dirname(out), { recursive: true });
	writeFileSync(out, JSON.stringify(receipt, null, 1), { flag: 'wx' });
	const { rows: _rows, ...summary } = receipt;
	console.log(JSON.stringify(summary, null, 2));
	console.log('sample NEEDS_BYPASS:', rows.filter((r) => r.verdict === 'NEEDS_BYPASS').slice(0, 10).map((r) => r.file));
	console.log('receipt:', out);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
