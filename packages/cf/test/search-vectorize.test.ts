import { describe, expect, it, vi } from 'vitest';
import { VectorizeSearchIndex, type VectorizeBinding } from '../src/search/vectorize.js';

function mockBinding(matches: { id: string; score: number }[] = []) {
  const upsert = vi.fn(
    async (vectors: { id: string; values: number[]; metadata: { videoId: string } }[]) => ({
      mutationId: String(vectors.length),
    }),
  );
  const query = vi.fn(async () => ({ matches, count: matches.length }));
  const deleteByIds = vi.fn(async (ids: string[]) => ({ mutationId: String(ids.length) }));
  return {
    binding: { upsert, query, deleteByIds } satisfies VectorizeBinding,
    upsert,
    query,
    deleteByIds,
  };
}

const vec = (n: number) => Array.from({ length: n }, (_, i) => i / n);

describe('VectorizeSearchIndex', () => {
  it('upserts with {videoId} metadata, in batches of at most 1000', async () => {
    const m = mockBinding();
    const chunks = Array.from({ length: 2500 }, (_, i) => ({
      id: `c${i}`,
      videoId: i % 2 === 0 ? 'v1' : 'v2',
      vector: [i, 1],
    }));
    await new VectorizeSearchIndex(m.binding).upsert(chunks);

    expect(m.upsert.mock.calls.map(([batch]) => batch.length)).toEqual([1000, 1000, 500]);
    const first = m.upsert.mock.calls[0]?.[0][0];
    expect(first).toEqual({ id: 'c0', values: [0, 1], metadata: { videoId: 'v1' } });
    const ids = m.upsert.mock.calls.flatMap(([batch]) => batch.map((v) => v.id));
    expect(ids).toEqual(chunks.map((c) => c.id));
  });

  it('does nothing for an empty upsert or delete', async () => {
    const m = mockBinding();
    const index = new VectorizeSearchIndex(m.binding);
    await index.upsert([]);
    await index.deleteByIds([]);
    expect(m.upsert).not.toHaveBeenCalled();
    expect(m.deleteByIds).not.toHaveBeenCalled();
  });

  it('queries with topK and no metadata, and maps matches to {id, score}', async () => {
    const m = mockBinding([
      { id: 'a', score: 0.9 },
      { id: 'b', score: 0.4 },
    ]);
    const hits = await new VectorizeSearchIndex(m.binding).query(vec(4), 50);
    expect(m.query).toHaveBeenCalledWith(vec(4), { topK: 50, returnMetadata: 'none' });
    expect(hits).toEqual([
      { id: 'a', score: 0.9 },
      { id: 'b', score: 0.4 },
    ]);
  });

  it('deletes by id in batches', async () => {
    const m = mockBinding();
    const ids = Array.from({ length: 1001 }, (_, i) => `c${i}`);
    await new VectorizeSearchIndex(m.binding).deleteByIds(ids);
    expect(m.deleteByIds.mock.calls.map(([batch]) => batch.length)).toEqual([1000, 1]);
  });

  it('lets a binding failure surface', async () => {
    const m = mockBinding();
    m.upsert.mockRejectedValueOnce(new Error('vectorize down'));
    await expect(
      new VectorizeSearchIndex(m.binding).upsert([{ id: 'a', videoId: 'v', vector: [1] }]),
    ).rejects.toThrow('vectorize down');
  });
});
