import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { FactCompany, FactKind, Section } from '@vision/core';
import { api } from './api';

export interface CompanyFact {
  id: string;
  company: FactCompany;
  kind: FactKind;
  subject: string;
  value: string;
  source: string;
  ownerSection: Section;
  verifiedAt: number | null;
  reviewDueAt: number;
  overdue: boolean;
  updatedAt: number;
}

export interface FactRevision {
  previousValue: string;
  changedAt: number;
  changedBy: { id: string; email: string | null };
}

export interface FactDraftInput {
  company: FactCompany;
  kind: FactKind;
  subject: string;
  value: string;
  source: string;
  ownerSection: Section;
  reviewDueAt: number;
}

export interface FactPatchInput {
  value?: string;
  source?: string;
  reviewDueAt?: number;
}

/** One resource. The server decides who may see or change a fact. */
export const factsResource = {
  name: 'facts',
  async getList(): Promise<{ data: CompanyFact[]; total: number }> {
    const body = await api<{ facts: CompanyFact[] }>('/api/bids/facts');
    return { data: body.facts, total: body.facts.length };
  },
  async getOverdue(): Promise<{ data: CompanyFact[] }> {
    const body = await api<{ facts: CompanyFact[] }>('/api/bids/facts/overdue');
    return { data: body.facts };
  },
  async getOne(id: string): Promise<{ data: CompanyFact; revisions: FactRevision[] }> {
    const body = await api<{ fact: CompanyFact; revisions: FactRevision[] }>(
      `/api/bids/facts/${id}`,
    );
    return { data: body.fact, revisions: body.revisions };
  },
  async create(draft: FactDraftInput): Promise<{ data: CompanyFact }> {
    const body = await api<{ fact: CompanyFact }>('/api/bids/facts', {
      method: 'POST',
      body: draft,
    });
    return { data: body.fact };
  },
  async update(id: string, patch: FactPatchInput): Promise<{ data: CompanyFact }> {
    const body = await api<{ fact: CompanyFact }>(`/api/bids/facts/${id}`, {
      method: 'PATCH',
      body: patch,
    });
    return { data: body.fact };
  },
  async verify(id: string): Promise<{ data: CompanyFact }> {
    const body = await api<{ fact: CompanyFact }>(`/api/bids/facts/${id}/verify`, {
      method: 'POST',
    });
    return { data: body.fact };
  },
};

const KEY = ['facts'] as const;

export function useFacts() {
  return useQuery({
    queryKey: [...KEY, 'list'],
    retry: false,
    queryFn: () => factsResource.getList(),
  });
}

export function useOverdueFacts() {
  return useQuery({
    queryKey: [...KEY, 'overdue'],
    retry: false,
    queryFn: () => factsResource.getOverdue(),
  });
}

export function useFact(id: string) {
  return useQuery({
    queryKey: [...KEY, 'one', id],
    retry: false,
    queryFn: () => factsResource.getOne(id),
  });
}

export function useCreateFact() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (draft: FactDraftInput) => factsResource.create(draft),
    onSuccess: () => client.invalidateQueries({ queryKey: [...KEY] }),
  });
}

export function useUpdateFact(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (patch: FactPatchInput) => factsResource.update(id, patch),
    onSuccess: () => client.invalidateQueries({ queryKey: [...KEY] }),
  });
}

export function useVerifyFact(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => factsResource.verify(id),
    onSuccess: () => client.invalidateQueries({ queryKey: [...KEY] }),
  });
}

export function dayToEpoch(day: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const date = Number(match[3]);
  const epoch = Date.UTC(year, month - 1, date);
  const check = new Date(epoch);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== date
  ) {
    return null;
  }
  return epoch;
}

export function epochToDay(epoch: number): string {
  return new Date(epoch).toISOString().slice(0, 10);
}
