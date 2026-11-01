import { AppError } from './errors.js';

export type Role = 'admin' | 'member';

export const ACTIONS = [
  'video.read_published',
  'video.read_unpublished',
  'video.write',
  'source.read',
  'source.write',
  'taxonomy.write',
  'user.manage',
  'share.create',
  'share.read_own',
  'share.read_all',
  'share.revoke_own',
  'share.revoke_any',
  'audit.read',
  'privacy.manage',
  'settings.write',
] as const;

export type Action = (typeof ACTIONS)[number];

const MEMBER_ACTIONS: ReadonlySet<Action> = new Set<Action>([
  'video.read_published',
  'share.create',
  'share.read_own',
  'share.revoke_own',
]);

const ACTION_SET: ReadonlySet<string> = new Set(ACTIONS);

/**
 * Admin may do every known action; member only the explicit allow-list.
 * Fails closed: unknown actions and unknown roles are denied.
 */
export function can(role: Role, action: Action): boolean {
  if (!ACTION_SET.has(action)) return false;
  switch (role) {
    case 'admin':
      return true;
    case 'member':
      return MEMBER_ACTIONS.has(action);
    default:
      return false;
  }
}

export function assertCan(role: Role, action: Action): void {
  if (!can(role, action)) {
    throw new AppError('forbidden', `Role '${role}' may not perform '${action}'`);
  }
}
