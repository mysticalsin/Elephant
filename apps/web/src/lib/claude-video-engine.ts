/**
 * Elephant Claude Video Engine: browser-native HD Canvas 2D motion graphics
 * renderer + MediaRecorder video encoder (WebM/MP4) + JPEG poster generator.
 *
 * Pure Rain / Elephant visual system (deterministic motion, safe Canvas 2D rendering).
 */

export type ClaudeVideoTheme = 'rain-forest' | 'averse-noir' | 'warm-stone' | 'eclaircie';

export type ClaudeVideoAspectRatio = '16:9' | '9:16';

export interface ClaudeStoryboardScene {
  id: string;
  eyebrow?: string | undefined;
  headline: string;
  subtitle: string;
  statValue?: string | undefined;
  statLabel?: string | undefined;
  narration: string;
  durationSec: number;
}

export interface ClaudeVideoStoryboard {
  title: string;
  description: string;
  customerName?: string | undefined;
  theme: ClaudeVideoTheme;
  aspectRatio: ClaudeVideoAspectRatio;
  scenes: ClaudeStoryboardScene[];
  ctaText?: string | undefined;
}

export interface ResolvedStoryboardScene {
  scene: ClaudeStoryboardScene;
  sceneIndex: number;
  totalScenes: number;
  sceneStartMs: number;
  sceneDurationMs: number;
  localMs: number;
  /** 0..1 progress within the current scene. */
  progress: number;
  /** 0..1 progress across the entire storyboard. */
  globalProgress: number;
}

export interface RecordedVideoResult {
  videoBlob: Blob | null;
  posterBlob: Blob | null;
  mimeType: string;
  durationMs: number;
  width: number;
  height: number;
}

export interface ThemePalette {
  id: ClaudeVideoTheme;
  label: string;
  tagline: string;
  isLight: boolean;
  bgStart: string;
  bgEnd: string;
  orbPrimary: string;
  orbSecondary: string;
  gridColor: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
  accentSecondary: string;
  eyebrowBg: string;
  eyebrowBorder: string;
  eyebrowText: string;
  cardBg: string;
  cardBorder: string;
  captionBg: string;
  captionBorder: string;
  captionText: string;
  markStroke: string;
  markDot: string;
  railTrack: string;
  railFill: string;
  swatchPrimary: string;
  swatchSecondary: string;
}

export const CLAUDE_VIDEO_THEMES: Readonly<Record<ClaudeVideoTheme, ThemePalette>> = {
  'rain-forest': {
    id: 'rain-forest',
    label: 'Rain Forest',
    tagline: 'Deep editorial emerald',
    isLight: false,
    bgStart: '#0f2e28',
    bgEnd: '#174e43',
    orbPrimary: 'rgba(199, 223, 78, 0.14)',
    orbSecondary: 'rgba(255, 154, 98, 0.11)',
    gridColor: 'rgba(255, 255, 255, 0.055)',
    textPrimary: '#fbfaf8',
    textSecondary: '#d4e6e0',
    textMuted: '#99bdb3',
    accent: '#c7df4e',
    accentSecondary: '#ff9a62',
    eyebrowBg: 'rgba(199, 223, 78, 0.14)',
    eyebrowBorder: 'rgba(199, 223, 78, 0.34)',
    eyebrowText: '#e6f59e',
    cardBg: 'rgba(8, 28, 24, 0.56)',
    cardBorder: 'rgba(199, 223, 78, 0.28)',
    captionBg: 'rgba(7, 23, 19, 0.78)',
    captionBorder: 'rgba(255, 255, 255, 0.12)',
    captionText: '#f4f3f0',
    markStroke: '#fbfaf8',
    markDot: '#ff9a62',
    railTrack: 'rgba(255, 255, 255, 0.18)',
    railFill: '#c7df4e',
    swatchPrimary: '#174e43',
    swatchSecondary: '#c7df4e',
  },
  'averse-noir': {
    id: 'averse-noir',
    label: 'Averse Noir',
    tagline: 'Executive dark slate',
    isLight: false,
    bgStart: '#0e171c',
    bgEnd: '#16232a',
    orbPrimary: 'rgba(255, 154, 98, 0.13)',
    orbSecondary: 'rgba(199, 223, 78, 0.09)',
    gridColor: 'rgba(255, 255, 255, 0.05)',
    textPrimary: '#f5f3ee',
    textSecondary: '#c2cfd5',
    textMuted: '#889ca5',
    accent: '#ff9a62',
    accentSecondary: '#c7df4e',
    eyebrowBg: 'rgba(255, 154, 98, 0.15)',
    eyebrowBorder: 'rgba(255, 154, 98, 0.34)',
    eyebrowText: '#ffc29e',
    cardBg: 'rgba(255, 255, 255, 0.055)',
    cardBorder: 'rgba(255, 255, 255, 0.14)',
    captionBg: 'rgba(9, 15, 19, 0.82)',
    captionBorder: 'rgba(255, 255, 255, 0.11)',
    captionText: '#f4f3f0',
    markStroke: '#ffffff',
    markDot: '#ff9a62',
    railTrack: 'rgba(255, 255, 255, 0.18)',
    railFill: '#ff9a62',
    swatchPrimary: '#16232a',
    swatchSecondary: '#ff9a62',
  },
  'warm-stone': {
    id: 'warm-stone',
    label: 'Warm Stone',
    tagline: 'Calm studio paper',
    isLight: true,
    bgStart: '#fbfaf8',
    bgEnd: '#f0eeea',
    orbPrimary: 'rgba(23, 78, 67, 0.07)',
    orbSecondary: 'rgba(255, 154, 98, 0.10)',
    gridColor: 'rgba(29, 28, 26, 0.055)',
    textPrimary: '#1d1c1a',
    textSecondary: '#4f4c46',
    textMuted: '#736f68',
    accent: '#174e43',
    accentSecondary: '#ff9a62',
    eyebrowBg: 'rgba(23, 78, 67, 0.08)',
    eyebrowBorder: 'rgba(23, 78, 67, 0.24)',
    eyebrowText: '#174e43',
    cardBg: 'rgba(255, 255, 255, 0.92)',
    cardBorder: 'rgba(218, 215, 208, 0.95)',
    captionBg: 'rgba(255, 255, 255, 0.94)',
    captionBorder: 'rgba(218, 215, 208, 0.95)',
    captionText: '#1d1c1a',
    markStroke: '#16232a',
    markDot: '#ff9a62',
    railTrack: 'rgba(29, 28, 26, 0.12)',
    railFill: '#174e43',
    swatchPrimary: '#f0eeea',
    swatchSecondary: '#174e43',
  },
  eclaircie: {
    id: 'eclaircie',
    label: 'Éclaircie',
    tagline: 'Warm charcoal & terracotta',
    isLight: false,
    bgStart: '#1a1a19',
    bgEnd: '#25211e',
    orbPrimary: 'rgba(255, 154, 98, 0.17)',
    orbSecondary: 'rgba(226, 180, 91, 0.10)',
    gridColor: 'rgba(255, 245, 235, 0.05)',
    textPrimary: '#fbfaf8',
    textSecondary: '#d1cbc3',
    textMuted: '#9a938a',
    accent: '#ff9a62',
    accentSecondary: '#e2b45b',
    eyebrowBg: 'rgba(255, 154, 98, 0.16)',
    eyebrowBorder: 'rgba(255, 154, 98, 0.36)',
    eyebrowText: '#ffc29e',
    cardBg: 'rgba(255, 255, 255, 0.055)',
    cardBorder: 'rgba(255, 154, 98, 0.30)',
    captionBg: 'rgba(17, 16, 15, 0.84)',
    captionBorder: 'rgba(255, 154, 98, 0.20)',
    captionText: '#f5f3ee',
    markStroke: '#fbfaf8',
    markDot: '#ff9a62',
    railTrack: 'rgba(255, 255, 255, 0.16)',
    railFill: '#ff9a62',
    swatchPrimary: '#1a1a19',
    swatchSecondary: '#ff9a62',
  },
};

export const THEME_LIST: readonly ThemePalette[] = [
  CLAUDE_VIDEO_THEMES['rain-forest'],
  CLAUDE_VIDEO_THEMES['averse-noir'],
  CLAUDE_VIDEO_THEMES['warm-stone'],
  CLAUDE_VIDEO_THEMES.eclaircie,
];

const MIN_SCENE_SEC = 1.5;
const MAX_SCENE_SEC = 30;
const MAX_RECORD_MS = 60_000;
const FONT_DISPLAY = "'Geist', 'Bricolage Grotesque', 'Inter', ui-sans-serif, system-ui, sans-serif";
const FONT_SANS = "'Geist', 'Inter', ui-sans-serif, system-ui, sans-serif";
const FONT_MONO = "'Geist Mono', 'JetBrains Mono', ui-monospace, monospace";

export function createStarterStoryboard(): ClaudeVideoStoryboard {
  return {
    title: 'Northwind Cloud: Governed AI Proof Reel',
    description:
      'Executive walkthrough showing how Rain & Elephant unify verified buyer proof, deal momentum, and governed outreach in one workspace.',
    customerName: 'Northwind Cloud',
    theme: 'rain-forest',
    aspectRatio: '16:9',
    ctaText: 'Book an executive review with Rain',
    scenes: [
      {
        id: 'scene-1',
        eyebrow: 'Executive Brief',
        headline: 'Faster enterprise deals, backed by live proof',
        subtitle:
          'Built for Northwind Cloud revenue leadership to turn customer evidence into board-ready buyer experiences.',
        statValue: '3.2x',
        statLabel: 'Faster buyer evaluation cycle',
        narration:
          'Northwind Cloud teams replace fragmented decks with a single, verified proof reel tailored to each buying committee.',
        durationSec: 6,
      },
      {
        id: 'scene-2',
        eyebrow: 'Verified Impact',
        headline: 'Every screening tracks real executive intent',
        subtitle:
          'See which chapters decision-makers replay, what questions arise, and when stakeholders share internally.',
        statValue: '84%',
        statLabel: 'Average executive completion rate',
        narration:
          'Instead of guessing after a call, account teams receive live watch-time telemetry and stakeholder engagement signals.',
        durationSec: 6,
      },
      {
        id: 'scene-3',
        eyebrow: 'Governed Velocity',
        headline: 'Claude + Elephant working in lockstep',
        subtitle:
          'Draft follow-ups, package proof rooms, and keep CRM stages accurate with founder-approved controls.',
        statValue: '100%',
        statLabel: 'Human-approved outbound governance',
        narration:
          'Connected via OAuth 2.1 MCP, Claude prepares updates and proof assets while your team retains complete sign-off.',
        durationSec: 6,
      },
      {
        id: 'scene-4',
        eyebrow: 'Next Step',
        headline: 'Launch your first Northwind proof room this week',
        subtitle:
          'Deploy in one afternoon with full EU-ready security, private storage, and tracked buyer links.',
        statValue: '48h',
        statLabel: 'From kickoff to first live screening',
        narration:
          'Share this reel directly with your evaluation team or open a private Elephant screening to review architecture details.',
        durationSec: 6,
      },
    ],
  };
}

/** Safely normalizes an untrusted or partial storyboard returned from an API. */
export function normalizeStoryboard(
  raw: Partial<ClaudeVideoStoryboard> | null | undefined,
  fallback?: Partial<ClaudeVideoStoryboard>,
): ClaudeVideoStoryboard {
  const starter = createStarterStoryboard();
  const rawTheme = raw?.theme ?? fallback?.theme ?? starter.theme;
  const theme: ClaudeVideoTheme =
    rawTheme in CLAUDE_VIDEO_THEMES ? (rawTheme as ClaudeVideoTheme) : 'rain-forest';
  const aspectRatio: ClaudeVideoAspectRatio =
    raw?.aspectRatio === '9:16' || fallback?.aspectRatio === '9:16' ? '9:16' : '16:9';

  const rawScenes = Array.isArray(raw?.scenes) && raw.scenes.length > 0 ? raw.scenes : starter.scenes;
  const scenes: ClaudeStoryboardScene[] = rawScenes.map((entry, idx) => {
    const rec = entry as Partial<ClaudeStoryboardScene> & { title?: string; tag?: string };
    const durationNum = Number(rec.durationSec);
    const durationSec = Number.isFinite(durationNum)
      ? Math.min(MAX_SCENE_SEC, Math.max(MIN_SCENE_SEC, Math.round(durationNum)))
      : 6;
    const eyebrowVal =
      typeof rec.eyebrow === 'string' && rec.eyebrow.trim()
        ? rec.eyebrow.trim()
        : typeof rec.tag === 'string' && rec.tag.trim()
          ? rec.tag.trim()
          : `Chapter ${String(idx + 1).padStart(2, '0')}`;
    const statValue =
      typeof rec.statValue === 'string' && rec.statValue.trim() ? rec.statValue.trim() : undefined;
    const statLabel =
      typeof rec.statLabel === 'string' && rec.statLabel.trim() ? rec.statLabel.trim() : undefined;

    return {
      id: typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : `scene-${idx + 1}`,
      eyebrow: eyebrowVal,
      headline:
        typeof rec.headline === 'string' && rec.headline.trim()
          ? rec.headline.trim()
          : typeof rec.title === 'string' && rec.title.trim()
            ? rec.title.trim()
            : `Scene ${idx + 1}`,
      subtitle: typeof rec.subtitle === 'string' ? rec.subtitle.trim() : '',
      ...(statValue ? { statValue } : {}),
      ...(statLabel ? { statLabel } : {}),
      narration: typeof rec.narration === 'string' ? rec.narration.trim() : '',
      durationSec,
    };
  });

  const customerNameRaw = raw?.customerName ?? fallback?.customerName;
  const customerName =
    typeof customerNameRaw === 'string' && customerNameRaw.trim()
      ? customerNameRaw.trim()
      : undefined;
  const ctaRaw = raw?.ctaText ?? fallback?.ctaText;
  const ctaText = typeof ctaRaw === 'string' && ctaRaw.trim() ? ctaRaw.trim() : undefined;

  return {
    title:
      typeof raw?.title === 'string' && raw.title.trim()
        ? raw.title.trim()
        : (fallback?.title ?? starter.title),
    description:
      typeof raw?.description === 'string' && raw.description.trim()
        ? raw.description.trim()
        : (fallback?.description ?? starter.description),
    ...(customerName ? { customerName } : {}),
    theme,
    aspectRatio,
    scenes,
    ...(ctaText ? { ctaText } : {}),
  };
}

function clampSceneDurationMs(scene: ClaudeStoryboardScene): number {
  const sec = Number.isFinite(scene.durationSec)
    ? Math.min(MAX_SCENE_SEC, Math.max(MIN_SCENE_SEC, scene.durationSec))
    : 6;
  return Math.round(sec * 1000);
}

export function totalStoryboardDurationMs(storyboard: ClaudeVideoStoryboard): number {
  if (!storyboard.scenes.length) return 4000;
  return storyboard.scenes.reduce((sum, scene) => sum + clampSceneDurationMs(scene), 0);
}

export function resolveSceneAtMs(
  storyboard: ClaudeVideoStoryboard,
  timeMs: number,
): ResolvedStoryboardScene {
  const totalMs = totalStoryboardDurationMs(storyboard);
  const clampedMs = Math.max(0, Math.min(timeMs, totalMs));
  const scenes = storyboard.scenes.length > 0 ? storyboard.scenes : createStarterStoryboard().scenes;

  let cursor = 0;
  for (let i = 0; i < scenes.length; i += 1) {
    const scene = scenes[i];
    if (!scene) continue;
    const duration = clampSceneDurationMs(scene);
    const isLast = i === scenes.length - 1;
    if (clampedMs < cursor + duration || isLast) {
      const localMs = Math.max(0, Math.min(clampedMs - cursor, duration));
      return {
        scene,
        sceneIndex: i,
        totalScenes: scenes.length,
        sceneStartMs: cursor,
        sceneDurationMs: duration,
        localMs,
        progress: duration > 0 ? Math.max(0, Math.min(1, localMs / duration)) : 0,
        globalProgress: totalMs > 0 ? Math.max(0, Math.min(1, clampedMs / totalMs)) : 0,
      };
    }
    cursor += duration;
  }

  const fallbackScene = scenes[0] ?? createStarterStoryboard().scenes[0]!;
  return {
    scene: fallbackScene,
    sceneIndex: 0,
    totalScenes: scenes.length,
    sceneStartMs: 0,
    sceneDurationMs: clampSceneDurationMs(fallbackScene),
    localMs: 0,
    progress: 0,
    globalProgress: 0,
  };
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function easeOutCubic(t: number): number {
  const c = clamp01(t);
  return 1 - Math.pow(1 - c, 3);
}

function easeOutQuint(t: number): number {
  const c = clamp01(t);
  return 1 - Math.pow(1 - c, 5);
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  const words = cleaned.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
      continue;
    }
    if (current) {
      lines.push(current);
      current = word;
      if (lines.length >= maxLines) break;
    } else {
      // Single word wider than maxWidth: truncate cleanly.
      let slice = word;
      while (slice.length > 3 && ctx.measureText(`${slice}...`).width > maxWidth) {
        slice = slice.slice(0, -1);
      }
      lines.push(`${slice}...`);
      current = '';
      if (lines.length >= maxLines) break;
    }
  }

  if (current && lines.length < maxLines) {
    lines.push(current);
  } else if (current && lines.length === maxLines) {
    const lastIdx = maxLines - 1;
    let last = lines[lastIdx] ?? '';
    while (last.length > 3 && ctx.measureText(`${last}...`).width > maxWidth) {
      last = last.slice(0, -1).trimEnd();
    }
    lines[lastIdx] = `${last}...`;
  }

  return lines;
}

/**
 * Draws the authentic Elephant/Rain geometric mark ("trois traits et un point")
 * scaled from its 32x32 design grid, with subtle drop-rise motion on the dot.
 */
function drawBrandMark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  palette: ThemePalette,
  localMs: number,
): void {
  const scale = size / 32;
  const dotCycle = clamp01(localMs / 700);
  const dotOffsetY = Math.sin(dotCycle * Math.PI) * 2.2 * (1 - dotCycle * 0.4);

  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);

  ctx.fillStyle = palette.markStroke;
  drawRoundedRect(ctx, 6, 10, 4, 17, 2);
  ctx.fill();
  drawRoundedRect(ctx, 14, 5, 4, 22, 2);
  ctx.fill();
  drawRoundedRect(ctx, 22, 16, 4, 11, 2);
  ctx.fill();

  ctx.fillStyle = palette.markDot;
  ctx.beginPath();
  ctx.arc(24, 9.5 + dotOffsetY, 2.7, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

/** Renders an executive cinema-quality frame of the storyboard onto a 2D canvas context. */
export function renderStoryboardFrame(
  ctx: CanvasRenderingContext2D,
  storyboard: ClaudeVideoStoryboard,
  timeMs: number,
  width: number,
  height: number,
): void {
  const palette = CLAUDE_VIDEO_THEMES[storyboard.theme] ?? CLAUDE_VIDEO_THEMES['rain-forest'];
  const resolved = resolveSceneAtMs(storyboard, timeMs);
  const { scene, sceneIndex, totalScenes, localMs, sceneDurationMs, globalProgress } = resolved;
  const isVertical = height > width;
  const unit = Math.min(width, height);
  const padX = Math.round(isVertical ? width * 0.08 : width * 0.068);
  const padTop = Math.round(isVertical ? height * 0.045 : height * 0.07);
  const padBottom = Math.round(isVertical ? height * 0.04 : height * 0.06);

  // Smooth scene transition envelope
  const enterFade = easeOutCubic(localMs / 420);
  const isFinal = sceneIndex === totalScenes - 1;
  const exitFade = isFinal ? 1 : clamp01((sceneDurationMs - localMs) / 260);
  const sceneAlpha = Math.min(enterFade, exitFade);

  const heroEase = easeOutQuint(localMs / 680);
  const subEase = easeOutQuint((localMs - 110) / 680);
  const cardEase = easeOutQuint((localMs - 170) / 740);
  const captionEase = easeOutCubic((localMs - 140) / 480);

  ctx.save();

  // 1. Rich editorial gradient background
  const bgGrad = ctx.createLinearGradient(0, 0, width, height);
  bgGrad.addColorStop(0, palette.bgStart);
  bgGrad.addColorStop(1, palette.bgEnd);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // 2. Deterministic ambient atmospheric light orbs (pure trigonometric motion)
  const tSec = timeMs / 1000;
  const orb1X = width * (0.78 + Math.sin(tSec * 0.35 + sceneIndex * 1.1) * 0.05);
  const orb1Y = height * (0.24 + Math.cos(tSec * 0.28 + sceneIndex * 0.7) * 0.05);
  const orb1R = unit * 0.62;
  const grad1 = ctx.createRadialGradient(orb1X, orb1Y, 0, orb1X, orb1Y, orb1R);
  grad1.addColorStop(0, palette.orbPrimary);
  grad1.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad1;
  ctx.fillRect(0, 0, width, height);

  const orb2X = width * (0.18 + Math.cos(tSec * 0.24 + sceneIndex * 0.9) * 0.04);
  const orb2Y = height * (0.82 + Math.sin(tSec * 0.3 + sceneIndex * 0.5) * 0.04);
  const orb2R = unit * 0.52;
  const grad2 = ctx.createRadialGradient(orb2X, orb2Y, 0, orb2X, orb2Y, orb2R);
  grad2.addColorStop(0, palette.orbSecondary);
  grad2.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad2;
  ctx.fillRect(0, 0, width, height);

  // 3. Subtle architectural 1px hairline grid
  ctx.strokeStyle = palette.gridColor;
  ctx.lineWidth = 1;
  const gridStep = Math.round(unit / 9);
  ctx.beginPath();
  for (let gx = padX; gx < width - padX * 0.5; gx += gridStep) {
    ctx.moveTo(gx + 0.5, padTop);
    ctx.lineTo(gx + 0.5, height - padBottom);
  }
  for (let gy = padTop; gy < height - padBottom; gy += gridStep) {
    ctx.moveTo(padX, gy + 0.5);
    ctx.lineTo(width - padX, gy + 0.5);
  }
  ctx.stroke();

  // Subtle top editorial border framing line
  ctx.strokeStyle = palette.gridColor;
  ctx.strokeRect(padX * 0.5 + 0.5, padTop * 0.5 + 0.5, width - padX - 1, height - padTop - 1);

  // 4. Top header bar: Rain/Elephant mark + wordmark + customer pill + chapter counter
  const markSize = Math.round(isVertical ? 34 : 38);
  drawBrandMark(ctx, padX, padTop, markSize, palette, localMs);

  ctx.fillStyle = palette.textPrimary;
  ctx.font = `700 ${Math.round(isVertical ? 21 : 23)}px ${FONT_DISPLAY}`;
  ctx.textBaseline = 'middle';
  const wordmarkX = padX + markSize + 12;
  const headerMidY = padTop + markSize / 2;
  ctx.fillText('elephant', wordmarkX, headerMidY - 2);

  // Subtle customer pill next to wordmark (when customerName is present)
  if (storyboard.customerName) {
    const wordmarkW = ctx.measureText('elephant').width;
    const tagText = storyboard.customerName.toUpperCase();
    ctx.font = `600 ${Math.round(isVertical ? 11 : 12)}px ${FONT_MONO}`;
    const tagW = Math.min(ctx.measureText(tagText).width + 24, width * 0.36);
    const tagH = Math.round(isVertical ? 24 : 26);
    const tagX = wordmarkX + wordmarkW + 18;
    const tagY = headerMidY - tagH / 2;

    if (tagX + tagW < width - padX - 88) {
      drawRoundedRect(ctx, tagX, tagY, tagW, tagH, 6);
      ctx.fillStyle = palette.cardBg;
      ctx.fill();
      ctx.strokeStyle = palette.cardBorder;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = palette.textSecondary;
      ctx.fillText(tagText, tagX + 12, headerMidY + 0.5, tagW - 24);
    }
  }

  // Top-right chapter indicator
  const chapterLabel = `${String(sceneIndex + 1).padStart(2, '0')} / ${String(totalScenes).padStart(2, '0')}`;
  ctx.font = `500 ${Math.round(isVertical ? 13 : 14)}px ${FONT_MONO}`;
  const chapterW = ctx.measureText(chapterLabel).width + 22;
  const chapterH = Math.round(isVertical ? 26 : 28);
  const chapterX = width - padX - chapterW;
  const chapterY = headerMidY - chapterH / 2;
  drawRoundedRect(ctx, chapterX, chapterY, chapterW, chapterH, 6);
  ctx.fillStyle = palette.cardBg;
  ctx.fill();
  ctx.strokeStyle = palette.cardBorder;
  ctx.stroke();
  ctx.fillStyle = palette.textSecondary;
  ctx.textAlign = 'center';
  ctx.fillText(chapterLabel, chapterX + chapterW / 2, headerMidY + 0.5);
  ctx.textAlign = 'left';

  // 5. Main scene content (fades smoothly per scene)
  ctx.save();
  ctx.globalAlpha = sceneAlpha;

  const hasStat = Boolean(scene.statValue && scene.statValue.trim());
  const contentTop = padTop + markSize + (isVertical ? 56 : 54);
  const captionH = isVertical ? 116 : 86;
  const railH = 26;
  const contentBottom = height - padBottom - captionH - railH - (isVertical ? 26 : 22);
  const contentH = Math.max(160, contentBottom - contentTop);
  const contentW = width - padX * 2;

  const textColW = isVertical ? contentW : hasStat ? Math.round(contentW * 0.58) : Math.round(contentW * 0.78);
  const liftY = (1 - heroEase) * 26;

  // Eyebrow pill
  const eyebrowText = (scene.eyebrow || `Chapter ${sceneIndex + 1}`).toUpperCase();
  ctx.font = `600 ${Math.round(isVertical ? 13 : 13)}px ${FONT_MONO}`;
  const eyebrowW = Math.min(ctx.measureText(eyebrowText).width + 30, textColW);
  const eyebrowH = 30;
  const eyebrowY = contentTop + liftY * 0.6;

  drawRoundedRect(ctx, padX, eyebrowY, eyebrowW, eyebrowH, 6);
  ctx.fillStyle = palette.eyebrowBg;
  ctx.fill();
  ctx.strokeStyle = palette.eyebrowBorder;
  ctx.lineWidth = 1;
  ctx.stroke();

  // Accent dot inside eyebrow pill
  ctx.fillStyle = palette.accent;
  ctx.beginPath();
  ctx.arc(padX + 12, eyebrowY + eyebrowH / 2, 3.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = palette.eyebrowText;
  ctx.textBaseline = 'middle';
  ctx.fillText(eyebrowText, padX + 22, eyebrowY + eyebrowH / 2 + 0.5, eyebrowW - 28);

  // Headline
  const headlineSize = isVertical ? 46 : hasStat ? 52 : 60;
  const headlineLineHeight = Math.round(headlineSize * 1.13);
  ctx.font = `700 ${headlineSize}px ${FONT_DISPLAY}`;
  ctx.textBaseline = 'top';
  ctx.fillStyle = palette.textPrimary;
  const headlineLines = wrapTextLines(ctx, scene.headline, textColW, isVertical ? 4 : 3);
  const headlineStartY = eyebrowY + eyebrowH + (isVertical ? 24 : 22) + liftY;

  headlineLines.forEach((line, idx) => {
    ctx.fillText(line, padX, headlineStartY + idx * headlineLineHeight);
  });

  // Accent editorial rule under headline
  const ruleY = headlineStartY + headlineLines.length * headlineLineHeight + (isVertical ? 22 : 20);
  const ruleW = Math.round((isVertical ? 96 : 112) * heroEase);
  drawRoundedRect(ctx, padX, ruleY, Math.max(4, ruleW), 3.5, 2);
  ctx.fillStyle = palette.accent;
  ctx.fill();

  // Subtitle
  const subAlpha = clamp01(subEase) * sceneAlpha;
  ctx.save();
  ctx.globalAlpha = subAlpha;
  const subLift = (1 - subEase) * 18;
  const subtitleSize = isVertical ? 23 : 22;
  const subtitleLineHeight = Math.round(subtitleSize * 1.48);
  ctx.font = `400 ${subtitleSize}px ${FONT_SANS}`;
  ctx.fillStyle = palette.textSecondary;
  const subtitleLines = wrapTextLines(ctx, scene.subtitle, textColW, isVertical ? 4 : 3);
  const subtitleStartY = ruleY + 22 + subLift;

  subtitleLines.forEach((line, idx) => {
    ctx.fillText(line, padX, subtitleStartY + idx * subtitleLineHeight);
  });
  ctx.restore();

  // Optional KPI Metric Card
  if (hasStat && scene.statValue) {
    ctx.save();
    ctx.globalAlpha = clamp01(cardEase) * sceneAlpha;
    const cardLift = (1 - cardEase) * 28;

    let cardX: number;
    let cardY: number;
    let cardW: number;
    let cardH: number;

    if (isVertical) {
      cardW = contentW;
      cardH = 220;
      cardX = padX;
      cardY = Math.min(
        contentBottom - cardH,
        subtitleStartY + subtitleLines.length * subtitleLineHeight + 36,
      ) + cardLift;
    } else {
      cardW = Math.round(contentW * 0.36);
      cardH = Math.min(286, Math.round(contentH * 0.78));
      cardX = width - padX - cardW;
      cardY = contentTop + Math.round((contentH - cardH) * 0.36) + cardLift;
    }

    // Hairline card surface
    drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 14);
    ctx.fillStyle = palette.cardBg;
    ctx.fill();
    ctx.strokeStyle = palette.cardBorder;
    ctx.lineWidth = 1.25;
    ctx.stroke();

    // Top accent bar inside metric card
    drawRoundedRect(ctx, cardX + 24, cardY + 22, 42, 4, 2);
    ctx.fillStyle = palette.accent;
    ctx.fill();

    // Metric eyebrow
    ctx.font = `600 12px ${FONT_MONO}`;
    ctx.fillStyle = palette.textMuted;
    ctx.textBaseline = 'top';
    ctx.fillText('VERIFIED METRIC', cardX + 24, cardY + 38);

    // Big metric value (auto-scaled so long strings fit crisply)
    let statFontSize = isVertical ? 64 : 74;
    ctx.font = `700 ${statFontSize}px ${FONT_DISPLAY}`;
    while (statFontSize > 34 && ctx.measureText(scene.statValue).width > cardW - 48) {
      statFontSize -= 4;
      ctx.font = `700 ${statFontSize}px ${FONT_DISPLAY}`;
    }
    ctx.fillStyle = palette.textPrimary;
    ctx.fillText(scene.statValue, cardX + 24, cardY + 64);

    // Metric label
    if (scene.statLabel) {
      ctx.font = `500 ${isVertical ? 18 : 17}px ${FONT_SANS}`;
      ctx.fillStyle = palette.textSecondary;
      const labelLines = wrapTextLines(ctx, scene.statLabel, cardW - 48, 2);
      const labelStartY = cardY + 64 + statFontSize + 14;
      labelLines.forEach((line, idx) => {
        ctx.fillText(line, cardX + 24, labelStartY + idx * 24);
      });
    }

    // Minimalist deterministic studio bar sparkline at bottom of card
    const barCount = 7;
    const barAreaW = cardW - 48;
    const barGap = 8;
    const barW = (barAreaW - barGap * (barCount - 1)) / barCount;
    const barBaseY = cardY + cardH - 22;
    const maxBarH = 28;
    for (let b = 0; b < barCount; b += 1) {
      const wave = 0.35 + 0.65 * Math.abs(Math.sin((b + 1) * 0.75 + sceneIndex * 0.9));
      const grow = easeOutCubic((localMs - 220 - b * 55) / 480);
      const bh = Math.max(4, Math.round(maxBarH * wave * grow));
      const bx = cardX + 24 + b * (barW + barGap);
      drawRoundedRect(ctx, bx, barBaseY - bh, barW, bh, 3);
      ctx.fillStyle = b === barCount - 1 ? palette.accent : palette.eyebrowBorder;
      ctx.fill();
    }

    ctx.restore();
  } else if (!isVertical) {
    // Minimalist editorial studio rings when no KPI card is shown
    ctx.save();
    ctx.globalAlpha = 0.25 * sceneAlpha;
    const cx = width - padX - 96;
    const cy = contentTop + contentH * 0.45;
    for (let ring = 1; ring <= 3; ring += 1) {
      ctx.strokeStyle = ring === 1 ? palette.accent : palette.cardBorder;
      ctx.lineWidth = ring === 1 ? 1.5 : 1;
      ctx.beginPath();
      ctx.arc(cx, cy, ring * 44 + Math.sin(tSec + ring) * 3, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  ctx.restore(); // end main scene alpha

  // 6. Bottom caption bar (scene.narration)
  const railTop = height - padBottom - railH;
  const captionY = railTop - captionH - 14;

  if (scene.narration) {
    ctx.save();
    ctx.globalAlpha = clamp01(captionEase) * sceneAlpha;
    drawRoundedRect(ctx, padX, captionY, contentW, captionH, 10);
    ctx.fillStyle = palette.captionBg;
    ctx.fill();
    ctx.strokeStyle = palette.captionBorder;
    ctx.lineWidth = 1;
    ctx.stroke();

    // Accent pill marker on left side of caption bar
    drawRoundedRect(ctx, padX + 16, captionY + 18, 4, captionH - 36, 2);
    ctx.fillStyle = palette.accentSecondary;
    ctx.fill();

    const captionFontSize = isVertical ? 18 : 17;
    const captionLineH = Math.round(captionFontSize * 1.42);
    ctx.font = `400 ${captionFontSize}px ${FONT_SANS}`;
    ctx.fillStyle = palette.captionText;
    ctx.textBaseline = 'top';
    const captionLines = wrapTextLines(ctx, scene.narration, contentW - 56, isVertical ? 3 : 2);
    const totalTextH = captionLines.length * captionLineH;
    const textStartY = captionY + Math.round((captionH - totalTextH) / 2);

    captionLines.forEach((line, idx) => {
      ctx.fillText(line, padX + 32, textStartY + idx * captionLineH);
    });
    ctx.restore();
  }

  // 7. Segmented chapter timeline progress rail
  const totalMs = totalStoryboardDurationMs(storyboard);
  const segGap = 6;
  const totalGapW = segGap * Math.max(0, totalScenes - 1);
  const availRailW = contentW - totalGapW;
  const railBarY = railTop + 14;
  const railBarH = 5;

  let railX = padX;
  for (let i = 0; i < storyboard.scenes.length; i += 1) {
    const s = storyboard.scenes[i];
    if (!s) continue;
    const dur = clampSceneDurationMs(s);
    const segW = Math.max(12, (dur / totalMs) * availRailW);

    drawRoundedRect(ctx, railX, railBarY, segW, railBarH, 3);
    ctx.fillStyle = palette.railTrack;
    ctx.fill();

    let fillRatio = 0;
    if (i < sceneIndex) fillRatio = 1;
    else if (i === sceneIndex) fillRatio = resolved.progress;

    if (fillRatio > 0) {
      drawRoundedRect(ctx, railX, railBarY, Math.max(4, segW * fillRatio), railBarH, 3);
      ctx.fillStyle = palette.railFill;
      ctx.fill();
    }
    railX += segW + segGap;
  }

  // Subtle footer metadata above rail right edge
  const footerMeta = `${storyboard.title}  |  ${Math.round(globalProgress * 100)}%`;
  ctx.font = `500 11px ${FONT_MONO}`;
  ctx.fillStyle = palette.textMuted;
  ctx.textBaseline = 'top';
  ctx.fillText(footerMeta, padX, railTop - 2, contentW * 0.8);

  ctx.restore();
}

export function dimensionsForAspectRatio(aspectRatio: ClaudeVideoAspectRatio): {
  width: number;
  height: number;
} {
  return aspectRatio === '9:16' ? { width: 720, height: 1280 } : { width: 1280, height: 720 };
}

/** Draws a crisp hero frame (~1.2s in) and encodes it to a JPEG Blob. */
export async function capturePosterBlob(
  storyboard: ClaudeVideoStoryboard,
  width?: number,
  height?: number,
): Promise<Blob | null> {
  if (typeof document === 'undefined') return null;
  const dims = dimensionsForAspectRatio(storyboard.aspectRatio);
  const targetW = width ?? dims.width;
  const targetH = height ?? dims.height;

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const totalMs = totalStoryboardDurationMs(storyboard);
  const heroMs = Math.min(1200, Math.round(totalMs * 0.2));
  renderStoryboardFrame(ctx, storyboard, heroMs, targetW, targetH);

  return new Promise<Blob | null>((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), 'image/jpeg', 0.9);
    } catch {
      resolve(null);
    }
  });
}

function pickBestMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return 'video/webm';
  }
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp8',
    'video/webm',
    'video/mp4',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return 'video/webm';
}

interface AmbientAudioHandle {
  track: MediaStreamTrack;
  cleanup: () => void;
}

/**
 * Generates a subtle warm harmonic pad + gentle scene-change chimes via WebAudio.
 * Fails silently and returns null if audio is blocked or unsupported.
 */
function createAmbientAudioTrack(
  storyboard: ClaudeVideoStoryboard,
  durationSec: number,
): AmbientAudioHandle | null {
  try {
    const AudioCtx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    const ctx = new AudioCtx();
    const dest = ctx.createMediaStreamDestination();
    const master = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 540;

    const now = ctx.currentTime + 0.05;
    master.gain.setValueAtTime(0.0001, now);
    master.gain.exponentialRampToValueAtTime(0.05, now + 0.9);
    master.gain.setValueAtTime(0.05, Math.max(now + 1.0, now + durationSec - 1.0));
    master.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    filter.connect(master);
    master.connect(dest);

    // Calm C-major-9 harmonic pad (C3, G3, D4, E4)
    const freqs = [130.81, 196.0, 293.66, 329.63];
    const oscs: OscillatorNode[] = [];
    for (const freq of freqs) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      const voiceGain = ctx.createGain();
      voiceGain.gain.value = 0.24;
      osc.connect(voiceGain);
      voiceGain.connect(filter);
      osc.start(now);
      osc.stop(now + durationSec + 0.2);
      oscs.push(osc);
    }

    // Soft chapter chimes on scene transitions
    let cursorSec = 0;
    const chimeNotes = [523.25, 587.33, 659.25, 783.99];
    for (let i = 0; i < storyboard.scenes.length; i += 1) {
      const scene = storyboard.scenes[i];
      if (!scene) continue;
      const startAt = now + cursorSec + 0.08;
      if (startAt < now + durationSec - 0.3) {
        const chime = ctx.createOscillator();
        const chimeGain = ctx.createGain();
        chime.type = 'triangle';
        const noteFreq = chimeNotes[i % chimeNotes.length] ?? 523.25;
        chime.frequency.setValueAtTime(noteFreq, startAt);
        chimeGain.gain.setValueAtTime(0.0001, startAt);
        chimeGain.gain.exponentialRampToValueAtTime(0.032, startAt + 0.06);
        chimeGain.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.7);
        chime.connect(chimeGain);
        chimeGain.connect(dest);
        chime.start(startAt);
        chime.stop(startAt + 0.75);
        oscs.push(chime);
      }
      cursorSec += clampSceneDurationMs(scene) / 1000;
    }

    void ctx.resume().catch(() => {});

    const audioTrack = dest.stream.getAudioTracks()[0];
    if (!audioTrack) {
      void ctx.close().catch(() => {});
      return null;
    }

    return {
      track: audioTrack,
      cleanup: () => {
        for (const osc of oscs) {
          try {
            osc.stop();
          } catch {
            // Already stopped
          }
        }
        try {
          audioTrack.stop();
        } catch {
          // Ignore
        }
        void ctx.close().catch(() => {});
      },
    };
  } catch {
    return null;
  }
}

/**
 * Records the complete storyboard to a real HD video Blob (30fps) plus a crisp JPEG poster.
 * Gracefully degrades to `{ videoBlob: null, posterBlob }` when `MediaRecorder` is unavailable.
 */
export async function recordStoryboardVideo(
  storyboard: ClaudeVideoStoryboard,
  onProgress?: (pct: number, stage: string) => void,
): Promise<RecordedVideoResult> {
  const { width, height } = dimensionsForAspectRatio(storyboard.aspectRatio);
  const rawDurationMs = totalStoryboardDurationMs(storyboard);
  const durationMs = Math.min(MAX_RECORD_MS, Math.max(2000, rawDurationMs));

  onProgress?.(4, 'Capturing HD poster frame');
  const posterBlob = await capturePosterBlob(storyboard, width, height);

  if (typeof document === 'undefined' || typeof MediaRecorder === 'undefined') {
    onProgress?.(100, 'Poster ready');
    return {
      videoBlob: null,
      posterBlob,
      mimeType: 'image/jpeg',
      durationMs,
      width,
      height,
    };
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof canvas.captureStream !== 'function') {
    onProgress?.(100, 'Poster ready');
    return {
      videoBlob: null,
      posterBlob,
      mimeType: 'image/jpeg',
      durationMs,
      width,
      height,
    };
  }

  // Draw initial frame before starting MediaRecorder
  renderStoryboardFrame(ctx, storyboard, 0, width, height);

  const canvasStream = canvas.captureStream(30);
  const audioHandle = createAmbientAudioTrack(storyboard, durationMs / 1000);
  const combinedTracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];
  if (audioHandle) {
    combinedTracks.push(audioHandle.track);
  }
  const stream = new MediaStream(combinedTracks);

  let mimeType = pickBestMimeType();
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond: 3_600_000,
    });
  } catch {
    try {
      mimeType = 'video/webm';
      recorder = new MediaRecorder(stream);
    } catch {
      audioHandle?.cleanup();
      for (const track of canvasStream.getTracks()) track.stop();
      onProgress?.(100, 'Poster ready');
      return {
        videoBlob: null,
        posterBlob,
        mimeType: 'image/jpeg',
        durationMs,
        width,
        height,
      };
    }
  }

  const chunks: Blob[] = [];
  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) {
      chunks.push(event.data);
    }
  };

  const stopPromise = new Promise<Blob | null>((resolve) => {
    recorder.onstop = () => {
      const resolvedMime = recorder.mimeType || mimeType || 'video/webm';
      const blob = chunks.length > 0 ? new Blob(chunks, { type: resolvedMime }) : null;
      resolve(blob);
    };
    recorder.onerror = () => {
      resolve(null);
    };
  });

  recorder.start(250);
  onProgress?.(8, 'Rendering HD video');

  const startWall = performance.now();
  await new Promise<void>((resolve) => {
    let rafId: number | null = null;
    let fallbackTimer: number | null = null;
    let finished = false;

    const finish = () => {
      if (finished) return;
      finished = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (fallbackTimer !== null) window.clearInterval(fallbackTimer);
      renderStoryboardFrame(ctx, storyboard, durationMs, width, height);
      resolve();
    };

    const tick = () => {
      if (finished) return;
      const elapsed = performance.now() - startWall;
      if (elapsed >= durationMs) {
        finish();
        return;
      }
      renderStoryboardFrame(ctx, storyboard, elapsed, width, height);
      const resolvedScene = resolveSceneAtMs(storyboard, elapsed);
      const pct = Math.min(96, Math.max(8, Math.round(8 + (elapsed / durationMs) * 88)));
      onProgress?.(
        pct,
        `Rendering scene ${resolvedScene.sceneIndex + 1} of ${resolvedScene.totalScenes}`,
      );
      rafId = requestAnimationFrame(tick);
    };

    // Keep frames advancing at ~30fps even if the browser tab is backgrounded
    fallbackTimer = window.setInterval(() => {
      if (finished) return;
      const elapsed = performance.now() - startWall;
      if (elapsed >= durationMs) {
        finish();
        return;
      }
      renderStoryboardFrame(ctx, storyboard, elapsed, width, height);
    }, 33);

    rafId = requestAnimationFrame(tick);
  });

  if (recorder.state !== 'inactive') {
    recorder.stop();
  }
  const videoBlob = await stopPromise;

  audioHandle?.cleanup();
  for (const track of canvasStream.getTracks()) {
    track.stop();
  }

  onProgress?.(100, videoBlob ? 'HD video encoded' : 'Poster ready');

  return {
    videoBlob,
    posterBlob,
    mimeType: videoBlob?.type || mimeType,
    durationMs,
    width,
    height,
  };
}
