// CLI for the alignment core. Read-only.
// Usage: tsx symbol-ace-align-v1.mts '{"file":"<repo-relative>","maxSymbols":20}'
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { alignSymbols, SYMBOL_REGISTRY_SQL, SYMBOL_VERSIONS_SQL, type RegistryRead } from '../../src/lib/server/atlas/indexing/symbol-ace-align-v1';
import { loadRepoEnv, resolveDatabaseUrl } from '../../../scripts/atlas/connection-config.mjs';

async function readRegistry(refs: string[]): Promise<RegistryRead> {
  let client: pg.Client | null = null;
  try {
    client = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()), connectionTimeoutMillis: 3000, statement_timeout: 5000 });
    await client.connect();
    await client.query('BEGIN READ ONLY');
    const { rows } = await client.query(SYMBOL_REGISTRY_SQL, [refs]);
    await client.query('ROLLBACK');
    return { state: 'READ', rows };
  } catch (error: any) {
    return { state: 'UNAVAILABLE', rows: [], reason: String(error?.code ?? error?.name ?? 'ERROR') };
  } finally {
    await client?.end().catch(() => {});
  }
}

async function readVersions(candidates: Array<{sourceRef: string; sourceRevision: string; name: string;
  kind: string; startByte: number; endByte: number; declarationSha256: string}>): Promise<RegistryRead> {
  if (!candidates.length) return { state: 'READ', rows: [] };
  let client: pg.Client | null = null;
  try {
    client = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()), connectionTimeoutMillis: 3000, statement_timeout: 5000 });
    await client.connect();
    await client.query('BEGIN READ ONLY');
    const { rows } = await client.query(SYMBOL_VERSIONS_SQL, [JSON.stringify(candidates)]);
    await client.query('ROLLBACK');
    return { state: 'READ', rows };
  } catch (error: any) {
    return { state: 'UNAVAILABLE', rows: [], reason: String(error?.code ?? error?.name ?? 'ERROR') };
  } finally { await client?.end().catch(() => {}); }
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

alignSymbols(JSON.parse(process.argv[2] ?? '{}'), { root, readRegistry, readVersions })
  .then((result) => process.stdout.write(JSON.stringify(result)))
  .catch((error) => { process.stderr.write(String(error?.message ?? error).slice(0, 500)); process.exitCode = 1; });
