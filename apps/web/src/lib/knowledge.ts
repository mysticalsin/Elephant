import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api } from './api';

export interface KnowledgeProvenance {
  adapter: 'upload' | 'mcp' | 'graph';
  tenantId: string;
  sourceId: string;
  locator: {
    adapter: string;
    filename?: string;
    mediaType?: string;
    byteSize?: number;
    ocr?: {
      derived: true;
      confidence: number;
      corrected: boolean;
      low: boolean;
      pages: { page: number; confidence: number }[];
    };
  };
  title: string;
  webUrl: string | null;
  author: string | null;
  sourceModifiedAt: number | null;
  retrievedAt: number;
  retrievedBy: string;
  contentSha256: string;
  rights: {
    status: string;
    audience: string | null;
    channels: string[];
    expiresAt: number | null;
    reviewDueAt: number | null;
  };
  confidentiality: string;
  region: string | null;
}

export interface KnowledgeItem {
  id: string;
  title: string;
  kind: string;
  label: string;
  confidentiality: string;
  region: string | null;
  client: string | null;
  sector: string | null;
  year: number | null;
  provenance: KnowledgeProvenance;
}

export interface KnowledgeHit {
  item: KnowledgeItem;
  snippet: string;
  text: string;
  location: {
    itemId: string;
    chunkId: string;
    start: number;
    end: number;
    provenance: KnowledgeProvenance;
  };
}

export interface KnowledgeUploadFields {
  title: string;
  kind: string;
  label: string;
  confidentiality: string;
  region: string;
  client: string;
  sector: string;
  year: string;
  ocrText?: string;
  ocrConfidence?: string;
  ocrPages?: string;
  ocrCorrected?: string;
}

export async function postKnowledge(
  file: File,
  fields: KnowledgeUploadFields,
): Promise<{ created: boolean; item: KnowledgeItem }> {
  const body = new FormData();
  body.set('file', file);
  for (const [key, value] of Object.entries(fields)) {
    if (value !== '') body.set(key, value);
  }
  const res = await fetch('/api/admin/knowledge/items', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'X-Vision-Request': '1', Accept: 'application/json' },
    body,
  });
  const text = await res.text();
  const payload = text ? (JSON.parse(text) as unknown) : undefined;
  if (!res.ok) {
    const error = (payload as { error?: { code?: string; message?: string } } | undefined)?.error;
    throw new ApiError(
      res.status,
      error?.code ?? `http_${res.status}`,
      error?.message || 'Something went wrong. Try again.',
    );
  }
  return payload as { created: boolean; item: KnowledgeItem };
}

const ITEMS_KEY = ['knowledge', 'items'] as const;

export function useKnowledgeItems() {
  return useQuery({
    queryKey: ITEMS_KEY,
    retry: false,
    queryFn: () => api<{ items: KnowledgeItem[] }>('/api/admin/knowledge/items'),
  });
}

export function useKnowledgeItem(id: string) {
  return useQuery({
    queryKey: ['knowledge', 'item', id],
    queryFn: () =>
      api<{ item: KnowledgeItem; preview: string }>(`/api/admin/knowledge/items/${id}`),
  });
}

export function useKnowledgeSearch(params: URLSearchParams, enabled: boolean) {
  const query = params.toString();
  return useQuery({
    queryKey: ['knowledge', 'search', query],
    enabled,
    retry: false,
    queryFn: () => api<{ hits: KnowledgeHit[] }>(`/api/admin/knowledge/search?${query}`),
  });
}

export function useUploadKnowledge() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ file, fields }: { file: File; fields: KnowledgeUploadFields }) =>
      postKnowledge(file, fields),
    onSuccess: () => client.invalidateQueries({ queryKey: ['knowledge'] }),
  });
}

export function useDeleteKnowledge() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>(`/api/admin/knowledge/items/${id}`, { method: 'DELETE' }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['knowledge'] }),
  });
}
