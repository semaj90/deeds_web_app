// Static import observations over the supplied Git-index path manifest.
// No code execution, package installation or external resolution.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const ts = require('typescript');
const [manifest, output] = process.argv.slice(2);
const rows = fs.readFileSync(manifest, 'utf8').trimEnd().split('\n').map(JSON.parse);
const paths = new Set(rows.map(r => r.path));
const hash = b => crypto.createHash('sha256').update(b).digest('hex');
const normalize = p => path.posix.normalize(p.replaceAll('\\', '/'));
function resolve(from, spec) {
  let base;
  if (spec.startsWith('.')) base = normalize(path.posix.join(path.posix.dirname(from), spec));
  else if (spec.startsWith('$lib/')) base = 'sveltekit-frontend/src/lib/' + spec.slice(5);
  else if (spec.startsWith('@deeds/parent-atlas/')) base = 'packages/parent-atlas/' + spec.slice(20);
  else return null;
  const stem = base.replace(/\.(?:js|mjs|cjs)$/, '');
  const options = [base, stem, ...['.ts','.mts','.cts','.js','.mjs','.svelte','.json'].map(x => stem+x),
    ...['index.ts','index.mts','index.js'].map(x => base+'/'+x)];
  return options.find(p => paths.has(p)) || null;
}
const out = fs.openSync(output, 'wx');
let scanned = 0, errors = 0, edges = 0;
for (const row of rows) {
  if (!/\.(?:ts|mts|cts|js|mjs|cjs|svelte)$/.test(row.path) || row.mode === '160000') continue;
  let bytes;
  try { bytes = fs.readFileSync(row.path); } catch { errors++; continue; }
  const text = bytes.toString('utf8');
  const chunks = row.path.endsWith('.svelte') ? [...text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1]) : [text];
  scanned++;
  for (const chunk of chunks) {
    for (const imp of ts.preProcessFile(chunk, true, true).importedFiles) {
      const target = resolve(row.path, imp.fileName);
      if (!target) continue;
      fs.writeSync(out, JSON.stringify({from:row.path,to:target,specifier:imp.fileName,workingSourceSha256:hash(bytes)})+'\n');
      edges++;
    }
  }
}
fs.closeSync(out);
console.log(JSON.stringify({scanned, errors, edges}));
