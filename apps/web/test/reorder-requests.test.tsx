import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '@/lib/query';

const TERMS = [
  {
    id: 'term-alpha',
    kind: 'offer' as const,
    name: 'Alpha',
    slug: 'alpha',
    position: 0,
    active: true,
  },
  {
    id: 'term-beta',
    kind: 'offer' as const,
    name: 'Beta',
    slug: 'beta',
    position: 1,
    active: true,
  },
  {
    id: 'term-gamma',
    kind: 'offer' as const,
    name: 'Gamma',
    slug: 'gamma',
    position: 2,
    active: true,
  },
];

const dnd = vi.hoisted(() => ({
  onDragEnd: undefined as
    ((event: { active: { id: string }; over: { id: string } }) => void) | undefined,
}));

vi.mock('@dnd-kit/core', async () => {
  const actual = await vi.importActual<typeof import('@dnd-kit/core')>('@dnd-kit/core');
  return {
    ...actual,
    DndContext: ({
      children,
      onDragEnd,
    }: {
      children: ReactNode;
      onDragEnd?: (event: { active: { id: string }; over: { id: string } }) => void;
    }) => {
      dnd.onDragEnd = onDragEnd;
      return children;
    },
  };
});

vi.mock('@dnd-kit/sortable', async () => {
  const actual = await vi.importActual<typeof import('@dnd-kit/sortable')>('@dnd-kit/sortable');
  return {
    ...actual,
    useSortable: () => ({
      attributes: {},
      listeners: {},
      setNodeRef: () => {},
      transform: null,
      transition: undefined,
      isDragging: false,
    }),
  };
});

vi.mock('@/lib/api', () => ({
  api: vi.fn(async (path: string) => {
    if (String(path).includes('/api/admin/taxonomy/')) return { items: TERMS };
    return {};
  }),
}));

describe('taxonomy reorder requests', () => {
  it('sends one reorder request for every moved term', async () => {
    const { api } = await import('@/lib/api');
    const { TaxonomyTab } = await import('@/components/admin/settings/TaxonomyTab');
    vi.mocked(api).mockClear();
    render(
      <QueryClientProvider client={createQueryClient()}>
        <TaxonomyTab
          kind="offer"
          noun="offer"
          plural="offers"
          intro="Synthetic labels for the reorder check."
        />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByText('Alpha')).toBeInTheDocument());
    dnd.onDragEnd?.({ active: { id: 'term-gamma' }, over: { id: 'term-alpha' } });
    await waitFor(() => {
      const writes = vi.mocked(api).mock.calls.filter((call) => {
        const method = (call[1] as { method?: string } | undefined)?.method;
        return method !== undefined && method !== 'GET';
      });
      expect(writes, JSON.stringify(writes)).toHaveLength(1);
    });
    const writes = vi.mocked(api).mock.calls.filter((call) => {
      const method = (call[1] as { method?: string } | undefined)?.method;
      return method !== undefined && method !== 'GET';
    });
    expect(writes[0]?.[0]).toBe('/api/admin/taxonomy/offer/reorder');
    expect((writes[0]?.[1] as { method?: string }).method).toBe('POST');
  });
});
