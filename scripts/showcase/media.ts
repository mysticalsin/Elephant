// Poster frames and short HLS clips for the demo videos: Mantu-palette artwork rendered in Chromium, then turned into
// a silent clip with ffmpeg. The fake media provider gives every upload the same clip, so the script swaps these in.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Browser } from '@playwright/test';
import { PALETTES, type IconName, type Palette } from './content.ts';

const STROKE =
  'fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"';

/** Simple line pictograms on a 96 x 96 grid. */
const ICONS: Record<IconName, string> = {
  invoice: `<path ${STROKE} d="M24 10h38l12 12v64H24z M62 10v12h12 M36 40h26 M36 54h26 M36 68h14"/><path ${STROKE} d="M54 74l6 6 12-14"/>`,
  chart: `<path ${STROKE} d="M12 84h74 M22 84V52 M42 84V34 M62 84V58 M82 84V22"/><path ${STROKE} d="M18 40l24-14 20 18 22-28"/>`,
  cloud: `<path ${STROKE} d="M28 72a16 16 0 0 1-2-32 22 22 0 0 1 42-4 18 18 0 0 1 4 36z"/><path ${STROKE} d="M48 84V52 M36 62l12-12 12 12"/>`,
  network: `<circle ${STROKE} cx="48" cy="22" r="9"/><circle ${STROKE} cx="20" cy="72" r="9"/><circle ${STROKE} cx="76" cy="72" r="9"/><path ${STROKE} d="M43 30L24 64 M53 30l19 34 M29 72h38"/>`,
  bolt: `<path ${STROKE} d="M56 8L22 54h24l-6 34 34-48H46z"/>`,
  shield: `<path ${STROKE} d="M48 8l32 12v26c0 20-14 34-32 42C30 80 16 66 16 46V20z"/><path ${STROKE} d="M34 48l10 10 20-22"/>`,
  headset: `<path ${STROKE} d="M16 56V48a32 32 0 0 1 64 0v8"/><rect ${STROKE} x="12" y="54" width="14" height="24" rx="6"/><rect ${STROKE} x="70" y="54" width="14" height="24" rx="6"/><path ${STROKE} d="M77 78c0 8-8 10-26 10"/>`,
  layers: `<path ${STROKE} d="M48 12l38 18-38 18-38-18z M10 48l38 18 38-18 M10 66l38 18 38-18"/>`,
  leaf: `<path ${STROKE} d="M20 76C14 42 34 16 80 14c2 44-16 64-46 62"/><path ${STROKE} d="M20 76C34 56 48 44 64 32"/>`,
  gears: `<circle ${STROKE} cx="36" cy="40" r="12"/><path ${STROKE} d="M36 14v8 M36 58v8 M10 40h8 M54 40h8 M18 22l6 6 M48 52l6 6 M54 22l-6 6 M24 52l-6 6"/><circle ${STROKE} cx="70" cy="68" r="9"/><path ${STROKE} d="M70 50v7 M70 79v7 M52 68h7 M81 68h7"/>`,
};

export interface Art {
  title: string;
  /** Small line above the title, e.g. `Customer story · Northwind Freight`. */
  kicker: string;
  palette: keyof typeof PALETTES;
  icon: IconName;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

function html(art: Art, p: Palette): string {
  const light = p.ink === '#1A0033';
  const size = art.title.length > 52 ? 54 : 62;
  return `<!doctype html><meta charset="utf-8"><style>
    *{box-sizing:border-box;margin:0}
    body{width:1280px;height:720px;overflow:hidden;position:relative;color:${p.ink};
      font-family:"Avenir Next","Helvetica Neue",Arial,sans-serif;
      background:linear-gradient(135deg,${p.from},${p.to})}
    .ring{position:absolute;border-radius:50%;border:2px solid ${p.accent};opacity:.28}
    .disc{position:absolute;border-radius:50%;background:${light ? '#FFFFFF' : '#FFFFFF'};opacity:${light ? 0.35 : 0.08}}
    .kicker{position:absolute;left:72px;top:64px;font-size:26px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:${p.accent}}
    .icon{position:absolute;right:96px;top:84px;width:220px;height:220px;border-radius:56px;display:flex;align-items:center;justify-content:center;
      background:${light ? 'rgba(26,0,51,.08)' : 'rgba(255,255,255,.12)'};color:${p.accent}}
    .icon svg{width:140px;height:140px}
    h1{position:absolute;left:72px;top:440px;width:860px;font-size:${size}px;line-height:1.08;font-weight:800;letter-spacing:-.01em}
    .bar{position:absolute;left:72px;top:408px;width:96px;height:8px;border-radius:4px;background:${p.accent}}
  </style>
  <div class="disc" style="width:760px;height:760px;right:-220px;top:-300px"></div>
  <div class="ring" style="width:560px;height:560px;right:-120px;top:-180px"></div>
  <div class="ring" style="width:900px;height:900px;left:-420px;bottom:-560px"></div>
  <div class="kicker">${esc(art.kicker)}</div>
  <div class="icon"><svg viewBox="0 0 96 96">${ICONS[art.icon]}</svg></div>
  <div class="bar"></div>
  <h1>${esc(art.title)}</h1>`;
}

export interface Rendered {
  /** 1280 x 720 JPEG, the poster. */
  poster: Buffer;
  /** Files of a one-rendition HLS clip (`index.m3u8` and `seg_*.ts`), name to bytes. */
  hls: Map<string, Buffer>;
}

/** Renders the poster and encodes a silent clip of `seconds` from it. */
export async function renderMedia(
  browser: Browser,
  art: Art,
  seconds: number,
  workDir: string,
): Promise<Rendered> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await page.setContent(html(art, PALETTES[art.palette] as Palette));
  const png = join(workDir, 'frame.png');
  mkdirSync(workDir, { recursive: true });
  await page.screenshot({ path: png, type: 'png' });
  const poster = await page.screenshot({ type: 'jpeg', quality: 88 });
  await page.close();

  execFileSync(
    'ffmpeg',
    [
      ...['-v', 'error', '-y', '-loop', '1', '-framerate', '8', '-i', png],
      ...['-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono', '-t', String(seconds)],
      ...['-vf', 'scale=854:480,format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast'],
      ...['-tune', 'stillimage', '-g', '16', '-keyint_min', '16', '-sc_threshold', '0'],
      ...['-b:v', '160k', '-c:a', 'aac', '-b:a', '24k', '-shortest'],
      ...['-f', 'hls', '-hls_time', '6', '-hls_playlist_type', 'vod'],
      ...['-hls_segment_filename', join(workDir, 'seg_%05d.ts'), join(workDir, 'index.m3u8')],
    ],
    { stdio: 'inherit' },
  );
  const hls = new Map<string, Buffer>();
  for (const name of readdirSync(workDir)) {
    if (name === 'index.m3u8' || /^seg_\d{5}\.ts$/.test(name)) {
      hls.set(name, readFileSync(join(workDir, name)));
    }
  }
  return { poster, hls };
}
