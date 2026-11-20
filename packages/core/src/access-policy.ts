import { domainLockAllows } from './rooms.js';
import { shareState } from './shares.js';
import { allowTransition, rejectTransition, type TransitionResult } from './state-machine.js';

/**
 * Pure access decision for playback and knowledge.
 * Check order: authenticate (including disabled and erased), tenant, visibility or role,
 * then a published prefix mismatch, then input validation.
 * Nothing in the Worker calls this module yet.
 */

export const SUBJECT_LIFECYCLE_STATES = [
  'active',
  'disabled',
  'segment-revoked',
  'erased',
] as const;
export type SubjectLifecycle = (typeof SUBJECT_LIFECYCLE_STATES)[number];

export const ACCESS_ACTIONS = [
  'play.manifest',
  'play.segment',
  'play.issue.staff',
  'play.issue.preview',
  'play.issue.viewer',
  'knowledge.read',
  'knowledge.list',
  'knowledge.search',
  'knowledge.create',
  'knowledge.delete',
] as const;
export type AccessAction = (typeof ACCESS_ACTIONS)[number];

export const SUBJECT_ACCESS_EVENTS = [
  'disable',
  'enable',
  'erase',
  'withdraw',
  'restore',
  'signGrant',
] as const;
export type SubjectAccessEventName = (typeof SUBJECT_ACCESS_EVENTS)[number];

export type AccessStep = 'authenticate' | 'tenant' | 'visibility' | 'prefix' | 'validate';
export type AccessBody = 'grant' | 'knowledge' | 'route' | 'none';

export interface AccessDecision {
  outcome: 'allow' | 'not_found' | 'forbidden' | 'invalid' | 'keep';
  status: 400 | 403 | 404 | null;
  step: AccessStep;
  body: AccessBody;
}

export type AccessCaller =
  | { kind: 'absent' }
  | { kind: 'grant'; verified: boolean }
  | {
      kind: 'staff';
      id: string;
      role: 'admin' | 'member';
      actualAdmin: boolean;
    }
  | { kind: 'viewer'; id: string };

export interface AccessRequest {
  caller: AccessCaller;
  action: string;
  lifecycle: string;
  /** Knowledge tenant, or the playback grant's video id. */
  tenantId: string;
  /** Tenant on the loaded row. Null when the loader returned a miss. */
  resourceTenant: string | null;
  /** Playback only: the loader's visibility bit. Knowledge uses owner and confidentiality. */
  visible: boolean;
  prefixMatches: boolean;
  adminPreview: boolean;
  inputValid: boolean;
  published: boolean;
  deleted: boolean;
  hasPrefix: boolean;
  playable: boolean;
  knowledgePresent: boolean;
  ownerId: string | null;
  confidentiality: 'internal' | 'external' | 'named_client' | null;
}

export interface LifecycleFacts {
  subject: 'staff' | 'viewer' | 'absent';
  email: string | null;
  disabledAt: number | null;
  viewerPresent: boolean;
  share: { expiresAt: number | null; revokedAt: number | null } | null;
  now: number;
  domainLock: readonly string[] | null;
  invited: boolean;
  shareListsVideo: boolean;
  videoPublished: boolean;
  adminPreview: boolean;
}

export const SUBJECT_ACCESS_EFFECTS = [
  'set-disabled-at',
  'delete-sessions',
  'revoke-live-shares',
  'clear-disabled-at',
  'mark-erased',
  'delete-viewer-records',
] as const;
export type SubjectAccessEffect = (typeof SUBJECT_ACCESS_EFFECTS)[number];

export interface SubjectAccessTransitionInput {
  from: SubjectLifecycle;
  event: string;
  subject: 'staff' | 'viewer';
  lastAdmin: boolean;
  withdrawn: boolean;
}

const MACHINE = 'subject-access';

const ALLOW: AccessDecision = {
  outcome: 'allow',
  status: null,
  step: 'validate',
  body: 'none',
};

function isAction(value: string): value is AccessAction {
  return (ACCESS_ACTIONS as readonly string[]).includes(value);
}

function decided(
  outcome: AccessDecision['outcome'],
  status: AccessDecision['status'],
  step: AccessStep,
  body: AccessBody,
): AccessDecision {
  return { outcome, status, step, body };
}

function forbidden(step: AccessStep, body: AccessBody): AccessDecision {
  return decided('forbidden', 403, step, body);
}

function notFound(step: AccessStep, body: AccessBody): AccessDecision {
  return decided('not_found', 404, step, body);
}

function keep(): AccessDecision {
  return decided('keep', null, 'visibility', 'route');
}

function byteAction(action: string): boolean {
  return action === 'play.manifest' || action === 'play.segment';
}

function knowledgeAction(action: string): boolean {
  return action.startsWith('knowledge.');
}

function denialBody(action: string): AccessBody {
  return byteAction(action) ? 'grant' : 'route';
}

function credentialOk(caller: AccessCaller): boolean {
  if (caller.kind === 'absent') return false;
  if (caller.kind === 'grant') return caller.verified;
  return true;
}

function erasedEmail(email: string | null): boolean {
  return email === 'erased' || (email !== null && email.startsWith('erased:'));
}

/** Owner, actual Admin, or a non-internal row. Delete is owner or actual Admin only. */
function knowledgeVisible(request: AccessRequest): boolean {
  if (request.caller.kind !== 'staff' || !request.knowledgePresent) return false;
  if (request.caller.actualAdmin || request.ownerId === request.caller.id) return true;
  if (request.action === 'knowledge.delete') return false;
  return request.confidentiality !== null && request.confidentiality !== 'internal';
}

function afterAllow(request: AccessRequest): AccessDecision {
  if (byteAction(request.action)) {
    if (request.adminPreview && !request.prefixMatches) return forbidden('prefix', 'grant');
    if (!request.adminPreview && !request.prefixMatches) return notFound('prefix', 'none');
  }
  const validates =
    byteAction(request.action) ||
    request.action === 'knowledge.search' ||
    request.action === 'knowledge.create';
  if (validates && !request.inputValid) return decided('invalid', 400, 'validate', 'none');
  return ALLOW;
}

function playbackMayPlay(request: AccessRequest): boolean {
  return request.published || (request.adminPreview && !request.deleted);
}

export function decideAccess(request: AccessRequest): AccessDecision {
  if (!credentialOk(request.caller)) return forbidden('authenticate', 'grant');
  if (!isAction(request.action)) return forbidden('authenticate', denialBody(request.action));
  const action = request.action;
  switch (request.lifecycle) {
    case 'disabled':
    case 'erased':
    case 'absent':
      return forbidden('authenticate', denialBody(request.action));
    case 'active':
    case 'segment-revoked':
      break;
    default:
      return forbidden('authenticate', denialBody(request.action));
  }

  if (request.resourceTenant !== request.tenantId) {
    return knowledgeAction(request.action)
      ? notFound('tenant', 'knowledge')
      : forbidden('tenant', 'grant');
  }

  switch (action) {
    case 'play.manifest':
    case 'play.segment':
      if (
        !request.visible ||
        request.lifecycle === 'segment-revoked' ||
        !playbackMayPlay(request)
      ) {
        return forbidden('visibility', 'grant');
      }
      return afterAllow(request);
    case 'play.issue.staff':
      if (request.caller.kind !== 'staff') return forbidden('visibility', 'route');
      if (request.lifecycle === 'segment-revoked' || !request.published || !request.hasPrefix) {
        return notFound('visibility', 'route');
      }
      return afterAllow(request);
    case 'play.issue.preview':
      if (request.caller.kind !== 'staff' || request.caller.role !== 'admin') {
        return forbidden('visibility', 'route');
      }
      if (request.deleted || !request.hasPrefix) return notFound('visibility', 'route');
      return afterAllow(request);
    case 'play.issue.viewer':
      if (
        request.lifecycle === 'segment-revoked' ||
        request.caller.kind !== 'viewer' ||
        !request.playable
      ) {
        return keep();
      }
      return afterAllow(request);
    case 'knowledge.read':
    case 'knowledge.list':
    case 'knowledge.search':
    case 'knowledge.create':
    case 'knowledge.delete':
      if (request.lifecycle === 'segment-revoked') return forbidden('visibility', 'route');
      if (
        (request.action === 'knowledge.read' || request.action === 'knowledge.delete') &&
        !knowledgeVisible(request)
      ) {
        return notFound('visibility', 'knowledge');
      }
      return afterAllow(request);
    default: {
      const unreachable: never = action;
      return forbidden('authenticate', denialBody(unreachable));
    }
  }
}

export function deriveLifecycle(input: LifecycleFacts): SubjectLifecycle | 'absent' {
  if (input.subject === 'absent') return 'absent';
  if (input.subject === 'viewer' && erasedEmail(input.email)) return 'erased';
  if (input.subject === 'staff' && input.disabledAt !== null) return 'disabled';
  if (input.subject === 'viewer') {
    const shareInactive = input.share === null || shareState(input.share, input.now) !== 'active';
    const lockedOut = !domainLockAllows(input.domainLock, input.email ?? '', input.invited);
    if (
      !input.viewerPresent ||
      shareInactive ||
      lockedOut ||
      !input.shareListsVideo ||
      (!input.videoPublished && !input.adminPreview)
    ) {
      return 'segment-revoked';
    }
    return 'active';
  }
  if (!input.videoPublished && !input.adminPreview) return 'segment-revoked';
  return 'active';
}

function reject(from: string, event: string, reason: string) {
  return rejectTransition(MACHINE, from, event, reason);
}

export function transitionSubjectAccess(
  input: SubjectAccessTransitionInput,
): TransitionResult<SubjectLifecycle, SubjectAccessEffect> {
  const { from, event, subject, lastAdmin, withdrawn } = input;
  switch (event) {
    case 'disable':
      if ((from === 'active' || from === 'segment-revoked') && subject === 'staff' && !lastAdmin) {
        return allowTransition('disabled', [
          'set-disabled-at',
          'delete-sessions',
          'revoke-live-shares',
        ]);
      }
      return reject(from, event, 'disable-refused');
    case 'enable':
      if (from === 'disabled' && subject === 'staff') {
        return allowTransition('active', ['clear-disabled-at']);
      }
      return reject(from, event, 'enable-refused');
    case 'erase':
      if ((from === 'active' || from === 'segment-revoked') && subject === 'viewer') {
        return allowTransition('erased', [
          'mark-erased',
          'delete-sessions',
          'delete-viewer-records',
        ]);
      }
      return reject(from, event, 'erase-refused');
    case 'withdraw':
      if (from === 'active' && withdrawn) return allowTransition('segment-revoked');
      return reject(from, event, 'withdraw-refused');
    case 'restore':
      if (from === 'segment-revoked' && !withdrawn) return allowTransition('active');
      return reject(from, event, 'restore-refused');
    case 'signGrant':
      return reject(from, event, 'sign-grant-does-not-change-lifecycle');
    default:
      return reject(from, event, 'unknown-event');
  }
}
