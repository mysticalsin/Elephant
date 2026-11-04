import type { SearchIndex } from '@vision/core';

/** Vectorize accepts at most 1000 vectors per upsert and 1000 ids per delete through a Worker binding. */
const BATCH = 1000;

/**
 * The part of a Vectorize index binding used here. Structural, so both binding generations
 * (`VectorizeIndex` and `Vectorize` from workers-types) and test doubles satisfy it.
 */
export interface VectorizeBinding {
  query(
    vector: number[],
    options: { topK: number; returnMetadata: 'none' },
  ): Promise<{ matches: { id: string; score: number }[] }>;
  upsert(
    vectors: { id: string; values: number[]; metadata: { videoId: string } }[],
  ): Promise<unknown>;
  deleteByIds(ids: string[]): Promise<unknown>;
}

/**
 * SearchIndex over a Vectorize index (`vision-chunks`: 1024 dimensions, cosine). Mutations are applied
 * asynchronously by Vectorize, so a vector can take a moment to appear or disappear; search therefore re-checks
 * every hit against the database and never trusts the index alone.
 */
export class VectorizeSearchIndex implements SearchIndex {
  constructor(private readonly index: VectorizeBinding) {}

  async upsert(chunks: { id: string; videoId: string; vector: number[] }[]): Promise<void> {
    for (let i = 0; i < chunks.length; i += BATCH) {
      await this.index.upsert(
        chunks
          .slice(i, i + BATCH)
          .map((c) => ({ id: c.id, values: c.vector, metadata: { videoId: c.videoId } })),
      );
    }
  }

  async query(vector: number[], topK: number): Promise<{ id: string; score: number }[]> {
    const { matches } = await this.index.query(vector, { topK, returnMetadata: 'none' });
    return matches.map((m) => ({ id: m.id, score: m.score }));
  }

  async deleteByIds(ids: string[]): Promise<void> {
    for (let i = 0; i < ids.length; i += BATCH)
      await this.index.deleteByIds(ids.slice(i, i + BATCH));
  }
}
