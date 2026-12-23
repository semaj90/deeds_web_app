/**
 * route-handler-ast-analyzer-v1.mjs
 *
 * Granular SvelteKit route handler AST analyzer for Gate G5 (parsesBody & Zod validation).
 * Extracts per-handler method, body parser classification, Zod validation evidence,
 * and exact source spans.
 */

import ts from 'typescript';

const LITERALS = new Set([
  ts.SyntaxKind.StringLiteral, ts.SyntaxKind.NoSubstitutionTemplateLiteral, ts.SyntaxKind.TemplateHead,
  ts.SyntaxKind.TemplateMiddle, ts.SyntaxKind.TemplateTail, ts.SyntaxKind.RegularExpressionLiteral,
]);

const parse = (src) => ts.createSourceFile('route.ts', src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

/**
 * Blank out comments and literal text, so only executable code can count as evidence.
 * Offsets and newlines are preserved; `${...}` expressions stay.
 */
export function maskNonCode(src) {
  const sf = parse(src);
  const out = src.replace(/[^\r\n]/g, ' ').split('');
  (function walk(node) {
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) return;
    const children = node.getChildren(sf);
    if (children.length) return children.forEach(walk);
    if (LITERALS.has(node.kind)) return;
    for (let i = node.getStart(sf); i < node.end; i++) out[i] = src[i];
  })(sf);
  return out.join('');
}

/**
 * Find matching closing brace in JavaScript/TypeScript code,
 * properly ignoring strings, template literals, and comments.
 *
 * @param {string} src
 * @param {number} openIndex - Index of the opening '{'
 * @returns {number} Index of matching '}', or -1 if unbalanced
 */
export function findMatchingBrace(src, openIndex) {
  if (src[openIndex] !== '{') return -1;

  let depth = 0;
  let inSingleQuote = false;
  let inDoubleQuote = false;
  let inTemplate = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = openIndex; i < src.length; i++) {
    const ch = src[i];
    const prev = i > 0 ? src[i - 1] : '';
    const next = i + 1 < src.length ? src[i + 1] : '';

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (prev === '*' && ch === '/') inBlockComment = false;
      continue;
    }
    if (inSingleQuote) {
      if (ch === "'" && prev !== '\\') inSingleQuote = false;
      continue;
    }
    if (inDoubleQuote) {
      if (ch === '"' && prev !== '\\') inDoubleQuote = false;
      continue;
    }
    if (inTemplate) {
      if (ch === '`' && prev !== '\\') inTemplate = false;
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'") {
      inSingleQuote = true;
      continue;
    }
    if (ch === '"') {
      inDoubleQuote = true;
      continue;
    }
    if (ch === '`') {
      inTemplate = true;
      continue;
    }

    if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }

  return -1;
}

/**
 * Classify body parser type in handler source snippet.
 *
 * @param {string} bodySrc
 * @param {string} [reqName='request']
 * @returns {'request.json' | 'request.formData' | 'request.text' | 'request.arrayBuffer' | 'delegated_helper' | null}
 */
export function classifyBodyParser(bodySrc, reqName = 'request') {
  bodySrc = maskNonCode(bodySrc);
  const reqEsc = reqName.replace(/[$]/g, '\\$');
  const jsonPattern = new RegExp(`(?:${reqEsc}|event\\.request|request|req)\\.json\\s*\\(`, 'i');
  const formDataPattern = new RegExp(`(?:${reqEsc}|event\\.request|request|req)\\.formData\\s*\\(`, 'i');
  const textPattern = new RegExp(`(?:${reqEsc}|event\\.request|request|req)\\.text\\s*\\(`, 'i');
  const arrayBufferPattern = new RegExp(`(?:${reqEsc}|event\\.request|request|req)\\.arrayBuffer\\s*\\(`, 'i');
  const helperPattern = /\b(?:parseBody|readBody|getJson|parsePayload|validateRequest|validateBody|handlePayload)\s*\(/i;

  if (jsonPattern.test(bodySrc)) return 'request.json';
  if (formDataPattern.test(bodySrc)) return 'request.formData';
  if (textPattern.test(bodySrc)) return 'request.text';
  if (arrayBufferPattern.test(bodySrc)) return 'request.arrayBuffer';
  if (helperPattern.test(bodySrc)) return 'delegated_helper';

  return null;
}

/**
 * Classify Zod validation evidence in handler source snippet.
 *
 * @param {string} bodySrc
 * @returns {'safeParse' | 'parse' | 'schema_wrapper' | 'not_proven'}
 */
export function classifyZodValidation(bodySrc) {
  bodySrc = maskNonCode(bodySrc);
  if (/\.safeParse\s*\(/.test(bodySrc)) return 'safeParse';
  if (/\.parse\s*\(/.test(bodySrc)) return 'parse';
  if (/\bz\.(?:object|string|number|record|array|union|enum)\b/.test(bodySrc) || /\bzod\s*\(/.test(bodySrc)) {
    return 'schema_wrapper';
  }
  return 'not_proven';
}

const RE_HANDLER_DECLARATION = /export\s+(?:(?:async\s+)?function\s+|const\s+)(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g;

/**
 * Analyze all route handlers in a SvelteKit +server.ts or +page.server.ts source string.
 *
 * @param {string} src - The full source file content
 * @param {object} [options={}]
 * @param {string} [options.rel='']
 * @param {string} [options.sourceRevision='']
 * @returns {{
 *   parsesBody: boolean,
 *   hasZod: boolean,
 *   handlers: Array<{
 *     method: string,
 *     parsesBody: boolean,
 *     bodyParser: string | null,
 *     zodValidation: string,
 *     analysisStatus: string,
 *     evidenceSpan: { start: number, end: number, lineStart: number, lineEnd: number }
 *   }>
 * }}
 */
export function analyzeRouteHandlers(source, options = {}) {
  const src = maskNonCode(source);
  const importsZod = parse(source).statements.some(
    (s) => ts.isImportDeclaration(s) && s.moduleSpecifier.text === 'zod');
  const handlers = [];
  const matches = [...src.matchAll(RE_HANDLER_DECLARATION)];

  for (const [matchOrdinal, m] of matches.entries()) {
    const method = m[1];
    const matchIndex = m.index;

    // Look for opening '{' of function body
    const nextDeclaration = matches[matchOrdinal + 1]?.index ?? src.length;
    const searchSlice = src.slice(matchIndex, Math.min(matchIndex + 500, nextDeclaration));
    const arrowIdx = searchSlice.indexOf('=>');
    // Recognize simple expression bodies before looking for a block brace.
    // A later handler's brace must not be attributed to this handler.
    const expressionBody = arrowIdx !== -1 &&
      /^\s*(?:new\s+Response|json)\s*\(/.test(searchSlice.slice(arrowIdx + 2));
    let openBraceRel = -1;

    if (arrowIdx !== -1 && !expressionBody) {
      openBraceRel = searchSlice.indexOf('{', arrowIdx);
    } else if (!expressionBody) {
      // Function declaration: find closing ')' of parameter list first
      const openParenRel = searchSlice.indexOf('(');
      if (openParenRel !== -1) {
        let pDepth = 0;
        let closeParenRel = -1;
        for (let i = openParenRel; i < searchSlice.length; i++) {
          if (searchSlice[i] === '(') pDepth++;
          else if (searchSlice[i] === ')') {
            pDepth--;
            if (pDepth === 0) {
              closeParenRel = i;
              break;
            }
          }
        }
        if (closeParenRel !== -1) {
          openBraceRel = searchSlice.indexOf('{', closeParenRel);
        }
      }
      if (openBraceRel === -1) {
        openBraceRel = searchSlice.indexOf('{');
      }
    }

    let handlerBody = '';
    let spanEnd = matchIndex;
    let analysisStatus = 'complete';

    if (expressionBody) {
      // Stop at the closing parenthesis of the expression. A semicolon may be
      // absent, or may occur inside a string or the next handler.
      const expressionStart = matchIndex + arrowIdx + 2;
      const open = src.indexOf('(', expressionStart);
      let depth = 0, quote = '', end = -1;
      for (let i = open; i < nextDeclaration && i < src.length; i++) {
        const ch = src[i];
        if (quote) {
          if (ch === '\\') i++;
          else if (ch === quote) quote = '';
        } else if (ch === '"' || ch === "'" || ch === '`') quote = ch;
        else if (ch === '(') depth++;
        else if (ch === ')' && --depth === 0) { end = i + 1; break; }
      }
      handlerBody = src.slice(matchIndex, end === -1 ? matchIndex + searchSlice.length : end);
      if (end === -1) analysisStatus = 'partial';
      spanEnd = matchIndex + handlerBody.length;
    } else if (openBraceRel !== -1) {
      const openBraceAbs = matchIndex + openBraceRel;
      const closeBraceAbs = findMatchingBrace(src, openBraceAbs);
      if (closeBraceAbs !== -1) {
        handlerBody = src.slice(openBraceAbs, closeBraceAbs + 1);
        spanEnd = closeBraceAbs + 1;
      } else {
        // Unbalanced brace / truncated
        handlerBody = src.slice(openBraceAbs, Math.min(src.length, openBraceAbs + 2000));
        spanEnd = Math.min(src.length, openBraceAbs + 2000);
        analysisStatus = 'partial';
      }
    } else {
      // Possible delegated alias: export const POST = handlePost;
      const endOfStatement = src.indexOf(';', matchIndex);
      const statement = endOfStatement !== -1 
        ? src.slice(matchIndex, endOfStatement) 
        : searchSlice;
      handlerBody = statement;
      spanEnd = matchIndex + statement.length;
      analysisStatus = 'delegated_unverified';
    }

    // Inspect parameter destructuring for custom request binding name
    let reqBinding = 'request';
    const sigPart = src.slice(matchIndex, openBraceRel !== -1 ? matchIndex + openBraceRel : matchIndex + 100);
    const customReqMatch = sigPart.match(/request\s*:\s*([A-Za-z_$][\w$]*)/);
    if (customReqMatch) {
      reqBinding = customReqMatch[1];
    }

    let bodyParser = classifyBodyParser(handlerBody, reqBinding);
    if (!bodyParser && analysisStatus === 'delegated_unverified') {
      bodyParser = 'delegated_helper';
    }

    const zodValidation = classifyZodValidation(handlerBody);
    const parsesBody = bodyParser !== null;

    // Calculate line numbers
    const linesBeforeStart = src.slice(0, matchIndex).split('\n');
    const lineStart = linesBeforeStart.length;
    const linesBeforeEnd = src.slice(0, spanEnd).split('\n');
    const lineEnd = linesBeforeEnd.length;

    handlers.push({
      method,
      parsesBody,
      bodyParser,
      zodValidation,
      analysisStatus,
      evidenceSpan: {
        start: matchIndex,
        end: spanEnd,
        lineStart,
        lineEnd,
      },
    });
  }

  // File-level aggregate: true if any handler parses body, or fallback regex matches
  const anyHandlerParses = handlers.some((h) => h.parsesBody);
  const fallbackRegexParses = /request\.(?:json|formData|text|arrayBuffer)\s*\(\s*\)/.test(src);
  const parsesBody = anyHandlerParses || fallbackRegexParses;

  // File-level Zod
  const anyHandlerZod = handlers.some((h) => h.zodValidation !== 'not_proven');
  const fallbackZod = importsZod || /\bz\.\w+|zodSchema|zod\(|\.safeParse\(|\.parse\(/.test(src);
  const hasZod = anyHandlerZod || fallbackZod;

  return {
    parsesBody,
    hasZod,
    handlers,
  };
}
