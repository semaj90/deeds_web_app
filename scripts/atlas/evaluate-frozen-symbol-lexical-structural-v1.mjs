#!/usr/bin/env node
import { evaluateFrozenSymbolLexicalStructuralV1 } from './lib/frozen-symbol-lexical-structural-eval-v1.mjs';

const releaseArg = process.argv.find((arg) => arg.startsWith('--release='));
if (!releaseArg) throw new Error('USAGE: node evaluate-frozen-symbol-lexical-structural-v1.mjs --release=<frozen-release-directory>');
const result = await evaluateFrozenSymbolLexicalStructuralV1(releaseArg.slice('--release='.length));
console.log(JSON.stringify(result, null, 2));
