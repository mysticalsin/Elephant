import { RAIN_WORDMARK } from './landing-pack.js';

/** The seeded cinematic landing skill. Staff can select it or add their own. */
export const CINEMATIC_LANDING_SKILL_ID = 'rain-cinematic-landings';

export interface LandingSkillLayout {
  font: string;
  hero: string;
  cta: string;
  rhythm: readonly string[];
  logos: { readonly rain: string };
  antiPatterns: readonly string[];
}

export interface LandingSkill {
  id: string;
  name: string;
  summary: string;
  prompt: string;
  builtin: boolean;
  layout: LandingSkillLayout | null;
}

export interface StoredLandingSkill {
  id: string;
  name: string;
  prompt: string;
}

export interface LandingSkillStore {
  activeId: string;
  custom: readonly StoredLandingSkill[];
}

const CINEMATIC_LAYOUT: LandingSkillLayout = {
  font: 'Bricolage Grotesque',
  hero: 'full-bleed wash or photograph',
  cta: 'round lime primary, ghost secondary',
  rhythm: ['hero', 'film', 'proof', 'mosaic', 'close'],
  logos: { rain: RAIN_WORDMARK },
  antiPatterns: [
    'invented monogram',
    'beige video player',
    'empty matte-black hero',
    'system-font stack',
    'email gate in place of the hero',
  ],
};

const CINEMATIC_PROMPT = [
  'Apply the rain-cinematic-landings craft.',
  'Write like a premium event microsite: one recipient, cinematic, editorial.',
  'Bricolage Grotesque. Full-bleed hero. Lime primary action and a ghost secondary.',
  'Rhythm is dark hero, dedicated film band, light proof, dark close.',
  'Rain pages use the official Elephant mark.',
  'Do not invent a monogram, a beige player, or an empty black poster.',
  'The skill changes tone and structure only. Every claim stays inside the briefing.',
].join(' ');

export function cinematicLandingSkill(): LandingSkill {
  return {
    id: CINEMATIC_LANDING_SKILL_ID,
    name: 'Rain cinematic landings',
    summary: 'Editorial cinematic craft for generated Rain bid pages.',
    prompt: CINEMATIC_PROMPT,
    builtin: true,
    layout: CINEMATIC_LAYOUT,
  };
}

function cleanLine(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Reads a stored skill selection. Anything unreadable falls back to the seeded skill. */
export function parseLandingSkillStore(raw: unknown): LandingSkillStore {
  const fallback: LandingSkillStore = { activeId: CINEMATIC_LANDING_SKILL_ID, custom: [] };
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return fallback;
  const record = raw as { activeId?: unknown; custom?: unknown };
  const custom: StoredLandingSkill[] = [];
  if (Array.isArray(record.custom)) {
    for (const entry of record.custom) {
      if (custom.length >= 12) break;
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue;
      const item = entry as { id?: unknown; name?: unknown; prompt?: unknown };
      const id = cleanLine(item.id, 80);
      const name = cleanLine(item.name, 80);
      const prompt = typeof item.prompt === 'string' ? item.prompt.trim().slice(0, 4000) : '';
      if (!/^[a-z0-9-]{3,80}$/.test(id) || name === '' || prompt === '') continue;
      if (id === CINEMATIC_LANDING_SKILL_ID) continue;
      custom.push({ id, name, prompt });
    }
  }
  const requested = cleanLine(record.activeId, 80);
  const known = new Set([CINEMATIC_LANDING_SKILL_ID, ...custom.map((item) => item.id)]);
  return {
    activeId: known.has(requested) ? requested : CINEMATIC_LANDING_SKILL_ID,
    custom,
  };
}

export function landingSkillsFromStore(store: LandingSkillStore): LandingSkill[] {
  const custom = store.custom.map((item) => ({
    id: item.id,
    name: item.name,
    summary: 'Added in Bids Studio.',
    prompt: item.prompt,
    builtin: false,
    layout: null,
  }));
  return [cinematicLandingSkill(), ...custom];
}

export function resolveLandingSkill(store: LandingSkillStore): LandingSkill {
  return (
    landingSkillsFromStore(store).find((skill) => skill.id === store.activeId) ??
    cinematicLandingSkill()
  );
}

/** Appends the active skill to a model prompt. A second apply does not duplicate it. */
export function applyLandingSkill<T extends { system: string }>(prompt: T, skill: LandingSkill): T {
  if (prompt.system.includes(`Active Vision skill: ${skill.id}`)) return prompt;
  const block = [`Active Vision skill: ${skill.id}`, skill.prompt].join('\n');
  return { ...prompt, system: `${prompt.system}\n\n${block}` };
}
