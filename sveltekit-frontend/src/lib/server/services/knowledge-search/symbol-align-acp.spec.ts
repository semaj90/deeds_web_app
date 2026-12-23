// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { executeACPTool } from './ACPToolRegistry.js';

describe('atlas:symbol-align ACP tool', () => {
  it('runs the alignment script without a registry read and reports no writes', async () => {
    const result = await executeACPTool('atlas:symbol-align', { file: 'scripts/atlas/lib/derive-feature-identityv2.mjs', maxSymbols: 3, registry: false });
    expect(result.error).toBeUndefined();
    expect(result.data.writesPerformed).toBe(false);
    expect(result.data.returned).toBe(3);
  }, 60_000);

  it('rejects a missing file argument', async () => {
    const result = await executeACPTool('atlas:symbol-align', {});
    expect(result.success).toBe(false);
  });
});
