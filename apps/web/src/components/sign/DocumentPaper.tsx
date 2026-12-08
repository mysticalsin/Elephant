import { ChevronLeft, ChevronRight, Download, FileText, Loader2, ShieldCheck } from 'lucide-react';
import {
  useEffect,
  useMemo,
  useState,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { Logo } from '@/components/brand/Logo';
import { cn } from '@/lib/cn';
import type { SignEnvelopeStatus } from '@/lib/docusign';

export interface DocumentPaperProps {
  title: string;
  companyName: string | null;
  documentMarkdown: string;
  pdfDataUrl: string | null;
  pdfFilename: string | null;
  documentSha256: string;
  status: SignEnvelopeStatus;
  activePage?: number;
  onPageChange?: (page: number) => void;
  onPageCountChange?: (count: number) => void;
  placementActive?: boolean;
  onPaperClick?: (coords: { x_pct: number; y_pct: number; page: number }) => void;
  paperRef?: RefObject<HTMLDivElement | null>;
  children?: ReactNode;
}

function decodeBase64ToBytes(dataUrl: string): Uint8Array | null {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return null;
  const b64 = dataUrl.slice(commaIdx + 1).replace(/\s+/g, '');
  try {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function renderInlineFormatting(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((segment, index) => {
    if (segment.startsWith('**') && segment.endsWith('**') && segment.length > 4) {
      return (
        <strong key={index} className="font-semibold text-[#16232A]">
          {segment.slice(2, -2)}
        </strong>
      );
    }
    return <span key={index}>{segment}</span>;
  });
}

function MarkdownAgreementBody({ markdown }: { markdown: string }) {
  const blocks = useMemo(() => {
    const lines = markdown.replace(/\r\n/g, '\n').split('\n');
    const nodes: ReactNode[] = [];
    let listItems: string[] = [];
    let keyCounter = 0;

    const flushList = () => {
      if (listItems.length === 0) return;
      const items = [...listItems];
      listItems = [];
      nodes.push(
        <ul
          key={`list_${keyCounter++}`}
          className="my-3 list-disc space-y-1.5 pl-5 text-[13.5px] leading-relaxed text-[#243843]"
        >
          {items.map((item, idx) => (
            <li key={idx}>{renderInlineFormatting(item)}</li>
          ))}
        </ul>,
      );
    };

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) {
        flushList();
        continue;
      }
      if (line.startsWith('# ')) {
        flushList();
        nodes.push(
          <h1
            key={`h1_${keyCounter++}`}
            className="mb-3 font-display text-2xl font-bold tracking-tight text-[#16232A]"
          >
            {renderInlineFormatting(line.slice(2).trim())}
          </h1>,
        );
        continue;
      }
      if (line.startsWith('## ')) {
        flushList();
        nodes.push(
          <h2
            key={`h2_${keyCounter++}`}
            className="mt-5 mb-2 border-b border-[#E9EEEA] pb-1 font-display text-[15px] font-semibold tracking-tight text-[#16232A]"
          >
            {renderInlineFormatting(line.slice(3).trim())}
          </h2>,
        );
        continue;
      }
      if (line.startsWith('### ')) {
        flushList();
        nodes.push(
          <h3
            key={`h3_${keyCounter++}`}
            className="mt-4 mb-1.5 font-display text-sm font-semibold text-[#16232A]"
          >
            {renderInlineFormatting(line.slice(4).trim())}
          </h3>,
        );
        continue;
      }
      if (line.startsWith('- ') || line.startsWith('* ')) {
        listItems.push(line.slice(2).trim());
        continue;
      }
      flushList();
      nodes.push(
        <p
          key={`p_${keyCounter++}`}
          className="my-2 text-[13.5px] leading-relaxed text-[#243843]"
        >
          {renderInlineFormatting(line)}
        </p>,
      );
    }
    flushList();
    return nodes;
  }, [markdown]);

  return <div className="select-text">{blocks}</div>;
}

export function DocumentPaper({
  title,
  companyName,
  documentMarkdown,
  pdfDataUrl,
  pdfFilename,
  documentSha256,
  status,
  activePage = 1,
  onPageChange,
  onPageCountChange,
  placementActive = false,
  onPaperClick,
  paperRef,
  children,
}: DocumentPaperProps) {
  const [pdfPageCount, setPdfPageCount] = useState(1);
  const [pdfPageImageUrl, setPdfPageImageUrl] = useState<string | null>(null);
  const [pdfRendering, setPdfRendering] = useState(false);
  const [pdfFallback, setPdfFallback] = useState(false);

  const pdfDownloadUrl = useMemo(() => {
    if (!pdfDataUrl) return null;
    const bytes = decodeBase64ToBytes(pdfDataUrl);
    if (!bytes) return null;
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return URL.createObjectURL(new Blob([copy], { type: 'application/pdf' }));
  }, [pdfDataUrl]);

  useEffect(() => {
    return () => {
      if (pdfDownloadUrl) URL.revokeObjectURL(pdfDownloadUrl);
    };
  }, [pdfDownloadUrl]);

  useEffect(() => {
    if (!pdfDataUrl) {
      setPdfPageCount(1);
      setPdfPageImageUrl(null);
      setPdfFallback(false);
      setPdfRendering(false);
      onPageCountChange?.(1);
      return;
    }

    let cancelled = false;
    let createdObjectUrl: string | null = null;

    async function renderPdfPage() {
      setPdfRendering(true);
      setPdfFallback(false);
      try {
        const bytes = decodeBase64ToBytes(pdfDataUrl!);
        if (!bytes) throw new Error('Invalid PDF data');
        const { getDocumentProxy, renderPageAsImage } = await import('unpdf');
        const doc = await getDocumentProxy(bytes.slice());
        const total = Math.max(1, doc.numPages);
        const clampedPage = Math.max(1, Math.min(total, activePage));
        if (!cancelled) {
          setPdfPageCount(total);
          onPageCountChange?.(total);
        }
        const pngBytes = await renderPageAsImage(bytes.slice(), clampedPage, { width: 1100 });
        const closable = doc as unknown as { destroy?: () => Promise<void> };
        await closable.destroy?.().catch(() => undefined);
        if (cancelled) return;
        const copy = new Uint8Array(pngBytes.byteLength);
        copy.set(pngBytes);
        const blob = new Blob([copy], { type: 'image/png' });
        createdObjectUrl = URL.createObjectURL(blob);
        setPdfPageImageUrl(createdObjectUrl);
      } catch {
        if (!cancelled) {
          setPdfFallback(true);
          setPdfPageImageUrl(null);
        }
      } finally {
        if (!cancelled) setPdfRendering(false);
      }
    }

    void renderPdfPage();

    return () => {
      cancelled = true;
      if (createdObjectUrl) URL.revokeObjectURL(createdObjectUrl);
    };
  }, [pdfDataUrl, activePage, onPageCountChange]);

  const handleSurfaceClick = (e: MouseEvent<HTMLDivElement>) => {
    if (!placementActive || !onPaperClick) return;
    if ((e.target as HTMLElement).closest('[data-sign-field-node="true"]')) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const xPct = Math.max(2, Math.min(82, ((e.clientX - rect.left) / rect.width) * 100));
    const yPct = Math.max(4, Math.min(90, ((e.clientY - rect.top) / rect.height) * 100));
    onPaperClick({
      x_pct: Math.round(xPct * 10) / 10,
      y_pct: Math.round(yPct * 10) / 10,
      page: activePage,
    });
  };

  return (
    <div className="flex flex-col gap-3">
      {pdfDataUrl ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#CCD5D0] bg-white px-4 py-2.5 text-xs">
          <div className="flex items-center gap-2 text-[#16232A]">
            <FileText className="size-4 text-[#5B6B70]" aria-hidden="true" />
            <span className="font-semibold">{pdfFilename || 'Attached Agreement.pdf'}</span>
            <span className="rounded-full bg-[#E9EEEA] px-2 py-0.5 font-mono text-[11px] text-[#5B6B70]">
              PDF Attached
            </span>
          </div>
          <div className="flex items-center gap-2">
            {pdfPageCount > 1 && onPageChange ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={activePage <= 1}
                  onClick={() => onPageChange(Math.max(1, activePage - 1))}
                  className="inline-flex size-7 items-center justify-center rounded-lg border border-[#CCD5D0] text-[#16232A] hover:bg-[#E9EEEA] disabled:opacity-40"
                  aria-label="Previous PDF page"
                >
                  <ChevronLeft className="size-4" aria-hidden="true" />
                </button>
                <span className="px-1.5 font-mono text-[11px] text-[#5B6B70]">
                  Page {activePage} / {pdfPageCount}
                </span>
                <button
                  type="button"
                  disabled={activePage >= pdfPageCount}
                  onClick={() => onPageChange(Math.min(pdfPageCount, activePage + 1))}
                  className="inline-flex size-7 items-center justify-center rounded-lg border border-[#CCD5D0] text-[#16232A] hover:bg-[#E9EEEA] disabled:opacity-40"
                  aria-label="Next PDF page"
                >
                  <ChevronRight className="size-4" aria-hidden="true" />
                </button>
              </div>
            ) : null}
            {pdfDownloadUrl ? (
              <a
                href={pdfDownloadUrl}
                download={pdfFilename || 'agreement.pdf'}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#CCD5D0] bg-[#E9EEEA]/70 px-3 py-1 font-medium text-[#16232A] no-underline hover:bg-[#E9EEEA]"
              >
                <Download className="size-3.5" aria-hidden="true" />
                Download PDF
              </a>
            ) : null}
          </div>
        </div>
      ) : null}

      <div
        ref={paperRef}
        onClick={handleSurfaceClick}
        className={cn(
          'relative mx-auto w-full max-w-[820px] overflow-hidden rounded-[22px] border border-[#CCD5D0] bg-white shadow-[0_12px_40px_-18px_rgba(22,35,42,0.28)]',
          placementActive ? 'cursor-crosshair ring-2 ring-[#FF9A62]' : '',
          pdfDataUrl && pdfPageImageUrl ? 'min-h-[760px]' : 'min-h-[960px]',
        )}
      >
        {/* Top Rain Legal Letterhead */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E9EEEA] bg-[#16232A] px-7 py-4 text-white">
          <div className="flex items-center gap-2.5">
            <Logo tone="white" decorative className="size-6" />
            <div className="leading-tight">
              <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-[#C7DF4E]">
                RAIN / ELEPHANT E-SIGNATURE
              </div>
              <div className="text-xs font-medium text-[#E9EEEA]">
                {companyName ? `${title} | ${companyName}` : title}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span
              title={`Document SHA-256: ${documentSha256}`}
              className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 font-mono text-[10px] text-[#E9EEEA]"
            >
              <ShieldCheck className="size-3.5 text-[#C7DF4E]" aria-hidden="true" />
              SHA-256 {documentSha256.slice(0, 10)}
            </span>
            {status === 'signed' ? (
              <span className="rounded-full bg-[#C7DF4E] px-2.5 py-1 font-mono text-[10px] font-bold uppercase tracking-wider text-[#16232A]">
                SEALED
              </span>
            ) : null}
          </div>
        </div>

        {/* Document Content Layer */}
        {pdfDataUrl ? (
          <div className="relative bg-white">
            {pdfRendering ? (
              <div className="flex min-h-[780px] flex-col items-center justify-center gap-3 text-sm text-[#5B6B70]">
                <Loader2 className="size-6 animate-spin text-[#16232A]" aria-hidden="true" />
                <span>Rendering PDF page {activePage}...</span>
              </div>
            ) : pdfPageImageUrl ? (
              <img
                src={pdfPageImageUrl}
                alt={`${pdfFilename || title} page ${activePage}`}
                className="block w-full select-none"
                draggable={false}
              />
            ) : (
              <div className="px-8 py-8 pb-56">
                {pdfFallback ? (
                  <div className="mb-6 rounded-2xl border border-[#CCD5D0] bg-[#E9EEEA]/60 p-4 text-xs text-[#16232A]">
                    <p className="font-semibold">
                      PDF attachment stored securely ({pdfFilename || 'agreement.pdf'}).
                    </p>
                    <p className="mt-1 text-[#5B6B70]">
                      Use the Download PDF button above to inspect the original binary alongside the execution clauses below.
                    </p>
                  </div>
                ) : null}
                <MarkdownAgreementBody markdown={documentMarkdown} />
              </div>
            )}
          </div>
        ) : (
          <div className="px-8 py-8 pb-64 sm:px-11 sm:py-10 sm:pb-64">
            <MarkdownAgreementBody markdown={documentMarkdown} />

            {/* Subtle Execution Zone Divider so placed signature fields sit cleanly on the sheet */}
            <div className="mt-12 border-t border-dashed border-[#CCD5D0] pt-4">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-[#5B6B70]">
                Authorized Execution Block
              </p>
              <p className="mt-1 text-xs text-[#5B6B70]">
                In witness whereof, the duly authorized representatives of the Parties execute this Agreement electronically as of the date recorded below.
              </p>
            </div>
          </div>
        )}

        {/* Interactive Placed Fields Layer */}
        {children}
      </div>
    </div>
  );
}
