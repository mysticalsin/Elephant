import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import elephantPlugin from './scripts/factory/eslint-elephant-plugin.mjs';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.cache/**',
      '**/.venv/**',
      '**/.wrangler/**',
      'services/gtm/target/**',
      '.superpowers/**',
      // MPEG-TS segments are named *.ts; they are media, not TypeScript.
      'packages/cf/fixtures/**',
      // Tesseract's published worker and wasm glue. Not our source.
      'apps/web/public/assets/tesseract/**',
      // Deliberate violations that exercise the .semgrep.yml rules (never compiled).
      'scripts/security/semgrep-fixtures/**',
    ],
  },
  js.configs.recommended,
  // Plain scripts: Node tooling, and the one classic script the browser loads (apps/web/public).
  { files: ['scripts/**/*.mjs', 'e2e/**/*.mjs'], languageOptions: { globals: globals.node } },
  { files: ['services/media/qa-odd-upload.mjs'], languageOptions: { globals: globals.node } },
  { files: ['apps/web/public/**/*.js'], languageOptions: { globals: { ...globals.browser, ...globals.serviceworker } } },
  { files: ['extensions/**/*.js'], languageOptions: { globals: { ...globals.browser, chrome: 'readonly' } } },
  ...tseslint.configs.recommended,
  // Layer 2: Custom Elephant AST Static Analysis Rules (architecture, security, brand & determinism)
  {
    files: ['apps/api/src/**/*.ts', 'apps/web/src/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}'],
    plugins: {
      elephant: elephantPlugin,
    },
    rules: {
      'elephant/no-unbounded-ai': 'error',
      'elephant/no-unsafe-dom-sink': 'error',
      'elephant/no-nondeterministic-random': 'error',
      'elephant/no-legacy-brand-literals': 'error',
      'elephant/no-purple-palette': 'error',
      'elephant/no-janky-motion-properties': 'error',
    },
  },
  // packages/core is runtime-agnostic: no platform imports (adapters only).
  {
    files: ['packages/core/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['cloudflare:*', '@cloudflare/*'],
              message: 'core must not import platform code; use a port.',
            },
          ],
        },
      ],
    },
  },
  // Node built-ins are allowed in tests only.
  {
    files: ['packages/core/**/*.ts'],
    ignores: ['packages/core/**/*.test.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['cloudflare:*', '@cloudflare/*', 'node:*'],
              message: 'core must not import platform or Node code; use a port.',
            },
          ],
        },
      ],
    },
  },
);
