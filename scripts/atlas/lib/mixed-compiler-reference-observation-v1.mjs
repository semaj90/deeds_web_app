import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';

const require = createRequire(new URL('../../../sveltekit-frontend/package.json', import.meta.url));
const sha = b => createHash('sha256').update(b).digest('hex');

// Bounded same-file compiler observations. Cross-file resolution requires a qualified project.
export function observeMixedCompilerReferencesV1(document, graph, symbol) {
  const { sourceBytes, sourceRef, sourceRevision, workspaceRevision } = document;
  if (!Buffer.isBuffer(sourceBytes) || sourceBytes.length > 256000 || `sha256:${sha(sourceBytes)}` !== sourceRevision ||
      !/\.[cm]?[jt]sx?$/.test(sourceRef) || !symbol || symbol.sourceRef !== sourceRef || symbol.sourceRevision !== sourceRevision ||
      symbol.workspaceRevision !== workspaceRevision || graph?.sourceRevision !== sourceRevision ||
      graph?.sourceRef !== sourceRef || graph?.workspaceRevision !== workspaceRevision) throw Error('COMPILER_SCOPE_INVALID');
  const { Project, Node } = require('ts-morph');
  const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(sourceBytes);
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { allowJs: true } });
  const file = project.createSourceFile('/' + sourceRef, source);
  const name = symbol.qualifiedName.split(/::|\.|#/).at(-1);
  const seeds = graph.nodes.filter(n => n.name === name && !n.contextOnly &&
    n.byte_start === symbol.span.startByte && n.byte_end === symbol.span.endByte);
  if (seeds.length !== 1) return [];
  const seed = seeds[0];
  const byte = offset => Buffer.byteLength(source.slice(0, offset), 'utf8');
  let identifier;
  file.forEachDescendant(node => {
    if (Node.isIdentifier(node) && node.getText() === name && byte(node.getStart()) === symbol.span.nameStartByte)
      identifier = node;
  });
  if (!identifier) return [];
  const witnesses = [];
  for (const ref of identifier.findReferencesAsNodes().slice(0, 128)) {
    if (ref.getSourceFile() !== file) continue;
    const startByte = byte(ref.getStart()), endByte = byte(ref.getEnd());
    if (startByte === symbol.span.nameStartByte || endByte <= startByte) continue;
    const targets = graph.nodes.filter(n => !n.contextOnly && n.tree_node_id !== seed.tree_node_id &&
      n.byte_start <= startByte && n.byte_end >= endByte)
      .sort((a, b) => (a.byte_end - a.byte_start) - (b.byte_end - b.byte_start));
    if (!targets.length || (targets[1] && targets[1].byte_end - targets[1].byte_start === targets[0].byte_end - targets[0].byte_start)) continue;
    witnesses.push({ from: seed.tree_node_id, to: targets[0].tree_node_id, startByte, endByte,
      spanSha256: sha(sourceBytes.subarray(startByte, endByte)), symbolVersionId: symbol.symbolVersionId,
      sourceRef, sourceRevision, workspaceRevision, recipe: 'ts-morph-same-file-reference-v1', qualification: 'OBSERVED_ONLY' });
  }
  return witnesses;
}
