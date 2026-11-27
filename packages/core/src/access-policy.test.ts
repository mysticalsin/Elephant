import { describe, expect, it, vi } from 'vitest';
import {
  ACCESS_ACTIONS,
  SUBJECT_ACCESS_EVENTS,
  SUBJECT_LIFECYCLE_STATES,
  decideAccess,
  deriveLifecycle,
  transitionSubjectAccess,
  type AccessAction,
  type AccessCaller,
  type AccessDecision,
  type AccessRequest,
  type LifecycleFacts,
  type SubjectLifecycle,
} from './access-policy.js';
import { applyTransition, type TransitionLog } from './state-machine.js';

const STAFF = 'staff-ada';
const OTHER = 'staff-beau';
const ERASED_ID = 'erased:01ARZ3NDEKTSV4RRFFQ69G5FAV';

function staff(over: Partial<Extract<AccessCaller, { kind: 'staff' }>> = {}): AccessCaller {
  return { kind: 'staff', id: STAFF, role: 'member', actualAdmin: false, ...over };
}

function request(over: Partial<AccessRequest> = {}): AccessRequest {
  return {
    caller: { kind: 'viewer', id: 'viewer-ada' },
    action: 'play.segment',
    lifecycle: 'active',
    tenantId: 'local',
    resourceTenant: 'local',
    visible: true,
    prefixMatches: true,
    adminPreview: false,
    inputValid: true,
    published: true,
    deleted: false,
    hasPrefix: true,
    playable: true,
    knowledgePresent: true,
    ownerId: STAFF,
    confidentiality: 'internal',
    ...over,
  };
}

function forbid(step: AccessDecision['step'], body: AccessDecision['body']): AccessDecision {
  return { outcome: 'forbidden', status: 403, step, body };
}

function miss(step: AccessDecision['step'], body: AccessDecision['body']): AccessDecision {
  return { outcome: 'not_found', status: 404, step, body };
}

const ALLOW: AccessDecision = { outcome: 'allow', status: null, step: 'validate', body: 'none' };
const KEEP: AccessDecision = { outcome: 'keep', status: null, step: 'visibility', body: 'route' };
const GRANT = forbid('authenticate', 'grant');
const ROUTE_AUTH = forbid('authenticate', 'route');
const GRANT_VIS = forbid('visibility', 'grant');
const ROUTE_VIS = forbid('visibility', 'route');

/** One canonical resource per action, so the lifecycle column is the only change. */
function canonical(action: AccessAction, lifecycle: SubjectLifecycle): AccessRequest {
  const knowledge = action.startsWith('knowledge.');
  const preview = action === 'play.issue.preview';
  const viewer =
    action === 'play.manifest' || action === 'play.segment' || action === 'play.issue.viewer';
  return request({
    action,
    lifecycle,
    caller: viewer
      ? { kind: 'viewer', id: 'viewer-ada' }
      : staff({
          role: preview ? 'admin' : 'member',
          actualAdmin: knowledge,
        }),
    published: !preview,
    adminPreview: preview,
    knowledgePresent: true,
    ownerId: STAFF,
    confidentiality: 'internal',
  });
}

const CELL: Record<AccessAction, Record<SubjectLifecycle, AccessDecision>> = {
  'play.manifest': {
    active: ALLOW,
    disabled: GRANT,
    'segment-revoked': GRANT_VIS,
    erased: GRANT,
  },
  'play.segment': {
    active: ALLOW,
    disabled: GRANT,
    'segment-revoked': GRANT_VIS,
    erased: GRANT,
  },
  'play.issue.staff': {
    active: ALLOW,
    disabled: ROUTE_AUTH,
    'segment-revoked': miss('visibility', 'route'),
    erased: ROUTE_AUTH,
  },
  'play.issue.preview': {
    active: ALLOW,
    disabled: ROUTE_AUTH,
    'segment-revoked': ALLOW,
    erased: ROUTE_AUTH,
  },
  'play.issue.viewer': {
    active: ALLOW,
    disabled: ROUTE_AUTH,
    'segment-revoked': KEEP,
    erased: ROUTE_AUTH,
  },
  'knowledge.read': {
    active: ALLOW,
    disabled: ROUTE_AUTH,
    'segment-revoked': ROUTE_VIS,
    erased: ROUTE_AUTH,
  },
  'knowledge.list': {
    active: ALLOW,
    disabled: ROUTE_AUTH,
    'segment-revoked': ROUTE_VIS,
    erased: ROUTE_AUTH,
  },
  'knowledge.search': {
    active: ALLOW,
    disabled: ROUTE_AUTH,
    'segment-revoked': ROUTE_VIS,
    erased: ROUTE_AUTH,
  },
  'knowledge.create': {
    active: ALLOW,
    disabled: ROUTE_AUTH,
    'segment-revoked': ROUTE_VIS,
    erased: ROUTE_AUTH,
  },
  'knowledge.delete': {
    active: ALLOW,
    disabled: ROUTE_AUTH,
    'segment-revoked': ROUTE_VIS,
    erased: ROUTE_AUTH,
  },
};

/** The 14 cells the spec names. Each one is forbidden, never allow. */
const REJECTED_INPUT: readonly (readonly [AccessAction, SubjectLifecycle])[] = [
  ['play.issue.staff', 'erased'],
  ['play.issue.preview', 'erased'],
  ['play.issue.viewer', 'disabled'],
  ['play.issue.viewer', 'erased'],
  ['knowledge.read', 'segment-revoked'],
  ['knowledge.read', 'erased'],
  ['knowledge.list', 'segment-revoked'],
  ['knowledge.list', 'erased'],
  ['knowledge.search', 'segment-revoked'],
  ['knowledge.search', 'erased'],
  ['knowledge.create', 'segment-revoked'],
  ['knowledge.create', 'erased'],
  ['knowledge.delete', 'segment-revoked'],
  ['knowledge.delete', 'erased'],
];

function facts(over: Partial<LifecycleFacts> = {}): LifecycleFacts {
  return {
    subject: 'viewer',
    email: 'ada@buyer.test',
    disabledAt: null,
    viewerPresent: true,
    share: { expiresAt: 5_000, revokedAt: null },
    now: 1_000,
    domainLock: [],
    invited: false,
    shareListsVideo: true,
    videoPublished: true,
    adminPreview: false,
    ...over,
  };
}

describe('access policy decision table', () => {
  it('walks every state and action pair', () => {
    let checked = 0;
    for (const action of ACCESS_ACTIONS) {
      for (const lifecycle of SUBJECT_LIFECYCLE_STATES) {
        checked += 1;
        const got = decideAccess(canonical(action, lifecycle));
        expect(got, `${action} × ${lifecycle}`).toEqual(CELL[action][lifecycle]);
      }
    }
    expect(checked).toBe(ACCESS_ACTIONS.length * SUBJECT_LIFECYCLE_STATES.length);
    expect(checked).toBe(40);
  });

  it('names the 14 rejected-input cells and forbids each one', () => {
    expect(REJECTED_INPUT).toHaveLength(14);
    for (const [action, lifecycle] of REJECTED_INPUT) {
      const got = decideAccess(canonical(action, lifecycle));
      expect(got.outcome, `${action} × ${lifecycle}`).toBe('forbidden');
      expect(got.status).toBe(403);
    }
  });

  it('forbids an unknown action and an unknown lifecycle', () => {
    expect(decideAccess(request({ action: 'nope' })).outcome).toBe('forbidden');
    expect(decideAccess(request({ lifecycle: 'nope' })).outcome).toBe('forbidden');
  });

  it('stops at the earliest failed step when several checks fail at once', () => {
    const stacked = request({
      caller: { kind: 'grant', verified: false },
      action: 'knowledge.delete',
      lifecycle: 'erased',
      resourceTenant: 'other-tenant',
      visible: false,
      inputValid: false,
      prefixMatches: false,
      ownerId: OTHER,
      confidentiality: 'internal',
    });
    expect(decideAccess(stacked)).toEqual(forbid('authenticate', 'grant'));

    const disabledHidden = request({
      caller: staff(),
      action: 'knowledge.read',
      lifecycle: 'disabled',
      resourceTenant: 'other-tenant',
      visible: false,
      inputValid: false,
      ownerId: OTHER,
    });
    expect(decideAccess(disabledHidden)).toEqual(ROUTE_AUTH);

    const tenantThenRest = request({
      caller: staff({ actualAdmin: true }),
      action: 'knowledge.delete',
      lifecycle: 'active',
      resourceTenant: 'other-tenant',
      visible: false,
      inputValid: false,
      ownerId: OTHER,
    });
    expect(decideAccess(tenantThenRest)).toEqual(miss('tenant', 'knowledge'));

    const visibleThenInvalid = request({
      caller: staff(),
      action: 'knowledge.delete',
      lifecycle: 'active',
      visible: false,
      inputValid: false,
      ownerId: OTHER,
      confidentiality: 'external',
    });
    expect(decideAccess(visibleThenInvalid)).toEqual(miss('visibility', 'knowledge'));

    const prefixBeforeShape = request({
      action: 'play.segment',
      lifecycle: 'active',
      prefixMatches: false,
      inputValid: false,
    });
    expect(decideAccess(prefixBeforeShape)).toEqual(miss('prefix', 'none'));
  });
});

describe('access policy boundaries', () => {
  it('treats disabledAt null as active and zero as disabled', () => {
    const base = facts({ subject: 'staff', email: 'ada@staff.test', videoPublished: true });
    expect(deriveLifecycle({ ...base, disabledAt: null })).toBe('active');
    expect(deriveLifecycle({ ...base, disabledAt: 0 })).toBe('disabled');
  });

  it('treats erased and erased:<id> as erased, and a real address as active', () => {
    expect(deriveLifecycle(facts({ email: 'erased' }))).toBe('erased');
    expect(deriveLifecycle(facts({ email: ERASED_ID, domainLock: [] }))).toBe('erased');
    expect(deriveLifecycle(facts({ email: 'erased@buyer.test' }))).toBe('active');
  });

  it('keeps an empty lock on an erased address in the erased state', () => {
    expect(
      deriveLifecycle(
        facts({ email: 'erased', domainLock: [], share: { expiresAt: null, revokedAt: 1 } }),
      ),
    ).toBe('erased');
  });

  it('marks expiry at now, and a future expiry that is already revoked, as segment-revoked', () => {
    expect(
      deriveLifecycle(facts({ share: { expiresAt: 1_000, revokedAt: null }, now: 1_000 })),
    ).toBe('segment-revoked');
    expect(deriveLifecycle(facts({ share: { expiresAt: 9_000, revokedAt: 1 }, now: 1_000 }))).toBe(
      'segment-revoked',
    );
  });

  it('refuses a playback tenant miss and a knowledge tenant miss with different bodies', () => {
    expect(decideAccess(request({ resourceTenant: 'other-video' }))).toEqual(
      forbid('tenant', 'grant'),
    );
    expect(
      decideAccess(
        request({
          caller: staff({ actualAdmin: true }),
          action: 'knowledge.delete',
          resourceTenant: 'other-tenant',
        }),
      ),
    ).toEqual(miss('tenant', 'knowledge'));
    expect(
      decideAccess(
        request({
          caller: staff({ actualAdmin: true }),
          action: 'knowledge.read',
          resourceTenant: null,
          knowledgePresent: false,
        }),
      ),
    ).toEqual(miss('tenant', 'knowledge'));
  });

  it('lets an owner or an actual Admin delete, and hides another owner', () => {
    const own = request({
      caller: staff(),
      action: 'knowledge.delete',
      ownerId: STAFF,
      confidentiality: 'external',
    });
    expect(decideAccess(own)).toEqual(ALLOW);
    const admin = request({
      caller: staff({ actualAdmin: true }),
      action: 'knowledge.delete',
      ownerId: OTHER,
      confidentiality: 'internal',
    });
    expect(decideAccess(admin)).toEqual(ALLOW);
    const reader = request({
      caller: staff(),
      action: 'knowledge.read',
      ownerId: OTHER,
      confidentiality: 'external',
    });
    expect(decideAccess(reader)).toEqual(ALLOW);
    const deleter = request({ ...reader, action: 'knowledge.delete' });
    expect(decideAccess(deleter)).toEqual(miss('visibility', 'knowledge'));
    const internal = request({
      caller: staff(),
      action: 'knowledge.read',
      ownerId: OTHER,
      confidentiality: 'internal',
    });
    expect(decideAccess(internal)).toEqual(miss('visibility', 'knowledge'));
  });

  it('returns not_found for a published prefix mismatch and forbidden for an admin-preview mismatch', () => {
    expect(decideAccess(request({ action: 'play.manifest', prefixMatches: false }))).toEqual(
      miss('prefix', 'none'),
    );
    expect(
      decideAccess(
        request({
          caller: staff({ role: 'admin' }),
          action: 'play.segment',
          published: false,
          adminPreview: true,
          prefixMatches: false,
        }),
      ),
    ).toEqual(forbid('prefix', 'grant'));
  });

  it('allows an archived admin preview and forbids a deleted one', () => {
    const preview = request({
      caller: staff({ role: 'admin' }),
      action: 'play.manifest',
      published: false,
      deleted: false,
      adminPreview: true,
    });
    expect(decideAccess(preview)).toEqual(ALLOW);
    expect(
      decideAccess({ ...preview, deleted: true, adminPreview: true, published: false }),
    ).toEqual(GRANT_VIS);
  });

  it('validates a search filter and a segment shape only after allow', () => {
    expect(
      decideAccess(
        request({
          caller: staff({ actualAdmin: true }),
          action: 'knowledge.search',
          inputValid: false,
        }),
      ),
    ).toEqual({ outcome: 'invalid', status: 400, step: 'validate', body: 'none' });
    expect(decideAccess(request({ action: 'play.segment', inputValid: false }))).toEqual({
      outcome: 'invalid',
      status: 400,
      step: 'validate',
      body: 'none',
    });
    expect(
      decideAccess(
        request({
          caller: staff({ actualAdmin: true }),
          action: 'knowledge.list',
          inputValid: false,
        }),
      ),
    ).toEqual(ALLOW);
  });

  it('refuses an absent playback subject', () => {
    expect(decideAccess(request({ caller: { kind: 'absent' }, lifecycle: 'absent' }))).toEqual(
      GRANT,
    );
    expect(deriveLifecycle(facts({ subject: 'absent', viewerPresent: false }))).toBe('absent');
  });
});

describe('subject access transitions', () => {
  const subjects = ['staff', 'viewer'] as const;
  const flags = [false, true];

  function legal(key: string): boolean {
    return (
      key.startsWith('active|disable|staff|false|') ||
      key.startsWith('segment-revoked|disable|staff|false|') ||
      key.startsWith('disabled|enable|staff|') ||
      key.startsWith('active|erase|viewer|') ||
      key.startsWith('segment-revoked|erase|viewer|') ||
      (key.startsWith('active|withdraw|') && key.endsWith('|true')) ||
      (key.startsWith('segment-revoked|restore|') && key.endsWith('|false'))
    );
  }

  it('accepts the legal cross product and rejects every other combination', () => {
    let checked = 0;
    for (const from of SUBJECT_LIFECYCLE_STATES) {
      for (const event of SUBJECT_ACCESS_EVENTS) {
        for (const subject of subjects) {
          for (const lastAdmin of flags) {
            for (const withdrawn of flags) {
              checked += 1;
              const key = `${from}|${event}|${subject}|${lastAdmin}|${withdrawn}`;
              const result = transitionSubjectAccess({
                from,
                event,
                subject,
                lastAdmin,
                withdrawn,
              });
              expect(result.ok, key).toBe(legal(key));
            }
          }
        }
      }
    }
    expect(checked).toBe(4 * 6 * 2 * 2 * 2);
  });

  it('erases an active viewer and a segment-revoked viewer, and refuses a staff erase', () => {
    const live = transitionSubjectAccess({
      from: 'active',
      event: 'erase',
      subject: 'viewer',
      lastAdmin: false,
      withdrawn: false,
    });
    expect(live.ok).toBe(true);
    if (live.ok) expect(live.state).toBe('erased');
    const ended = transitionSubjectAccess({
      from: 'segment-revoked',
      event: 'erase',
      subject: 'viewer',
      lastAdmin: false,
      withdrawn: true,
    });
    expect(ended.ok).toBe(true);
    if (ended.ok) expect(ended.state).toBe('erased');
    expect(
      transitionSubjectAccess({
        from: 'disabled',
        event: 'erase',
        subject: 'staff',
        lastAdmin: false,
        withdrawn: false,
      }).ok,
    ).toBe(false);
  });

  it('clears disabledAt on enable and does not restore shares', () => {
    const enabled = transitionSubjectAccess({
      from: 'disabled',
      event: 'enable',
      subject: 'staff',
      lastAdmin: false,
      withdrawn: true,
    });
    expect(enabled.ok).toBe(true);
    if (enabled.ok) {
      expect(enabled.state).toBe('active');
      expect(enabled.effects).toEqual(['clear-disabled-at']);
    }
  });

  it('rejects signGrant and leaves the previous state in place', () => {
    const active = 'active' as const;
    const result = transitionSubjectAccess({
      from: active,
      event: 'signGrant',
      subject: 'viewer',
      lastAdmin: false,
      withdrawn: false,
    });
    expect(result.ok).toBe(false);
    const log = vi.fn<TransitionLog>();
    const applied = applyTransition(active, result, log);
    expect(applied.state).toBe(active);
    expect(log).toHaveBeenCalledWith(
      'state.illegal',
      expect.objectContaining({ machine: 'subject-access', from: 'active', event: 'signGrant' }),
    );
    const payload = log.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload).not.toHaveProperty('email');
    expect(payload).not.toHaveProperty('grant');
  });

  it('rejects an event the table does not name', () => {
    const from = 'active' as const;
    const result = transitionSubjectAccess({
      from,
      event: 'unerase',
      subject: 'viewer',
      lastAdmin: false,
      withdrawn: false,
    });
    expect(result.ok).toBe(false);
    expect(applyTransition(from, result).state).toBe(from);
  });
});
