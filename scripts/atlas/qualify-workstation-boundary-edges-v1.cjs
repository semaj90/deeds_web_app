// Read-only source inspection. All ownership and dependency results are proposals.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const ts = require('typescript');
const [base, edgeFile, out, refinement] = process.argv.slice(2);
if (!base || !edgeFile || !out) throw Error('usage: base-review-dir edges.ndjson new-output-dir');
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const readRows = f => fs.readFileSync(f, 'utf8').trimEnd().split('\n').filter(Boolean).map(JSON.parse);
const receipt = JSON.parse(fs.readFileSync(path.join(base, 'receipt.json')));
const manifestName = receipt.manifestSha256 ? 'git-path-proposals.ndjson' : receipt.artifacts?.['ownership.ndjson'] ? 'ownership.ndjson' : 'ownership-review.ndjson';
const ownershipBytes = fs.readFileSync(path.join(base, manifestName));
if (sha(ownershipBytes) !== (receipt.manifestSha256 ?? receipt.artifacts[manifestName])) throw Error('OWNERSHIP_DIGEST_MISMATCH');
const rows = ownershipBytes.toString('utf8').trimEnd().split('\n').map(JSON.parse);
for (const row of rows) {
  row.reviewOwner ??= row.proposedOwner;
  row.reason ??= 'V5_PROPOSAL';
}
if (refinement) {
  const rr = JSON.parse(fs.readFileSync(path.join(refinement,'receipt.json')));
  const rb = fs.readFileSync(path.join(refinement,'ownership.ndjson'));
  if (sha(rb) !== (rr.outputSha256 ?? rr.artifacts?.['ownership.ndjson']) || rr.inputManifestSha256 !== sha(ownershipBytes)) throw Error('REFINEMENT_IDENTITY_MISMATCH');
  const refined = new Map(rb.toString('utf8').trimEnd().split('\n').map(JSON.parse).map(r => [r.path,r]));
  for (const row of rows) {
    const r = refined.get(row.path);
    if (!r || r.gitIndexBlob !== row.gitIndexBlob) throw Error('REFINEMENT_ROW_MISMATCH');
    row.reviewOwner = r.proposedOwner;
    row.reason = r.reason;
  }
}
const byPath = new Map(rows.map(r => [r.path, r]));
const registryBytes = fs.readFileSync('docs/architecture/runtime-ownership-registry.json');
const registryPaths = new Set();
function collectRegistry(value) {
  if (!value || typeof value !== 'object') return;
  if (value.classification === 'CANONICAL_OWNER' && typeof value.path === 'string' && byPath.has(value.path))
    registryPaths.add(value.path);
  for (const child of Object.values(value)) collectRegistry(child);
}
collectRegistry(JSON.parse(registryBytes));
const manifests = new Map();
for (const r of rows) {
  if (!/(^|\/)(package\.json|go\.mod|Cargo\.toml|pyproject\.toml)$/.test(r.path)) continue;
  try {
    const bytes = fs.readFileSync(r.path);
    const name = r.path.endsWith('package.json') ? JSON.parse(bytes).name : null;
    manifests.set(path.posix.dirname(r.path), { path:r.path, name:name ?? null, sha256:sha(bytes) });
  } catch {}
}
function ownerManifest(p) {
  for (let dir = path.posix.dirname(p); ; dir = path.posix.dirname(dir)) {
    if (manifests.has(dir)) return manifests.get(dir);
    if (dir === '.') return null;
  }
}
function classify(r) {
  if (r.reviewOwner === 'UNCLASSIFIED' && registryPaths.has(r.path) && /(?:^|\/)atlas(?:\/|_|-)|parent-atlas/.test(r.path))
    return {owner:'PARENT_ATLAS_CANDIDATE', reason:'REGISTERED_CANONICAL_OWNER_REVIEW',
      witness:{path:'docs/architecture/runtime-ownership-registry.json',sha256:sha(registryBytes)}};
  if (r.reviewOwner !== 'UNCLASSIFIED') return {owner:r.reviewOwner, reason:r.reason};
  const m = ownerManifest(r.path);
  if (m?.path !== 'package.json' && m?.name && /^(?:@[^/]+\/)?parent-atlas(?:-|$)/.test(m.name))
    return {owner:'PARENT_ATLAS_CANDIDATE', reason:'NAMED_PACKAGE_MANIFEST', witness:m};
  if (m?.path !== 'package.json' && m?.name && /^(?:@[^/]+\/)?legal-ai(?:-|$)/.test(m.name))
    return {owner:'LEGAL_AI_CANDIDATE', reason:'NAMED_PACKAGE_MANIFEST', witness:m};
  return {owner:'UNCLASSIFIED', reason:'REQUIRES_OWNER_REVIEW', witness:m};
}
function inspect(p) {
  const bytes = fs.readFileSync(p), text = bytes.toString('utf8');
  const chunks = p.endsWith('.svelte') ? [...text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(m => ({text:m[1], offset:m.index + m[0].indexOf(m[1])})) : [{text,offset:0}];
  const uses = new Map();
  for (const chunk of chunks) {
    const sf = ts.createSourceFile(p + '.ts', chunk.text, ts.ScriptTarget.Latest, true);
    function add(spec, kind, node) {
      if (!spec) return;
      const line = text.slice(0, chunk.offset + node.getStart(sf)).split('\n').length;
      const list = uses.get(spec) ?? [];
      list.push({kind, line}); uses.set(spec, list);
    }
    function visit(n) {
      if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier)) {
        const c = n.importClause;
        const allType = c?.isTypeOnly || (c && !c.name && c.namedBindings && ts.isNamedImports(c.namedBindings) && c.namedBindings.elements.length > 0 && c.namedBindings.elements.every(x => x.isTypeOnly));
        add(n.moduleSpecifier.text, allType ? 'TYPE_ONLY' : 'RUNTIME', n);
      } else if (ts.isExportDeclaration(n) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) {
        const allType = n.isTypeOnly || (n.exportClause && ts.isNamedExports(n.exportClause) && n.exportClause.elements.length > 0 && n.exportClause.elements.every(x => x.isTypeOnly));
        add(n.moduleSpecifier.text, allType ? 'TYPE_ONLY' : 'RUNTIME', n);
      } else if (ts.isCallExpression(n) && (n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === 'require'))) {
        if (n.arguments.length && ts.isStringLiteralLike(n.arguments[0])) add(n.arguments[0].text, 'DYNAMIC_LITERAL', n);
      }
      ts.forEachChild(n, visit);
    }
    visit(sf);
  }
  return {sha256:sha(bytes), uses};
}
fs.mkdirSync(out, {recursive:false});
const ownership = new Map(), counts = {};
const ownFd = fs.openSync(path.join(out,'ownership.ndjson'),'wx');
for (const r of rows) {
  const c = classify(r); ownership.set(r.path,c);
  counts[c.owner] = (counts[c.owner] ?? 0) + 1;
  fs.writeSync(ownFd,JSON.stringify({path:r.path,gitIndexBlob:r.gitIndexBlob,...c,authority:'PROPOSAL_ONLY'})+'\n');
}
fs.closeSync(ownFd);
const fd = fs.openSync(path.join(out,'edges.ndjson'),'wx');
const cache = new Map(), kinds = {}, pairs = {}, packageEdges = new Map();
let changed=0, unresolved=0, cross=0, total=0;
for (const e of readRows(edgeFile)) {
  total++;
  if (!byPath.has(e.from) || !byPath.has(e.to)) { unresolved++; continue; }
  const a=ownership.get(e.from), b=ownership.get(e.to);
  if (a.owner === b.owner) continue;
  if (!cache.has(e.from)) {
    try { cache.set(e.from,inspect(e.from)); } catch { cache.set(e.from,null); }
  }
  const observation = cache.get(e.from);
  if (!observation || observation.sha256 !== e.workingSourceSha256) { changed++; continue; }
  // A $lib alias belongs to its importing Svelte project. The initial scanner
  // resolved it to the main frontend globally, which is unsafe for copies.
  if (e.specifier.startsWith('$lib/') && !e.from.startsWith('sveltekit-frontend/')) {
    unresolved++;
    continue;
  }
  cross++;
  const uses=observation.uses.get(e.specifier) ?? [{kind:'UNRESOLVED_SYNTAX',line:null}];
  for (const u of uses) {
    const kind = /(?:^|\/)(?:tests?|__tests__|fixtures)(?:\/|$)|\.(?:test|spec)\.[cm]?[jt]sx?$/.test(e.from) ? 'TEST' :
      /(?:^|\/)(?:generated|__generated__)(?:\/|$)|\.generated\./.test(e.from) ? 'GENERATED' : u.kind;
    kinds[kind]=(kinds[kind]??0)+1;
    const pair=a.owner+' -> '+b.owner; pairs[pair]=(pairs[pair]??0)+1;
    const src=ownerManifest(e.from), dst=ownerManifest(e.to);
    if (kind === 'RUNTIME' && src && dst && src.path !== dst.path) {
      const key=src.path+'\0'+dst.path;
      packageEdges.set(key,{from:src.path,to:dst.path});
    }
    fs.writeSync(fd,JSON.stringify({...e,kind,syntaxKind:u.kind,line:u.line,sourceOwner:a.owner,targetOwner:b.owner,sourcePackage:src?.path??null,targetPackage:dst?.path??null,authority:'PROPOSAL_ONLY'})+'\n');
  }
}
fs.closeSync(fd);
fs.writeFileSync(path.join(out,'package-runtime-edges.json'),JSON.stringify([...packageEdges.values()],null,2));
const artifacts={};
for (const f of ['ownership.ndjson','edges.ndjson','package-runtime-edges.json']) artifacts[f]=sha(fs.readFileSync(path.join(out,f)));
const report={schema:'atlas.boundary-edge-review.v1',revision:receipt.revision,authority:'PROPOSAL_ONLY',counts,total,cross,changed,unresolved,kinds,pairs,artifacts, inputManifestSha256:sha(ownershipBytes), registrySha256:sha(registryBytes)};
fs.writeFileSync(path.join(out,'receipt.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(report,null,2));
