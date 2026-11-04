import {
  analysisJsonSchema,
  AppError,
  buildAnalysisSystemPrompt,
  buildAnalysisUserText,
  correctionPrompt,
  normalizeAnalysis,
  rawAnalysisSchema,
  type Ai,
  type Analysis,
  type AnalyzeInput,
  type Transcription,
} from '@vision/core';
import {
  ANALYSIS_MODEL,
  EMBED_BATCH_SIZE,
  EMBED_DIMENSIONS,
  EMBED_MODEL,
  MAX_FRAME_BYTES,
  MAX_FRAMES,
  TRANSCRIBE_MODEL,
} from './models.js';

/** The slice of the Workers AI binding this adapter uses (`env.AI` satisfies it; tests pass a mock). */
export interface WorkersAiBinding {
  run(model: string, input: unknown): Promise<unknown>;
}

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const step = 0x8000; // keeps String.fromCharCode's argument list small
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

/** Latest time mentioned in the input; the fallback duration when the caller gives none. */
function observedDurationMs(input: AnalyzeInput): number {
  let max = 0;
  for (const m of input.transcript.matchAll(/^\[(\d+):(\d{2})\]/gm)) {
    max = Math.max(max, (Number(m[1]) * 60 + Number(m[2])) * 1000);
  }
  for (const s of input.screenText) max = Math.max(max, s.ms);
  for (const f of input.frames) max = Math.max(max, f.ms);
  return max;
}

/** Pulls the JSON answer out of a chat-completions (or `{response}`) reply; throws on anything unusable. */
function extractJson(result: unknown): unknown {
  let content: unknown = result;
  if (isRecord(result)) {
    const choices = result['choices'];
    const first = Array.isArray(choices) ? choices[0] : undefined;
    const message = isRecord(first) ? first['message'] : undefined;
    if (isRecord(message)) content = message['content'];
    else if ('response' in result) content = result['response'];
  }
  if (typeof content !== 'string') {
    if (isRecord(content)) return content;
    throw new Error('the model returned no content');
  }
  const text = content
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  return JSON.parse(text);
}

export class WorkersAi implements Ai {
  constructor(private readonly ai: WorkersAiBinding) {}

  async transcribe(audio: ArrayBuffer, startMs: number): Promise<Transcription> {
    const none: Transcription = { language: 'und', segments: [] };
    if (audio.byteLength === 0) return none;

    const out = await this.ai.run(TRANSCRIBE_MODEL, {
      audio: toBase64(audio),
      task: 'transcribe',
      vad_filter: true,
    });
    if (!isRecord(out)) return none;

    const segments: Transcription['segments'] = [];
    const raw = Array.isArray(out['segments']) ? out['segments'] : [];
    for (const s of raw) {
      if (!isRecord(s) || typeof s['text'] !== 'string' || typeof s['start'] !== 'number') continue;
      const text = s['text'].trim();
      if (text === '') continue;
      const end = typeof s['end'] === 'number' ? s['end'] : s['start'];
      segments.push({
        startMs: startMs + Math.round(s['start'] * 1000),
        endMs: startMs + Math.round(end * 1000),
        text,
      });
    }
    if (segments.length === 0) return none;

    const info = out['transcription_info'];
    const lang = isRecord(info) && typeof info['language'] === 'string' ? info['language'] : '';
    return { language: lang.trim().toLowerCase() || 'und', segments };
  }

  async analyze(input: AnalyzeInput): Promise<Analysis> {
    const durationMs = input.durationMs ?? observedDurationMs(input);
    const frames = input.frames
      .filter((f) => f.jpeg.byteLength <= MAX_FRAME_BYTES)
      .slice(0, MAX_FRAMES);
    const boundary = crypto.randomUUID();
    const userContent = [
      { type: 'text', text: buildAnalysisUserText({ ...input, frames }, durationMs, boundary) },
      ...frames.map((f) => ({
        type: 'image_url',
        image_url: { url: `data:image/jpeg;base64,${toBase64(f.jpeg)}` },
      })),
    ];
    const messages: { role: string; content: unknown }[] = [
      { role: 'system', content: buildAnalysisSystemPrompt(boundary) },
      { role: 'user', content: userContent },
    ];

    let problem: string;
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await this.ai.run(ANALYSIS_MODEL, {
        messages,
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'video_analysis', schema: analysisJsonSchema },
        },
        reasoning_effort: 'none',
        max_tokens: 2048,
        temperature: 0,
      });
      try {
        const parsed = rawAnalysisSchema.safeParse(extractJson(result));
        if (parsed.success) return normalizeAnalysis(parsed.data, input.vocab, durationMs);
        // Only structured validation messages (never model output) go into the next prompt.
        problem = parsed.error.issues
          .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
          .join('; ')
          .slice(0, 300);
      } catch {
        problem = 'the answer was not valid JSON';
      }
      if (attempt === 0) messages.push({ role: 'user', content: correctionPrompt(problem) });
    }
    throw new AppError('validation', 'The AI analysis was not valid after a retry');
  }

  async embed(texts: string[]): Promise<number[][]> {
    const vectors: number[][] = [];
    for (let i = 0; i < texts.length; i += EMBED_BATCH_SIZE) {
      const batch = texts.slice(i, i + EMBED_BATCH_SIZE);
      const out = await this.ai.run(EMBED_MODEL, { text: batch });
      const data = isRecord(out) ? out['data'] : undefined;
      if (!Array.isArray(data) || data.length !== batch.length) {
        throw new Error(
          `Embedding model returned ${Array.isArray(data) ? data.length : 'no'} vectors for ${batch.length} texts`,
        );
      }
      for (const v of data) {
        if (!Array.isArray(v) || v.length !== EMBED_DIMENSIONS) {
          throw new Error(
            `Embedding must be ${EMBED_DIMENSIONS}-dimensional, got ${Array.isArray(v) ? v.length : typeof v}`,
          );
        }
        vectors.push(v as number[]);
      }
    }
    return vectors;
  }
}
