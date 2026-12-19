import { createHash } from 'node:crypto';

// Inputs are the source-verified chunk proposals from the same frozen cohort.
export function proposeSvelteExternalChunkLinksV1({ sourceByPath, sources }) {
  const results = [];
  const indexes = new Map();
  function index(target) {
    if (indexes.has(target)) return indexes.get(target);
    const declarations = target.observation.observations.filter(o => o.declarationName && o.symbolFound &&
      target.sourceBytes.subarray(o.startByte, o.endByte).equals(Buffer.from(o.name)));
    const proposals = new Map();
    for (const p of target.proposals) {
      if (p.status !== 'SOURCE_CHUNK_PROPOSAL') continue;
      const key = `${p.startByte}:${p.endByte}:${p.name}`;
      proposals.set(key, [...(proposals.get(key) ?? []), p]);
    }
    const result = { declarations, proposals, hash: 'sha256:' + createHash('sha256').update(target.sourceBytes).digest('hex') };
    indexes.set(target, result);
    return result;
  }
  for (const source of sources) {
    for (const observation of source.observation.observations) {
      if (observation.declarationName) continue;
      for (const external of observation.externalDeclarations ?? []) {
        const target = sourceByPath.get(external.filePath.replaceAll('\\', '/'));
        const base = { sourceRef: source.sourceRef, startByte: observation.startByte, endByte: observation.endByte,
          targetSourceRef: target?.sourceRef ?? null, targetChunkId: null };
        const indexed = target && index(target);
        const hash = indexed?.hash;
        if (!target || hash !== external.sourceSha256 || hash !== target.observation.sourceRevision ||
            !Number.isSafeInteger(external.startByte) || !Number.isSafeInteger(external.endByte) ||
            external.startByte < 0 || external.endByte <= external.startByte || external.endByte > target.sourceBytes.length) {
          results.push({ ...base, status: 'TARGET_SOURCE_UNVERIFIED' });
          continue;
        }
        const declarations = indexed.declarations.filter(o => o.declarationKinds?.includes(external.kind) &&
          o.startByte >= external.startByte && o.endByte <= external.endByte);
        if (declarations.length !== 1) {
          results.push({ ...base, status: 'TARGET_DECLARATION_AMBIGUOUS' });
          continue;
        }
        const declaration = declarations[0];
        const matches = indexed.proposals.get(`${declaration.startByte}:${declaration.endByte}:${declaration.name}`) ?? [];
        results.push({ ...base, status: matches.length === 1 ? 'SOURCE_CHUNK_PROPOSAL' : 'TARGET_CHUNK_UNVERIFIED',
          targetChunkId: matches.length === 1 ? matches[0].chunkId : null });
      }
    }
  }
  return { results, canonicalAuthority: false, writesPerformed: false };
}
