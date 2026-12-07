import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';

export interface DealRoomSummary {
  id: string;
  slug: string;
  title: string;
  accountName: string;
  accountDomain: string;
  welcomeMessage: string;
  accessMode: 'public' | 'email';
  requireNda: boolean;
  ndaVersion: string;
  introVideoKey: string | null;
  introCaption: string;
  roomUrl: string | null;
  milestoneCount: number;
  milestonesDone: number;
  agreementCount: number;
  annotationCount: number;
  roiCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface DealRoomMilestone {
  id: string;
  title: string;
  ownerSide: 'seller' | 'buyer' | 'joint';
  ownerName: string;
  dueDate: string | null;
  status: 'todo' | 'in_progress' | 'blocked' | 'done';
  linkedArtifactUrl: string | null;
  position: number;
}

export interface DealRoomRoiScenario {
  id: string;
  name: string;
  authorEmail: string;
  inputsJson: Record<string, number>;
  outputsJson: {
    annualGrossSavingsUsd: number;
    firstYearNetValueUsd: number;
    threeYearNetValueUsd: number;
    paybackMonths: number;
    threeYearRoiPct: number;
    weeklyHoursReclaimed: number;
  };
}

export interface DealRoomAnnotation {
  id: string;
  targetKind: 'video' | 'document' | 'slide' | 'milestone';
  targetId: string;
  anchorLabel: string;
  authorName: string;
  body: string;
  resolved: boolean;
  createdAt: number;
}

export interface DealRoomSyncState {
  hostEmail: string;
  activeTab: string;
  activeVideoId: string | null;
  videoTimeSec: number;
  videoPlaying: boolean;
  activeDocId: string | null;
  activeDocPage: number;
  updatedAt: number;
}

export function useDealRooms() {
  return useQuery({
    queryKey: ['deal-rooms'],
    queryFn: () => api<{ items: DealRoomSummary[] }>('/api/deal-rooms'),
  });
}

export function useCreateDealRoom() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api<{ room: DealRoomSummary; token: string }>('/api/deal-rooms', { method: 'POST', body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['deal-rooms'] }),
  });
}

export function useDeleteDealRoom() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/api/deal-rooms/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['deal-rooms'] }),
  });
}
