import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.cache/**',
      '**/.venv/**',
      '**/.wrangler/**',
      '.superpowers/**',
      // MPEG-TS segments are named *.ts; they are media, not TypeScript.
      'packages/cf/fixtures/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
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
