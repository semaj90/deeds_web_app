/**
 * Builtin / stdlib / framework noise filter for raw :8095 Tree-sitter CALLS edges.
 * Strictly PROPOSAL_ONLY: filtered edges still require symbol resolution and
 * workspace/source revision verification before canonical code_relations_v1 admission.
 */

const EXACT_NOISE_TARGETS = new Set([
  'String', 'Number', 'Boolean', 'Symbol', 'BigInt', 'Object', 'Array', 'Map', 'Set',
  'WeakMap', 'WeakSet', 'Date', 'RegExp', 'Error', 'TypeError', 'RangeError',
  'SyntaxError', 'Promise', 'JSON', 'Math', 'Reflect', 'Proxy', 'Buffer', 'URL',
  'URLSearchParams', 'TextEncoder', 'TextDecoder', 'AbortController', 'AbortSignal',
  'Headers', 'Request', 'Response', 'FormData', 'Blob', 'File', 'Event', 'EventTarget',
  'fetch', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval',
  'queueMicrotask', 'structuredClone', 'parseInt', 'parseFloat', 'isNaN', 'isFinite',
  'encodeURIComponent', 'decodeURIComponent', 'encodeURI', 'decodeURI',
  'require', 'import', 'export', 'super', 'console', 'process',
  // Bare array/string/object/promise/number stdlib methods emitted by Tree-sitter member calls
  'map', 'filter', 'reduce', 'forEach', 'find', 'findIndex', 'some', 'every', 'includes',
  'indexOf', 'lastIndexOf', 'push', 'pop', 'shift', 'unshift', 'slice', 'splice', 'concat',
  'flat', 'flatMap', 'sort', 'reverse', 'join', 'split', 'trim', 'trimStart', 'trimEnd',
  'replace', 'replaceAll', 'match', 'matchAll', 'test', 'exec', 'startsWith', 'endsWith',
  'toLowerCase', 'toUpperCase', 'keys', 'values', 'entries', 'get', 'set', 'has', 'delete',
  'clear', 'add', 'then', 'catch', 'finally', 'toString', 'valueOf', 'toJSON', 'toISOString',
  'toFixed', 'toPrecision', 'round', 'floor', 'ceil', 'abs', 'min', 'max', 'json', 'text',
  'resolve', 'reject', 'warn', 'error', 'info', 'debug', 'log', 'from', 'assign', 'create',
  'freeze', 'stringify', 'parse', 'now', 'all', 'allSettled', 'race', 'any',
]);

const PREFIX_NOISE_TARGETS = [
  'console.', 'JSON.', 'Object.', 'Array.', 'Promise.', 'Math.', 'String.',
  'Number.', 'Boolean.', 'Symbol.', 'Date.', 'Buffer.', 'Reflect.', 'Atomics.',
  'AbortSignal.', 'crypto.',
  '$state', '$derived', '$effect', '$props', '$bindable', '$inspect',
  'this.', 'super.',
];

const METHOD_NOISE_SUFFIXES = /\.(?:toString|valueOf|toJSON|toISOString|hasOwnProperty|push|pop|shift|unshift|slice|splice|map|filter|reduce|forEach|find|findIndex|some|every|includes|indexOf|join|split|trim|trimStart|trimEnd|replace|replaceAll|match|matchAll|test|exec|startsWith|endsWith|toLowerCase|toUpperCase|keys|values|entries|get|set|has|delete|clear|add|then|catch|finally|log|warn|error|info|debug|json|text|toFixed|timeout)$/;

const VALID_CALLEE_RE = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/;

export function isRawCallNoiseV1(targetName) {
  if (typeof targetName !== 'string') return true;
  const trimmed = targetName.trim();
  if (trimmed.length <= 2) return true;
  if (!VALID_CALLEE_RE.test(trimmed)) return true;
  if (EXACT_NOISE_TARGETS.has(trimmed)) return true;
  if (PREFIX_NOISE_TARGETS.some((prefix) => trimmed.startsWith(prefix))) return true;
  if (METHOD_NOISE_SUFFIXES.test(trimmed)) return true;
  return false;
}

export function filterAstGraphCallsV1(graph) {
  const edges = Array.isArray(graph?.edges) ? graph.edges : [];
  const rawCalls = edges.filter((e) => e?.type === 'CALLS');
  const kept = [];
  let filteredNoise = 0;
  for (const edge of rawCalls) {
    if (isRawCallNoiseV1(edge.targetNode)) {
      filteredNoise += 1;
      continue;
    }
    kept.push(edge);
  }
  return {
    schema: 'atlas.filtered-ast-calls-proposal.v1',
    rawCallsCount: rawCalls.length,
    filteredNoiseCount: filteredNoise,
    keptCallsCount: kept.length,
    keptCalls: kept,
    canonicalAuthority: false,
    writesPerformed: false,
  };
}
