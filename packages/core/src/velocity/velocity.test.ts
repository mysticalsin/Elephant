import { describe, expect, it } from 'vitest';
import { calculateModularQuote, detectOsFromUserAgent, isValidSha256 } from './index.js';

describe('Wave 6 Sales Velocity & Release Hub engines (#41-#45)', () => {
  it('computes modular pricing quote totals, margin guardrails & approval triggers (#41)', () => {
    const ok = calculateModularQuote(
      [
        { sku: 'CORE', name: 'Elephant Enterprise', qty: 1, unitPriceUsd: 50_000, unitCostUsd: 5_000 },
        { sku: 'ADDON', name: 'Optional AI Dubbing', qty: 1, unitPriceUsd: 10_000, unitCostUsd: 1_000, optional: true, selected: false },
      ],
      10,
    );
    expect(ok.subtotalUsd).toBe(50_000);
    expect(ok.totalUsd).toBe(45_000);
    expect(ok.requiresApproval).toBe(false);

    const gated = calculateModularQuote(
      [{ sku: 'CORE', name: 'Elephant Enterprise', qty: 1, unitPriceUsd: 50_000, unitCostUsd: 5_000 }],
      25,
    );
    expect(gated.requiresApproval).toBe(true);
    expect(gated.approvalReason).toContain('15%');
  });

  it('auto-detects buyer OS from User-Agent and validates SHA-256 digests (#42)', () => {
    expect(detectOsFromUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('windows_x64');
    expect(detectOsFromUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)')).toBe('macos_x64');
    expect(detectOsFromUserAgent('Mozilla/5.0 (X11; Linux x86_64)')).toBe('linux_x64');
    expect(isValidSha256('a'.repeat(64))).toBe(true);
    expect(isValidSha256('short')).toBe(false);
  });
});
