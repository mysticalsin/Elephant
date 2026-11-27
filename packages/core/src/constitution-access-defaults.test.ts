import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ACTIONS } from './authz.js';
import { RIGHTS_AUDIENCES } from './rooms.js';

/** The permission a published read requires, and the audience that stays inside. */
const PUBLISHED_READ = 'video.read_published' as const;
const INTERNAL_AUDIENCE = 'internal' as const;

const constitutionPath = new URL('../../../.specify/memory/constitution.md', import.meta.url);
const libraryPath = new URL('../../../apps/api/src/routes/library.ts', import.meta.url);
const roomsPath = new URL('./rooms.ts', import.meta.url);

function text(url: URL): string {
  return readFileSync(url, 'utf8');
}

/** Body of one `##` section, up to the next heading of the same rank. */
function sectionAfter(markdown: string, heading: string): string {
  const start = markdown.indexOf(heading);
  if (start < 0) throw new Error(`missing heading: ${heading}`);
  const rest = markdown.slice(start + heading.length);
  const next = rest.search(/\n## (?!#)/);
  return next < 0 ? rest : rest.slice(0, next);
}

/** 1-based line of the statement that enforces a limit. Fails when that statement moves or disappears. */
function lineOf(source: string, needle: string): number {
  const index = source.split('\n').findIndex((line) => line.includes(needle));
  if (index < 0) throw new Error(`missing enforcing line: ${needle}`);
  return index + 1;
}

/** Line number the Access defaults section cites for `file`. Fails when the citation is absent. */
function citedLine(section: string, file: string): number {
  const escaped = file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`\`${escaped}\` line (\\d+)`).exec(section);
  const raw = match?.[1];
  if (raw === undefined) throw new Error(`constitution does not cite ${file}`);
  return Number(raw);
}

function keepsOwnerDecisions(section: string): void {
  expect(section).toContain('gets the Manager role');
  expect(section).toContain('visible in the Library to every signed-in member');
}

describe('constitution access defaults', () => {
  const section = sectionAfter(text(constitutionPath), '## Access defaults');

  it('states the video.read_published gate and cites the line that enforces it', () => {
    expect(ACTIONS).toContain(PUBLISHED_READ);
    const source = text(libraryPath);
    const enforced = lineOf(source, `assertCan(currentUser(c), '${PUBLISHED_READ}')`);
    expect(section).toContain(`\`${PUBLISHED_READ}\` gate`);
    expect(citedLine(section, 'apps/api/src/routes/library.ts')).toBe(enforced);
    const cited = source.split('\n')[enforced - 1] ?? '';
    expect(cited).toContain(`'${PUBLISHED_READ}'`);
    keepsOwnerDecisions(section);
  });

  it('states that an internal video is never shown externally and cites the line that enforces it', () => {
    expect(RIGHTS_AUDIENCES).toContain(INTERNAL_AUDIENCE);
    const source = text(roomsPath);
    const enforced = lineOf(source, `facts.audience === '${INTERNAL_AUDIENCE}'`);
    expect(section).toContain('never shown externally');
    expect(citedLine(section, 'packages/core/src/rooms.ts')).toBe(enforced);
    const cited = source.split('\n')[enforced - 1] ?? '';
    expect(cited).toContain(`'${INTERNAL_AUDIENCE}'`);
    keepsOwnerDecisions(section);
  });
});
