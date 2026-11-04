import type { AuditAction } from '@vision/core';
import type { AuditEntry } from '@vision/db';
import type { Context } from 'hono';
import type { AppDeps } from './deps.js';
import type { AppEnv } from './types.js';
import { currentUser } from './middleware/auth.js';

/** Builds the audit entry for an admin action: actor, client prefix and time are filled in. */
export function auditFor(
  deps: AppDeps,
  c: Context<AppEnv>,
  entry: {
    action: AuditAction;
    targetType: string;
    targetId: string;
    metadata?: Record<string, unknown>;
    at?: number;
  },
): AuditEntry {
  return {
    actorType: 'user',
    actorId: currentUser(c).id,
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId,
    metadata: entry.metadata ?? null,
    ipPrefix: c.var.ipPrefix,
    at: entry.at ?? deps.clock.now(),
  };
}
