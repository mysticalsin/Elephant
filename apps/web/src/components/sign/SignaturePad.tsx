import { Check, Eraser, PenTool, Type, Undo2, Upload } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type PointerEvent,
} from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import type { SignSignatureType } from '@/lib/docusign';

export interface SignatureAdoptResult {
  dataUrl: string;
  type: SignSignatureType;
  typedName: string | null;
}

export interface SignaturePadProps {
  mode?: 'signature' | 'initials';
  defaultName?: string;
  initialSignatureUrl?: string | null;
  adoptLabel?: string;
  onAdopt: (result: SignatureAdoptResult) => void;
  onCancel?: () => void;
}

interface StrokePoint {
  x: number;
  y: number;
  time: number;
  width: number;
}

interface StrokePath {
  points: StrokePoint[];
  baseWidth: number;
}

type PadTab = 'drawn' | 'typed' | 'uploaded';
type InkWeight = 'fine' | 'medium' | 'bold';

interface CalligraphicStyle {
  id: 'editorial' | 'executive' | 'architect';
  label: string;
  subtitle: string;
  fontCss: (sizePx: number) => string;
  slantRad: number;
  underline: boolean;
}

const CALLIGRAPHIC_STYLES: readonly CalligraphicStyle[] = [
  {
    id: 'editorial',
    label: 'Editorial Script',
    subtitle: 'Fluid cursive executive flourish',
    fontCss: (size) => `italic 500 ${size}px 'Snell Roundhand', 'Brush Script MT', 'Segoe Script', 'Apple Chancery', cursive`,
    slantRad: -0.1,
    underline: true,
  },
  {
    id: 'executive',
    label: 'Executive Serif',
    subtitle: 'Classic formal legal italic',
    fontCss: (size) => `italic 600 ${size}px 'Georgia', 'Times New Roman', 'Palatino Linotype', serif`,
    slantRad: -0.06,
    underline: false,
  },
  {
    id: 'architect',
    label: 'Architect Monoline',
    subtitle: 'Clean modern signature stroke',
    fontCss: (size) => `italic 500 ${size}px 'Bricolage Grotesque', 'Inter', sans-serif`,
    slantRad: -0.14,
    underline: true,
  },
];

const INK_COLOR = '#16232A';
const EXPORT_WIDTH = 520;
const EXPORT_HEIGHT = 176;
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;

const INK_BASE_WIDTH: Record<InkWeight, number> = {
  fine: 2.0,
  medium: 2.8,
  bold: 3.8,
};

function initialsFromName(raw: string): string {
  const parts = raw
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '';
  if (parts.length === 1) return parts[0]!.slice(0, 3).toUpperCase();
  return parts
    .slice(0, 3)
    .map((p) => p[0] ?? '')
    .join('')
    .toUpperCase();
}

function renderTypedSignatureToDataUrl(
  text: string,
  style: CalligraphicStyle,
  mode: 'signature' | 'initials',
): string {
  const clean = text.trim();
  if (!clean) return '';

  const width = mode === 'initials' ? 280 : EXPORT_WIDTH;
  const height = mode === 'initials' ? 148 : EXPORT_HEIGHT;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = INK_COLOR;
  ctx.strokeStyle = INK_COLOR;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  let fontSize = mode === 'initials' ? 68 : 56;
  ctx.font = style.fontCss(fontSize);
  const maxTextWidth = width - 48;
  while (fontSize > 22 && ctx.measureText(clean).width > maxTextWidth) {
    fontSize -= 2;
    ctx.font = style.fontCss(fontSize);
  }

  ctx.save();
  ctx.translate(width / 2, height / 2 - 4);
  ctx.transform(1, 0, Math.tan(style.slantRad), 1, 0, 0);
  ctx.fillText(clean, 0, 0);
  ctx.restore();

  if (style.underline) {
    const measured = Math.min(maxTextWidth, ctx.measureText(clean).width);
    const startX = (width - measured) / 2 + 4;
    const endX = (width + measured) / 2 - 2;
    const baseY = height / 2 + fontSize * 0.42;
    ctx.beginPath();
    ctx.lineWidth = 1.8;
    ctx.lineCap = 'round';
    ctx.globalAlpha = 0.72;
    ctx.moveTo(startX, baseY + 3);
    ctx.quadraticCurveTo(width / 2, baseY - 3, endX, baseY + 1);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  return canvas.toDataURL('image/png');
}

function drawStrokeList(
  ctx: CanvasRenderingContext2D,
  strokes: readonly StrokePath[],
  scaleX = 1,
  scaleY = 1,
): void {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = INK_COLOR;
  ctx.fillStyle = INK_COLOR;

  for (const stroke of strokes) {
    const pts = stroke.points;
    if (pts.length === 0) continue;
    if (pts.length === 1) {
      const p = pts[0]!;
      ctx.beginPath();
      ctx.arc(p.x * scaleX, p.y * scaleY, (p.width * scaleX) / 2, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }

    for (let i = 1; i < pts.length; i += 1) {
      const prev = pts[i - 1]!;
      const curr = pts[i]!;
      const midX = ((prev.x + curr.x) / 2) * scaleX;
      const midY = ((prev.y + curr.y) / 2) * scaleY;
      const prevMidX =
        i === 1 ? prev.x * scaleX : ((pts[i - 2]!.x + prev.x) / 2) * scaleX;
      const prevMidY =
        i === 1 ? prev.y * scaleY : ((pts[i - 2]!.y + prev.y) / 2) * scaleY;

      ctx.beginPath();
      ctx.lineWidth = Math.max(1.2, ((prev.width + curr.width) / 2) * scaleX);
      ctx.moveTo(prevMidX, prevMidY);
      ctx.quadraticCurveTo(prev.x * scaleX, prev.y * scaleY, midX, midY);
      ctx.stroke();
    }
  }
}

export function SignaturePad({
  mode = 'signature',
  defaultName = '',
  initialSignatureUrl = null,
  adoptLabel,
  onAdopt,
  onCancel,
}: SignaturePadProps) {
  const [activeTab, setActiveTab] = useState<PadTab>('drawn');
  const [inkWeight, setInkWeight] = useState<InkWeight>('medium');
  const [strokes, setStrokes] = useState<StrokePath[]>([]);
  const activeStrokeRef = useRef<StrokePath | null>(null);
  const isDrawingRef = useRef(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [canvasCssSize, setCanvasCssSize] = useState<{ w: number; h: number }>({
    w: 520,
    h: mode === 'initials' ? 156 : 188,
  });

  const initialTyped = useMemo(() => {
    if (!defaultName.trim()) return '';
    return mode === 'initials' ? initialsFromName(defaultName) : defaultName.trim();
  }, [defaultName, mode]);

  const [typedText, setTypedText] = useState(initialTyped);
  const [selectedStyleId, setSelectedStyleId] =
    useState<CalligraphicStyle['id']>('editorial');

  const [uploadedUrl, setUploadedUrl] = useState<string | null>(
    initialSignatureUrl && initialSignatureUrl.startsWith('data:image/')
      ? initialSignatureUrl
      : null,
  );
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Keep canvas responsive to container width while preserving sharp retina DPR
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      const w = Math.max(260, Math.floor(rect.width));
      const h = mode === 'initials' ? 156 : 188;
      setCanvasCssSize({ w, h });
    };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, [mode]);

  const redrawCanvas = useCallback(
    (strokeList: readonly StrokePath[], liveStroke: StrokePath | null) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const targetW = Math.round(canvasCssSize.w * dpr);
      const targetH = Math.round(canvasCssSize.h * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, canvasCssSize.w, canvasCssSize.h);
      drawStrokeList(ctx, strokeList);
      if (liveStroke) {
        drawStrokeList(ctx, [liveStroke]);
      }
      ctx.restore();
    },
    [canvasCssSize.h, canvasCssSize.w],
  );

  useEffect(() => {
    if (activeTab === 'drawn') {
      redrawCanvas(strokes, activeStrokeRef.current);
    }
  }, [activeTab, strokes, redrawCanvas]);

  const pointerToCanvasPoint = (e: PointerEvent<HTMLCanvasElement>): { x: number; y: number } => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(rect.width, e.clientX - rect.left)),
      y: Math.max(0, Math.min(rect.height, e.clientY - rect.top)),
    };
  };

  const handlePointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = pointerToCanvasPoint(e);
    const baseWidth = INK_BASE_WIDTH[inkWeight];
    const startPoint: StrokePoint = {
      x: pt.x,
      y: pt.y,
      time: performance.now(),
      width: baseWidth,
    };
    activeStrokeRef.current = { points: [startPoint], baseWidth };
    isDrawingRef.current = true;
    redrawCanvas(strokes, activeStrokeRef.current);
  };

  const handlePointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || !activeStrokeRef.current) return;
    const pt = pointerToCanvasPoint(e);
    const stroke = activeStrokeRef.current;
    const last = stroke.points[stroke.points.length - 1];
    if (!last) return;

    const dx = pt.x - last.x;
    const dy = pt.y - last.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 1.2) return;

    const now = performance.now();
    const dt = Math.max(1, now - last.time);
    const velocity = dist / dt;
    const targetWidth = Math.max(
      stroke.baseWidth * 0.58,
      Math.min(stroke.baseWidth * 1.32, stroke.baseWidth * (1.24 - velocity * 0.28)),
    );
    const smoothedWidth = last.width * 0.65 + targetWidth * 0.35;

    stroke.points.push({
      x: pt.x,
      y: pt.y,
      time: now,
      width: smoothedWidth,
    });
    redrawCanvas(strokes, stroke);
  };

  const finalizeActiveStroke = () => {
    if (!isDrawingRef.current || !activeStrokeRef.current) return;
    const finished = activeStrokeRef.current;
    activeStrokeRef.current = null;
    isDrawingRef.current = false;
    setStrokes((prev) => [...prev, finished]);
  };

  const handleUndo = () => {
    setStrokes((prev) => prev.slice(0, -1));
  };

  const handleClear = () => {
    activeStrokeRef.current = null;
    isDrawingRef.current = false;
    setStrokes([]);
  };

  const typedPreviews = useMemo(() => {
    const clean = typedText.trim();
    if (!clean || typeof document === 'undefined') {
      return {} as Record<CalligraphicStyle['id'], string>;
    }
    const map = {} as Record<CalligraphicStyle['id'], string>;
    for (const style of CALLIGRAPHIC_STYLES) {
      map[style.id] = renderTypedSignatureToDataUrl(clean, style, mode);
    }
    return map;
  }, [typedText, mode]);

  const handleFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    setUploadError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/i.test(file.type)) {
      setUploadError('Please upload a PNG, JPEG, or WebP signature image.');
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setUploadError('Signature image must be smaller than 2 MB.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const rawSrc = typeof reader.result === 'string' ? reader.result : '';
      if (!rawSrc) {
        setUploadError('Could not read the selected image.');
        return;
      }
      const img = new Image();
      img.onload = () => {
        const outW = mode === 'initials' ? 280 : EXPORT_WIDTH;
        const outH = mode === 'initials' ? 148 : EXPORT_HEIGHT;
        const canvas = document.createElement('canvas');
        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          setUploadError('Unable to process signature image in this browser.');
          return;
        }
        ctx.clearRect(0, 0, outW, outH);
        const pad = 12;
        const scale = Math.min((outW - pad * 2) / img.width, (outH - pad * 2) / img.height, 1);
        const drawW = img.width * scale;
        const drawH = img.height * scale;
        ctx.drawImage(img, (outW - drawW) / 2, (outH - drawH) / 2, drawW, drawH);
        setUploadedUrl(canvas.toDataURL('image/png'));
      };
      img.onerror = () => {
        setUploadError('Could not decode image. Please try a clean PNG file.');
      };
      img.src = rawSrc;
    };
    reader.readAsDataURL(file);
  };

  const exportDrawnDataUrl = (): string => {
    if (strokes.length === 0) return '';
    const outW = mode === 'initials' ? 280 : EXPORT_WIDTH;
    const outH = mode === 'initials' ? 148 : EXPORT_HEIGHT;
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    ctx.clearRect(0, 0, outW, outH);
    const scaleX = outW / Math.max(1, canvasCssSize.w);
    const scaleY = outH / Math.max(1, canvasCssSize.h);
    drawStrokeList(ctx, strokes, scaleX, scaleY);
    return canvas.toDataURL('image/png');
  };

  const canAdopt =
    (activeTab === 'drawn' && strokes.length > 0) ||
    (activeTab === 'typed' && Boolean(typedPreviews[selectedStyleId])) ||
    (activeTab === 'uploaded' && Boolean(uploadedUrl));

  const handleAdoptClick = () => {
    if (activeTab === 'drawn') {
      const dataUrl = exportDrawnDataUrl();
      if (!dataUrl) return;
      onAdopt({
        dataUrl,
        type: 'drawn',
        typedName: defaultName.trim() || null,
      });
      return;
    }
    if (activeTab === 'typed') {
      const dataUrl = typedPreviews[selectedStyleId];
      if (!dataUrl) return;
      onAdopt({
        dataUrl,
        type: 'typed',
        typedName: typedText.trim() || null,
      });
      return;
    }
    if (activeTab === 'uploaded' && uploadedUrl) {
      onAdopt({
        dataUrl: uploadedUrl,
        type: 'uploaded',
        typedName: defaultName.trim() || null,
      });
    }
  };

  const tabs: Array<{ id: PadTab; label: string; icon: typeof PenTool }> = [
    { id: 'drawn', label: 'Draw', icon: PenTool },
    { id: 'typed', label: 'Type', icon: Type },
    { id: 'uploaded', label: 'Upload', icon: Upload },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div
        role="tablist"
        aria-label={mode === 'initials' ? 'Initials input method' : 'Signature input method'}
        className="grid grid-cols-3 gap-1.5 rounded-2xl border border-[#CCD5D0] bg-[#E9EEEA] p-1"
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                'inline-flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-medium transition-colors',
                active
                  ? 'bg-[#16232A] text-white shadow-sm'
                  : 'text-[#5B6B70] hover:bg-white/70 hover:text-[#16232A]',
              )}
            >
              <Icon className="size-4" aria-hidden="true" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {activeTab === 'drawn' ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#5B6B70]">
            <span>
              {mode === 'initials'
                ? 'Draw your initials smoothly with mouse, trackpad, or touch.'
                : 'Draw your signature smoothly with mouse, trackpad, or touch.'}
            </span>
            <div className="flex items-center gap-1 rounded-full border border-[#CCD5D0] bg-[#E9EEEA]/70 p-0.5">
              {(['fine', 'medium', 'bold'] as const).map((weight) => (
                <button
                  key={weight}
                  type="button"
                  onClick={() => setInkWeight(weight)}
                  className={cn(
                    'rounded-full px-2.5 py-0.5 text-[11px] font-medium capitalize transition-colors',
                    inkWeight === weight
                      ? 'bg-[#16232A] text-white'
                      : 'text-[#5B6B70] hover:text-[#16232A]',
                  )}
                >
                  {weight}
                </button>
              ))}
            </div>
          </div>

          <div
            ref={containerRef}
            className="relative overflow-hidden rounded-2xl border-2 border-dashed border-[#7C8D92] bg-white shadow-inner"
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-6 bottom-8 border-b border-[#CCD5D0]"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute bottom-2.5 left-6 font-mono text-[10px] uppercase tracking-[0.14em] text-[#5B6B70]"
            >
              {mode === 'initials' ? 'Initial above line' : 'Sign above line (Averse ink)'}
            </span>
            {strokes.length === 0 ? (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-[#5B6B70]/60"
              >
                {mode === 'initials' ? 'Draw initials here' : 'Draw signature here'}
              </span>
            ) : null}
            <canvas
              ref={canvasRef}
              aria-label={mode === 'initials' ? 'Initials drawing canvas' : 'Signature drawing canvas'}
              style={{ width: `${canvasCssSize.w}px`, height: `${canvasCssSize.h}px` }}
              className="block touch-none cursor-crosshair"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={finalizeActiveStroke}
              onPointerCancel={finalizeActiveStroke}
            />
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={handleUndo}
                disabled={strokes.length === 0}
              >
                <Undo2 className="size-3.5" aria-hidden="true" />
                Undo
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={handleClear}
                disabled={strokes.length === 0}
              >
                <Eraser className="size-3.5" aria-hidden="true" />
                Clear
              </Button>
            </div>
            <span className="font-mono text-[11px] text-[#5B6B70]">
              {strokes.length} {strokes.length === 1 ? 'stroke' : 'strokes'}
            </span>
          </div>
        </div>
      ) : null}

      {activeTab === 'typed' ? (
        <div className="flex flex-col gap-3">
          <label className="grid gap-1.5 text-sm font-medium text-[#16232A]">
            <span>{mode === 'initials' ? 'Your initials' : 'Full legal name'}</span>
            <input
              type="text"
              value={typedText}
              onChange={(e) => setTypedText(e.target.value)}
              placeholder={mode === 'initials' ? 'e.g. CL' : 'e.g. Clara Lindqvist'}
              maxLength={mode === 'initials' ? 6 : 80}
              className="h-11 rounded-xl border border-[#7C8D92] bg-white px-3.5 text-sm text-[#16232A] placeholder:text-[#5B6B70]/70 focus-visible:outline-2 focus-visible:outline-[#16232A]"
            />
          </label>

          <div className="grid gap-2.5">
            {CALLIGRAPHIC_STYLES.map((style) => {
              const previewUrl = typedPreviews[style.id];
              const selected = selectedStyleId === style.id;
              return (
                <button
                  key={style.id}
                  type="button"
                  onClick={() => setSelectedStyleId(style.id)}
                  className={cn(
                    'flex flex-col gap-1.5 rounded-2xl border p-3.5 text-left transition-all',
                    selected
                      ? 'border-[#16232A] bg-[#EEF5C7]/60 ring-2 ring-[#16232A]'
                      : 'border-[#CCD5D0] bg-white hover:border-[#16232A]/60',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#16232A]">{style.label}</span>
                    <span className="text-[11px] text-[#5B6B70]">{style.subtitle}</span>
                  </div>
                  <div className="flex h-16 items-center justify-center rounded-xl bg-white px-3">
                    {previewUrl ? (
                      <img
                        src={previewUrl}
                        alt={`${style.label} signature preview`}
                        className="max-h-14 max-w-full object-contain"
                      />
                    ) : (
                      <span className="text-xs text-[#5B6B70]">
                        Type your {mode === 'initials' ? 'initials' : 'name'} above to preview
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {activeTab === 'uploaded' ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-[#7C8D92] bg-[#E9EEEA]/40 p-6 text-center">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleFileUpload}
              className="sr-only"
              id="elephant-sign-upload-input"
            />
            {uploadedUrl ? (
              <div className="flex w-full flex-col items-center gap-3">
                <div className="flex h-28 w-full items-center justify-center rounded-xl border border-[#CCD5D0] bg-white p-3">
                  <img
                    src={uploadedUrl}
                    alt="Uploaded signature preview"
                    className="max-h-24 max-w-full object-contain"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    Replace image
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setUploadedUrl(null);
                      setUploadError(null);
                    }}
                  >
                    Remove
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <div className="flex size-11 items-center justify-center rounded-full bg-[#16232A] text-[#C7DF4E]">
                  <Upload className="size-5" aria-hidden="true" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-[#16232A]">
                    Upload a crisp signature scan
                  </p>
                  <p className="mt-0.5 text-xs text-[#5B6B70]">
                    PNG, JPEG, or WebP up to 2 MB. Normalized automatically to transparent PNG.
                  </p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => fileInputRef.current?.click()}
                >
                  Choose image file
                </Button>
              </>
            )}
          </div>
          {uploadError ? (
            <p role="alert" className="text-xs font-medium text-[#B42318]">
              {uploadError}
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#CCD5D0] pt-3">
        <p className="max-w-xs text-[11px] leading-snug text-[#5B6B70]">
          Electronic signature captured in crisp Averse ink and sealed with SHA-256 upon completion.
        </p>
        <div className="flex items-center gap-2">
          {onCancel ? (
            <Button variant="secondary" size="sm" onClick={onCancel}>
              Cancel
            </Button>
          ) : null}
          <button
            type="button"
            disabled={!canAdopt}
            onClick={handleAdoptClick}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-full bg-[#C7DF4E] px-5 text-sm font-semibold text-[#16232A] shadow-sm transition-all hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Check className="size-4" aria-hidden="true" />
            {adoptLabel ?? (mode === 'initials' ? 'Adopt Initials' : 'Adopt Signature')}
          </button>
        </div>
      </div>
    </div>
  );
}
