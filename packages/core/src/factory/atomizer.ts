/**
 * Wave 4 Content Factory:
 * - #5 Social & Ad Clip Atomizer (9:16 / 1:1 / 16:9 + WebVTT/SRT captions + LinkedIn copy via linkedin-skills)
 * - #6 AI Testimonial & Case Study Press Kit Builder
 * - #33 Dynamic Story Remixing ("Smart Reels" virtual chapter playlists)
 */

export type AspectRatio = '9:16' | '1:1' | '16:9';

export interface ClipTranscriptSegment {
  startMs: number;
  endMs: number;
  text: string;
}

export interface AtomizedClip {
  aspectRatio: AspectRatio;
  startMs: number;
  endMs: number;
  durationSec: number;
  ffmpegCrop: string;
  captionsVtt: string;
  captionsSrt: string;
  hookFormula: string;
  linkedinPost: string;
  adCopy: string;
}

function pad(n: number, len = 2): string {
  return String(Math.floor(Math.max(0, n))).padStart(len, '0');
}

function formatVttTime(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const rem = Math.floor(ms % 1000);
  return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(rem, 3)}`;
}

function formatSrtTime(ms: number): string {
  return formatVttTime(ms).replace('.', ',');
}

export function ffmpegCropForAspect(aspect: AspectRatio): string {
  if (aspect === '9:16') return "crop=ih*9/16:ih:(iw-ih*9/16)/2:0,scale=1080:1920";
  if (aspect === '1:1') return "crop=min(iw\\,ih):min(iw\\,ih):(iw-min(iw\\,ih))/2:(ih-min(iw\\,ih))/2,scale=1080:1080";
  return 'scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2';
}

export function atomizeVideoClip(input: {
  title: string;
  aspectRatio: AspectRatio;
  startMs: number;
  endMs: number;
  transcript: readonly ClipTranscriptSegment[];
  customerName?: string | undefined;
  ctaUrl?: string | undefined;
}): AtomizedClip {
  const startMs = Math.max(0, Math.round(input.startMs));
  const endMs = Math.max(startMs + 1000, Math.round(input.endMs));
  const slice = input.transcript.filter((s) => s.endMs >= startMs && s.startMs <= endMs);
  const cues: ClipTranscriptSegment[] =
    slice.length > 0
      ? slice.map((s) => ({
          startMs: Math.max(0, s.startMs - startMs),
          endMs: Math.max(500, Math.min(endMs, s.endMs) - startMs),
          text: s.text.trim(),
        }))
      : [{ startMs: 0, endMs: endMs - startMs, text: input.title }];

  const vttLines = ['WEBVTT', ''];
  const srtLines: string[] = [];
  cues.forEach((cue, idx) => {
    vttLines.push(`${idx + 1}`, `${formatVttTime(cue.startMs)} --> ${formatVttTime(cue.endMs)}`, cue.text, '');
    srtLines.push(`${idx + 1}`, `${formatSrtTime(cue.startMs)} --> ${formatSrtTime(cue.endMs)}`, cue.text, '');
  });

  const quote = cues.map((c) => c.text).join(' ').slice(0, 260).trim();
  const metricMatch =
    /\b\d+(?:\.\d+)?(?:\s*%|\s*(?:x|hours?|mins?|minutes?|seconds?|days?|M|K)\b)/i.exec(quote);
  const hookFormula = metricMatch ? 'F2: Number-Led Proof Receipt' : 'F4: Specific Moment Cold-Open';
  const subject = input.customerName?.trim() || 'an enterprise operations team';
  const hookLine = metricMatch
    ? `${metricMatch[0]} changed how ${subject} runs weekly delivery.`
    : `Inside how ${subject} solved ${input.title.toLowerCase()}.`;

  // Follows linkedin-skills voice rules: short sentences, no AI hype words, no em-dash spam
  const linkedinPost = [
    hookLine,
    '',
    `"${quote}"`,
    '',
    `Captured straight from the verified customer recording (${Math.round((endMs - startMs) / 1000)}s clip, ${input.aspectRatio}).`,
    input.ctaUrl ? `Watch the full proof room: ${input.ctaUrl}` : 'Ask us for the full walkthrough.',
  ].join('\n');

  const adCopy = `${hookLine} Watch the ${Math.round((endMs - startMs) / 1000)}s proof clip from ${subject}.`;

  return {
    aspectRatio: input.aspectRatio,
    startMs,
    endMs,
    durationSec: Math.round((endMs - startMs) / 1000),
    ffmpegCrop: ffmpegCropForAspect(input.aspectRatio),
    captionsVtt: vttLines.join('\n'),
    captionsSrt: srtLines.join('\n'),
    hookFormula,
    linkedinPost,
    adCopy,
  };
}

export interface PressKitResult {
  briefMarkdown: string;
  carouselSlides: Array<{ slide: number; headline: string; body: string }>;
  coldEmails: Array<{ step: number; subject: string; body: string }>;
  battlecardMarkdown: string;
}

/** Generates a full multi-format Case Study & Press Kit from verified proof (#6). */
export function buildCaseStudyPressKit(input: {
  title: string;
  customerName: string;
  industry: string;
  challenge: string;
  solution: string;
  metrics: readonly string[];
  quote: string;
}): PressKitResult {
  const metrics = input.metrics.length > 0 ? input.metrics : ['Verified operational cycle reduction'];
  const industry = input.industry.trim() || 'Enterprise';

  const briefMarkdown = [
    `# Case Study: ${input.title}`,
    `**Customer:** ${input.customerName} (${industry})`,
    '',
    '## Executive Challenge',
    input.challenge,
    '',
    '## Solution Deployed',
    input.solution,
    '',
    '## Verified Outcomes',
    ...metrics.map((m) => `- ${m}`),
    '',
    '## Direct Stakeholder Quote',
    `> "${input.quote}"`,
  ].join('\n');

  const carouselSlides = [
    { slide: 1, headline: input.title, body: `How ${input.customerName} transformed ${industry} workflows.` },
    { slide: 2, headline: 'The Bottleneck', body: input.challenge },
    { slide: 3, headline: 'What Changed', body: input.solution },
    { slide: 4, headline: 'Verified Results', body: metrics.join(' · ') },
    { slide: 5, headline: 'In Their Words', body: `"${input.quote}"` },
  ];

  // Plain-text cold email sequence compliant with sellbird email_frameworks.md (no banned hype/bullets/em-dashes)
  const coldEmails = [
    {
      step: 1,
      subject: `${input.customerName} ${industry.toLowerCase()} benchmark`,
      body: `We recently documented how ${input.customerName} tackled ${input.challenge.toLowerCase()}.\n\nOutcome: ${metrics[0]}.\n\nHappy to share the 90 second walkthrough clip if relevant to your roadmap this quarter.`,
    },
    {
      step: 2,
      subject: `Quick follow-up on ${input.title.toLowerCase()}`,
      body: `One detail from the ${input.customerName} rollout stood out: ${input.solution}.\n\nWould the 2-page technical brief help your team compare options?`,
    },
    {
      step: 3,
      subject: `Closing the loop`,
      body: `Last note from me on the ${input.customerName} proof kit. If this moves onto next quarter's priorities, reply anytime and I will send the updated room link.`,
    },
  ];

  const battlecardMarkdown = [
    `## Proof-Backed Win Story: ${input.customerName}`,
    `- **When to deploy:** ${industry} deals facing "${input.challenge}"`,
    `- **Hard proof points:** ${metrics.join('; ')}`,
    `- **Buyer quote:** "${input.quote}"`,
  ].join('\n');

  return { briefMarkdown, carouselSlides, coldEmails, battlecardMarkdown };
}

export interface SmartReelSegmentInput {
  videoId: string;
  videoTitle: string;
  chapterTitle: string;
  startMs: number;
  endMs: number;
}

export interface SmartReelManifest {
  segments: Array<SmartReelSegmentInput & { position: number; durationMs: number; offsetMs: number }>;
  totalDurationMs: number;
  cueSheetVtt: string;
}

/** Stitches multi-video chapter segments into a virtual "Smart Reel" playlist (#33). */
export function buildSmartReel(segments: readonly SmartReelSegmentInput[]): SmartReelManifest {
  let cursor = 0;
  const normalized = segments.map((s, idx) => {
    const durationMs = Math.max(1000, Math.round(s.endMs - s.startMs));
    const offsetMs = cursor;
    cursor += durationMs;
    return {
      ...s,
      position: idx,
      durationMs,
      offsetMs,
    };
  });

  const vtt = ['WEBVTT', ''];
  normalized.forEach((seg, idx) => {
    vtt.push(
      `${idx + 1}`,
      `${formatVttTime(seg.offsetMs)} --> ${formatVttTime(seg.offsetMs + seg.durationMs)}`,
      `${seg.chapterTitle} (${seg.videoTitle})`,
      '',
    );
  });

  return {
    segments: normalized,
    totalDurationMs: cursor,
    cueSheetVtt: vtt.join('\n'),
  };
}
