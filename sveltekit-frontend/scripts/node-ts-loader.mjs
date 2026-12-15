import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const LOADER_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function resolve(specifier, context, nextResolve) {
  // Standalone (non-Vite) processes such as the TRACE MCP server run outside SvelteKit,
  // so `$app/environment` must resolve to a runtime stub: not building, dev-like.
  if (specifier === '$app/environment') {
    return {
      url: 'data:text/javascript,export const building = false; export const dev = true;',
      shortCircuit: true,
    };
  }

  if (specifier.startsWith('$lib/')) {
    const candidate = path.resolve(
      LOADER_ROOT,
      'src/lib',
      `${specifier.slice('$lib/'.length).replace(/\.js$/, '')}.ts`
    );
    if (existsSync(candidate)) {
      return { url: pathToFileURL(candidate).href, shortCircuit: true };
    }
  }

  if ((specifier.startsWith('./') || specifier.startsWith('../')) && specifier.endsWith('.js') && context.parentURL?.startsWith('file:')) {
    const parentPath = fileURLToPath(context.parentURL);
    const candidate = path.resolve(path.dirname(parentPath), specifier.replace(/\.js$/, '.ts'));
    if (existsSync(candidate)) {
      return { url: pathToFileURL(candidate).href, shortCircuit: true };
    }
  }

  // Some app sources import `.mjs` paths that exist on disk only as `.mts` (e.g. scripts/atlas/lib/*.mts).
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && specifier.endsWith('.mjs') && context.parentURL?.startsWith('file:')) {
    const parentPath = fileURLToPath(context.parentURL);
    const asIs = path.resolve(path.dirname(parentPath), specifier);
    const candidate = asIs.replace(/\.mjs$/, '.mts');
    if (!existsSync(asIs) && existsSync(candidate)) {
      return { url: pathToFileURL(candidate).href, shortCircuit: true };
    }
  }

  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !path.extname(specifier) && context.parentURL?.startsWith('file:')) {
    const parentPath = fileURLToPath(context.parentURL);
    const candidate = path.resolve(path.dirname(parentPath), `${specifier}.ts`);
    if (existsSync(candidate)) {
      return { url: pathToFileURL(candidate).href, shortCircuit: true };
    }
  }

  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (!url.startsWith('file:') || !(url.endsWith('.ts') || url.endsWith('.mts'))) {
    return nextLoad(url, context);
  }

  const filename = fileURLToPath(url);
  const source = await readFile(filename, 'utf8');
  const output = ts.transpileModule(source, {
    fileName: filename,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      esModuleInterop: true,
      allowSyntheticDefaultImports: true,
      resolveJsonModule: true,
      sourceMap: false,
      inlineSourceMap: false,
    },
  });

  return {
    format: 'module',
    source: output.outputText,
    shortCircuit: true,
  };
}
