import type { SearchIndex } from '@vision/core';

/**
 * In-memory SearchIndex (cosine similarity, brute force) for tests, local dev and e2e. Lives as long as its
 * isolate: nothing is persisted. Production uses Vectorize (Task 14).
 */
export class MemorySearchIndex implements SearchIndex {
  private readonly vectors = new Map<string, { videoId: string; vector: number[]; norm: number }>();

  async upsert(chunks: { id: string; videoId: string; vector: number[] }[]): Promise<void> {
    for (const c of chunks) {
      this.vectors.set(c.id, { videoId: c.videoId, vector: c.vector, norm: norm(c.vector) });
    }
  }

  async query(vector: number[], topK: number): Promise<{ id: string; score: number }[]> {
    const queryNorm = norm(vector);
    const scored: { id: string; score: number }[] = [];
    for (const [id, entry] of this.vectors) {
      if (entry.vector.length !== vector.length) continue;
      const denominator = entry.norm * queryNorm;
      let dot = 0;
      for (let i = 0; i < vector.length; i++) dot += (entry.vector[i] ?? 0) * (vector[i] ?? 0);
      scored.push({ id, score: denominator === 0 ? 0 : dot / denominator });
    }
    return scored
      .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
      .slice(0, Math.max(topK, 0));
  }

  async deleteByVideo(videoId: string): Promise<void> {
    for (const [id, entry] of this.vectors) if (entry.videoId === videoId) this.vectors.delete(id);
  }

  get size(): number {
    return this.vectors.size;
  }
}

function norm(vector: number[]): number {
  let sum = 0;
  for (const x of vector) sum += x * x;
  return Math.sqrt(sum);
}
