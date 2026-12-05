import fs from 'node:fs';

export const FEATURE_LABEL_REGISTRY_PATH = 'sveltekit-frontend/src/lib/server/labels/feature-label-registry.shared.json';

function words(value) {
  return String(value ?? '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 1);
}

export function readFeatureLabelRegistryV1(absolutePath) {
  const bytes = fs.readFileSync(absolutePath);
  const entries = JSON.parse(bytes.toString('utf8'));
  if (!Array.isArray(entries) || entries.length === 0) throw new Error('FEATURE_LABEL_REGISTRY_INVALID');
  const keys = new Set();
  for (const entry of entries) {
    if (typeof entry?.key !== 'string' || !entry.key.trim() || keys.has(entry.key)) {
      throw new Error('FEATURE_LABEL_REGISTRY_INVALID_ENTRY');
    }
    if (!Array.isArray(entry.aliases) || entry.aliases.some((alias) => typeof alias !== 'string')) {
      throw new Error(`FEATURE_LABEL_REGISTRY_INVALID_ALIASES:${entry.key}`);
    }
    keys.add(entry.key);
  }
  return { bytes, entries };
}

/**
 * Return deterministic taxonomy suggestions only. These are not feature IDs,
 * reviewed mappings, probabilities, or permission to populate featureLabel.
 */
export function rankFeatureLabelCandidatesV1({ entries, symbolName, relatedOkfTopicIds = [], limit = 3 }) {
  const limitValue = Number.isInteger(limit) && limit >= 0 ? limit : 3;
  const sources = [
    { field: 'symbol_name', value: symbolName },
    ...relatedOkfTopicIds.map((value) => ({ field: 'okf_topic_id', value })),
  ];
  const sourceTokens = sources.map((source) => ({ ...source, tokens: new Set(words(source.value)) }));
  const candidates = [];

  for (const entry of entries) {
    const aliases = [entry.key, ...entry.aliases].map((alias) => ({ alias, tokens: words(alias) }));
    const matched = [];
    for (const alias of aliases) {
      for (const source of sourceTokens) {
        if (alias.tokens.length > 0 && alias.tokens.every((token) => source.tokens.has(token))) {
          matched.push({ alias: alias.alias, sourceField: source.field, sourceValue: source.value });
        }
      }
    }
    if (matched.length === 0) continue;
    const deduped = [...new Map(matched.map((hit) => [`${hit.alias}\0${hit.sourceField}\0${hit.sourceValue}`, hit])).values()];
    candidates.push({
      featureLabelKey: entry.key,
      matchCount: deduped.length,
      matchedAliases: deduped,
      scoreSemantics: 'EXACT_ALIAS_TOKEN_MATCH_COUNT_NOT_CONFIDENCE',
    });
  }

  return candidates
    .sort((a, b) => b.matchCount - a.matchCount || a.featureLabelKey.localeCompare(b.featureLabelKey))
    .slice(0, limitValue);
}
