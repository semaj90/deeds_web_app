import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { registerCapturedDocToolsV1, CAPTURED_DOC_TOOL_V1 } from '../../sveltekit-frontend/src/mcp/captured-doc-tools-v1.js';

const root = existsSync(resolve('scripts/atlas/lib/read-captured-doc-page-v1.mjs')) ? process.cwd() : resolve('..');
process.chdir(root);
const requireFrontend = createRequire(resolve('sveltekit-frontend/package.json'));
const load = (name: string) => import(pathToFileURL(requireFrontend.resolve(name)).href);
const { McpServer } = await load('@modelcontextprotocol/sdk/server/mcp.js');
const { Client } = await load('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = await load('@modelcontextprotocol/sdk/inMemory.js');
const sha = (b: string | Buffer) => 'sha256:' + createHash('sha256').update(b).digest('hex');
const snapshot = '20261223T173449Z';
const manifestBytes = readFileSync(`.okf/docs/oaklib/snapshots/${snapshot}/manifest.json`);
const manifest = JSON.parse(manifestBytes.toString('utf8'));
const server = new McpServer({ name: 'captured-doc-proof', version: '1' });
registerCapturedDocToolsV1(server);
const client = new Client({ name: 'captured-doc-proof-client', version: '1' });
const [ct, st] = InMemoryTransport.createLinkedPair();
await server.connect(st);
await client.connect(ct);
const pages = [];
try {
  const listed = await client.listTools();
  if (!listed.tools.some((t: { name: string }) => t.name === CAPTURED_DOC_TOOL_V1)) throw Error('TOOL_MISSING');
  for (const p of manifest.pages) {
    const response = await client.callTool({ name: CAPTURED_DOC_TOOL_V1, arguments: { site: 'oaklib', snapshot, url: p.url } });
    if (response.isError) throw Error('MCP_READ_FAILED');
    const page = JSON.parse(response.content[0].text);
    if (sha(page.markdown) !== p.markdownSha256 || page.htmlSha256 !== p.htmlSha256 || page.manifestSha256 !== sha(manifestBytes)) throw Error('READBACK_MISMATCH');
    pages.push({ url: p.url, sourceRevision: page.sourceRevision, htmlSha256: page.htmlSha256 });
  }
  const dspyManifest = JSON.parse(readFileSync('.okf/docs/dspy/snapshots/20261218T045258Z-053564a1211d/manifest.json', 'utf8'));
  const dspyResponse = await client.callTool({name:CAPTURED_DOC_TOOL_V1,arguments:{site:'dspy',
    snapshot:'20261218T045258Z-053564a1211d',url:'https://dspy.ai/3.5.0/'}});
  if (dspyResponse.isError) throw Error('DSPY_READ_FAILED');
  const dspyPage = JSON.parse(dspyResponse.content[0].text);
  const expected = dspyManifest.pages.find((p: {canonicalUrl:string}) => p.canonicalUrl === dspyPage.url);
  if (!expected || dspyPage.sourceRevision !== expected.normalizedTextSha256 || dspyPage.htmlSha256 !== expected.rawHtmlSha256)
    throw Error('DSPY_READBACK_MISMATCH');
  pages.push({url:dspyPage.url,sourceRevision:dspyPage.sourceRevision,htmlSha256:dspyPage.htmlSha256});
} finally { await client.close(); await server.close(); }
const receipt = { schema: 'atlas.captured-doc-mcp-proof.v2', transport: 'IN_MEMORY_MCP', snapshot,
  manifestSha256: sha(manifestBytes), productVersion: manifest.productVersion, pages,
  liveTraceDeploymentVerified: false, writesPerformed: false, canonicalAuthority: false, productionAdmission: false, trainingEligible: false };
writeFileSync('.tmp/review/captured-doc-mcp-proof-v2.json', JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ verifiedPages: pages.length, productVersion: receipt.productVersion }));
