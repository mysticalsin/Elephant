import type { SessionStore } from '@vision/core';
import type { Db } from './client.js';
import * as sessions from './repos/sessions.js';

/** Adapts the sessions repository to core's SessionStore port. */
export function createSessionStore(db: Db): SessionStore {
  return {
    create: (record) => sessions.create(db, record),
    async findWithUser(idHash) {
      const found = await sessions.findWithUser(db, idHash);
      return found ? { session: found.session, user: found.user } : null;
    },
    touch: (idHash, at) => sessions.touch(db, idHash, at),
    delete: (idHash) => sessions.deleteByIdHash(db, idHash),
  };
}
