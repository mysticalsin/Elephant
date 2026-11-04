/** Pure aggregation of a screening's view statistics (rows come from the database layer). */

/** Share of the video a viewer got through: furthest position over duration, 0..1. Completed counts as 1. */
export function completionRatio(
  maxPositionMs: number,
  durationMs: number | null,
  completed: boolean,
): number {
  if (completed) return 1;
  if (!durationMs || durationMs <= 0) return 0;
  return Math.min(1, Math.max(0, maxPositionMs / durationMs));
}

export interface ViewerRow {
  id: string;
  email: string;
  origin: 'invited' | 'forward';
  firstVerifiedAt: number;
  lastSeenAt: number;
}

export interface ViewStatRow {
  viewerId: string;
  videoId: string;
  opens: number;
  plays: number;
  watchedMs: number;
  maxPositionMs: number;
  completed: boolean;
}

export interface ViewerSummary {
  email: string;
  origin: 'invited' | 'forward';
  opens: number;
  plays: number;
  watchedMs: number;
  completionByVideo: Record<string, number>;
  firstSeen: number;
  lastSeen: number;
}

/**
 * Per-viewer sums and completion per video. `durations`: video id to duration of its published version.
 * Stats are grouped once by viewer, so the cost is O(viewers + stats).
 */
export function summarizeViewers(
  viewers: readonly ViewerRow[],
  stats: readonly ViewStatRow[],
  durations: ReadonlyMap<string, number | null>,
): ViewerSummary[] {
  const byViewer = new Map<string, ViewStatRow[]>();
  for (const s of stats) {
    const rows = byViewer.get(s.viewerId);
    if (rows) rows.push(s);
    else byViewer.set(s.viewerId, [s]);
  }
  return viewers.map((v): ViewerSummary => {
    const summary: ViewerSummary = {
      email: v.email,
      origin: v.origin,
      opens: 0,
      plays: 0,
      watchedMs: 0,
      completionByVideo: {},
      firstSeen: v.firstVerifiedAt,
      lastSeen: v.lastSeenAt,
    };
    for (const s of byViewer.get(v.id) ?? []) {
      summary.opens += s.opens;
      summary.plays += s.plays;
      summary.watchedMs += s.watchedMs;
      summary.completionByVideo[s.videoId] = completionRatio(
        s.maxPositionMs,
        durations.get(s.videoId) ?? null,
        s.completed,
      );
    }
    return summary;
  });
}
