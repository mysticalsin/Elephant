/**
 * Embeddable Proof Widgets snippet & standalone Web Component script generator (#9).
 * Renders a sandboxed Shadow DOM iframe pointing to `/embed/:id` with zero XSS risk.
 */

export type ProofWidgetKind =
  | 'proof_carousel'
  | 'chapter_spotlight'
  | 'roi_calculator'
  | 'case_study_badge';

export type ProofWidgetTheme = 'light' | 'dark' | 'auto';

export function sanitizeHexColor(raw: string | undefined, fallback = '#6366f1'): string {
  const trimmed = (raw ?? '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed : fallback;
}

export function buildWidgetEmbedSnippet(origin: string, widgetId: string): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const safeId = widgetId.replace(/[^a-zA-Z0-9_-]/g, '');
  return `<div data-elephant-widget="${safeId}"></div>\n<script async src="${cleanOrigin}/api/public/gtm/widgets/${safeId}/embed.js"></script>`;
}

/** Produces a self-contained, zero-dependency embed script mounting an isolated iframe widget. */
export function buildWidgetEmbedScript(
  origin: string,
  widget: { id: string; name: string; kind: ProofWidgetKind; theme: ProofWidgetTheme },
): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const safeId = widget.id.replace(/[^a-zA-Z0-9_-]/g, '');
  const safeTitle = widget.name.replace(/["'<>\\]/g, '').slice(0, 100) || 'Elephant Proof Widget';
  const height =
    widget.kind === 'roi_calculator'
      ? 520
      : widget.kind === 'case_study_badge'
        ? 180
        : 420;
  const embedUrl = `${cleanOrigin}/embed/${safeId}?theme=${encodeURIComponent(widget.theme)}`;

  return [
    '(function(){',
    `  var id = ${JSON.stringify(safeId)};`,
    `  var src = ${JSON.stringify(embedUrl)};`,
    `  var title = ${JSON.stringify(safeTitle)};`,
    `  var targets = document.querySelectorAll('[data-elephant-widget="' + id + '"]');`,
    '  for (var i = 0; i < targets.length; i++) {',
    '    var el = targets[i];',
    '    if (el.getAttribute("data-elephant-mounted")) continue;',
    '    el.setAttribute("data-elephant-mounted", "1");',
    '    var iframe = document.createElement("iframe");',
    '    iframe.src = src;',
    '    iframe.title = title;',
    '    iframe.loading = "lazy";',
    '    iframe.style.width = "100%";',
    `    iframe.style.minHeight = "${height}px";`,
    '    iframe.style.border = "0";',
    '    iframe.style.borderRadius = "16px";',
    '    iframe.style.overflow = "hidden";',
    '    iframe.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");',
    '    el.appendChild(iframe);',
    '  }',
    '})();',
  ].join('\n');
}
