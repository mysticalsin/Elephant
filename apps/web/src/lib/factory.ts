import { api } from './api';

export interface VideoClip {
  id: string;
  title: string;
  aspectRatio: '9:16' | '1:1' | '16:9';
  startMs: number;
  endMs: number;
  captionsVtt: string;
  hookFormula: string;
  linkedinPost: string;
  adCopy: string;
  ffmpegCrop: string;
  createdAt: number;
}

export interface PressKit {
  id: string;
  title: string;
  customerName: string;
  industry: string;
  briefMarkdown: string;
  carouselSlidesJson: Array<{ slide: number; headline: string; body: string }>;
  coldEmailsJson: Array<{ step: number; subject: string; body: string }>;
  battlecardMarkdown: string;
}

export interface ProofClaim {
  id: string;
  claimText: string;
  metricKey: string;
  metricValue: string;
  metricUnit: string;
  sourceKind: string;
  status: 'current' | 'stale' | 'superseded';
}

export interface ProofLink {
  id: string;
  claimId: string;
  targetKind: string;
  targetId: string;
  needsRefresh: boolean;
}

export interface Contradiction {
  id: string;
  metricKey: string;
  claimAId: string;
  claimBId: string;
  summary: string;
  severity: 'high' | 'medium' | 'low';
  status: 'open' | 'resolved' | 'dismissed';
}

export interface LocalizedAsset {
  id: string;
  sourceKind: string;
  sourceId: string;
  locale: 'en' | 'fr' | 'de' | 'es' | 'ja';
  translatedTitle: string;
  translatedSummary: string;
  captionsVtt: string;
}

export interface RedactionTrack {
  id: string;
  title: string;
  status: string;
  ffmpegFilterGraph: string;
  blurBoxesJson: unknown[];
  audioBleepsJson: unknown[];
}

export interface RfpQuestionnaire {
  id: string;
  title: string;
  accountName: string;
  framework: string;
  totalRows: number;
  answeredRows: number;
}

export interface CallIngest {
  id: string;
  provider: string;
  title: string;
  accountName: string;
  quotesJson: Array<{ speaker: string; quote: string }>;
  objectionsJson: Array<{ category: string; text: string }>;
  competitorsJson: string[];
  painPointsJson: string[];
}

export interface StoryReel {
  id: string;
  slug: string;
  title: string;
  persona: string;
  totalDurationMs: number;
  segmentsJson: Array<{ videoTitle: string; chapterTitle: string; durationMs: number }>;
}

export interface RedTeamReport {
  overallReadiness: number;
  dealKillers: string[];
  critiques: Array<{
    persona: string;
    score: number;
    verdict: 'pass' | 'revise' | 'block';
    findings: string[];
    requiredFix: string;
  }>;
}

export interface FactoryOverview {
  clips: VideoClip[];
  pressKits: PressKit[];
  proofClaims: ProofClaim[];
  proofLinks: ProofLink[];
  localizedAssets: LocalizedAsset[];
  redactionTracks: RedactionTrack[];
  rfpQuestionnaires: RfpQuestionnaire[];
  callIngests: CallIngest[];
  contradictions: Contradiction[];
  storyReels: StoryReel[];
}

export const getFactoryOverview = () => api<FactoryOverview>('/api/factory/overview');

export const createClip = (body: {
  title: string;
  aspectRatio: '9:16' | '1:1' | '16:9';
  startMs: number;
  endMs: number;
  customerName?: string;
  transcriptText?: string;
}) => api<{ clip: VideoClip }>('/api/factory/clips', { method: 'POST', body });

export const createPressKit = (body: {
  title: string;
  customerName: string;
  industry: string;
  challenge: string;
  solution: string;
  metrics: string[];
  quote: string;
}) => api<{ pressKit: PressKit }>('/api/factory/press-kits', { method: 'POST', body });

export const createProofClaim = (body: {
  claimText: string;
  metricKey: string;
  metricValue: string;
  metricUnit?: string;
}) => api<{ claim: ProofClaim; newContradictions: Contradiction[] }>('/api/factory/proof-claims', { method: 'POST', body });

export const resolveContradiction = (id: string, body: { decision: 'resolved' | 'dismissed'; winningClaimId?: string }) =>
  api<{ contradiction: Contradiction }>(`/api/factory/contradictions/${id}/resolve`, { method: 'POST', body });

export const localizeAsset = (body: {
  sourceKind: 'video' | 'deal_room' | 'press_kit';
  sourceId: string;
  locale: 'en' | 'fr' | 'de' | 'es' | 'ja';
  title: string;
  summary: string;
}) => api<{ asset: LocalizedAsset }>('/api/factory/localize', { method: 'POST', body });

export const createRedactionTrack = (body: {
  title: string;
  detections: Array<{ text: string; source: 'speech' | 'screen'; startMs: number; endMs: number }>;
}) => api<{ track: RedactionTrack }>('/api/factory/redactions', { method: 'POST', body });

export const solveRfp = (body: {
  title: string;
  accountName: string;
  framework: 'bant' | 'meddic' | 'security' | 'rfp';
  csvText: string;
}) => api<{ questionnaire: RfpQuestionnaire; redTeam: RedTeamReport }>('/api/factory/rfp/solve', { method: 'POST', body });

export const runRedTeam = (body: { accountName: string; proposalText: string }) =>
  api<{ report: RedTeamReport }>('/api/factory/red-team', { method: 'POST', body });

export const ingestCall = (body: {
  provider: 'gong' | 'zoom' | 'teams' | 'meet' | 'manual';
  title: string;
  accountName: string;
  transcriptText: string;
}) => api<{ job: CallIngest }>('/api/factory/calls/ingest', { method: 'POST', body });

export const createStoryReel = (body: {
  title: string;
  persona: string;
  segments: Array<{ videoId: string; videoTitle: string; chapterTitle: string; startMs: number; endMs: number }>;
}) => api<{ reel: StoryReel; cueSheetVtt: string }>('/api/factory/story-reels', { method: 'POST', body });
