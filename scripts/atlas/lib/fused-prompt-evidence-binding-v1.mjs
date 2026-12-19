/** Bind verified prompt bodies to the same cross-corpus RRF result used by ACE. */
export function bindFusedPromptEvidenceV1(items, fused) {
  const byKey = new Map();
  for (const row of fused) {
    if (!row.universeKey || !Number.isFinite(row.rrfScore) || row.rrfScore <= 0 || byKey.has(row.universeKey)) {
      throw new Error('PROMPT_FUSION_IDENTITY_INVALID');
    }
    byKey.set(row.universeKey, row.rrfScore);
  }
  const seen = new Set();
  return items.map(({ key, text }) => {
    const score = byKey.get(key);
    if (score === undefined || seen.has(key) || typeof text !== 'string' || !text.trim()) {
      throw new Error('PROMPT_EVIDENCE_BINDING_INVALID');
    }
    seen.add(key);
    // No qualified graph or quality measurement is available for this diagnostic.
    return { id: key, text, relevanceScore: score, graphScore: 0, evidenceQuality: 0 };
  });
}
