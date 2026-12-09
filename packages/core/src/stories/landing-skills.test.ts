import { describe, expect, it } from 'vitest';
import { buildLandingPrompt } from './landing-design-engine.js';
import {
  CINEMATIC_LANDING_SKILL_ID,
  applyLandingSkill,
  cinematicLandingSkill,
  parseLandingSkillStore,
  resolveLandingSkill,
} from './landing-skills.js';

describe('landing skills', () => {
  it('seeds the cinematic skill and ignores a broken store', () => {
    const store = parseLandingSkillStore(null);
    const skill = resolveLandingSkill(store);
    expect(skill.id).toBe(CINEMATIC_LANDING_SKILL_ID);
    expect(skill.name).toBe('Rain cinematic landings');
    expect(skill.layout?.logos.rain).toBe('/brand/elephant-mark.svg');
    expect(skill.layout?.font).toBe('Bricolage Grotesque');
  });

  it('keeps a custom skill and selects it when asked', () => {
    const store = parseLandingSkillStore({
      activeId: 'harbour-brief',
      custom: [{ id: 'harbour-brief', name: 'Harbour', prompt: 'Shorter headlines.' }],
    });
    expect(resolveLandingSkill(store).prompt).toBe('Shorter headlines.');
  });

  it('appends the skill to the landing prompt once', () => {
    const prompt = buildLandingPrompt({
      customer: 'rain',
      context: 'Operations review.',
    });
    const skill = cinematicLandingSkill();
    const once = applyLandingSkill(prompt, skill);
    const twice = applyLandingSkill(once, skill);
    expect(once.system).toContain('Active Vision skill: rain-cinematic-landings');
    expect(once.system).toContain('official Elephant mark');
    expect(twice.system).toBe(once.system);
    expect(prompt.system).not.toContain('Active Vision skill:');
  });
});
