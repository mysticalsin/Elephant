import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';

export interface CampaignFunnelCounts {
  click: number;
  impression: number;
  otp_verified: number;
  watched_50: number;
  download: number;
  conversion: number;
}

export interface GtmCampaignItem {
  id: string;
  name: string;
  slug: string;
  description: string;
  channel: 'abm' | 'outbound' | 'inbound' | 'events' | 'partner' | 'social' | 'paid';
  status: 'draft' | 'active' | 'paused' | 'archived';
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  shortCode: string;
  shortUrl: string;
  targetUrl: string;
  goalConversions: number;
  funnel: CampaignFunnelCounts;
  createdAt: number;
  updatedAt: number;
}

export interface GtmAbmBatchItem {
  id: string;
  name: string;
  customer: 'amaris' | 'mantu';
  archetype: string;
  anonymized: boolean;
  totalAccounts: number;
  createdAt: number;
  accounts: Array<{
    id: string;
    companyName: string;
    domain: string;
    industry: string;
    persona: string;
    painPoint: string;
    landingId: string;
    landingSlug: string;
    matchedVideoIdsJson: string[];
  }>;
}

export interface GtmExperimentItem {
  id: string;
  name: string;
  slug: string;
  surface: 'landing' | 'lead_magnet' | 'battlecard' | 'cta';
  allocationMode: 'ab_even' | 'bandit_ucb1';
  status: 'draft' | 'running' | 'completed';
  winnerVariantId: string | null;
  variants: Array<{
    id: string;
    variantKey: string;
    label: string;
    weight: number;
    impressions: number;
    conversions: number;
    configJson: Record<string, unknown>;
  }>;
  report: Array<{
    id: string;
    variantKey: string;
    label: string;
    impressions: number;
    conversions: number;
    conversionRate: number;
    liftVsControlPct: number | null;
    confidencePct: number | null;
    ucb1Score: number;
  }>;
}

export interface GtmLeadMagnetItem {
  id: string;
  slug: string;
  title: string;
  headline: string;
  description: string;
  requireCorporateEmail: boolean;
  status: 'draft' | 'published' | 'archived';
  totalLeads: number;
  verifiedLeads: number;
  publicUrl: string;
  croAudit: {
    score: number;
    grade: 'A' | 'B' | 'C' | 'D';
    strengths: string[];
    recommendations: string[];
  };
}

export interface GtmWidgetItem {
  id: string;
  name: string;
  kind: 'proof_carousel' | 'chapter_spotlight' | 'roi_calculator' | 'case_study_badge';
  theme: 'light' | 'dark' | 'auto';
  accentColor: string;
  impressions: number;
  clicks: number;
  embedUrl: string;
  embedSnippet: string;
}

export interface GtmBattlecardItem {
  id: string;
  slug: string;
  competitorName: string;
  title: string;
  summary: string;
  visibility: 'internal' | 'public';
  differentiatorsJson: Array<{
    dimension: string;
    ours: string;
    theirs: string;
    proofQuote?: string;
  }>;
  objectionsJson: Array<{
    objection: string;
    response: string;
  }>;
  views: number;
  publicUrl: string | null;
}

export interface GtmPlaybooksPayload {
  objections: Array<{
    category: string;
    label: string;
    triggerExamples: string[];
    strategy: string;
    laarcSteps: {
      listen: string;
      acknowledge: string;
      assess: string;
      respond: string;
      confirm: string;
    };
  }>;
  signals: Array<{
    kind: string;
    title: string;
    replyLiftBenchmark: string;
    openingRule: string;
    recommendedAsset: string;
  }>;
}

export function useGtmCampaigns() {
  return useQuery({
    queryKey: ['gtm', 'campaigns'],
    queryFn: () => api<{ items: GtmCampaignItem[] }>('/api/gtm/campaigns'),
  });
}

export function useCreateGtmCampaign() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api('/api/gtm/campaigns', { method: 'POST', body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['gtm', 'campaigns'] }),
  });
}

export function useDeleteGtmCampaign() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/api/gtm/campaigns/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['gtm', 'campaigns'] }),
  });
}

export function useAbmBatches() {
  return useQuery({
    queryKey: ['gtm', 'abm'],
    queryFn: () => api<{ items: GtmAbmBatchItem[] }>('/api/gtm/abm/batches'),
  });
}

export function useCreateAbmBatch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api('/api/gtm/abm/batches', { method: 'POST', body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['gtm', 'abm'] }),
  });
}

export function useGtmExperiments() {
  return useQuery({
    queryKey: ['gtm', 'experiments'],
    queryFn: () => api<{ items: GtmExperimentItem[] }>('/api/gtm/experiments'),
  });
}

export function useCreateGtmExperiment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api('/api/gtm/experiments', { method: 'POST', body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['gtm', 'experiments'] }),
  });
}

export function useUpdateGtmExperiment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string } & Record<string, unknown>) =>
      api(`/api/gtm/experiments/${id}`, { method: 'PATCH', body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['gtm', 'experiments'] }),
  });
}

export function useGtmLeadMagnets() {
  return useQuery({
    queryKey: ['gtm', 'lead-magnets'],
    queryFn: () => api<{ items: GtmLeadMagnetItem[] }>('/api/gtm/lead-magnets'),
  });
}

export function useCreateLeadMagnet() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api('/api/gtm/lead-magnets', { method: 'POST', body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['gtm', 'lead-magnets'] }),
  });
}

export function useGtmWidgets() {
  return useQuery({
    queryKey: ['gtm', 'widgets'],
    queryFn: () => api<{ items: GtmWidgetItem[] }>('/api/gtm/widgets'),
  });
}

export function useCreateGtmWidget() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api('/api/gtm/widgets', { method: 'POST', body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['gtm', 'widgets'] }),
  });
}

export function useDeleteGtmWidget() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/api/gtm/widgets/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['gtm', 'widgets'] }),
  });
}

export function useGtmBattlecards() {
  return useQuery({
    queryKey: ['gtm', 'battlecards'],
    queryFn: () => api<{ items: GtmBattlecardItem[] }>('/api/gtm/battlecards'),
  });
}

export function useCreateGtmBattlecard() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api('/api/gtm/battlecards', { method: 'POST', body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['gtm', 'battlecards'] }),
  });
}

export function useDeleteGtmBattlecard() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/api/gtm/battlecards/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['gtm', 'battlecards'] }),
  });
}

export function useGtmPlaybooks() {
  return useQuery({
    queryKey: ['gtm', 'playbooks'],
    queryFn: () => api<GtmPlaybooksPayload>('/api/gtm/playbooks'),
  });
}
