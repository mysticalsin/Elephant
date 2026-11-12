import { readFileSync } from 'node:fs';
import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(new URL('../migrations/0006_problem_room.sql', import.meta.url), 'utf8');

describe('0006_problem_room', () => {
  it('creates the room tables and the content-free clock, and adds videos.synthetic defaulting to 0', async () => {
    expect(sql).toContain('buyer_content_clock');
    expect(sql).toContain('problem_templates');
    expect(sql).toContain('proof_bindings');
    expect(sql).toContain('assumption_entries');
    expect(sql).toContain('calculator_opens');
    expect(sql).toContain('champion_briefs');
    expect(sql).toMatch(/videos[\s\S]*synthetic[\s\S]*DEFAULT 0/i);
    expect(sql).not.toMatch(/share_questions[\s\S]*(INSERT|DELETE|UPDATE|DROP)/i);

    const tables = await env.DB.prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (
         'problem_templates','proof_bindings','assumption_entries','calculator_opens','champion_briefs','buyer_content_clock'
       ) ORDER BY name`,
    ).all<{ name: string }>();
    expect(tables.results.map((r) => r.name)).toEqual([
      'assumption_entries',
      'buyer_content_clock',
      'calculator_opens',
      'champion_briefs',
      'problem_templates',
      'proof_bindings',
    ]);

    const clock = await env.DB.prepare(`PRAGMA table_info(buyer_content_clock)`).all<{
      name: string;
    }>();
    const clockCols = clock.results.map((r) => r.name);
    expect(clockCols).toContain('first_stored_at');
    expect(clockCols).not.toContain('value');
    expect(clockCols).not.toContain('body');
    expect(clockCols).not.toContain('unit');

    const videos = await env.DB.prepare(`PRAGMA table_info(videos)`).all<{
      name: string;
      dflt_value: string | null;
    }>();
    const synthetic = videos.results.find((c) => c.name === 'synthetic');
    expect(synthetic?.dflt_value).toBe('0');

    const questions = await env.DB.prepare(`PRAGMA table_info(share_questions)`).all<{
      name: string;
    }>();
    expect(questions.results.map((c) => c.name)).toEqual([
      'id',
      'share_id',
      'viewer_id',
      'video_id',
      'body',
      'status',
      'answer',
      'answered_by',
      'answered_at',
      'resolved_at',
      'created_at',
    ]);
  });
});
