import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
const output = process.argv[2];
if (!/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('SCRATCH_OUTPUT_REQUIRED');
const endpoint = new URL(process.env.TRACE_MCP_HTTP_URL ?? 'http://127.0.0.1:8788/mcp');
if (!['127.0.0.1','localhost','[::1]'].includes(endpoint.hostname)) throw Error('LOCAL_ENDPOINT_REQUIRED');
const client = new Client({name:'wave48-readonly-inventory',version:'1.0.0'});
const tools: Array<{name:string; schemaSha256:string}> = [];
let status = 'UNREACHABLE', error: string | null = null;
try {
  await client.connect(new StreamableHTTPClientTransport(endpoint), {timeout:15000});
  let cursor: string | undefined;
  const cursors = new Set<string>();
  do {
    const page = await client.listTools(cursor ? {cursor} : undefined, {timeout:15000});
    for (const t of page.tools) tools.push({name:t.name,
      schemaSha256:createHash('sha256').update(JSON.stringify(t.inputSchema)).digest('hex')});
    cursor = page.nextCursor;
    if (cursor && cursors.has(cursor) || tools.length > 5000) throw Error('LIST_BUDGET');
    if (cursor) cursors.add(cursor);
  } while (cursor);
  status = 'REACHABLE';
} catch (e) { error = e instanceof Error ? e.name : 'MCP_ERROR'; }
finally { await client.close().catch(() => {}); }
const report = {schema:'atlas.wave48.live-mcp-inventory.v1',status,error,endpoint:endpoint.origin + endpoint.pathname,
  toolCount:tools.length,tools:tools.sort((a,b)=>a.name.localeCompare(b.name)),
  toolCalls:0,canonicalAuthority:false,productionAdmission:false,trainingEligible:false};
writeFileSync(output,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({status,toolCount:tools.length,error}));
