/**
 * feature_label classification pipeline, read-only against PostgreSQL.
 *
 * run:   reads atlas_packets in a READ ONLY transaction, writes proposals (gitignored
 *        .tmp), a summary report, and a BLIND review sheet. No database writes.
 * eval:  scores an exported review file against the sample from a run.
 *
 *   cd sveltekit-frontend
 *   npx tsx --env-file=.env ../scripts/atlas/feature-label-classify-v1.mts run
 *   npx tsx ../scripts/atlas/feature-label-classify-v1.mts eval --run=<runDir> --reviews=<file.jsonl>
 *
 * Applying proposals to canonical data is deliberately not implemented here.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	FEATURE_CLASS_KEYS_V1,
	classifyFeatureLabelV1,
	featureLabelClassifierRevisionV1,
	featureLabelStratumV1,
	sampleForFeatureLabelReviewV1,
} from '../../sveltekit-frontend/src/lib/server/labels/feature-label-classifier-v1.js';
import { REVIEW_ABSTENTIONS_V1, evaluateFeatureLabelReviewV1 } from '../../sveltekit-frontend/src/lib/server/labels/feature-label-review-eval-v1.js';
import { FEATURE_LABEL_REGISTRY } from '../../sveltekit-frontend/src/lib/server/labels/feature-label-registry.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PER_STRATUM = 40;
const SEED = 'feature-label-review-2026-11-28';
const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const sha = (value: string) => `sha256:${createHash('sha256').update(value).digest('hex')}`;
const jsonl = (rows: unknown[]) => rows.map((row) => JSON.stringify(row)).join('\n') + '\n';
const readJsonl = (path: string) => readFileSync(path, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
/** Never overwrite: audit outputs are kept. */
const writeNew = (path: string, text: string) => writeFileSync(path, text, { flag: 'wx' });

async function readPackets() {
	const url = process.env.DATABASE_URL;
	if (!url) throw new Error('DATABASE_URL is not set (run with --env-file=.env from sveltekit-frontend)');
	const pg = createRequire(join(ROOT, 'sveltekit-frontend/package.json'))('pg');
	const client = new pg.Client({ connectionString: url });
	await client.connect();
	try {
		await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
		const server = await client.query('SELECT inet_server_port() AS port, current_database() AS db');
		const result = await client.query('SELECT packet_key, source_ref, feature_label FROM atlas_packets ORDER BY packet_key');
		return { rows: result.rows as { packet_key: string; source_ref: string | null; feature_label: string | null }[], server: server.rows[0] };
	} finally {
		await client.query('ROLLBACK').catch(() => {});
		await client.end();
	}
}

function reviewSheetHtml(rows: { sourceRef: string }[], manifest: string) {
	const data = JSON.stringify({
		manifest,
		rows: rows.map((r) => r.sourceRef),
		choices: [...FEATURE_CLASS_KEYS_V1, ...REVIEW_ABSTENTIONS_V1],
		help: FEATURE_LABEL_REGISTRY.filter((e) => e.key !== 'general').map((e) => [e.key, e.description]),
	}).replace(/</g, '\\u003c');
	return `<!doctype html><meta charset="utf-8"><title>feature_label blind review</title>
<style>body{font:14px system-ui;margin:24px;max-width:1000px}li{margin:8px 0}code{display:block;word-break:break-all}.bar{position:sticky;top:0;background:#fff;padding:8px 0;border-bottom:1px solid #ccc}</style>
<h1>feature_label blind review</h1>
<p>Open each file and judge its main job. Predictions are hidden on purpose. Use NONE_OF_THESE or AMBIGUOUS when no single key fits; SKIP if you cannot judge. For a second review, a different person loads the first export, then picks their own answers without seeing the first ones.</p>
<ul id="help"></ul>
<div class="bar">Reviewer <input id="who"> <label><input type="checkbox" id="second"> second reviewer</label> <input type="file" id="load" accept=".jsonl"> <button id="save">Export JSONL</button> <span id="count"></span></div>
<ol id="list"></ol>
<script>
const D=${data};const KEY='flr:'+D.manifest;
const S=JSON.parse(localStorage.getItem(KEY)||'{}');
const el=(t,x)=>{const e=document.createElement(t);if(x!==undefined)e.textContent=x;return e};
for(const [k,d] of D.help)document.getElementById('help').append(el('li',k+': '+d));
const second=document.getElementById('second');
function render(){const list=document.getElementById('list');list.textContent='';
 for(const ref of D.rows){if(second.checked&&!(S[ref]&&S[ref].reviewedKey))continue;
  const li=el('li');li.append(el('code',ref));const sel=el('select');sel.append(el('option',''));
  for(const c of D.choices)sel.append(el('option',c));
  const f=second.checked?['secondReviewedKey','secondReviewer','secondReviewedAt']:['reviewedKey','reviewer','reviewedAt'];
  sel.value=(S[ref]&&S[ref][f[0]])||'';
  sel.onchange=()=>{const who=document.getElementById('who').value.trim();if(!who){alert('Enter your reviewer name first');sel.value='';return}
   S[ref]=S[ref]||{};if(sel.value){S[ref][f[0]]=sel.value;S[ref][f[1]]=who;S[ref][f[2]]=new Date().toISOString()}else for(const k of f)delete S[ref][k];
   localStorage.setItem(KEY,JSON.stringify(S));progress()};
  li.append(sel);list.append(li)}progress()}
function progress(){const n=Object.values(S).filter(v=>v.reviewedKey).length,m=Object.values(S).filter(v=>v.secondReviewedKey).length;document.getElementById('count').textContent=n+'/'+D.rows.length+' reviewed, '+m+' second-reviewed'}
second.onchange=render;
document.getElementById('load').onchange=async e=>{for(const line of (await e.target.files[0].text()).split('\\n').filter(Boolean)){const r=JSON.parse(line);if(r.sampleManifestSha256!==D.manifest){alert('That file belongs to a different sample');return}const {schema,sampleManifestSha256,sourceRef,...rest}=r;S[sourceRef]=Object.fromEntries(Object.entries(rest).filter(([,v])=>v!==null))}localStorage.setItem(KEY,JSON.stringify(S));render()};
document.getElementById('save').onclick=()=>{const out=D.rows.filter(r=>S[r]&&S[r].reviewedKey).map(r=>JSON.stringify({schema:'atlas.feature-label-review.v1',sampleManifestSha256:D.manifest,sourceRef:r,reviewedKey:S[r].reviewedKey,reviewer:S[r].reviewer,reviewedAt:S[r].reviewedAt,secondReviewedKey:S[r].secondReviewedKey??null,secondReviewer:S[r].secondReviewer??null,secondReviewedAt:S[r].secondReviewedAt??null})).join('\\n')+'\\n';const a=el('a');a.href=URL.createObjectURL(new Blob([out]));a.download='feature-label-reviews.jsonl';a.click()};
render();
</script>`;
}

async function run() {
	const { rows, server } = await readPackets();
	const classified = rows.map((row) => {
		const proposal = classifyFeatureLabelV1({ sourceRef: row.source_ref, featureLabel: row.feature_label });
		return { packetKey: row.packet_key, sourceRef: row.source_ref ?? '', currentLabel: row.feature_label, proposal, stratum: featureLabelStratumV1(proposal) };
	});
	const tally = (values: string[]) => Object.fromEntries([...values.reduce((m, v) => m.set(v, (m.get(v) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1]));
	const inScope = classified.filter((r) => r.proposal.status !== 'EXCLUDED');
	const uniqueInScope = [...new Map(inScope.map((r) => [r.sourceRef, r])).values()];
	const stratumPopulation = tally(uniqueInScope.map((r) => r.stratum));
	const sample = sampleForFeatureLabelReviewV1(inScope, PER_STRATUM, SEED);
	const predictions = sample.map((r) => ({ sourceRef: r.sourceRef, predictedKey: r.proposal.status === 'PROPOSED' ? r.proposal.key : null, stratum: r.stratum }));
	const sampleManifestSha256 = sha(JSON.stringify({ SEED, PER_STRATUM, ...featureLabelClassifierRevisionV1(), predictions }));

	const stamp = new Date().toISOString().replace(/[:.]/g, '-');
	const runDir = join(ROOT, '.tmp/atlas/feature-label-classification-v1', stamp);
	mkdirSync(runDir, { recursive: true });
	const proposalsText = jsonl(classified.map(({ stratum: _s, ...r }) => r));
	writeNew(join(runDir, 'proposals.jsonl'), proposalsText);
	writeNew(join(runDir, 'review-sheet-blind.html'), reviewSheetHtml(sample, sampleManifestSha256));
	// Kept apart from the sheet so reviewers do not see predictions.
	writeNew(join(runDir, 'sample-key.json'), JSON.stringify({ sampleManifestSha256, stratumPopulation, predictions }, null, 1));

	const summary = {
		schema: 'atlas.feature-label-classification-run.v1',
		createdAt: new Date().toISOString(),
		canonicalAuthority: false,
		writesPerformed: false,
		database: server,
		...featureLabelClassifierRevisionV1(),
		packets: classified.length,
		byStatus: tally(classified.map((r) => r.proposal.status)),
		exclusions: tally(classified.flatMap((r) => (r.proposal.status === 'EXCLUDED' ? [r.proposal.exclusion] : []))),
		inScopePackets: inScope.length,
		inScopeUniqueSources: uniqueInScope.length,
		proposedByKey: tally(inScope.flatMap((r) => (r.proposal.status === 'PROPOSED' ? [r.proposal.key] : []))),
		proposedByTier: tally(inScope.flatMap((r) => (r.proposal.status === 'PROPOSED' ? [r.proposal.tier] : []))),
		stratumPopulation,
		reviewSample: { rows: sample.length, perStratum: PER_STRATUM, seed: SEED, sampleManifestSha256 },
		proposalsSha256: sha(proposalsText),
		runDir: runDir.slice(ROOT.length + 1).replace(/\\/g, '/'),
		accuracy: 'NOT_MEASURED: no integrity-checked human review exists',
	};
	const reportPath = join(ROOT, 'docs/reports', `feature-label-classification-v1-${stamp}.json`);
	writeNew(reportPath, JSON.stringify(summary, null, 2));
	console.log(JSON.stringify(summary, null, 2));
	console.log(`report: ${reportPath}`);
}

function evaluate() {
	const runDir = arg('run');
	const reviews = arg('reviews');
	if (!runDir || !reviews) throw new Error('eval needs --run=<runDir> --reviews=<file.jsonl>');
	const keyPath = resolve(runDir, 'sample-key.json');
	if (!existsSync(keyPath)) throw new Error(`No sample key at ${keyPath}`);
	const key = JSON.parse(readFileSync(keyPath, 'utf8'));
	const result = evaluateFeatureLabelReviewV1({ rows: readJsonl(resolve(reviews)), ...key });
	console.log(JSON.stringify(result, null, 2));
	if (result.status !== 'MEASURED') process.exitCode = 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const command = process.argv[2];
	if (command === 'run') await run();
	else if (command === 'eval') evaluate();
	else {
		console.error('usage: feature-label-classify-v1.mts <run|eval>');
		process.exitCode = 1;
	}
}
