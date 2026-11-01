// Placeholder build: writes dist/index.html so the Worker's assets directory exists.
// Replaced by the Vite build when the SPA arrives.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';

const dist = new URL('../dist/', import.meta.url);
mkdirSync(fileURLToPath(dist), { recursive: true });
writeFileSync(
  new URL('index.html', dist),
  `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Vision</title>
  </head>
  <body>
    <h1>Vision</h1>
  </body>
</html>
`,
);
