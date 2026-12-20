import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../sveltekit-frontend/package.json', import.meta.url));
const ts = require('typescript');
const sha = b => createHash('sha256').update(b).digest('hex');
const [file, expected] = process.argv.slice(2);
const payload = fs.readFileSync(file);
if (!/^[a-f0-9]{64}$/.test(expected ?? '') || sha(payload) !== expected) throw Error('REPORT_PIN_MISMATCH');
const report = JSON.parse(payload), seen = new Set(), verified = [];
for (const diagnostic of report.structuralDiagnostics ?? []) {
  const graph = diagnostic.observation?.graphObservation;
  for (const w of graph?.compilerReferenceWitnesses ?? []) {
    const key = JSON.stringify([w.sourceRef, w.sourceRevision, w.startByte, w.endByte]);
    const real = fs.realpathSync(path.resolve(w.sourceRef));
    if (!real.startsWith(process.cwd() + path.sep) || w.recipe !== 'ts-morph-same-file-reference-v1' ||
        w.qualification !== 'OBSERVED_ONLY' || w.sourceRef !== graph.sourceRef || w.sourceRevision !== graph.sourceRevision ||
        w.workspaceRevision !== graph.workspaceRevision) throw Error('REFERENCE_SCOPE_INVALID');
    const bytes = fs.readFileSync(real);
    if (`sha256:${sha(bytes)}` !== w.sourceRevision || !Number.isSafeInteger(w.startByte) ||
        !Number.isSafeInteger(w.endByte) || w.startByte < 0 || w.endByte > bytes.length || w.endByte <= w.startByte ||
        sha(bytes.subarray(w.startByte, w.endByte)) !== w.spanSha256) throw Error('REFERENCE_BYTES_INVALID');
    // Independently parse the source with TypeScript and require an identifier at the exact byte range.
    const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    const sf = ts.createSourceFile(real, source, ts.ScriptTarget.Latest, true);
    const options = { noLib: true, noResolve: true, allowJs: true };
    const host = ts.createCompilerHost(options);
    host.getSourceFile = name => path.resolve(name) === real ? sf : undefined;
    const program = ts.createProgram([real], options, host), checker = program.getTypeChecker();
    const seed = graph.compilerReferenceNodes?.filter(n => n.tree_node_id === w.from);
    if (seed?.length !== 1) throw Error('REFERENCE_SEED_INVALID');
    const targets = graph.compilerReferenceNodes.filter(n => !n.contextOnly && n.tree_node_id !== w.from &&
      n.byte_start <= w.startByte && n.byte_end >= w.endByte)
      .sort((a, b) => (a.byte_end - a.byte_start) - (b.byte_end - b.byte_start));
    if (!targets.length || targets[0].tree_node_id !== w.to ||
        (targets[1] && targets[1].byte_end - targets[1].byte_start === targets[0].byte_end - targets[0].byte_start))
      throw Error('REFERENCE_TARGET_INVALID');
    let matched = null;
    function visit(node) {
      if (ts.isIdentifier(node) && Buffer.byteLength(source.slice(0, node.getStart(sf))) === w.startByte &&
          Buffer.byteLength(source.slice(0, node.end)) === w.endByte) matched = node;
      ts.forEachChild(node, visit);
    }
    visit(sf);
    if (!matched) throw Error('REFERENCE_IDENTIFIER_INVALID');
    const symbol = checker.getSymbolAtLocation(matched);
    // CST declaration spans may exclude an export modifier. Bind the declared name
    // and declaration end to the seed instead of requiring identical starts.
    if (!symbol?.declarations?.some(d => d.name && Buffer.byteLength(source.slice(0, d.name.getStart(sf))) >= seed[0].byte_start &&
        Buffer.byteLength(source.slice(0, d.name.end)) <= seed[0].byte_end &&
        Buffer.byteLength(source.slice(0, d.end)) <= seed[0].byte_end)) throw Error('REFERENCE_RESOLUTION_INVALID');
    if (!seen.has(key)) verified.push({ sourceRef: w.sourceRef, startByte: w.startByte, endByte: w.endByte, spanSha256: w.spanSha256 });
    seen.add(key);
  }
}
if (!verified.length) throw Error('NO_REFERENCE_WITNESSES');
console.log(JSON.stringify({ status: 'PASS', scope: 'SOURCE_BYTES_AND_TYPESCRIPT_IDENTIFIER', inputSha256: expected,
  verified, semanticResolutionRecomputed: true, graphAdmitted: false }));
