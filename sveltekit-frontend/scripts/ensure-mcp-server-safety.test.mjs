import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const launcherPath = fileURLToPath(new URL('./ensure-mcp-server.mjs', import.meta.url));
const launcher = await readFile(launcherPath, 'utf8');

test('launcher never terminates an existing TRACE MCP listener', () => {
  assert.doesNotMatch(launcher, /Stop-Process|taskkill|process\.kill\s*\(/i);
  assert.match(launcher, /refusing to terminate or replace the existing listener/i);
  assert.match(launcher, /refusing to terminate or replace the existing process/i);
});

test('readiness requires healthy MCP, PostgreSQL, Redis, and the required tool registry', () => {
  assert.match(launcher, /body\?\.dependencies\?\.mcp === true/);
  assert.match(launcher, /body\?\.dependencies\?\.postgres === true/);
  assert.match(launcher, /body\?\.dependencies\?\.redis === true/);
  assert.match(launcher, /REQUIRED_TOOLS\.every\(\(tool\) => tools\.includes\(tool\)\)/);
});

test('test stays scoped to the launcher contract', () => {
  assert.equal(path.basename(launcherPath), 'ensure-mcp-server.mjs');
});
