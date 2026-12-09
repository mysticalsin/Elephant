import { describe, expect, it } from 'vitest';
import { hmacSha256Hex } from '../crypto.js';
import { McpJsonRpcBody, RunFileScanBody } from '../schemas/platform.js';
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

  it('folds principal roles case-insensitively, honours action wildcards, and fail-closes on empty grants', () => {
    const rules = [
      { effect: 'allow' as const, action: '*', resource: 'public-room', roles: ['ae'] },
      { effect: 'deny' as const, action: '*', resource: 'public-room', roles: ['contractor'] },
    ];
    expect(evaluateTenantPolicy(rules, ['AE'], 'deal_room.read', 'public-room').allowed).toBe(true);
    expect(evaluateTenantPolicy(rules, ['Contractor'], 'deal_room.read', 'public-room').allowed).toBe(
      false,
    );
    expect(evaluateTenantPolicy([], ['admin'], 'deal_room.read', 'public-room')).toEqual({
      allowed: false,
      reason: 'Default deny: no matching tenant policy grant',
    });
    expect(
      evaluateTenantPolicy(
        [{ effect: 'allow', action: 'deal_room.read', resource: '*', roles: ['*'] }],
        ['anyone'],
        'deal_room.read',
        'secret-room',
      ).allowed,
    ).toBe(true);
  });

  it('normalizes white-label hostnames before emitting DNS records', () => {
    const dns = generateDomainDnsRecords('  Deals.ACME.com ', 'Tok-99');
    expect(dns.cname.host).toBe('deals.acme.com');
    expect(dns.verificationTxt.host).toBe('_elephant-verify.deals.acme.com');
    expect(dns.dkim.host).toBe('el1._domainkey.deals.acme.com');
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

  it('binds webhook HMAC to timestamp, body, and secret so a swapped payload cannot reuse a signature', async () => {
    const secret = '0123456789abcdef';
    const ts = 1_700_000_000;
    const body = '{"event":"nda.signed","roomId":"r1"}';
    const header = await signWebhookPayload(secret, ts, body);
    const digest = header.slice('t=1700000000,v1='.length);
    expect(digest).toBe(await hmacSha256Hex(secret, `${ts}.${body}`));
    expect(digest).not.toBe(await hmacSha256Hex(secret, `${ts}.{"event":"nda.signed"}`));
    expect(digest).not.toBe(await hmacSha256Hex(secret, `${ts + 1}.${body}`));
    expect(digest).not.toBe(await hmacSha256Hex('ffffffffffffffff', `${ts}.${body}`));
    expect(await signWebhookPayload(secret, ts, body)).toBe(header);
  });

  it('rejects JSON-RPC 1.0 and blank MCP methods at the schema boundary', () => {
    expect(McpJsonRpcBody.safeParse({ jsonrpc: '2.0', method: 'tools/list' }).success).toBe(true);
    expect(McpJsonRpcBody.safeParse({ jsonrpc: '1.0', method: 'tools/list' }).success).toBe(false);
    expect(McpJsonRpcBody.safeParse({ jsonrpc: '2.0', method: '   ' }).success).toBe(false);
    expect(McpJsonRpcBody.safeParse({ method: 'tools/list' }).success).toBe(false);
    expect(RunFileScanBody.safeParse({ filename: 'eicar.txt' }).success).toBe(true);
    expect(RunFileScanBody.safeParse({ filename: '' }).success).toBe(false);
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

  it('classifies PE, Mach-O, ELF, and ZIP magic bytes and leaves empty buffers as plain data', async () => {
    const pe = await scanFileProvenance(Uint8Array.of(0x4d, 0x5a, 0x90, 0x00));
    expect(pe.codeSignature).toBe('pe_executable');
    expect(pe.verdict).toBe('clean');

    const macho = await scanFileProvenance(Uint8Array.of(0xcf, 0xfa, 0xed, 0xfe));
    expect(macho.codeSignature).toBe('macho_binary');

    const fat = await scanFileProvenance(Uint8Array.of(0xca, 0xfe, 0xba, 0xbe));
    expect(fat.codeSignature).toBe('macho_binary');

    const elf = await scanFileProvenance(Uint8Array.of(0x7f, 0x45, 0x4c, 0x46, 0x02));
    expect(elf.codeSignature).toBe('elf_binary');

    const zip = await scanFileProvenance(Uint8Array.of(0x50, 0x4b, 0x03, 0x04));
    expect(zip.codeSignature).toBe('signed_archive');

    const empty = await scanFileProvenance(new Uint8Array());
    expect(empty.codeSignature).toBe('plain_data');
    expect(empty.verdict).toBe('clean');
    expect(empty.sizeBytes).toBe(0);
    expect(empty.yaraMatches).toEqual([]);
  });

  it('quarantines encoded PowerShell, flags PDF OpenAction JS and VBA auto-exec, and never downgrades quarantine', async () => {
    const pdfJs = new TextEncoder().encode('%PDF-1.7\n/OpenAction << /S /JavaScript /JS (app.alert) >>');
    const pdfScan = await scanFileProvenance(pdfJs);
    expect(pdfScan.codeSignature).toBe('pdf_document');
    expect(pdfScan.verdict).toBe('suspicious');
    expect(pdfScan.yaraMatches).toContain('PDF_OPENACTION_JS');

    const ps = new TextEncoder().encode('powershell -EncodedCommand ABCDEFGHIJKLMNOPQRSTUV==');
    const psScan = await scanFileProvenance(ps);
    expect(psScan.verdict).toBe('quarantined');
    expect(psScan.yaraMatches).toContain('POWERSHELL_ENCODED_CMD');

    const vbaZip = new TextEncoder().encode('PK\u0003\u0004 workbook AutoOpen macro payload');
    const vbaScan = await scanFileProvenance(vbaZip);
    expect(vbaScan.codeSignature).toBe('signed_archive');
    expect(vbaScan.verdict).toBe('suspicious');
    expect(vbaScan.yaraMatches).toContain('OFFICE_VBA_AUTOEXEC');

    const mixed = new TextEncoder().encode(
      'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE\nWorkbook_Open',
    );
    const mixedScan = await scanFileProvenance(mixed);
    expect(mixedScan.verdict).toBe('quarantined');
    expect(mixedScan.yaraMatches).toEqual(
      expect.arrayContaining(['EICAR_TEST_SIGNATURE', 'OFFICE_VBA_AUTOEXEC']),
    );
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

  it('treats a zero plan limit as 1 so quota math stays finite and can still go over quota', () => {
    const q = evaluateQuotaUsage({
      seatsUsed: 2,
      seatLimit: 0,
      storageBytesUsed: 0,
      storageGbLimit: 0,
      roomsUsed: 0,
      roomsLimit: 0,
    });
    expect(Number.isFinite(q.seatsUsedPct)).toBe(true);
    expect(q.seatsUsedPct).toBe(200);
    expect(q.overQuota).toBe(true);
  });
});
