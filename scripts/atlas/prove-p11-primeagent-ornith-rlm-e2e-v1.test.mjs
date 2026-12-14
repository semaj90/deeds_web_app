import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const sourcePath = fileURLToPath(new URL('./prove-p11-primeagent-ornith-rlm-e2e-v1.mts', import.meta.url));
const source = readFileSync(sourcePath, 'utf8');

test('P11 fixture proof cannot claim production gates or substitute an unavailable model', () => {
  assert.match(source, /status: 'FIXTURE_ONLY'/);
  assert.match(source, /liveProductionProven: false/);
  assert.match(source, /gatesClosed: \[\] as string\[\]/);
  assert.match(source, /cacheMeasured: false/);
  assert.match(source, /resolvedModelId: null/);
  assert.match(source, /modelRevision = ornithProbe\.resolvedModelId \?\? 'UNRESOLVED_MODEL_ID'/);
  assert.doesNotMatch(source, /ornith-1\.5-9b/);
  assert.doesNotMatch(source, /cacheStatus:\s*'HIT'/);
  assert.match(source, /generatedAt = new Date\(\)\.toISOString\(\)/);
});

test('P11 RLM source resolver refuses unknown refs instead of substituting another fixture row', () => {
  const resolverStart = source.indexOf('source: async (sourceRef: string');
  const resolverEnd = source.indexOf('graph: async', resolverStart);
  assert.notEqual(resolverStart, -1);
  assert.notEqual(resolverEnd, -1);
  const resolver = source.slice(resolverStart, resolverEnd);
  assert.match(resolver, /ordered\.find\(\(e\) => e\.sourceRef === sourceRef\)/);
  assert.match(resolver, /if \(!found\)\s*\{\s*throw new Error\(`UNRESOLVED_RLM_SOURCE_REF:/);
  assert.doesNotMatch(resolver, /primaryEntry|ordered\[0\]/);
});
