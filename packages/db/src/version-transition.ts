import {
  applyTransition,
  loadVersionProcessing,
  transitionVersionProcessing,
  type TransitionLog,
  type VersionProcessingEvent,
  type VersionProcessingStatus,
} from '@vision/core';

const versionLog: TransitionLog = (event, data) => {
  console.warn(event, data);
};

export type VersionDecision = { ok: true; status: VersionProcessingStatus } | { ok: false };

/** The processing table's answer for a stored status. Rejections are logged and not written. */
export function decideVersion(
  status: string,
  type: VersionProcessingEvent['type'],
  versionId?: string,
): VersionDecision {
  const current = loadVersionProcessing(status);
  const decision = transitionVersionProcessing(current, { type });
  if (!decision.ok || decision.state.status === 'unrecognized') {
    if (!decision.ok) {
      const log: TransitionLog = (event, data) =>
        versionLog(event, versionId === undefined ? data : { ...data, versionId });
      applyTransition(current, decision, log);
    }
    return { ok: false };
  }
  return { ok: true, status: decision.state.status };
}
