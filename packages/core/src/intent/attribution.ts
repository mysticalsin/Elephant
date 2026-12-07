/**
 * Buying Signal Alert Payload Builders (Slack Block Kit, Microsoft Teams Adaptive Card, Webhook) (#21)
 * + Content-to-Revenue Attribution (#23) + Video/Deck Drop-Off & Objection Heatmaps (#24).
 */

export interface BuyingSignalAlertInput {
  accountName: string;
  accountDomain: string;
  signalKind: string;
  summary: string;
  heatScore: number;
  recommendedAction: string;
  roomUrl?: string | null | undefined;
}

export function buildSlackAlertPayload(input: BuyingSignalAlertInput): Record<string, unknown> {
  return {
    text: `🐘 Elephant Buying Signal (${input.heatScore}/100): ${input.accountName} — ${input.summary}`,
    blocks: [
      {
        type: 'header',
        text: {
          type: 'plain_text',
          text: `🐘 ${input.accountName} · Deal Heat ${input.heatScore}/100`,
        },
      },
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `*Signal:* \`${input.signalKind}\`\n*Summary:* ${input.summary}\n*Next Action:* ${input.recommendedAction}`,
        },
      },
      ...(input.roomUrl
        ? [
            {
              type: 'actions',
              elements: [
                {
                  type: 'button',
                  text: { type: 'plain_text', text: 'Open Deal Room' },
                  url: input.roomUrl,
                },
              ],
            },
          ]
        : []),
    ],
  };
}

export function buildTeamsAlertPayload(input: BuyingSignalAlertInput): Record<string, unknown> {
  return {
    type: 'message',
    attachments: [
      {
        contentType: 'application/vnd.microsoft.card.adaptive',
        content: {
          type: 'AdaptiveCard',
          version: '1.4',
          body: [
            {
              type: 'TextBlock',
              size: 'Medium',
              weight: 'Bolder',
              text: `Elephant Signal: ${input.accountName} (Heat ${input.heatScore}/100)`,
            },
            { type: 'TextBlock', text: input.summary, wrap: true },
            { type: 'TextBlock', text: `Recommended: ${input.recommendedAction}`, isSubtle: true, wrap: true },
          ],
        },
      },
    ],
  };
}

export interface DealOutcomeInput {
  id: string;
  status: 'open' | 'won' | 'lost';
  amountUsd: number;
  cycleDays: number;
  assetIds: readonly string[];
}

export interface ContentAttributionRow {
  assetId: string;
  dealsTouched: number;
  wonDeals: number;
  lostDeals: number;
  openDeals: number;
  pipelineInfluencedUsd: number;
  wonRevenueUsd: number;
  winRatePct: number;
  winRateLiftPct: number;
  avgCycleDays: number;
}

/**
 * Ranks every video, document, or room by pipeline influenced, won revenue, win-rate lift
 * vs baseline, and average sales cycle length (#23).
 */
export function computeContentAttribution(
  outcomes: readonly DealOutcomeInput[],
): ContentAttributionRow[] {
  const closed = outcomes.filter((o) => o.status === 'won' || o.status === 'lost');
  const baselineWinRate =
    closed.length > 0 ? closed.filter((o) => o.status === 'won').length / closed.length : 0;

  const byAsset = new Map<
    string,
    {
      deals: number;
      won: number;
      lost: number;
      open: number;
      pipelineUsd: number;
      wonUsd: number;
      cycleSum: number;
    }
  >();

  for (const deal of outcomes) {
    const uniqueAssets = [...new Set(deal.assetIds)];
    for (const assetId of uniqueAssets) {
      const cur = byAsset.get(assetId) ?? {
        deals: 0,
        won: 0,
        lost: 0,
        open: 0,
        pipelineUsd: 0,
        wonUsd: 0,
        cycleSum: 0,
      };
      cur.deals += 1;
      cur.pipelineUsd += deal.amountUsd;
      cur.cycleSum += deal.cycleDays;
      if (deal.status === 'won') {
        cur.won += 1;
        cur.wonUsd += deal.amountUsd;
      } else if (deal.status === 'lost') {
        cur.lost += 1;
      } else {
        cur.open += 1;
      }
      byAsset.set(assetId, cur);
    }
  }

  return [...byAsset.entries()]
    .map(([assetId, stats]) => {
      const closedCount = stats.won + stats.lost;
      const winRate = closedCount > 0 ? stats.won / closedCount : 0;
      const lift = closedCount > 0 ? (winRate - baselineWinRate) * 100 : 0;
      return {
        assetId,
        dealsTouched: stats.deals,
        wonDeals: stats.won,
        lostDeals: stats.lost,
        openDeals: stats.open,
        pipelineInfluencedUsd: stats.pipelineUsd,
        wonRevenueUsd: stats.wonUsd,
        winRatePct: Math.round(winRate * 1000) / 10,
        winRateLiftPct: Math.round(lift * 10) / 10,
        avgCycleDays: Math.round((stats.cycleSum / Math.max(1, stats.deals)) * 10) / 10,
      };
    })
    .sort((a, b) => b.wonRevenueUsd - a.wonRevenueUsd || b.pipelineInfluencedUsd - a.pipelineInfluencedUsd);
}

export interface HeatmapBucket {
  bucketIndex: number;
  label: string;
  views: number;
  retentionPct: number;
  replays: number;
  questionsAsked: number;
  avgDwellMs: number;
  isHotspot: boolean;
}

/** Builds chapter/page retention curves, replay hotspots, and objection-question overlays (#24). */
export function buildDropOffHeatmap(
  points: ReadonlyArray<{
    bucketIndex: number;
    label: string;
    views: number;
    replays: number;
    questionsAsked: number;
    avgDwellMs: number;
  }>,
): HeatmapBucket[] {
  const peakViews = points.reduce((max, p) => Math.max(max, p.views), 1);
  return points
    .slice()
    .sort((a, b) => a.bucketIndex - b.bucketIndex)
    .map((p) => {
      const retentionPct = Math.round((p.views / peakViews) * 1000) / 10;
      const isHotspot = p.replays >= 2 || p.questionsAsked >= 1 || p.avgDwellMs >= 20_000;
      return {
        ...p,
        retentionPct,
        isHotspot,
      };
    });
}
