import { allowTransition, type TransitionResult } from './state-machine.js';

/**
 * Pure access decision for playback and knowledge. Slice 1 stub: every call allows.
 * The table test is red until the real switches replace these three functions.
 * Nothing in the Worker calls this module.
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

const ALLOW: AccessDecision = {
  outcome: 'allow',
  status: null,
  step: 'validate',
  body: 'none',
};

/** Always allow. The decision table fails against this on purpose. */
export function decideAccess(_request: AccessRequest): AccessDecision {
  return ALLOW;
}

/** Always active. Boundary rows fail against this on purpose. */
export function deriveLifecycle(_facts: LifecycleFacts): SubjectLifecycle | 'absent' {
  return 'active';
}

/** Always moves to active. Illegal events fail against this on purpose. */
export function transitionSubjectAccess(
  _input: SubjectAccessTransitionInput,
): TransitionResult<SubjectLifecycle, SubjectAccessEffect> {
  return allowTransition('active');
}
