import { describe, expect, it } from 'vitest';
import { measureFootprint } from './footprint.mjs';

describe('scripts/footprint.mjs', () => {
  it('measures built plugins, npm pack size, skill/hook counts and fresh session-start injection', async () => {
    const report = await measureFootprint();
    expect(typeof report.version).toBe('string');
    expect(report.npmPack.sizeBytes).toBeGreaterThan(0);
    expect(report.npmPack.unpackedSizeBytes).toBeGreaterThan(report.npmPack.sizeBytes);
    expect(report.npmPack.entryCount).toBeGreaterThan(0);
    expect(Object.keys(report.plugins).sort()).toEqual(['agy', 'claude-code', 'codex', 'doors', 'opencode', 'pi']);
    expect(report.plugins['claude-code'].hooks).toBeGreaterThanOrEqual(2);
    expect(report.plugins.codex.hooks).toBeGreaterThanOrEqual(1);
    expect(report.plugins.agy.hooks).toBeGreaterThanOrEqual(1);
    expect(report.totals.templateSkills).toBeGreaterThanOrEqual(12);
    expect(report.plugins.agy.skills).toBe(report.totals.templateSkills);
    expect(report.sessionStart.bytes).toBeGreaterThan(0);
    expect(report.sessionStart.approxTokens).toBe(Math.ceil(report.sessionStart.bytes / 4));
  }, 60_000);
});
