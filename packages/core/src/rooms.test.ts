import { describe, expect, it } from 'vitest';
import {
  analyticsAllowed,
  CONSENT_POLICY_VERSION,
  currentConsent,
  domainLockAllows,
  meetingBrief,
  meetingBriefText,
  resolveAnalyticsConsentMode,
  resolveRightsGate,
  rightsVerdict,
  type BriefQuestion,
  type RightsFacts,
} from './rooms.js';
import {
  DomainLockSchema,
  PutRoomSettingsBody,
  PutVideoRightsBody,
  ViewerConsentBody,
} from './schemas/rooms.js';

const NOW = 1_700_000_000_000;
const facts = (f: Partial<RightsFacts> = {}): RightsFacts => ({
  status: 'cleared',
  audience: 'external',
  channels: [],
  expiresAt: null,
  reviewDueAt: null,
  ...f,
});

describe('rightsVerdict', () => {
  it('treats a missing record as unreviewed: allowed with the gate off, blocked when enforced', () => {
    expect(rightsVerdict(null, 'off', NOW)).toEqual({
      status: 'unreviewed',
      block: null,
      illustrative: false,
    });
    expect(rightsVerdict(null, 'enforce', NOW).block).toBe('unreviewed');
  });

  it('blocks explicit negative facts whatever the gate', () => {
    for (const gate of ['off', 'enforce'] as const) {
      expect(rightsVerdict(facts({ status: 'revoked' }), gate, NOW).block).toBe('revoked');
      expect(rightsVerdict(facts({ expiresAt: NOW }), gate, NOW).block).toBe('expired');
      expect(rightsVerdict(facts({ reviewDueAt: NOW - 1 }), gate, NOW).block).toBe('stale');
      expect(rightsVerdict(facts({ audience: 'internal' }), gate, NOW).block).toBe('internal_only');
      expect(rightsVerdict(facts({ channels: ['meeting'] }), gate, NOW).block).toBe(
        'channel_not_permitted',
      );
    }
  });

  it('lets cleared and illustrative stories through, labelling the illustration', () => {
    expect(
      rightsVerdict(facts({ expiresAt: NOW + 1, channels: ['link'] }), 'enforce', NOW),
    ).toEqual({ status: 'cleared', block: null, illustrative: false });
    expect(
      rightsVerdict(facts({ status: 'illustrative', audience: null }), 'enforce', NOW),
    ).toEqual({ status: 'illustrative', block: null, illustrative: true });
  });

  it('reads a stored gate in any case, defaults to off when never set, and fails closed on anything else', () => {
    expect(resolveRightsGate(undefined)).toBe('off');
    for (const v of ['enforce', 'ENFORCE', ' Enforce\n'])
      expect(resolveRightsGate(v)).toBe('enforce');
    for (const v of ['off', 'OFF', ' Off ']) expect(resolveRightsGate(v)).toBe('off');
    for (const v of [
      '',
      'strict',
      'disabled',
      'of f',
      null,
      0,
      1,
      true,
      false,
      ['off'],
      { gate: 'off' },
    ])
      expect(resolveRightsGate(v), JSON.stringify(v)).toBe('enforce');
  });
});

describe('PutRoomSettingsBody', () => {
  const body = (rightsGate: unknown) => ({ rightsGate, viewerAnalyticsConsent: 'not_required' });

  it('accepts a gate in any case and stores it normalized', () => {
    expect(PutRoomSettingsBody.parse(body(' ENFORCE ')).rightsGate).toBe('enforce');
    expect(PutRoomSettingsBody.parse(body('Off')).rightsGate).toBe('off');
  });

  it('rejects an unknown gate instead of guessing', () => {
    for (const v of ['', 'strict', 'of f', null, 1, true, undefined])
      expect(PutRoomSettingsBody.safeParse(body(v)).success, JSON.stringify(v)).toBe(false);
  });

  const consent = (viewerAnalyticsConsent: unknown) => ({
    rightsGate: 'off',
    viewerAnalyticsConsent,
  });

  it('accepts a consent mode in any case and stores it normalized', () => {
    expect(PutRoomSettingsBody.parse(consent(' REQUIRED ')).viewerAnalyticsConsent).toBe(
      'required',
    );
    expect(PutRoomSettingsBody.parse(consent('Not_Required')).viewerAnalyticsConsent).toBe(
      'not_required',
    );
  });

  it('rejects an unknown consent mode instead of guessing', () => {
    for (const v of ['', 'yes', 'not required', null, 1, true, undefined])
      expect(PutRoomSettingsBody.safeParse(consent(v)).success, JSON.stringify(v)).toBe(false);
  });
});

describe('domainLockAllows', () => {
  it('lets anyone in without a lock', () => {
    expect(domainLockAllows(null, 'a@anywhere.test', false)).toBe(true);
    expect(domainLockAllows([], 'a@anywhere.test', false)).toBe(true);
  });

  it('matches exact domains only, with invited addresses as individual exceptions', () => {
    const lock = ['buyer.example'];
    expect(domainLockAllows(lock, 'Ana@Buyer.Example', false)).toBe(true);
    expect(domainLockAllows(lock, 'ana@eu.buyer.example', false)).toBe(false);
    expect(domainLockAllows(lock, 'ana@buyer.example.evil.test', false)).toBe(false);
    expect(domainLockAllows(lock, 'advisor@partner.example', false)).toBe(false);
    expect(domainLockAllows(lock, 'advisor@partner.example', true)).toBe(true);
  });

  it('rejects wildcards, addresses and URLs instead of guessing a domain', () => {
    expect(DomainLockSchema.parse([' Buyer.Example ', 'buyer.example'])).toEqual(['buyer.example']);
    for (const bad of ['*.buyer.example', '@buyer.example', 'https://buyer.example', 'buyer']) {
      expect(DomainLockSchema.safeParse([bad]).success).toBe(false);
    }
  });
});

describe('consent', () => {
  const accepted = { analytics: true, policyVersion: CONSENT_POLICY_VERSION };
  it('records analytics as before when consent is not required', () => {
    expect(analyticsAllowed('not_required', null)).toBe(true);
  });

  it('fails closed when required: no choice, a refusal or an old policy record nothing', () => {
    expect(analyticsAllowed('required', null)).toBe(false);
    expect(analyticsAllowed('required', { ...accepted, analytics: false })).toBe(false);
    expect(analyticsAllowed('required', { ...accepted, policyVersion: 'older' })).toBe(false);
    expect(analyticsAllowed('required', accepted)).toBe(true);
  });

  it('reports unknown as null, not as a refusal', () => {
    expect(currentConsent(null)).toBeNull();
    expect(currentConsent({ ...accepted, policyVersion: 'older' })).toBeNull();
    expect(currentConsent({ ...accepted, analytics: false })).toBe(false);
  });

  it('reads a stored consent mode in any case, defaults to not required when never set, and fails closed', () => {
    expect(resolveAnalyticsConsentMode(undefined)).toBe('not_required');
    for (const v of ['required', 'REQUIRED', ' Required\n'])
      expect(resolveAnalyticsConsentMode(v)).toBe('required');
    for (const v of ['not_required', 'NOT_REQUIRED', ' Not_Required '])
      expect(resolveAnalyticsConsentMode(v)).toBe('not_required');
    for (const v of [
      '',
      'yes',
      'no',
      'not required',
      'off',
      null,
      0,
      1,
      true,
      false,
      ['not_required'],
    ])
      expect(resolveAnalyticsConsentMode(v), JSON.stringify(v)).toBe('required');
  });

  it('only accepts a choice for the current policy version', () => {
    expect(ViewerConsentBody.safeParse({ analytics: true, policyVersion: 'older' }).success).toBe(
      false,
    );
  });
});

describe('PutVideoRightsBody', () => {
  const base = {
    status: 'cleared',
    audience: 'external',
    channels: ['link', 'link'],
    evidenceSource: 'Signed client release (synthetic)',
    evidenceDate: NOW,
    caveats: '',
    approvedVersionId: null,
    reviewDueAt: null,
    expiresAt: null,
    ownerRole: 'Proof librarian',
  };
  it('normalises channels and blank text', () => {
    const parsed = PutVideoRightsBody.parse(base);
    expect(parsed.channels).toEqual(['link']);
    expect(parsed.caveats).toBeNull();
  });

  it('refuses a cleared story without its permission source or audience', () => {
    expect(PutVideoRightsBody.safeParse({ ...base, evidenceSource: ' ' }).success).toBe(false);
    expect(PutVideoRightsBody.safeParse({ ...base, audience: null }).success).toBe(false);
    expect(
      PutVideoRightsBody.safeParse({ ...base, status: 'unreviewed', evidenceSource: null }).success,
    ).toBe(true);
  });
});

describe('meetingBrief', () => {
  const q = (id: string, status: BriefQuestion['status'], createdAt: number): BriefQuestion => ({
    id,
    askedBy: `${id}@buyer.example`,
    videoTitle: id === 'b' ? 'Invoice matching' : null,
    body: `Question ${id}\nwith a line break`,
    status,
    answer: status === 'open' ? null : `Answer ${id}`,
    createdAt,
  });

  it('groups by status, oldest first, and lists only what is unresolved', () => {
    const brief = meetingBrief([
      q('c', 'open', 3),
      q('a', 'open', 1),
      q('b', 'answered', 2),
      q('d', 'resolved', 4),
    ]);
    expect(brief.open.map((x) => x.id)).toEqual(['a', 'c']);
    expect(brief.awaitingConfirmation.map((x) => x.id)).toEqual(['b']);
    expect(brief.resolved.map((x) => x.id)).toEqual(['d']);
    expect(meetingBriefText('Q4 demo', brief)).toBe(
      [
        'Meeting brief: Q4 demo',
        '',
        'Open questions (2)',
        '- a@buyer.example: Question a with a line break',
        '- c@buyer.example: Question c with a line break',
        '',
        'Answered, awaiting buyer confirmation (1)',
        '- b@buyer.example (Invoice matching): Question b with a line break',
        '  Answer: Answer b',
        '',
        'Resolved: 1',
      ].join('\n'),
    );
  });

  it('says None for empty groups', () => {
    expect(meetingBriefText('T', meetingBrief([]))).toContain('Open questions (0)\n- None');
  });
});
