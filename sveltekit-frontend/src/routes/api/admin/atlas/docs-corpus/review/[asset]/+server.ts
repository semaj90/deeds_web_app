import { json, type RequestHandler } from '@sveltejs/kit';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { requireAdmin } from '$lib/server/auth-utils.js';
import { ENV } from '$lib/server/env.server.js';
import { findRepoRoot } from '$lib/server/atlas/docs/doc-intelligence-read-model.js';
import { historyConfigured, searchLdrHistory } from '$lib/server/analytics/ldr-client.js';
import { searchViaSearXNG } from '$lib/server/ldr/web-search-client.js';
import { pool } from '$lib/server/db/client.js';
import { searchDocCorpus } from '$lib/server/atlas/docs/doc-intelligence-read-model.js';
import { readVerifiedCanonicalDocChunksV1 } from '$lib/server/atlas/docs/external-doc-citation-readback-v1.js';
import { ornithJudge, reviewFallback } from '$lib/server/atlas/docs/doc-review-judge-v1.js';

const headers = {'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
const hash = (data: Buffer|string) => 'sha256:'+createHash('sha256').update(data).digest('hex');
const input = z.object({query:z.string().trim().min(2).max(240), discover:z.boolean(),product:z.string().max(100).optional(),version:z.string().max(100).optional()}).strict();

async function judge({query,product,version}:z.infer<typeof input>){
 try{
  const results=await searchDocCorpus({pool,root:findRepoRoot(),q:query,limit:2,product:product||null,productVersion:version||null});
  if(results.mode!=='POSTGRES_FTS'||!results.hits.length)return {status:'ABSTAIN_NO_VERIFIED_CONTEXT'};
  const readback=await readVerifiedCanonicalDocChunksV1({pool,hits:results.hits});
  const citations=readback.citations;
  if(readback.status!=='VERIFIED')return {status:'ABSTAIN_NO_VERIFIED_CONTEXT',reason:readback.blockers[0]?.reason};
  return await reviewFallback(query,readback,async()=>{
   const result=await pool.query('SELECT EXISTS (SELECT 1 FROM public.nes_chrom_kag_dag_hits WHERE chunk_id=ANY($1::text[]) OR source_ref=ANY($2::text[])) AS hit',
    [citations.map(c=>c.chunkId),citations.map(c=>c.url)]);
   return result.rows[0]?.hit;
  },ENV.DOC_REVIEW_APPROVED_PROMPT_SHA256,ornithJudge);
 }catch{return {status:'ABSTAIN_READBACK_OR_JUDGE_UNAVAILABLE'}}
}

export const GET: RequestHandler = async event => {
 requireAdmin(event);
 const asset=event.params.asset ?? '';
 const domains=/^domain-(review\.ndjson|\d{1,3}\.png)$/.test(asset);
 const file=domains?asset.slice(7):asset;
 const fail=()=>json({error:'REVIEW_UNAVAILABLE'},{status:404,headers});
 if(!/^(review\.html|review\.ndjson|[a-z0-9-]+\.png)$/.test(file))return fail();
 try {
  const dir=join(findRepoRoot(),domains?'.tmp/review/domain-sample-1798487933450':'.tmp/review/webgpu-domain-1798487071963');
  const raw=await readFile(join(dir,'manifest.json'));
  if(hash(raw)!==(domains?'sha256:bb24bc2933f8d34a6a9ed0dc2036d226f2bb6187c1324b72836adbc843d71462':'sha256:d5446302150bf81e5c8b8dc5452970be655994d0dcbe6d0bae7d18fbde8bc388'))return fail();
  const manifest=JSON.parse(raw.toString());
  if(!manifest.files[file])return fail();
  const data=await readFile(join(dir,file));
  if(hash(data)!==manifest.files[file])return fail();
  return new Response(new Uint8Array(data),{headers:{...headers,
   'Content-Type':file.endsWith('.png')?'image/png':file.endsWith('.html')?'text/html; charset=utf-8':'application/x-ndjson',
   'Content-Security-Policy':"sandbox allow-scripts allow-downloads allow-popups; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'self'"}});
 }catch{return fail()}
};

export const POST: RequestHandler = async event=>{
 requireAdmin(event);
 const parsed=input.safeParse(await event.request.json().catch(()=>null));
 if(!parsed.success||event.params.asset!=='discover')return json({error:'INVALID_INPUT'},{status:400,headers});
 const {query,discover}=parsed.data;
 const sourceRevision=hash(query);
 const classify=async()=>{
  const res=await fetch(new URL('/classify',ENV.NLP_SIDECAR_URL || ENV.LANGEXTRACT_BASE_URL),{method:'POST',headers:{'content-type':'application/json'},
   signal:AbortSignal.timeout(5000),body:JSON.stringify({text:query,sourceRef:'review/query',sourceRevision,runModelChallenger:false})});
  const x=await res.json();
  if(!res.ok||x.sourceRevision!==sourceRevision||x.writesPerformed!==false||x.canonicalAuthority!==false)throw Error('Unbound');
  return {domain:x.domain,candidate:x.atlasdomCandidate,revision:x.producerRevision};
 };
 const [nlp,history,web]=await Promise.allSettled([classify(),searchLdrHistory(query,{historyOnly:true}),discover?searchViaSearXNG(query,5,'doc-review'):Promise.resolve([])]);
 const links=[...(history.status==='fulfilled'?history.value?.sources??[]:[]),...(web.status==='fulfilled'?web.value:[])];
 return json({authority:'PROPOSAL_ONLY',sourceRevision,nlp:nlp.status==='fulfilled'?nlp.value:null,
  history:!historyConfigured?'Unconfigured':history.status==='rejected'?'Unavailable':history.value?'Found':'No match',
  web:!discover?'Off':!ENV.DOC_REVIEW_SEARXNG_URL?'Unconfigured':web.status==='fulfilled'&&web.value.length?'Found':'Unavailable or empty',
  links:links.filter(x=>/^https?:\/\//i.test(x.url)).slice(0,10).map(({title,url})=>({title,url})),
  judge:await judge(parsed.data)}, {headers});
};
