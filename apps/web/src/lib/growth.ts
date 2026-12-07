import { api } from './api';

export interface OutboundSequence {
  id: string;
  name: string;
  triggerSignal: string;
  stepsJson: Array<{ step: number; delayDays: number; subject: string; body: string }>;
  status: string;
}

export interface OutboundEnrollment {
  id: string;
  sequenceId: string;
  prospectEmail: string;
  accountName: string;
  status: string;
}

export interface PartnerPortal {
  id: string;
  slug: string;
  partnerName: string;
  accentColor: string;
  coBrandedHeadline: string;
  welcomeNote: string;
  dealsRegistered: number;
}

export interface CustomerAdvocate {
  id: string;
  name: string;
  email: string;
  company: string;
  industry: string;
  title: string;
  quoteText: string;
  quoteStatus: 'pending' | 'approved' | 'declined';
  maxCallsPerQuarter: number;
  callsCompleted: number;
}

export interface EventBooth {
  id: string;
  slug: string;
  eventName: string;
  boothCode: string;
  headline: string;
  eventUrl: string;
  qrSvg: string;
}

export interface BookingLink {
  id: string;
  slug: string;
  ownerName: string;
  ownerEmail: string;
  provider: 'calcom' | 'calendly' | 'google';
  bookingUrl: string;
  segmentRulesJson: Record<string, string>;
  bookingsCount: number;
}

export interface ExecutiveBrief {
  id: string;
  token: string;
  accountName: string;
  championName: string;
  bossTitle: string;
  headline: string;
  roiSummary: string;
  securitySummary: string;
  timelineSummary: string;
  viewsCount: number;
}

export interface SandboxPreview {
  id: string;
  slug: string;
  companyName: string;
  sourceUrl: string;
  viewsCount: number;
  generatedSpecJson: {
    headline?: string;
    subheadline?: string;
    poweredByBadge?: string;
    suggestedMilestones?: string[];
    estimatedPaybackMonths?: number;
  };
}

export interface GrowthOverview {
  sequences: OutboundSequence[];
  enrollments: OutboundEnrollment[];
  sandboxes: SandboxPreview[];
  partnerPortals: PartnerPortal[];
  advocates: CustomerAdvocate[];
  eventBooths: EventBooth[];
  eventCheckins: Array<{ id: string; boothId: string; email: string; name: string; company: string }>;
  bookingLinks: BookingLink[];
  executiveBriefs: ExecutiveBrief[];
}

export const getGrowthOverview = () => api<GrowthOverview>('/api/growth/overview');

export const createSequence = (body: {
  name: string;
  triggerSignal: string;
  accountName: string;
  proofHeadline: string;
  proofUrl: string;
}) => api<{ sequence: OutboundSequence }>('/api/growth/sequences', { method: 'POST', body });

export const createPartnerPortal = (body: {
  partnerName: string;
  coBrandedHeadline: string;
  welcomeNote?: string;
}) => api<{ portal: PartnerPortal; publicUrl: string }>('/api/growth/partners', { method: 'POST', body });

export const createAdvocate = (body: {
  name: string;
  email: string;
  company: string;
  industry: string;
  quoteText: string;
}) => api<{ advocate: CustomerAdvocate }>('/api/growth/advocates', { method: 'POST', body });

export const createEventBooth = (body: { eventName: string; boothCode: string; headline: string }) =>
  api<{ booth: EventBooth; eventUrl: string; qrSvg: string }>('/api/growth/events', { method: 'POST', body });

export const createBookingLink = (body: {
  ownerName: string;
  ownerEmail: string;
  provider: 'calcom' | 'calendly' | 'google';
  bookingUrl: string;
  industry?: string;
  region?: string;
}) => api<{ link: BookingLink }>('/api/growth/bookings', { method: 'POST', body });

export const createExecutiveBrief = (body: {
  accountName: string;
  championName: string;
  bossTitle: string;
  roiAnnualSavingsUsd?: number;
  paybackMonths?: number;
}) => api<{ brief: ExecutiveBrief; briefUrl: string }>('/api/growth/briefs', { method: 'POST', body });
