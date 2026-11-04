/**
 * Workers AI model ids. Verified 2026-11-03 against developers.cloudflare.com (no Cloudflare login available;
 * Task 28 re-verifies each with `wrangler ai models`).
 *
 * TRANSCRIBE_MODEL: whisper-large-v3-turbo
 *   Docs: https://developers.cloudflare.com/workers-ai/models/whisper-large-v3-turbo/
 *   Input: `audio` is a base64 string (or {body, contentType}); optional `task`, `language`, `vad_filter`,
 *   `initial_prompt`, `prefix`, `beam_size`, `condition_on_previous_text`, ... We send base64 + `vad_filter`
 *   and let the model detect the language.
 *   Output: `{ text, word_count, segments: [{start, end, text, ...}], vtt, transcription_info: {language,
 *   language_probability, duration, duration_after_vad} }`; segment `start`/`end` are SECONDS from the chunk start.
 *
 * EMBED_MODEL: bge-m3
 *   Docs: https://developers.cloudflare.com/workers-ai/models/bge-m3/
 *   Input: `{ text: string | string[] }` (batch = array). 1024-d output confirmed by the AI Search supported-models
 *   table (https://developers.cloudflare.com/ai-search/configuration/models/supported-models/). The page states
 *   no maximum batch size, so we cap at 100 texts per call (EMBED_BATCH_SIZE) as the plan requires. Output is
 *   `{ shape: [n, 1024], data: number[][] }`; the adapter asserts both count and dimension.
 *
 * ANALYSIS_MODEL: kimi-k2.6 (Moonshot AI, Cloudflare-hosted, vision + structured outputs)
 *   Docs: https://developers.cloudflare.com/workers-ai/models/kimi-k2.6/
 *   The catalogue lists it with "Vision" and "structured outputs". Input is OpenAI chat-completions shaped:
 *   `messages` with content parts `{type:'text'}` and `{type:'image_url', image_url:{url:'data:image/jpeg;base64,...'}}`,
 *   and `response_format: {type:'json_schema', json_schema:{...}}` as in JSON Mode
 *   (https://developers.cloudflare.com/workers-ai/features/json-mode/). The model page does NOT spell out the
 *   image part or the json_schema variant, so those two shapes are taken from the OpenAI-compatible convention
 *   and must be confirmed on first real call (Task 28). `reasoning_effort: 'none'` (documented on the page)
 *   turns thinking off. Output follows chat completions: `choices[0].message.content`. The adapter also accepts
 *   a `response` field and an already-parsed object, so either Workers AI response style works.
 *   Fallback if images or json_schema are rejected: change ANALYSIS_MODEL to a JSON-mode text model such as
 *   `@cf/meta/llama-3.3-70b-instruct-fp8-fast` (listed on the JSON Mode page) and send no frames (screen OCR
 *   text only); nothing else in the adapter changes except `frames` being ignored.
 */
export const TRANSCRIBE_MODEL = '@cf/openai/whisper-large-v3-turbo';
export const EMBED_MODEL = '@cf/baai/bge-m3';
export const ANALYSIS_MODEL = '@cf/moonshotai/kimi-k2.6';

export const EMBED_BATCH_SIZE = 100;
export const EMBED_DIMENSIONS = 1024;

/** Keyframes sent to the analysis model: at most this many, each at most this many bytes (larger ones are skipped). */
export const MAX_FRAMES = 4;
export const MAX_FRAME_BYTES = 1.5 * 1024 * 1024;
