import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const require = createRequire(new URL('../../sveltekit-frontend/package.json', import.meta.url));
const ts = require('typescript');
const sha = b => 'sha256:' + createHash('sha256').update(b).digest('hex');
const [input, expected, output] = process.argv.slice(2);
if (!/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('SCRATCH_OUTPUT_REQUIRED');
const raw = fs.readFileSync(input);
if (sha(raw) !== expected) throw Error('INPUT_PIN_MISMATCH');
const report = JSON.parse(raw);
const packages = { sveltekit: '@sveltejs/kit', svelte: 'svelte', 'bits-ui': 'bits-ui',
  'drizzle-orm': 'drizzle-orm', 'drizzle-kit': 'drizzle-kit' };
const work = report.findings.filter(f => f.docSymbol.includes('.') && packages[f.product])
  .flatMap(f => f.candidates.filter(c => c.observation).map(c => ({ f, c })));
// Name-only registry matches can point at unrelated declarations. Also inspect
// actual call sites, retaining their separate source identity.
const calls = ['searchParams\\.has\\(', 'request\\.formData\\(', 'cookies\\.set\\('];
const discovered = new Set();
for (const pattern of calls) {
  try {
    const hits = execFileSync('rg', ['-l', '--glob', '*.ts', pattern,
      'sveltekit-frontend/src/routes'], { encoding: 'utf8' }).trim().split(/\r?\n/).filter(Boolean);
    for (const hit of hits.slice(0, 5)) discovered.add(path.resolve(hit));
  } catch (error) { if (error.status !== 1) throw error; }
}
const files = [...new Set([...discovered, ...work.map(({ c }) => path.resolve(c.sourceRef))])].sort().slice(0, 16);
for (const file of files) {
  if (!fs.realpathSync(file).startsWith(process.cwd() + path.sep)) throw Error('SOURCE_OUTSIDE_REPO');
}
const config = ts.readConfigFile('sveltekit-frontend/tsconfig.json', ts.sys.readFile);
if (config.error) throw Error('TSCONFIG_UNAVAILABLE');
const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, path.resolve('sveltekit-frontend'));
const program = ts.createProgram(files, { ...parsed.options, skipLibCheck: true, types: [] });
const checker = program.getTypeChecker();
const results = [];
for (const { f, c } of work) {
  const file = path.resolve(c.sourceRef);
  if (!files.includes(file)) continue;
  const bytes = fs.readFileSync(file);
  if (sha(bytes) !== c.sourceRevision) { results.push({ docSymbol: f.docSymbol, reason: 'SOURCE_REVISION_MISMATCH' }); continue; }
  const sf = program.getSourceFile(file);
  if (!sf) continue;
  const [receiver, member] = f.docSymbol.split('.').slice(-2);
  const witnesses = [];
  function visit(node) {
    if (ts.isPropertyAccessExpression(node) && node.name.text === member) {
      const start = Buffer.byteLength(sf.text.slice(0, node.getStart(sf)));
      const end = Buffer.byteLength(sf.text.slice(0, node.end));
      if (start < Number(c.byteStart) || end > Number(c.byteEnd)) {
        ts.forEachChild(node, visit);
        return;
      }
      const symbol = checker.getSymbolAtLocation(node.name);
      const decls = symbol?.declarations ?? [];
      const receiverType = checker.typeToString(checker.getTypeAtLocation(node.expression));
      for (const decl of decls) {
        const target = decl.getSourceFile().fileName.replaceAll('\\', '/');
        const pkg = packages[f.product];
        if (target.includes('/node_modules/' + pkg + '/') &&
            (node.expression.getText(sf).toLowerCase() === receiver.toLowerCase() ||
             receiverType.toLowerCase().includes(receiver.toLowerCase()))) {
          witnesses.push({ startByte: start, endByte: end, spanSha256: sha(bytes.subarray(start, end)),
            receiverType, declarationFile: target, declarationFileSha256: sha(fs.readFileSync(decl.getSourceFile().fileName)) });
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
  results.push({ docSymbol: f.docSymbol, sourceRef: c.sourceRef, sourceRevision: c.sourceRevision,
    symbolVersionId: c.symbolVersionId, witnesses, status: witnesses.length ? 'COMPILER_OBSERVED_PROPOSAL' : 'CONTEXT_REQUIRED' });
}
for (const file of files.filter(f => discovered.has(f))) {
  const sf = program.getSourceFile(file);
  if (!sf) continue;
  const bytes = fs.readFileSync(file);
  function visit(node) {
    if (ts.isPropertyAccessExpression(node)) {
      const expression = node.expression.getText(sf), member = node.name.text;
      const symbolName = expression + '.' + member;
      const product = { 'searchParams.has': 'web', 'request.formData': 'web', 'cookies.set': 'sveltekit' }[symbolName];
      if (product) {
        const symbol = checker.getSymbolAtLocation(node.name);
        for (const decl of symbol?.declarations ?? []) {
          const target = decl.getSourceFile().fileName.replaceAll('\\', '/');
          const expectedOwner = product === 'web' ? /\/typescript\/lib\/lib\.dom\.d\.ts$/ : /\/@sveltejs\/kit\/.*\.d\.ts$/;
          if (!expectedOwner.test(target)) continue;
          const start = Buffer.byteLength(sf.text.slice(0, node.getStart(sf)));
          const end = Buffer.byteLength(sf.text.slice(0, node.end));
          results.push({ docSymbol: symbolName, sourceRef: path.relative(process.cwd(), file).replaceAll('\\', '/'),
            sourceRevision: sha(bytes), startByte: start, endByte: end, spanSha256: sha(bytes.subarray(start, end)),
            receiverType: checker.typeToString(checker.getTypeAtLocation(node.expression)),
            declarationFile: target, declarationFileSha256: sha(fs.readFileSync(decl.getSourceFile().fileName)),
            status: 'COMPILER_OBSERVED_PROPOSAL', canonicalSymbolBinding: false, witnesses: [true] });
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
}
const out = { schema: 'atlas.wave18-receiver-context.v1', inputSha256: expected, fileLimit: 16,
  filesInspected: files.length, results, canonicalAuthority: false, writesPerformed: false };
fs.writeFileSync(output, JSON.stringify(out, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ files: files.length, results: results.length,
  witnesses: results.reduce((n, r) => n + (r.witnesses?.length ?? 0), 0), output }));
