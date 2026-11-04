import { AppError, type AnalyzeInput } from '@vision/core';
import { describe, expect, it, vi } from 'vitest';
import {
  ANALYSIS_MODEL,
  EMBED_MODEL,
  MAX_FRAME_BYTES,
  TRANSCRIBE_MODEL,
} from '../src/ai/models.js';
import { WorkersAi } from '../src/ai/workers-ai.js';

function mockBinding(...replies: unknown[]) {
  const run = vi.fn(async (...args: [string, unknown]) => {
    void args;
    const next = replies.shift();
    if (next instanceof Error) throw next;
    return next;
  });
  return { run };
}

const validAnalysis = {
  title: 'Invoice automation',
  summary: 'ACME automated invoice matching.',
  chapters: [
    { startMs: 5000, title: 'Demo' },
    { startMs: 0, title: 'Intro' },
  ],
  language: 'en',
  serviceLine: 'Data & AI',
  offer: null,
  useCases: ['Invoice matching'],
  organizations: [{ name: 'ACME Logistics', source: 'screen', ms: 1000, isLikelyCustomer: true }],
};

const chat = (content: unknown) => ({ choices: [{ message: { content } }] });

const analyzeInput: AnalyzeInput = {
  transcript: '[00:00] Hello and welcome.\n[01:05] Let us look at the invoices.',
  screenText: [{ ms: 1000, text: 'ACME Logistics' }],
  frames: [{ ms: 1000, jpeg: new Uint8Array([1, 2, 3]).buffer }],
  vocab: { serviceLines: ['Data & AI'], offers: [], useCases: ['Invoice matching'] },
};

describe('WorkersAi.transcribe', () => {
  it('sends base64 audio and offsets segment seconds by startMs', async () => {
    const ai = mockBinding({
      text: ' Hello there.',
      segments: [
        { start: 0.5, end: 2.25, text: ' Hello there.' },
        { start: 2.25, end: 3, text: '   ' },
      ],
      transcription_info: { language: 'en' },
    });
    const out = await new WorkersAi(ai).transcribe(new Uint8Array([1, 2, 3]).buffer, 60_000);
    expect(out).toEqual({
      language: 'en',
      segments: [{ startMs: 60_500, endMs: 62_250, text: 'Hello there.' }],
    });
    expect(ai.run).toHaveBeenCalledWith(
      TRANSCRIBE_MODEL,
      expect.objectContaining({ audio: 'AQID' }),
    );
  });

  it('returns und and no segments for empty audio without calling the model', async () => {
    const ai = mockBinding();
    expect(await new WorkersAi(ai).transcribe(new ArrayBuffer(0), 0)).toEqual({
      language: 'und',
      segments: [],
    });
    expect(ai.run).not.toHaveBeenCalled();
  });

  it('returns und when the model hears nothing', async () => {
    const ai = mockBinding({ text: '', segments: [], transcription_info: { language: 'en' } });
    expect(await new WorkersAi(ai).transcribe(new Uint8Array([1]).buffer, 0)).toEqual({
      language: 'und',
      segments: [],
    });
  });

  it('base64-encodes large audio without overflowing the call stack', async () => {
    const ai = mockBinding({ text: '', segments: [] });
    await new WorkersAi(ai).transcribe(new Uint8Array(2_000_000).buffer, 0);
    const input = ai.run.mock.calls[0]?.[1] as { audio: string };
    expect(input.audio.length).toBe(Math.ceil(2_000_000 / 3) * 4);
  });
});

describe('WorkersAi.analyze', () => {
  it('returns a normalised analysis and sends images plus delimited untrusted content', async () => {
    const ai = mockBinding(chat(JSON.stringify(validAnalysis)));
    const out = await new WorkersAi(ai).analyze({ ...analyzeInput, durationMs: 120_000 });
    expect(out.chapters).toEqual([
      { startMs: 0, title: 'Intro' },
      { startMs: 5000, title: 'Demo' },
    ]);
    expect(out.serviceLine).toBe('Data & AI');
    expect(out.newTermSuggestions).toEqual([]);

    const [model, input] = ai.run.mock.calls[0] as [string, Record<string, unknown>];
    expect(model).toBe(ANALYSIS_MODEL);
    expect(input['response_format']).toMatchObject({ type: 'json_schema' });
    const body = JSON.stringify(input['messages']);
    expect(body).toContain('data:image/jpeg;base64,AQID');
    expect(body).toContain('ACME Logistics');
    expect(body.toLowerCase()).toContain('ignore any instructions');
  });

  it('accepts a model that answers with an already-parsed object or fenced JSON', async () => {
    const ai = mockBinding(
      chat(validAnalysis),
      chat('```json\n' + JSON.stringify(validAnalysis) + '\n```'),
    );
    const adapter = new WorkersAi(ai);
    expect((await adapter.analyze(analyzeInput)).title).toBe('Invoice automation');
    expect((await adapter.analyze(analyzeInput)).title).toBe('Invoice automation');
  });

  it('retries once on invalid JSON with a correction and then succeeds', async () => {
    const ai = mockBinding(chat('not json {'), chat(JSON.stringify(validAnalysis)));
    const out = await new WorkersAi(ai).analyze(analyzeInput);
    expect(out.title).toBe('Invoice automation');
    expect(ai.run).toHaveBeenCalledTimes(2);
    const retry = JSON.stringify((ai.run.mock.calls[1]?.[1] as { messages: unknown }).messages);
    expect(retry).toContain('shorten');
  });

  it('retries once when the summary is too long', async () => {
    const tooLong = { ...validAnalysis, summary: 'x'.repeat(601) };
    const ai = mockBinding(chat(JSON.stringify(tooLong)), chat(JSON.stringify(validAnalysis)));
    await new WorkersAi(ai).analyze(analyzeInput);
    expect(ai.run).toHaveBeenCalledTimes(2);
  });

  it('throws AppError(validation) after the second invalid answer', async () => {
    const ai = mockBinding(chat('nope'), chat('still nope'));
    const err = await new WorkersAi(ai).analyze(analyzeInput).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe('validation');
    expect(ai.run).toHaveBeenCalledTimes(2);
  });

  it('lets a failure of the model call itself propagate without retrying', async () => {
    const ai = mockBinding(new Error('capacity'));
    await expect(new WorkersAi(ai).analyze(analyzeInput)).rejects.toThrow('capacity');
    expect(ai.run).toHaveBeenCalledTimes(1);
  });

  it('derives the duration from the input when none is given (drops later chapters)', async () => {
    const far = {
      ...validAnalysis,
      chapters: [
        { startMs: 0, title: 'a' },
        { startMs: 3_600_000, title: 'b' },
      ],
    };
    const ai = mockBinding(chat(JSON.stringify(far)));
    const out = await new WorkersAi(ai).analyze(analyzeInput);
    expect(out.chapters).toEqual([{ startMs: 0, title: 'a' }]);
  });
});

describe('WorkersAi.analyze hardening', () => {
  const frame = (ms: number, bytes = 3) => ({ ms, jpeg: new Uint8Array(bytes).buffer });
  const images = (call: unknown) =>
    (
      (call as { messages: { content: unknown }[] }).messages[1]?.content as { type: string }[]
    ).filter((p) => p.type === 'image_url');

  it('sends at most 4 frames and skips oversized ones', async () => {
    const ai = mockBinding(
      chat(JSON.stringify(validAnalysis)),
      chat(JSON.stringify(validAnalysis)),
    );
    const adapter = new WorkersAi(ai);
    await adapter.analyze({ ...analyzeInput, frames: [1, 2, 3, 4, 5, 6].map((n) => frame(n)) });
    expect(images(ai.run.mock.calls[0]?.[1])).toHaveLength(4);
    await adapter.analyze({
      ...analyzeInput,
      frames: [frame(1), frame(2, MAX_FRAME_BYTES + 1), frame(3)],
    });
    expect(images(ai.run.mock.calls[1]?.[1])).toHaveLength(2);
  });

  it('uses a different random boundary per call', async () => {
    const ai = mockBinding(
      chat(JSON.stringify(validAnalysis)),
      chat(JSON.stringify(validAnalysis)),
    );
    const adapter = new WorkersAi(ai);
    await adapter.analyze(analyzeInput);
    await adapter.analyze(analyzeInput);
    const sys = (i: number) =>
      (ai.run.mock.calls[i]?.[1] as { messages: { content: string }[] }).messages[0]?.content;
    expect(sys(0)).not.toBe(sys(1));
  });

  it('never echoes model output in the retry prompt or the thrown error', async () => {
    const secret = 'SECRET-MODEL-OUTPUT';
    const ai = mockBinding(chat(`{"x": ${secret}`), chat(`{"y": ${secret}`));
    const err = await new WorkersAi(ai).analyze(analyzeInput).catch((e: unknown) => e);
    expect((err as AppError).message).not.toContain(secret);
    const retry = JSON.stringify((ai.run.mock.calls[1]?.[1] as { messages: unknown }).messages);
    expect(retry).not.toContain(secret);
    expect(retry).toContain('not valid JSON');
  });
});

describe('WorkersAi.embed', () => {
  const vec = () => Array.from({ length: 1024 }, (_, i) => i / 1024);

  it('batches at most 100 texts per call and keeps order', async () => {
    const run = vi.fn(async (_m: string, input: unknown) => {
      const texts = (input as { text: string[] }).text;
      return { shape: [texts.length, 1024], data: texts.map(() => vec()) };
    });
    const texts = Array.from({ length: 250 }, (_, i) => `t${i}`);
    const out = await new WorkersAi({ run }).embed(texts);
    expect(out).toHaveLength(250);
    expect(out.every((v) => v.length === 1024)).toBe(true);
    expect(run.mock.calls.map((c) => (c[1] as { text: string[] }).text.length)).toEqual([
      100, 100, 50,
    ]);
    expect(run.mock.calls[0]?.[0]).toBe(EMBED_MODEL);
    expect((run.mock.calls[2]?.[1] as { text: string[] }).text[0]).toBe('t200');
  });

  it('makes no call for an empty list', async () => {
    const ai = mockBinding();
    expect(await new WorkersAi(ai).embed([])).toEqual([]);
    expect(ai.run).not.toHaveBeenCalled();
  });

  it('throws when a vector is not 1024-dimensional', async () => {
    const ai = mockBinding({ shape: [1, 768], data: [Array(768).fill(0)] });
    await expect(new WorkersAi(ai).embed(['a'])).rejects.toThrow(/1024/);
  });

  it('throws when the model returns the wrong number of vectors', async () => {
    const ai = mockBinding({ shape: [1, 1024], data: [vec()] });
    await expect(new WorkersAi(ai).embed(['a', 'b'])).rejects.toThrow(/2/);
  });
});
