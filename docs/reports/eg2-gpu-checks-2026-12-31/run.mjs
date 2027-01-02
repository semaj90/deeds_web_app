import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
const root = 'C:/Users/james/Videos/deeds-web-app';
const frontend = resolve(root, 'sveltekit-frontend');
const dotenv = createRequire(resolve(frontend, 'package.json'))('dotenv');
dotenv.config({ path: [resolve(frontend, '.env.local'), resolve(frontend, '.env')], quiet: true });
if (!process.env.DATABASE_URL) { console.log('DATABASE_URL_NOT_SET'); process.exit(2); }
const r = spawnSync('py', ['-3.13', ...process.argv.slice(2)], { cwd: resolve(root, 'python'), env: process.env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const scrub = (s) => (s || '').replace(/postgres(ql)?:\/\/\S+/g, '<url>');
process.stdout.write(scrub(r.stdout));
process.stderr.write(scrub(r.stderr).split('\n').slice(-6).join('\n'));
process.exit(r.status ?? 1);
