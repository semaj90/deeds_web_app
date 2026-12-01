/**
 * scan_repo Tool Handler
 *
 * Scans repository using ripgrep for pattern matching
 * Supports: regex, literal, glob patterns
 */

import { execFile } from 'child_process';
import path from 'path';
import { promisify } from 'util';
import {
  toolRegistry,
  ScanRepoRequestSchema,
  type ScanRepoRequest,
  type ScanRepoResult,
  type ToolResult
} from '../registry.js';

const execFileAsync = promisify(execFile);

/**
 * Scan targets come from API requests: keep them inside the app directory and refuse
 * dot-prefixed segments, because ripgrep searches a hidden file such as .env when it is named.
 */
function checkedScanPath(target: string): string {
  const relative = path.relative(process.cwd(), path.resolve(process.cwd(), target));
  const segments = relative.split(path.sep);
  if (path.isAbsolute(relative) || segments.some((segment) => segment.startsWith('.'))) {
    throw new Error('SCAN_PATH_NOT_ALLOWED');
  }
  return relative || '.';
}

interface RipgrepMatch {
  file: string;
	line: number;
  column?: number;
	content: string;
  pattern_name?: string;
  context?: string[];
}

async function runRipgrep(
  pattern: string,
  paths: string[],
  options: {
	caseSensitive: boolean,
    maxResults: number, includeLineNumbers: boolean;
	includeContext: number, excludes: string[];
	isRegex: boolean;
  }
): Promise<RipgrepMatch[]> {
  const args: string[] = ['--json'];

  // Case sensitivity
  if (!options.caseSensitive) {
    args.push('-i');
  }

  // Max results
  args.push('-m', String(options.maxResults));

  // Context lines
  if (options.includeContext > 0) {
    args.push('-C', String(options.includeContext));
  }

  // Excludes
  for (const exclude of options.excludes) {
    args.push('--glob', `!${exclude}`);
  }

  // Pattern type
  if (!options.isRegex) {
    args.push('-F'); // Fixed strings
  }

  // No shell. `-e` keeps a leading "-" in the pattern from being read as an rg option.
  args.push('-e', pattern, '--', ...paths.map(checkedScanPath));

  try {
    const { stdout } = await execFileAsync('rg', args, {
      maxBuffer: 50 * 1024 * 1024, // 50MB buffer
      timeout: 60000 // 60 second timeout
    });

    const matches: RipgrepMatch[] = [];

    for (const line of stdout.split('\n').filter(Boolean)) {
      try {
        const json = JSON.parse(line);
        if (json.type === 'match') {
          matches.push({
            file: json.data.path.text,
            line: json.data.line_number,
            content: json.data.lines.text.trim(),
            column: json.data.submatches?.[0]?.start
          });
        }
      } catch {
        // Skip non-JSON lines
      }
    }

    return matches;
  } catch (error: any) {
    // ripgrep returns exit code 1 when no matches found
    if (error.code === 1 && !error.stderr) {
      return [];
    }
    throw error;
  }
}

async function scanRepoHandler(request: ScanRepoRequest): Promise<ToolResult<ScanRepoResult>> {
  const allMatches: RipgrepMatch[] = [];
  const filesScanned = new Set<string>();

  const options = {
    caseSensitive: request.options?.caseSensitive ?? false,
    maxResults: request.options?.maxResults ?? 1000,
    includeLineNumbers: request.options?.includeLineNumbers ?? true,
    includeContext: request.options?.includeContext ?? 2,
    excludes: request.excludes ?? ['node_modules', '.git', 'dist']
  };

  for (const patternDef of request.patterns) {
    const matches = await runRipgrep(patternDef.pattern, request.paths,
      {
        ...options,
        isRegex: patternDef.type === 'regex'
      }
    );

    for (const match of matches) {
      allMatches.push({
        ...match,
        pattern_name: patternDef?.name|| patternDef.pattern
      });
      filesScanned.add(match.file);
    }
  }

  return {
    success: true,
    run_id: request.run_id,
    tool: 'scan_repo',
    data: {
	matches: allMatches,
      total_matches: allMatches.length,
      files_scanned: filesScanned.size
    },
	duration_ms: 0, // Will be set by registry
    timestamp: new Date().toISOString()
  };
}

// Register the tool
toolRegistry.register({
  name: 'scan_repo',
  description: 'Scan repository using ripgrep for patterns (regex, literal, glob)',
  schema: ScanRepoRequestSchema,
  permissions: ['read_files'],
  handler: scanRepoHandler
});

export { scanRepoHandler };





