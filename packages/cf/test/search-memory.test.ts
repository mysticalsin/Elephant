import { describe, expect, it } from 'vitest';
import { MemorySearchIndex } from '../src/search/memory.js';

describe('MemorySearchIndex', () => {
  const seed = async () => {
    const index = new MemorySearchIndex();
    await index.upsert([
      { id: 'a', videoId: 'v1', vector: [1, 0] },
      { id: 'b', videoId: 'v1', vector: [1, 1] },
      { id: 'c', videoId: 'v2', vector: [0, 1] },
    ]);
    return index;
  };

  it('ranks by cosine similarity and honours topK', async () => {
    const index = await seed();
    const hits = await index.query([1, 0], 2);
    expect(hits.map((h) => h.id)).toEqual(['a', 'b']);
    expect(hits[0]?.score).toBeCloseTo(1);
    expect(hits[1]?.score).toBeCloseTo(Math.SQRT1_2);
  });

  it('upsert replaces by id and never duplicates', async () => {
    const index = await seed();
    await index.upsert([{ id: 'a', videoId: 'v1', vector: [0, 1] }]);
    expect(index.size).toBe(3);
    expect((await index.query([0, 1], 1))[0]?.id).toBe('a');
  });

  it('deleteByIds removes only those ids and ignores unknown ones', async () => {
    const index = await seed();
    await index.deleteByIds(['a', 'b', 'nope']);
    expect((await index.query([1, 1], 10)).map((h) => h.id)).toEqual(['c']);
  });

  it('scores a zero vector as 0 and skips vectors of another dimension', async () => {
    const index = new MemorySearchIndex();
    await index.upsert([
      { id: 'z', videoId: 'v', vector: [0, 0] },
      { id: 'd', videoId: 'v', vector: [1, 0, 0] },
    ]);
    expect(await index.query([1, 0], 5)).toEqual([{ id: 'z', score: 0 }]);
  });
});
