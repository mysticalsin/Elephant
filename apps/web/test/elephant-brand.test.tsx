import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Lockup, Logo } from '@/components/brand/Logo';

const webRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

const LEGACY_PURPLE_HEX = /#(?:6600ae|2b0058|7f00da|c9a3f0|9500ff|7c3aed|8b5cf6|6b3fa0|0b0718)/i;

describe('Elephant brand system', () => {
  it('renders the geometric 3-vertical-strokes + detached Éclaircie dot SVG mark', () => {
    const { container } = render(<Logo />);
    const svg = screen.getByRole('img', { name: 'Elephant' });
    expect(svg.tagName.toLowerCase()).toBe('svg');
    expect(svg.getAttribute('viewBox')).toBe('0 0 32 32');

    const strokes = [...svg.querySelectorAll('rect')];
    expect(strokes).toHaveLength(3);
    const heights = strokes.map((rect) => Number(rect.getAttribute('height')));
    expect(new Set(heights).size).toBe(3);

    const dot = svg.querySelector('circle');
    expect(dot).not.toBeNull();
    expect(dot?.getAttribute('fill')).toBe('#FF9A62');
    expect(dot?.getAttribute('class')).toContain('el-mark-dot');

    expect(container.querySelector('img')).toBeNull();
  });

  it('renders the Elephant Enterprise lockup with lowercase Bricolage wordmark and mono descriptor', () => {
    const { container } = render(<Lockup tone="white" />);
    expect(container.textContent).toContain('elephant');
    expect(container.textContent).toContain('enterprise');

    const wordmark = screen.getByText('elephant');
    expect(wordmark.className).toContain('font-display');
    expect(wordmark.className).toContain('lowercase');

    const descriptor = screen.getByText('enterprise');
    expect(descriptor.className).toContain('font-mono');
  });

  it('ships the standalone elephant-mark.svg asset with three distinct strokes and Éclaircie dot', () => {
    const svgSource = readFileSync(join(webRoot, 'public/brand/elephant-mark.svg'), 'utf8');
    expect(svgSource).toContain('viewBox="0 0 32 32"');
    expect(svgSource).toContain('#16232A');
    expect(svgSource).toContain('#C7DF4E');
    expect(svgSource).toContain('#FF9A62');

    const rectMatches = [...svgSource.matchAll(/<rect\b[^>]*height="([^"]+)"/g)].map((m) => m[1]);
    // 1 outer tile + 3 distinct vertical strokes
    expect(rectMatches.length).toBeGreaterThanOrEqual(4);
    expect(new Set(rectMatches.slice(-3)).size).toBe(3);
    expect(svgSource).toMatch(/<circle\b[^>]*fill="#FF9A62"/);
    expect(svgSource).not.toMatch(LEGACY_PURPLE_HEX);
  });

  it('enforces exact Elephant palette tokens, typography, and zero purple across tokens, globals, html, and manifest', () => {
    const tokens = readFileSync(join(webRoot, 'src/styles/tokens.css'), 'utf8');
    const globals = readFileSync(join(webRoot, 'src/styles/globals.css'), 'utf8');
    const html = readFileSync(join(webRoot, 'index.html'), 'utf8');
    const manifest = readFileSync(join(webRoot, 'public/manifest.webmanifest'), 'utf8');

    // Exact 6 Soul/Rain brand colours in tokens.css
    for (const hex of ['#16232a', '#5b6b70', '#e9eeea', '#ffffff', '#c7df4e', '#ff9a62']) {
      expect(tokens.toLowerCase()).toContain(hex);
    }
    // Exact typography stack in tokens.css & globals.css
    expect(tokens).toContain("'Bricolage Grotesque'");
    expect(tokens).toContain("'Inter'");
    expect(tokens).toContain("'JetBrains Mono'");
    expect(globals).toContain('bricolage-grotesque-latin-700-normal.woff2');
    expect(globals).toContain('inter-latin-400-normal.woff2');
    expect(globals).toContain('jetbrains-mono-latin-400-normal.woff2');
    expect(globals).toContain('@keyframes el-drop-rise');
    expect(globals).toContain('background-color: #16232a');

    // App shell metadata uses Averse and the Elephant mark
    expect(html).toContain('content="#16232A"');
    expect(html).toContain('/brand/elephant-mark.svg');
    expect(manifest).toContain('"theme_color": "#16232A"');
    expect(manifest).toContain('"background_color": "#16232A"');
    expect(manifest).toContain('/brand/elephant-mark.svg');

    // Zero legacy purple anywhere in brand files
    for (const [label, source] of [
      ['tokens.css', tokens],
      ['globals.css', globals],
      ['index.html', html],
      ['manifest.webmanifest', manifest],
    ] as const) {
      expect(source, label).not.toMatch(LEGACY_PURPLE_HEX);
    }
  });
});
