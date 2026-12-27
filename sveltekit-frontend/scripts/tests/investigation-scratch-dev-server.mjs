// Second dev server on the scratch database: no boot tasks, no shared Valkey or RabbitMQ.
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
const app = fileURLToPath(new URL('../..', import.meta.url));
process.chdir(app);
const { loadRuntimeEnv } = await import(pathToFileURL(`${app}/src/lib/server/config/load-runtime-env.js`).href);
loadRuntimeEnv();
const url = new URL(process.env.DATABASE_URL);
url.pathname = '/legal_ai_live_integration_scratch';
const env = {
	...process.env,
	DATABASE_URL: url.toString(), ATLAS_DATA_ENVIRONMENT: '', ADMIN_DATABASE_URL: url.toString(),
	DEV_BYPASS_AUTH: 'false', CLUSTER_WORKER_ID: '2', SKIP_BOOT_WARMUP: 'true',
	RABBITMQ_URL: 'amqp://127.0.0.1:1', REDIS_PORT: '1', REDIS_URL: 'redis://127.0.0.1:1'
};
const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'dev', '--port', '5199', '--strictPort'], { env, stdio: 'inherit' });
child.on('exit', (code) => process.exit(code ?? 0));
