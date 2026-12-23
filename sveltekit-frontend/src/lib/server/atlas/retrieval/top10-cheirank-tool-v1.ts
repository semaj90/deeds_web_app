import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { z } from 'zod';

const run = promisify(execFile);
function repositoryRoot(start: string) {
  for (let dir = path.resolve(start); ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir,'scripts/atlas/query-top10-cheirank-v1.mjs'))) return dir;
    if (path.dirname(dir) === dir) throw Error('REPOSITORY_ROOT_NOT_FOUND');
  }
}
const resultSchema = z.object({
  schema: z.literal('atlas.query-top10-cheirank.v1'),
  query: z.string(),
  results: z.array(z.object({sourceRef:z.string()}).passthrough()).max(10)
}).passthrough();

/** Read-only diagnostic. Historical graph scores remain explicitly unadmitted. */
export async function readTop10CheirankToolV1(query: string, execute: typeof run = run) {
  const parsed = z.string().trim().min(1).max(512).refine(q => !q.startsWith('--'), 'QUERY_FLAG_PREFIX').parse(query);
  const root = repositoryRoot(process.cwd());
  const {stdout} = await execute(process.execPath,
    [path.join(root,'scripts/atlas/query-top10-cheirank-v1.mjs'), parsed, '--align', '--json'],
    {cwd:root, timeout: 120000, maxBuffer: 4*1024*1024, windowsHide:true});
  const result = resultSchema.parse(JSON.parse(stdout));
  if (result.query !== parsed) throw Error('TOP10_QUERY_BINDING');
  return {...result, canonicalAuthority:false, productionAdmission:false, writesPerformed:false};
}
