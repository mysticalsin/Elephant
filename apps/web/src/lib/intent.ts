import { api } from './api';

export interface CommitteeMember {
  email: string;
  persona: string;
  forwarded: boolean;
  sources: string[];
  interactions: number;
  firstSeenAt: number;
  lastSeenAt: number;
  status: 'active' | 'cooling' | 'dark';
}

export interface AccountCommitteeGraph {
  domain: string;
  accountName: string;
  members: CommitteeMember[];
  personasCovered: string[];
  championEmail: string | null;
  forwardedCount: number;
  heat: {
    score: number;
    tier: 'cold' | 'warming' | 'hot' | 'closing';
    drivers: string[];
    recommendedNextAction: string;
  };
}

export interface CrmConnection {
  id: string;
  provider: 'salesforce' | 'hubspot' | 'attio' | 'pipedrive' | 'twenty';
  name: string;
  instanceUrl: string;
  status: string;
  autoCreateRoomStagesJson: string[];
  lastSyncedAt: number | null;
}

export interface CrmSyncRecord {
  id: string;
  connectionId: string;
  externalDealId: string;
  accountName: string;
  accountDomain: string;
  stage: string;
  amountUsd: number;
  dealRoomId: string | null;
  heatScore: number;
  lastPushedAt: number;
}

export interface GtmAlertRule {
  id: string;
  name: string;
  channel: 'slack' | 'teams' | 'email' | 'webhook';
  destination: string;
  triggerKind: string;
  minHeatScore: number;
  enabled: boolean;
  createdAt: number;
}

export interface GtmSignalEvent {
  id: string;
  accountDomain: string;
  signalKind: string;
  summary: string;
  heatScore: number;
  dispatchedAt: number;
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

export interface AccessRenewal {
  id: string;
  targetKind: 'screening' | 'document' | 'deal_room';
  targetId: string;
  requesterEmail: string;
  requesterName: string;
  note: string;
  status: 'pending' | 'approved' | 'denied';
  extendedDays: number | null;
  createdAt: number;
}

export interface IntentOverview {
  committees: AccountCommitteeGraph[];
  connections: CrmConnection[];
  syncRecords: CrmSyncRecord[];
  alertRules: GtmAlertRule[];
  signalEvents: GtmSignalEvent[];
  attribution: ContentAttributionRow[];
  heatmap: HeatmapBucket[];
  renewals: AccessRenewal[];
}

export const getIntentOverview = () => api<IntentOverview>('/api/intent/overview');

export const createCrmConnection = (body: {
  provider: CrmConnection['provider'];
  name: string;
  instanceUrl?: string;
  autoCreateRoomStages?: string[];
}) => api<{ connection: CrmConnection }>('/api/intent/crm/connections', { method: 'POST', body });

export const deleteCrmConnection = (id: string) =>
  api<{ ok: boolean }>(`/api/intent/crm/connections/${id}`, { method: 'DELETE' });

export const syncCrmDeal = (body: {
  connectionId: string;
  externalDealId: string;
  accountName: string;
  accountDomain?: string;
  stage: string;
  amountUsd?: number;
}) =>
  api<{ record: CrmSyncRecord; dealRoomUrl: string | null; outboundPatch: Record<string, unknown> }>(
    '/api/intent/crm/sync',
    { method: 'POST', body },
  );

export const createAlertRule = (body: {
  name: string;
  channel: GtmAlertRule['channel'];
  destination: string;
  triggerKind: string;
  minHeatScore?: number;
}) => api<{ rule: GtmAlertRule }>('/api/intent/alerts/rules', { method: 'POST', body });

export const deleteAlertRule = (id: string) =>
  api<{ ok: boolean }>(`/api/intent/alerts/rules/${id}`, { method: 'DELETE' });

export const testAlertRule = (id: string) =>
  api<{ event: GtmSignalEvent; payload: Record<string, unknown> }>(
    `/api/intent/alerts/rules/${id}/test`,
    { method: 'POST' },
  );

export const createDealOutcome = (body: {
  accountName: string;
  accountDomain?: string;
  status: 'open' | 'won' | 'lost';
  amountUsd: number;
  cycleDays?: number;
  dealRoomId?: string;
}) => api<{ outcome: unknown }>('/api/intent/outcomes', { method: 'POST', body });

export const reviewAccessRenewal = (
  id: string,
  body: { decision: 'approved' | 'denied'; extendDays?: number },
) => api<{ renewal: AccessRenewal }>(`/api/intent/renewals/${id}/review`, { method: 'POST', body });
