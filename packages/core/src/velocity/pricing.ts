/**
 * Wave 6 Sales Velocity, Signed Releases & Live Trust Center (#41-#45):
 * - #41 Interactive Modular Pricing & Proposal Quotes + Margin Guardrails
 * - #42 Signed Software & Hardware Release Hub + OS Auto-Detection
 * - #43 Live Security & Trust Center posture evaluation
 */

export interface QuoteLineItem {
  sku: string;
  name: string;
  qty: number;
  unitPriceUsd: number;
  unitCostUsd: number;
  optional?: boolean | undefined;
  selected?: boolean | undefined;
}

export interface QuoteCalculation {
  subtotalUsd: number;
  discountUsd: number;
  totalUsd: number;
  totalCostUsd: number;
  marginPct: number;
  requiresApproval: boolean;
  approvalReason: string | null;
}

export function calculateModularQuote(
  items: readonly QuoteLineItem[],
  discountPct: number,
): QuoteCalculation {
  const clampedDiscount = Math.max(0, Math.min(80, discountPct));
  const active = items.filter((i) => !i.optional || i.selected !== false);
  const subtotalUsd = Math.round(active.reduce((sum, i) => sum + Math.max(0, i.qty) * Math.max(0, i.unitPriceUsd), 0));
  const totalCostUsd = Math.round(active.reduce((sum, i) => sum + Math.max(0, i.qty) * Math.max(0, i.unitCostUsd), 0));
  const discountUsd = Math.round(subtotalUsd * (clampedDiscount / 100));
  const totalUsd = Math.max(0, subtotalUsd - discountUsd);
  const marginPct = totalUsd > 0 ? Math.round(((totalUsd - totalCostUsd) / totalUsd) * 1000) / 10 : 0;

  let requiresApproval = false;
  let approvalReason: string | null = null;
  if (clampedDiscount > 15) {
    requiresApproval = true;
    approvalReason = `Discount ${clampedDiscount}% exceeds 15% self-service cap (requires bid.pricing.approve)`;
  } else if (totalUsd > 0 && marginPct < 65) {
    requiresApproval = true;
    approvalReason = `Net margin ${marginPct}% falls below 65% floor (requires bid.pricing.approve)`;
  }

  return {
    subtotalUsd,
    discountUsd,
    totalUsd,
    totalCostUsd,
    marginPct,
    requiresApproval,
    approvalReason,
  };
}

export type ReleaseOsTarget = 'macos_arm64' | 'macos_x64' | 'windows_x64' | 'linux_x64' | 'firmware';

export function detectOsFromUserAgent(ua: string): ReleaseOsTarget {
  const s = ua.toLowerCase();
  if (s.includes('windows') || s.includes('win64') || s.includes('win32')) return 'windows_x64';
  if (s.includes('mac os') || s.includes('macintosh')) {
    return s.includes('intel') ? 'macos_x64' : 'macos_arm64';
  }
  if (s.includes('linux') && !s.includes('android')) return 'linux_x64';
  return 'macos_arm64';
}

export function isValidSha256(hex: string): boolean {
  return /^[a-f0-9]{64}$/i.test(hex.trim());
}
