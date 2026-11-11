/**
 * Shared result of a pure transition. Not a framework: each machine has its own state, events and
 * table. The function returns a rejection; it does not throw and it does not log. The caller logs.
 */

export interface IllegalTransition {
  ok: false;
  machine: string;
  from: string;
  event: string;
  reason: string;
}

export interface AcceptedTransition<S, Effect extends string = never> {
  ok: true;
  state: S;
  effects: readonly Effect[];
}

export type TransitionResult<S, Effect extends string = never> =
  AcceptedTransition<S, Effect> | IllegalTransition;

export type TransitionLog = (event: string, data: Record<string, unknown>) => void;

export function rejectTransition(
  machine: string,
  from: string,
  event: string,
  reason: string,
): IllegalTransition {
  return { ok: false, machine, from, event, reason };
}

export function allowTransition<S, Effect extends string = never>(
  state: S,
  effects: readonly Effect[] = [],
): AcceptedTransition<S, Effect> {
  return { ok: true, state, effects };
}

/** Logs a rejected move. Call this at the boundary, not inside the reducer. */
export function logIllegal(log: TransitionLog | undefined, rejected: IllegalTransition): void {
  log?.('state.illegal', {
    machine: rejected.machine,
    from: rejected.from,
    event: rejected.event,
    reason: rejected.reason,
  });
}

/**
 * Applies `result`. Rejections are logged and the previous state is kept, so an illegal move is
 * not silent and does not change status.
 */
export function applyTransition<S, Effect extends string = never>(
  previous: S,
  result: TransitionResult<S, Effect>,
  log?: TransitionLog,
): { state: S; effects: readonly Effect[] } {
  if (!result.ok) {
    logIllegal(log, result);
    return { state: previous, effects: [] };
  }
  return { state: result.state, effects: result.effects };
}
