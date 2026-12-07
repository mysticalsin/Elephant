import { api } from './api';

export interface PlatformTenant {
  id: string;
  slug: string;
  name: string;
  plan: 'free' | 'growth' | 'enterprise';
  status: string;
  primaryDomain: string;
  brandKitJson: Record<string, unknown>;
  pdpRulesJson: Array<{ effect: 'allow' | 'deny'; action: string; resource: string; roles: string[] }>;
  createdAt: number;
}

export interface PlatformTenantDomain {
  id: string;
  tenantId: string;
  hostname: string;
  verificationToken: string;
  dnsStatus: 'pending' | 'verified';
  dkimRecord: string;
  spfRecord: string;
  createdAt: number;
}

export interface PlatformWebhook {
  id: string;
  name: string;
  targetUrl: string;
  secretHex: string;
  eventsJson: string[];
  enabled: boolean;
  createdAt: number;
}

export interface PlatformWebhookDelivery {
  id: string;
  webhookId: string;
  eventType: string;
  signatureHeader: string;
  attemptCount: number;
  status: string;
  responseStatus: number | null;
  createdAt: number;
}

export interface PlatformFileScan {
  id: string;
  documentId: string | null;
  filename: string;
  sha256: string;
  sizeBytes: number;
  verdict: 'clean' | 'suspicious' | 'quarantined';
  yaraMatchesJson: string[];
  codeSignature: string;
  scannerEngine: string;
  scannedAt: number;
}

export interface PlatformTenantPlan {
  id: string;
  tenantId: string;
  tier: 'free' | 'growth' | 'enterprise';
  seatLimit: number;
  storageGbLimit: number;
  roomsLimit: number;
  stripeStatus: string;
  updatedAt: number;
}

export interface PlatformLifecyclePolicy {
  id: string;
  name: string;
  targetKind: 'documents' | 'deal_rooms' | 'videos';
  archiveAfterDays: number;
  deleteAfterDays: number;
  enabled: boolean;
  createdAt: number;
}

export interface PlatformMcpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface StudioTemplateItem {
  id?: string;
  slug: string;
  name: string;
  category: 'enterprise_rfp' | 'saas_trial' | 'executive_qbr' | 'abm_microsite';
  description: string;
  blocks?: ReadonlyArray<Record<string, unknown>>;
  blocksJson?: ReadonlyArray<Record<string, unknown>>;
  installsCount?: number;
}

export interface StudioComment {
  id: string;
  targetKind: string;
  targetId: string;
  blockId: string;
  authorEmail: string;
  body: string;
  resolved: boolean;
  createdAt: number;
}

export interface StudioVersion {
  id: string;
  targetKind: string;
  targetId: string;
  versionNumber: number;
  summary: string;
  createdAt: number;
}

export interface PlatformOverview {
  tenants: PlatformTenant[];
  domains: PlatformTenantDomain[];
  webhooks: PlatformWebhook[];
  deliveries: PlatformWebhookDelivery[];
  scans: PlatformFileScan[];
  plans: PlatformTenantPlan[];
  lifecyclePolicies: PlatformLifecyclePolicy[];
  liveUsage: { seatsUsed: number; storageBytesUsed: number; roomsUsed: number };
  quota: {
    seatsUsedPct: number;
    storageUsedPct: number;
    roomsUsedPct: number;
    overQuota: boolean;
    warnings: string[];
  };
  mcpTools: PlatformMcpTool[];
  builtinTemplates: StudioTemplateItem[];
  customTemplates: StudioTemplateItem[];
  comments: StudioComment[];
  versions: StudioVersion[];
}

export const getPlatformOverview = () => api<PlatformOverview>('/api/admin/platform/overview');

export const createTenant = (body: {
  name: string;
  plan: 'free' | 'growth' | 'enterprise';
  primaryDomain: string;
  accentColor: string;
}) => api<{ tenant: PlatformTenant }>('/api/admin/platform/tenants', { method: 'POST', body });

export const addTenantDomain = (body: { tenantId: string; hostname: string }) =>
  api<{ domain: PlatformTenantDomain; dns: Record<string, unknown> }>('/api/admin/platform/domains', {
    method: 'POST',
    body,
  });

export const verifyTenantDomain = (id: string) =>
  api<{ domain: PlatformTenantDomain }>(`/api/admin/platform/domains/${id}/verify`, { method: 'POST' });

export const createPlatformWebhook = (body: { name: string; targetUrl: string; events: string[] }) =>
  api<{ webhook: PlatformWebhook; signingSecret: string }>('/api/admin/platform/webhooks', {
    method: 'POST',
    body,
  });

export const testPlatformWebhook = (id: string) =>
  api<{ delivery: PlatformWebhookDelivery; signatureHeader: string }>(
    `/api/admin/platform/webhooks/${id}/test`,
    { method: 'POST' },
  );

export const invokeMcpRpc = (body: {
  jsonrpc: '2.0';
  id: number;
  method: string;
  params?: Record<string, unknown>;
}) => api<Record<string, unknown>>('/api/mcp', { method: 'POST', body });

export const runFileScan = (body: { filename: string; sampleContentBase64: string }) =>
  api<{ scan: PlatformFileScan }>('/api/admin/platform/scans', { method: 'POST', body });

export const updateTenantPlan = (body: {
  tenantId: string;
  tier: 'free' | 'growth' | 'enterprise';
  seatLimit: number;
  storageGbLimit: number;
  roomsLimit: number;
}) => api<{ plan: PlatformTenantPlan }>('/api/admin/platform/plans', { method: 'POST', body });

export const createLifecyclePolicy = (body: {
  name: string;
  targetKind: 'documents' | 'deal_rooms' | 'videos';
  archiveAfterDays: number;
  deleteAfterDays: number;
}) => api<{ policy: PlatformLifecyclePolicy }>('/api/admin/platform/lifecycle', { method: 'POST', body });

export const createStudioTemplate = (body: {
  name: string;
  category: 'enterprise_rfp' | 'saas_trial' | 'executive_qbr' | 'abm_microsite';
  description: string;
  blocks: Array<Record<string, unknown>>;
}) => api<{ template: StudioTemplateItem }>('/api/studio/templates', { method: 'POST', body });

export const createStudioComment = (body: {
  targetKind: string;
  targetId: string;
  blockId: string;
  body: string;
}) => api<{ comment: StudioComment }>('/api/studio/comments', { method: 'POST', body });

export const createStudioVersion = (body: {
  targetKind: string;
  targetId: string;
  summary: string;
  snapshot: Record<string, unknown>;
}) => api<{ version: StudioVersion }>('/api/studio/versions', { method: 'POST', body });
