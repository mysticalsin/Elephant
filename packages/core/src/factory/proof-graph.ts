/**
 * Wave 4 Proof Graph, Localization & Redaction Engines:
 * - #26 Living Proof Graph + #32 Automated Contradiction Detector
 * - #27 Multi-Language Localization & Dubbing Manifests (en/fr/de/es/ja)
 * - #28 Automated PII, Logo & Screen-Blur Redaction Track + FFmpeg filter graph
 */

export interface ProofClaimRecord {
  id: string;
  metricKey: string;
  metricValue: string;
  metricUnit: string;
  claimText: string;
  status: 'current' | 'stale' | 'superseded';
}

export interface DetectedContradiction {
  metricKey: string;
  claimAId: string;
  claimBId: string;
  summary: string;
  severity: 'high' | 'medium' | 'low';
}

function parseNumeric(raw: string): number | null {
  const cleaned = raw.replace(/[,$\s%]/g, '');
  const m = /-?\d+(?:\.\d+)?/.exec(cleaned);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

/** Detects conflicting current claims sharing the same metricKey (#26, #32). */
export function detectClaimContradictions(
  claims: readonly ProofClaimRecord[],
): DetectedContradiction[] {
  const active = claims.filter((c) => c.status === 'current');
  const byKey = new Map<string, ProofClaimRecord[]>();
  for (const c of active) {
    const key = c.metricKey.trim().toLowerCase();
    if (!key) continue;
    const list = byKey.get(key) ?? [];
    list.push(c);
    byKey.set(key, list);
  }

  const results: DetectedContradiction[] = [];
  for (const [metricKey, group] of byKey.entries()) {
    if (group.length < 2) continue;
    const base = group[0]!;
    for (let i = 1; i < group.length; i++) {
      const other = group[i]!;
      const normA = base.metricValue.trim().toLowerCase();
      const normB = other.metricValue.trim().toLowerCase();
      if (normA === normB) continue;

      const numA = parseNumeric(normA);
      const numB = parseNumeric(normB);
      let severity: DetectedContradiction['severity'] = 'medium';
      if (numA !== null && numB !== null) {
        const denom = Math.max(Math.abs(numA), Math.abs(numB), 1);
        const diffRatio = Math.abs(numA - numB) / denom;
        if (diffRatio < 0.01) continue;
        severity = diffRatio >= 0.2 ? 'high' : 'medium';
      }

      results.push({
        metricKey,
        claimAId: base.id,
        claimBId: other.id,
        summary: `Conflicting values for "${metricKey}": "${base.metricValue}${base.metricUnit}" vs "${other.metricValue}${other.metricUnit}".`,
        severity,
      });
    }
  }
  return results;
}

export type SupportedLocale = 'en' | 'fr' | 'de' | 'es' | 'ja';

const LOCALE_LABELS: Record<SupportedLocale, { name: string; voice: string; prefix: string }> = {
  en: { name: 'English', voice: 'en-US-Neural-Executive', prefix: '' },
  fr: { name: 'Français', voice: 'fr-FR-Neural-Executive', prefix: '[FR] ' },
  de: { name: 'Deutsch', voice: 'de-DE-Neural-Executive', prefix: '[DE] ' },
  es: { name: 'Español', voice: 'es-ES-Neural-Executive', prefix: '[ES] ' },
  ja: { name: '日本語', voice: 'ja-JP-Neural-Executive', prefix: '[JA] ' },
};

const DICTIONARY: Record<SupportedLocale, Record<string, string>> = {
  en: {},
  fr: {
    'deal room': 'salle de négociation',
    'case study': 'étude de cas',
    'security': 'sécurité',
    'overview': 'aperçu',
    'automation': 'automatisation',
    'invoice': 'facture',
  },
  de: {
    'deal room': 'Deal-Raum',
    'case study': 'Fallstudie',
    'security': 'Sicherheit',
    'overview': 'Überblick',
    'automation': 'Automatisierung',
    'invoice': 'Rechnung',
  },
  es: {
    'deal room': 'sala de acuerdos',
    'case study': 'caso de éxito',
    'security': 'seguridad',
    'overview': 'resumen',
    'automation': 'automatización',
    'invoice': 'factura',
  },
  ja: {
    'deal room': 'ディールルーム',
    'case study': '導入事例',
    'security': 'セキュリティ',
    'overview': '概要',
    'automation': '自動化',
    'invoice': '請求書',
  },
};

function localizeText(text: string, locale: SupportedLocale): string {
  if (locale === 'en') return text;
  let out = text;
  for (const [enTerm, localTerm] of Object.entries(DICTIONARY[locale])) {
    out = out.replace(new RegExp(`\\b${enTerm}\\b`, 'gi'), localTerm);
  }
  return `${LOCALE_LABELS[locale].prefix}${out}`;
}

/** Generates localized title, summary, WebVTT caption track, and voiceover dubbing manifest (#27). */
export function buildLocalizedAsset(input: {
  title: string;
  summary: string;
  locale: SupportedLocale;
  cues?: ReadonlyArray<{ startMs: number; endMs: number; text: string }> | undefined;
}): {
  locale: SupportedLocale;
  languageName: string;
  translatedTitle: string;
  translatedSummary: string;
  captionsVtt: string;
  dubbingManifest: {
    locale: SupportedLocale;
    voiceProfile: string;
    lipSyncRecommended: boolean;
    segments: Array<{ startMs: number; endMs: number; text: string }>;
  };
} {
  const meta = LOCALE_LABELS[input.locale];
  const translatedTitle = localizeText(input.title, input.locale);
  const translatedSummary = localizeText(input.summary, input.locale);
  const segments = (input.cues && input.cues.length > 0
    ? input.cues
    : [{ startMs: 0, endMs: 10_000, text: input.summary || input.title }]
  ).map((c) => ({
    startMs: c.startMs,
    endMs: c.endMs,
    text: localizeText(c.text, input.locale),
  }));

  const vttLines = ['WEBVTT', `Language: ${input.locale}`, ''];
  segments.forEach((seg, idx) => {
    const fmt = (ms: number) => {
      const s = Math.floor(ms / 1000);
      const m = Math.floor(s / 60);
      const h = Math.floor(m / 60);
      return `${String(h).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
    };
    vttLines.push(`${idx + 1}`, `${fmt(seg.startMs)} --> ${fmt(seg.endMs)}`, seg.text, '');
  });

  return {
    locale: input.locale,
    languageName: meta.name,
    translatedTitle,
    translatedSummary,
    captionsVtt: vttLines.join('\n'),
    dubbingManifest: {
      locale: input.locale,
      voiceProfile: meta.voice,
      lipSyncRecommended: input.locale !== 'en',
      segments,
    },
  };
}

export interface RedactionBox {
  label: string;
  reason: 'pii' | 'logo' | 'secret' | 'customer_name';
  startMs: number;
  endMs: number;
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
}

export interface AudioBleep {
  label: string;
  startMs: number;
  endMs: number;
}

const PII_PATTERNS: ReadonlyArray<{ label: string; reason: RedactionBox['reason']; regex: RegExp }> = [
  { label: 'Email address', reason: 'pii', regex: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi },
  { label: 'API token / Secret', reason: 'secret', regex: /\b(?:sk_live_|ghp_|AKIA|Bearer\s+[A-Za-z0-9._-]{12,})/g },
  { label: 'Phone / IBAN', reason: 'pii', regex: /\b(?:\+?\d[\d\s-]{8,14}\d|[A-Z]{2}\d{2}[A-Z0-9]{11,26})\b/g },
];

/** Converts OCR/speech detections + PII regex hits into blur boxes, audio bleeps & FFmpeg filter graph (#28). */
export function buildRedactionTrack(input: {
  detections: ReadonlyArray<{
    text: string;
    source: 'speech' | 'screen';
    startMs: number;
    endMs?: number | undefined;
    reason?: RedactionBox['reason'] | undefined;
  }>;
}): {
  blurBoxes: RedactionBox[];
  audioBleeps: AudioBleep[];
  ffmpegFilterGraph: string;
} {
  const blurBoxes: RedactionBox[] = [];
  const audioBleeps: AudioBleep[] = [];

  for (const det of input.detections) {
    const startMs = Math.max(0, det.startMs);
    const endMs = Math.max(startMs + 1500, det.endMs ?? startMs + 2500);
    let reason: RedactionBox['reason'] = det.reason ?? 'customer_name';
    for (const pat of PII_PATTERNS) {
      pat.regex.lastIndex = 0;
      if (pat.regex.test(det.text)) {
        reason = pat.reason;
        break;
      }
    }

    if (det.source === 'screen') {
      blurBoxes.push({
        label: det.text.slice(0, 60),
        reason,
        startMs,
        endMs,
        xPct: 10,
        yPct: 12,
        wPct: 28,
        hPct: 10,
      });
    } else {
      audioBleeps.push({
        label: det.text.slice(0, 60),
        startMs,
        endMs,
      });
    }
  }

  const videoFilters = blurBoxes.map((b) => {
    const t0 = (b.startMs / 1000).toFixed(2);
    const t1 = (b.endMs / 1000).toFixed(2);
    return `drawbox=x=iw*${(b.xPct / 100).toFixed(2)}:y=ih*${(b.yPct / 100).toFixed(2)}:w=iw*${(b.wPct / 100).toFixed(2)}:h=ih*${(b.hPct / 100).toFixed(2)}:color=black@0.95:t=fill:enable='between(t,${t0},${t1})'`;
  });

  const audioFilters = audioBleeps.map((a) => {
    const t0 = (a.startMs / 1000).toFixed(2);
    const t1 = (a.endMs / 1000).toFixed(2);
    return `volume=enable='between(t,${t0},${t1})':volume=0`;
  });

  const parts: string[] = [];
  if (videoFilters.length > 0) parts.push(`[0:v]${videoFilters.join(',')}[vout]`);
  if (audioFilters.length > 0) parts.push(`[0:a]${audioFilters.join(',')}[aout]`);

  return {
    blurBoxes,
    audioBleeps,
    ffmpegFilterGraph: parts.join('; ') || 'null',
  };
}
