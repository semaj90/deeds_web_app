// Diagnostic exact matches require all three explicit locators in the query.
export function matchFrozenQualifiedSymbolV1(query, candidates) {
  const tokens = new Set(String(query).trim().split(/\s+/));
  return candidates.flatMap(candidate => {
    const repo = candidate.repositoryId?.split(':').at(-1);
    if (!repo || !candidate.relativePath || !tokens.has(repo) || !tokens.has(candidate.relativePath)) return [];
    const matches = (candidate.structuralCrosswalk?.matches ?? []).filter(symbol => {
      const name = symbol.qualifiedName?.split(/::|\.|#/).at(-1);
      return name && (tokens.has(name) || tokens.has(symbol.qualifiedName));
    });
    return matches.length ? [{ candidateId: candidate.candidateId, score: 1,
      symbolVersionIds: matches.map(symbol => symbol.symbolVersionId).sort() }] : [];
  });
}
