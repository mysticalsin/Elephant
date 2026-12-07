import { describe, expect, it } from 'vitest';
import {
  BUILTIN_STUDIO_TEMPLATES,
  ELEPHANT_MCP_TOOLS,
  evaluateQuotaUsage,
  evaluateTenantPolicy,
  generateDomainDnsRecords,
  scanFileProvenance,
  signWebhookPayload,
} from './index.js';

describe('Wave 7 Platform Moat, Ecosystem & Scale engines (#46-#50)', () => {
  it('enforces secondary-style deny-overrides multi-tenant PDP & generates white-label DNS records (#46)', () => {
    const rules = [
      { effect: 'allow' as const, action: 'deal_room.read', resource: '*', roles: ['ae', 'admin'] },
      { effect: 'deny' as const, action: 'deal_room.read', resource: 'nda-restricted', roles: ['ae'] },
    ];
    expect(evaluateTenantPolicy(rules, ['ae'], 'deal_room.read', 'public-room').allowed).toBe(true);
    expect(evaluateTenantPolicy(rules, ['ae'], 'deal_room.read', 'nda-restricted').allowed).toBe(false);
    expect(evaluateTenantPolicy(rules, ['guest'], 'deal_room.read', 'public-room').allowed).toBe(false);

    const dns = generateDomainDnsRecords('deals.acme.com', 'tok123');
    expect(dns.cname.host).toBe('deals.acme.com');
    expect(dns.verificationTxt.value).toContain('tok123');
    expect(dns.spf.value).toContain('v=spf1');
  });

  it('exposes MCP tool registry & signs HMAC-SHA256 webhooks (#47)', async () => {
    expect(ELEPHANT_MCP_TOOLS.map((t) => t.name)).toEqual([
      'search_proof',
      'create_deal_room',
      'get_deal_heat',
      'generate_abm_page',
    ]);
    const sig = await signWebhookPayload('0123456789abcdef', 1700000000, '{"event":"deal.hot"}');
    expect(sig).toMatch(/^t=1700000000,v1=[a-f0-9]{64}$/);
  });

  it('detects binary provenance & YARA/EICAR signatures (#48)', async () => {
    const cleanPdf = new TextEncoder().encode('%PDF-1.7\nClean enterprise proposal document');
    const clean = await scanFileProvenance(cleanPdf);
    expect(clean.verdict).toBe('clean');
    expect(clean.codeSignature).toBe('pdf_document');

    const eicar = new TextEncoder().encode(
      'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*',
    );
    const bad = await scanFileProvenance(eicar);
    expect(bad.verdict).toBe('quarantined');
    expect(bad.yaraMatches).toContain('EICAR_TEST_SIGNATURE');
  });

  it('evaluates usage billing quotas & ships Studio Template Marketplace presets (#49, #50)', () => {
    const q = evaluateQuotaUsage({
      seatsUsed: 24,
      seatLimit: 25,
      storageBytesUsed: 230 * 1024 * 1024 * 1024,
      storageGbLimit: 250,
      roomsUsed: 120,
      roomsLimit: 100,
    });
    expect(q.overQuota).toBe(true);
    expect(q.warnings.length).toBeGreaterThanOrEqual(3);
    expect(BUILTIN_STUDIO_TEMPLATES).toHaveLength(4);
  });
});
