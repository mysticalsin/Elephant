import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('0006 down migration', () => {
  it('drops only the new tables and videos.synthetic', () => {
    const down = readFileSync(
      new URL('../../db/down/0006_problem_room.sql', import.meta.url),
      'utf8',
    );
    expect(down).toContain('DROP TABLE IF EXISTS `buyer_content_clock`');
    expect(down).toContain('DROP TABLE IF EXISTS `problem_templates`');
    expect(down).toContain('DROP TABLE IF EXISTS `proof_bindings`');
    expect(down).toContain('DROP TABLE IF EXISTS `assumption_entries`');
    expect(down).toContain('DROP TABLE IF EXISTS `calculator_opens`');
    expect(down).toContain('DROP TABLE IF EXISTS `champion_briefs`');
    expect(down).toContain('DROP COLUMN `synthetic`');
    expect(down).not.toContain('share_questions');
    expect(down).not.toContain('viewer_consents');
    expect(down).not.toContain('video_rights');
    expect(down).not.toContain('search_fts');
  });
});
