import { openCredential, sealCredential } from '@vision/cf/seal';
import {
  AppError,
  HIGGSFIELD_KLING_CLIP,
  HIGGSFIELD_PROBE_ID,
  HIGGSFIELD_SOUL_STILL,
  higgsfieldAuthorization,
  higgsfieldStatusUrl,
  interpretHiggsfieldProbe,
  landingSkillsFromStore,
  newId,
  parseLandingSkillStore,
  publicHttpsUrl,
  resolveLandingSkill,
  type LandingSkill,
  type LandingSkillStore,
  type StoredLandingSkill,
} from '@vision/core';
import { settingsRepo } from '@vision/db';
import type { Hono } from 'hono';
import { auditFor } from '../admin-audit.js';
import type { AppDeps } from '../deps.js';
import type { AppEnv } from '../types.js';

const SKILLS_SETTING = 'landing-skills';
const HIGGSFIELD_SETTING = 'higgsfield-credentials';
const MAX_PROMPT = 800;

export interface HiggsfieldKeys {
  keyId: string;
  secret: string;
  source: 'studio' | 'env';
}

interface HiggsfieldOutput {
  status: string;
  requestId: string;
  imageUrl: string | null;
  videoUrl: string | null;
}

export async function loadActiveLandingSkill(deps: AppDeps): Promise<LandingSkill> {
  const raw = await settingsRepo.get(deps.db, SKILLS_SETTING);
  return resolveLandingSkill(parseLandingSkillStore(raw));
}

export function registerStudioCraft(app: Hono<AppEnv>, deps: AppDeps): void {
  app.get('/api/landing-pages/studio/skills', async (c) => {
    c.header('Cache-Control', 'no-store');
    const store = parseLandingSkillStore(await settingsRepo.get(deps.db, SKILLS_SETTING));
    const active = resolveLandingSkill(store);
    return c.json({
      activeId: active.id,
      skills: listedSkills(store),
    });
  });

  app.put('/api/landing-pages/studio/skills', async (c) => {
    const body = await readJson(c);
    const current = parseLandingSkillStore(await settingsRepo.get(deps.db, SKILLS_SETTING));
    const next = applySkillEdit(current, body);
    await settingsRepo.put(
      deps.db,
      SKILLS_SETTING,
      next,
      auditFor(deps, c, {
        action: 'landing.skill',
        targetType: 'landing_page',
        targetId: 'studio-skills',
        metadata: { activeId: next.activeId, custom: next.custom.length },
      }),
    );
    c.header('Cache-Control', 'no-store');
    return c.json({
      activeId: resolveLandingSkill(next).id,
      skills: listedSkills(next),
    });
  });

  app.get('/api/landing-pages/studio/higgsfield', async (c) => {
    c.header('Cache-Control', 'no-store');
    const keys = await readHiggsfieldKeys(deps);
    return c.json(publicHiggsfieldStatus(keys));
  });

  app.put('/api/landing-pages/studio/higgsfield', async (c) => {
    const body = await readJson(c);
    const keyId = typeof body.keyId === 'string' ? body.keyId.trim() : '';
    const secret = typeof body.secret === 'string' ? body.secret.trim() : '';
    if (!/^[A-Za-z0-9_-]{6,128}$/.test(keyId) || secret.length < 8 || secret.length > 256) {
      throw new AppError('validation', 'Enter the Higgsfield Key ID and secret.');
    }
    const sealingKey = deps.config.secrets.mcpCredentialKey;
    if (sealingKey === null) {
      throw new AppError('unavailable', 'A key cannot be saved on this server.');
    }
    const sealed = await sealCredential(
      sealingKey,
      HIGGSFIELD_SETTING,
      JSON.stringify({ keyId, secret }),
    );
    await settingsRepo.put(
      deps.db,
      HIGGSFIELD_SETTING,
      { sealed },
      auditFor(deps, c, {
        action: 'landing.higgsfield',
        targetType: 'landing_page',
        targetId: 'higgsfield',
        metadata: { saved: true },
      }),
    );
    c.header('Cache-Control', 'no-store');
    return c.json({ connected: true, source: 'studio', keyId });
  });

  app.delete('/api/landing-pages/studio/higgsfield', async (c) => {
    await settingsRepo.put(
      deps.db,
      HIGGSFIELD_SETTING,
      { sealed: null },
      auditFor(deps, c, {
        action: 'landing.higgsfield',
        targetType: 'landing_page',
        targetId: 'higgsfield',
        metadata: { saved: false },
      }),
    );
    c.header('Cache-Control', 'no-store');
    const keys = await readHiggsfieldKeys(deps);
    return c.json(publicHiggsfieldStatus(keys));
  });

  app.post('/api/landing-pages/studio/higgsfield/test', async (c) => {
    const keys = await readHiggsfieldKeys(deps);
    if (keys === null) {
      throw new AppError('validation', 'Connect Higgsfield to generate cinematic heroes');
    }
    const probe = higgsfieldStatusUrl(HIGGSFIELD_PROBE_ID);
    if (probe === null) throw new AppError('unavailable', 'Higgsfield could not be reached.');
    let status: number;
    try {
      const response = await fetch(probe, { headers: authHeaders(keys) });
      status = response.status;
    } catch {
      throw new AppError('unavailable', 'Higgsfield could not be reached.');
    }
    const verdict = interpretHiggsfieldProbe(status);
    if (verdict === 'rejected') {
      throw new AppError('validation', 'Higgsfield refused that key.');
    }
    if (verdict === 'unavailable') {
      throw new AppError('unavailable', 'Higgsfield could not be reached.');
    }
    c.header('Cache-Control', 'no-store');
    return c.json({ ok: true, connected: true, source: keys.source });
  });

  app.post('/api/landing-pages/studio/higgsfield/generate', async (c) => {
    const keys = await readHiggsfieldKeys(deps);
    if (keys === null) {
      throw new AppError('validation', 'Connect Higgsfield to generate cinematic heroes');
    }
    const body = await readJson(c);
    const kind = body.kind === 'video' ? 'video' : body.kind === 'image' ? 'image' : null;
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (kind === null || prompt.length < 3 || prompt.length > MAX_PROMPT) {
      throw new AppError('validation', 'Describe the hero in a short prompt.');
    }
    const imageUrl = typeof body.imageUrl === 'string' ? publicHttpsUrl(body.imageUrl) : null;
    if (kind === 'video' && imageUrl === null) {
      throw new AppError('validation', 'A clip needs a still to start from.');
    }
    const endpoint = kind === 'image' ? HIGGSFIELD_SOUL_STILL : HIGGSFIELD_KLING_CLIP;
    const payload =
      kind === 'image'
        ? { prompt }
        : { prompt, image_url: imageUrl, duration: 5 };
    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: { ...authHeaders(keys), 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    } catch {
      throw new AppError('unavailable', 'Higgsfield could not be reached.');
    }
    const json = await readResponseJson(response);
    const requestId = typeof json.request_id === 'string' ? json.request_id : '';
    if (!response.ok || higgsfieldStatusUrl(requestId) === null) {
      throw new AppError('unavailable', 'Higgsfield did not start that generation.');
    }
    c.header('Cache-Control', 'no-store');
    return c.json({ requestId, status: typeof json.status === 'string' ? json.status : 'queued' });
  });

  app.get('/api/landing-pages/studio/higgsfield/generate/:requestId', async (c) => {
    const keys = await readHiggsfieldKeys(deps);
    if (keys === null) {
      throw new AppError('validation', 'Connect Higgsfield to generate cinematic heroes');
    }
    const statusUrl = higgsfieldStatusUrl(c.req.param('requestId'));
    if (statusUrl === null) throw new AppError('validation', 'That generation does not exist.');
    let response: Response;
    try {
      response = await fetch(statusUrl, { headers: authHeaders(keys) });
    } catch {
      throw new AppError('unavailable', 'Higgsfield could not be reached.');
    }
    if (response.status === 401 || response.status === 403) {
      throw new AppError('validation', 'Higgsfield refused that key.');
    }
    const json = await readResponseJson(response);
    if (!response.ok) throw new AppError('unavailable', 'Higgsfield could not be reached.');
    c.header('Cache-Control', 'no-store');
    return c.json(readHiggsfieldOutput(json));
  });
}

function listedSkills(store: LandingSkillStore) {
  return landingSkillsFromStore(store).map((skill) => ({
    id: skill.id,
    name: skill.name,
    summary: skill.summary,
    builtin: skill.builtin,
    prompt: skill.prompt,
    layout: skill.layout,
  }));
}

function applySkillEdit(current: LandingSkillStore, body: Record<string, unknown>): LandingSkillStore {
  let custom = [...current.custom];
  const removeId = typeof body.removeId === 'string' ? body.removeId : '';
  if (removeId !== '') custom = custom.filter((item) => item.id !== removeId);
  const add = body.add;
  if (typeof add === 'object' && add !== null && !Array.isArray(add)) {
    const record = add as { name?: unknown; prompt?: unknown };
    const name = typeof record.name === 'string' ? record.name.replace(/\s+/g, ' ').trim() : '';
    const prompt = typeof record.prompt === 'string' ? record.prompt.trim() : '';
    if (name.length < 2 || name.length > 80 || prompt.length < 8 || prompt.length > 4000) {
      throw new AppError('validation', 'Name the skill and describe how it should shape the page.');
    }
    const id = `skill-${newId().slice(0, 12).toLowerCase()}`;
    const stored: StoredLandingSkill = { id, name: name.slice(0, 80), prompt: prompt.slice(0, 4000) };
    custom = [...custom, stored].slice(-12);
  }
  const requested = typeof body.activeId === 'string' ? body.activeId : current.activeId;
  return parseLandingSkillStore({ activeId: requested, custom });
}

async function readHiggsfieldKeys(deps: AppDeps): Promise<HiggsfieldKeys | null> {
  const raw = await settingsRepo.get(deps.db, HIGGSFIELD_SETTING);
  const sealed =
    typeof raw === 'object' && raw !== null && 'sealed' in raw && typeof raw.sealed === 'string'
      ? raw.sealed
      : null;
  const sealingKey = deps.config.secrets.mcpCredentialKey;
  if (sealed && sealingKey) {
    try {
      const plain = await openCredential(sealingKey, HIGGSFIELD_SETTING, sealed);
      const parsed = JSON.parse(plain) as { keyId?: unknown; secret?: unknown };
      if (typeof parsed.keyId === 'string' && typeof parsed.secret === 'string') {
        return { keyId: parsed.keyId, secret: parsed.secret, source: 'studio' };
      }
    } catch {
      // A sealed value that cannot be opened falls through to the server env.
    }
  }
  const keyId = deps.config.secrets.higgsfieldKeyId;
  const secret = deps.config.secrets.higgsfieldKeySecret;
  if (keyId && secret) return { keyId, secret, source: 'env' };
  return null;
}

function publicHiggsfieldStatus(keys: HiggsfieldKeys | null) {
  if (keys === null) return { connected: false, source: null, keyId: null };
  return { connected: true, source: keys.source, keyId: keys.keyId };
}

function authHeaders(keys: HiggsfieldKeys): Record<string, string> {
  return { Authorization: higgsfieldAuthorization(keys.keyId, keys.secret) };
}

async function readJson(c: { req: { json: () => Promise<unknown> } }): Promise<Record<string, unknown>> {
  try {
    const body = await c.req.json();
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw new AppError('validation', 'Request body must be valid JSON');
    }
    return body as Record<string, unknown>;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('validation', 'Request body must be valid JSON');
  }
}

async function readResponseJson(response: Response): Promise<Record<string, unknown>> {
  try {
    const body = (await response.json()) as unknown;
    if (typeof body === 'object' && body !== null && !Array.isArray(body)) {
      return body as Record<string, unknown>;
    }
  } catch {
    // Higgsfield sometimes returns an empty body. Callers treat that as a failure.
  }
  return {};
}

function httpsMedia(value: unknown): string | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const url = (value as { url?: unknown }).url;
  return typeof url === 'string' ? publicHttpsUrl(url) : null;
}

function readHiggsfieldOutput(json: Record<string, unknown>): HiggsfieldOutput {
  const images = Array.isArray(json.images) ? json.images : [];
  const requestId = typeof json.request_id === 'string' ? json.request_id : '';
  return {
    status: typeof json.status === 'string' ? json.status : 'queued',
    requestId,
    imageUrl: images.map(httpsMedia).find((url) => url !== null) ?? null,
    videoUrl: httpsMedia(json.video),
  };
}
