import { api } from './api';

export interface PricingQuote {
  id: string;
  slug: string;
  accountName: string;
  currency: string;
  lineItemsJson: Array<{ sku: string; name: string; qty: number; unitPriceUsd: number }>;
  discountPct: number;
  subtotalUsd: number;
  totalUsd: number;
  marginPct: number;
  approvalStatus: 'draft' | 'pending_approval' | 'approved' | 'rejected' | 'accepted';
  requiresApproval: boolean;
  acceptedByEmail: string | null;
}

export interface ReleaseChannel {
  id: string;
  slug: string;
  productName: string;
  description: string;
}

export interface ReleaseVersion {
  id: string;
  channelId: string;
  version: string;
  osTarget: string;
  filename: string;
  sha256: string;
  signatureStatus: 'verified' | 'unsigned';
  sizeBytes: number;
  changelogMd: string;
  downloadsCount: number;
}

export interface TrustArtifact {
  id: string;
  category: string;
  title: string;
  summary: string;
  status: string;
  ndaRequired: boolean;
}

export interface TrustSubprocessor {
  id: string;
  name: string;
  purpose: string;
  region: string;
  complianceUrl: string;
}

export interface VelocityOverview {
  quotes: PricingQuote[];
  channels: ReleaseChannel[];
  versions: ReleaseVersion[];
  artifacts: TrustArtifact[];
  subprocessors: TrustSubprocessor[];
  pushSubscriptions: Array<{ id: string; endpoint: string }>;
}

export const getVelocityOverview = () => api<VelocityOverview>('/api/velocity/overview');

export const createQuote = (body: {
  accountName: string;
  discountPct: number;
  lineItems: Array<{ sku: string; name: string; qty: number; unitPriceUsd: number; unitCostUsd: number }>;
}) => api<{ quote: PricingQuote; quoteUrl: string }>('/api/velocity/quotes', { method: 'POST', body });

export const approveQuote = (id: string, decision: 'approved' | 'rejected') =>
  api<{ quote: PricingQuote }>(`/api/velocity/quotes/${id}/approve`, { method: 'POST', body: { decision } });

export const createReleaseChannel = (body: { productName: string; description: string }) =>
  api<{ channel: ReleaseChannel; releaseUrl: string }>('/api/velocity/releases/channels', { method: 'POST', body });

export const publishReleaseVersion = (body: {
  channelId: string;
  version: string;
  osTarget: string;
  filename: string;
  sha256: string;
  changelogMd: string;
}) => api<{ version: ReleaseVersion }>('/api/velocity/releases/versions', { method: 'POST', body });

export const createTrustArtifact = (body: {
  category: string;
  title: string;
  summary: string;
  ndaRequired: boolean;
}) => api<{ artifact: TrustArtifact }>('/api/velocity/trust/artifacts', { method: 'POST', body });

export const createSubprocessor = (body: { name: string; purpose: string; region: string }) =>
  api<{ subprocessor: TrustSubprocessor }>('/api/velocity/trust/subprocessors', { method: 'POST', body });

export const subscribePush = (body: { endpoint: string }) =>
  api('/api/velocity/push/subscribe', { method: 'POST', body });
