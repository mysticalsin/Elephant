import { describe, expect, it } from 'vitest';
import { CreatePricingQuoteBody, CreateReleaseVersionBody } from '../schemas/velocity.js';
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

  it('clamps discounts, skips unselected optionals, and treats negative qty/price as zero (#41)', () => {
    const clamped = calculateModularQuote(
      [{ sku: 'CORE', name: 'Enterprise', qty: 1, unitPriceUsd: 100_000, unitCostUsd: 10_000 }],
      999,
    );
    expect(clamped.discountUsd).toBe(80_000);
    expect(clamped.totalUsd).toBe(20_000);
    expect(clamped.requiresApproval).toBe(true);

    const negativeDiscount = calculateModularQuote(
      [{ sku: 'CORE', name: 'Enterprise', qty: 1, unitPriceUsd: 100_000, unitCostUsd: 10_000 }],
      -40,
    );
    expect(negativeDiscount.discountUsd).toBe(0);
    expect(negativeDiscount.totalUsd).toBe(100_000);
    expect(negativeDiscount.requiresApproval).toBe(false);

    const optionalDefaultOn = calculateModularQuote(
      [
        { sku: 'CORE', name: 'Core', qty: 1, unitPriceUsd: 50_000, unitCostUsd: 5_000 },
        { sku: 'ADD', name: 'Addon', qty: 1, unitPriceUsd: 10_000, unitCostUsd: 1_000, optional: true },
      ],
      0,
    );
    expect(optionalDefaultOn.subtotalUsd).toBe(60_000);

    const negatives = calculateModularQuote(
      [{ sku: 'CORE', name: 'Enterprise', qty: -3, unitPriceUsd: -50_000, unitCostUsd: -8_000 }],
      10,
    );
    expect(negatives.subtotalUsd).toBe(0);
    expect(negatives.totalUsd).toBe(0);
    expect(negatives.requiresApproval).toBe(false);

    const empty = calculateModularQuote([], 20);
    expect(empty.subtotalUsd).toBe(0);
    expect(empty.totalUsd).toBe(0);
    expect(empty.requiresApproval).toBe(true);
    expect(empty.approvalReason).toContain('15%');
  });

  it('requires approval at the 15% discount and 65% margin boundaries, not inclusive (#41)', () => {
    const atCap = calculateModularQuote(
      [{ sku: 'CORE', name: 'Enterprise', qty: 1, unitPriceUsd: 100_000, unitCostUsd: 10_000 }],
      15,
    );
    expect(atCap.requiresApproval).toBe(false);
    expect(atCap.approvalReason).toBeNull();

    const overCap = calculateModularQuote(
      [{ sku: 'CORE', name: 'Enterprise', qty: 1, unitPriceUsd: 100_000, unitCostUsd: 10_000 }],
      15.01,
    );
    expect(overCap.requiresApproval).toBe(true);

    const marginFloor = calculateModularQuote(
      [{ sku: 'CORE', name: 'Enterprise', qty: 1, unitPriceUsd: 100, unitCostUsd: 35 }],
      0,
    );
    expect(marginFloor.marginPct).toBe(65);
    expect(marginFloor.requiresApproval).toBe(false);

    const belowFloor = calculateModularQuote(
      [{ sku: 'CORE', name: 'Enterprise', qty: 1, unitPriceUsd: 100, unitCostUsd: 36 }],
      0,
    );
    expect(belowFloor.marginPct).toBe(64);
    expect(belowFloor.requiresApproval).toBe(true);
    expect(belowFloor.approvalReason).toContain('65%');
  });

  it('auto-detects buyer OS from User-Agent and validates SHA-256 digests (#42)', () => {
    expect(detectOsFromUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('windows_x64');
    expect(detectOsFromUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)')).toBe('macos_x64');
    expect(detectOsFromUserAgent('Mozilla/5.0 (X11; Linux x86_64)')).toBe('linux_x64');
    expect(isValidSha256('a'.repeat(64))).toBe(true);
    expect(isValidSha256('short')).toBe(false);
  });

  it('treats Apple Silicon Mac as arm64, ignores Android-as-Linux, and defaults unknown UAs (#42)', () => {
    expect(detectOsFromUserAgent('Mozilla/5.0 (Macintosh; ARM Mac OS X 15_0)')).toBe('macos_arm64');
    expect(
      detectOsFromUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36'),
    ).toBe('macos_arm64');
    expect(detectOsFromUserAgent('')).toBe('macos_arm64');
    expect(detectOsFromUserAgent('Win32')).toBe('windows_x64');
  });

  it('accepts trimmed uppercase SHA-256 and rejects length or charset mismatches (#42)', () => {
    const mixed = 'AbCdEf0123456789'.repeat(4);
    expect(mixed).toHaveLength(64);
    expect(isValidSha256(mixed)).toBe(true);
    expect(isValidSha256(`  ${'a'.repeat(64)}  `)).toBe(true);
    expect(isValidSha256('a'.repeat(63))).toBe(false);
    expect(isValidSha256('a'.repeat(65))).toBe(false);
    expect(isValidSha256(`${'a'.repeat(63)}g`)).toBe(false);
  });

  it('rejects quote discounts above 80% and non-hex release checksums at the schema boundary', () => {
    const quote = CreatePricingQuoteBody.safeParse({
      accountName: 'Acme',
      lineItems: [{ sku: 'CORE', name: 'Enterprise', qty: 1, unitPriceUsd: 1000 }],
      discountPct: 81,
    });
    expect(quote.success).toBe(false);

    const version = CreateReleaseVersionBody.safeParse({
      channelId: '01ARYZ6S41TSV4RRFFQ69G5FAV',
      version: '1.0.0',
      osTarget: 'linux_x64',
      filename: 'elephant.bin',
      sha256: 'not-a-digest',
    });
    expect(version.success).toBe(false);
  });
});
