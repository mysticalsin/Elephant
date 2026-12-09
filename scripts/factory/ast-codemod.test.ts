import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import {
  BUILTIN_TRANSFORMS,
  isValidTransformName,
  runCodemodOnPath,
  runCodemodOnSource,
} from './ast-codemod.js';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const CODEMOD_CLI = path.join(THIS_DIR, 'ast-codemod.ts');

function parseWithoutSyntaxErrors(code: string, fileName: string): void {
  const sf = ts.createSourceFile(
    fileName,
    code,
    ts.ScriptTarget.Latest,
    true,
    fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  // Check parseDiagnostics (internal TS field exposed on SourceFile)
  const diagnostics = (sf as unknown as { parseDiagnostics?: readonly ts.Diagnostic[] })
    .parseDiagnostics;
  expect(diagnostics ?? []).toHaveLength(0);
}

describe('ast-codemod engine', () => {
  it('registers all 3 built-in transforms', () => {
    expect(BUILTIN_TRANSFORMS).toEqual([
      'em-dash-to-hyphen',
      'no-console-log-in-prod',
      'brand-rename',
    ]);
    expect(isValidTransformName('em-dash-to-hyphen')).toBe(true);
    expect(isValidTransformName('unknown')).toBe(false);
  });

  describe('em-dash-to-hyphen', () => {
    it('replaces U+2014 in JSXText, StringLiteral, and Template literals while skipping comments and regexes', () => {
      const input = [
        '// Comment with em dash \u2014 must remain untouched',
        '/* Block comment \u2014 untouched */',
        'import { helper } from "./path-untouched";',
        'const EM_DASH_RE = /\\u2014/g;',
        'const LITERAL_RE = /\u2014/g;',
        "const subtitle = 'Pipeline \u2014 Q4 Forecast';",
        'const tpl = `Hello \u2014 ${subtitle} \u2014 ready`;',
        'const plainTpl = `Single \u2014 template`;',
        'export function Banner({ name }: { name: string }) {',
        '  return (',
        '    <section title="Elephant \u2014 Revenue">',
        '      <p>Fast \u2014 {name} \u2014 Reliable</p>',
        '    </section>',
        '  );',
        '}',
        '',
      ].join('\n');

      const res = runCodemodOnSource(input, 'Banner.tsx', 'em-dash-to-hyphen');
      expect(res.changed).toBe(true);
      expect(res.edits.length).toBeGreaterThanOrEqual(6);
      parseWithoutSyntaxErrors(res.output, 'Banner.tsx');

      // String, template, and JSX text em dashes are replaced with hyphens
      expect(res.output).toContain("'Pipeline - Q4 Forecast'");
      expect(res.output).toContain('`Hello - ${subtitle} - ready`');
      expect(res.output).toContain('`Single - template`');
      expect(res.output).toContain('title="Elephant - Revenue"');
      expect(res.output).toContain('Fast - {name} - Reliable');

      // Comments and regex literals are preserved verbatim
      expect(res.output).toContain('// Comment with em dash \u2014 must remain untouched');
      expect(res.output).toContain('/* Block comment \u2014 untouched */');
      expect(res.output).toContain('const EM_DASH_RE = /\\u2014/g;');
      expect(res.output).toContain('const LITERAL_RE = /\u2014/g;');

      // Idempotent on second pass
      const second = runCodemodOnSource(res.output, 'Banner.tsx', 'em-dash-to-hyphen');
      expect(second.changed).toBe(false);
      expect(second.edits).toHaveLength(0);
      expect(second.output).toBe(res.output);
    });

    it('returns original source verbatim when no em dashes exist in literals', () => {
      const input =
        '// Only comment \u2014 here\nconst re = /\u2014/g;\nconst ok = "clean - copy";\n';
      const res = runCodemodOnSource(input, 'clean.ts', 'em-dash-to-hyphen');
      expect(res.changed).toBe(false);
      expect(res.edits).toHaveLength(0);
      expect(res.output).toBe(input);
    });
  });

  describe('no-console-log-in-prod', () => {
    it('removes bare console.log calls while preserving console.warn, console.error, logger.log, comments, and strings', () => {
      const input = [
        '// console.log("comment should stay")',
        'const hint = "never call console.log in prod";',
        'export function processDeal(id: string, logger: { log: (s: string) => void }) {',
        '  console.log("debug deal", id);',
        '  globalThis.console.log("global debug");',
        "  console['log']('bracket debug');",
        '  console.warn("keep warning", id);',
        '  console.error("keep error", id);',
        '  logger.log("keep custom logger");',
        '  if (id === "x") console.log("braceless");',
        '  const noop = () => console.log("arrow");',
        '  switch (id) {',
        '    case "a":',
        '      console.log("in case");',
        '      break;',
        '    default:',
        '      console.log("in default");',
        '      break;',
        '  }',
        '  return { hint, noop };',
        '}',
        '',
      ].join('\n');

      const res = runCodemodOnSource(input, 'deal.ts', 'no-console-log-in-prod');
      expect(res.changed).toBe(true);
      expect(res.edits).toHaveLength(7);
      parseWithoutSyntaxErrors(res.output, 'deal.ts');

      // Removed calls
      expect(res.output).not.toContain('debug deal');
      expect(res.output).not.toContain('global debug');
      expect(res.output).not.toContain('bracket debug');
      expect(res.output).not.toContain('braceless');
      expect(res.output).not.toContain('in case');
      expect(res.output).not.toContain('in default');

      // Preserved statements, warnings, errors, comments, strings, custom loggers
      expect(res.output).toContain('// console.log("comment should stay")');
      expect(res.output).toContain('const hint = "never call console.log in prod";');
      expect(res.output).toContain('console.warn("keep warning", id);');
      expect(res.output).toContain('console.error("keep error", id);');
      expect(res.output).toContain('logger.log("keep custom logger");');

      // Idempotent
      const second = runCodemodOnSource(res.output, 'deal.ts', 'no-console-log-in-prod');
      expect(second.changed).toBe(false);
      expect(second.edits).toHaveLength(0);
    });
  });

  describe('brand-rename', () => {
    it('renames legacy brand literals in strings, templates, and JSX without corrupting imports, identifiers, keys, regexes, or comments', () => {
      const input = [
        "import { sendEnvelope } from '@/lib/docusign';",
        '// Legacy Mantu and DocuSign comment stays untouched',
        'const LEGACY_RE = /\\b(Mantu|DocuSign|Macro OS)\\b/i;',
        'const DocuSignClient = { docusign_cta: "Launch DocuSign flow", DocuSign: true };',
        'function syncMantuAccount(name: string) {',
        '  const banner = `Welcome to Macro OS for ${name} via Cal.diy`;',
        "  const footer = 'Powered by Amaris & Sellbird';",
        '  return { banner, footer, sendEnvelope, LEGACY_RE, DocuSignClient };',
        '}',
        'export function BrandCard() {',
        '  return <p>Switch from Aria Bridge and Mandoc today</p>;',
        '}',
        'export { syncMantuAccount };',
        '',
      ].join('\n');

      const res = runCodemodOnSource(input, 'BrandCard.tsx', 'brand-rename');
      expect(res.changed).toBe(true);
      parseWithoutSyntaxErrors(res.output, 'BrandCard.tsx');

      // String, template, and JSX copy renamed
      expect(res.output).toContain('"Launch Elephant Sign flow"');
      expect(res.output).toContain('`Welcome to Elephant for ${name} via Elephant Booking`');
      expect(res.output).toContain("'Powered by Elephant & Rain'");
      expect(res.output).toContain('Switch from Elephant Bridge and Elephant Sign today');

      // Module specifier, identifier, property key, regex, and comment untouched
      expect(res.output).toContain("import { sendEnvelope } from '@/lib/docusign';");
      expect(res.output).toContain('// Legacy Mantu and DocuSign comment stays untouched');
      expect(res.output).toContain('const LEGACY_RE = /\\b(Mantu|DocuSign|Macro OS)\\b/i;');
      expect(res.output).toContain('const DocuSignClient = {');
      expect(res.output).toContain('docusign_cta:');
      expect(res.output).toContain('DocuSign: true');
      expect(res.output).toContain('function syncMantuAccount(');

      // Idempotent
      const second = runCodemodOnSource(res.output, 'BrandCard.tsx', 'brand-rename');
      expect(second.changed).toBe(false);
    });

    it('supports custom replacement rules', () => {
      const input = 'const label = "OldBrand workspace"; const OldBrandId = 1;\n';
      const res = runCodemodOnSource(input, 'custom.ts', 'brand-rename', {
        replacements: [{ from: 'OldBrand', to: 'Elephant' }],
      });
      expect(res.changed).toBe(true);
      expect(res.output).toContain('"Elephant workspace"');
      expect(res.output).toContain('const OldBrandId = 1;');
    });
  });

  describe('directory runner and CLI (--dry-run and --apply)', () => {
    it('supports --dry-run without mutating files and --apply with disk writes, skipping tests for no-console-log-in-prod', () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'elephant-codemod-'));
      try {
        const prodFile = path.join(tmpDir, 'feature.ts');
        const testFile = path.join(tmpDir, 'feature.test.ts');
        const originalProd =
          'export function run() {\n  console.log("remove me");\n  console.warn("keep me");\n}\n';
        const originalTest = 'console.log("test logs kept");\n';

        fs.writeFileSync(prodFile, originalProd, 'utf8');
        fs.writeFileSync(testFile, originalTest, 'utf8');

        // 1. CLI --dry-run --json leaves files untouched
        const dryOut = execFileSync(
          'node',
          [
            '--import',
            'tsx',
            CODEMOD_CLI,
            '--transform=no-console-log-in-prod',
            `--path=${tmpDir}`,
            '--dry-run',
            '--json',
          ],
          { encoding: 'utf8' },
        );
        const drySummary = JSON.parse(dryOut) as {
          mode: string;
          filesScanned: number;
          filesChanged: number;
          totalEdits: number;
        };
        expect(drySummary.mode).toBe('dry-run');
        expect(drySummary.filesScanned).toBe(1); // testFile skipped
        expect(drySummary.filesChanged).toBe(1);
        expect(drySummary.totalEdits).toBe(1);
        expect(fs.readFileSync(prodFile, 'utf8')).toBe(originalProd);
        expect(fs.readFileSync(testFile, 'utf8')).toBe(originalTest);

        // 2. Programmatic apply mutates only prodFile
        const applySummary = runCodemodOnPath(tmpDir, 'no-console-log-in-prod', 'apply');
        expect(applySummary.mode).toBe('apply');
        expect(applySummary.filesChanged).toBe(1);
        const updatedProd = fs.readFileSync(prodFile, 'utf8');
        expect(updatedProd).not.toContain('remove me');
        expect(updatedProd).toContain('console.warn("keep me");');
        expect(fs.readFileSync(testFile, 'utf8')).toBe(originalTest);
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    }, 20_000);
  });
});
