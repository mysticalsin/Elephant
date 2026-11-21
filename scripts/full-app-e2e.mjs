// Headed full-app pass on Chromium, then WebKit. Each browser gets a fresh local wrangler
// e2e database (D1 migrations, local R2, fake AI and media, dev outbox). Nothing is sent to
// the live site. People other than the harness bootstrap admin are @example.invalid.
//
//   npm run e2e:full
//
// On Linux without a display, wrap it: xvfb-run -a npm run e2e:full
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import https from 'node:https';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const origin = 'https://localhost:8788';

function ping() {
  return new Promise((resolve) => {
    const req = https.get(`${origin}/sign-in`, { rejectUnauthorized: false }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on('error', () => resolve(0));
    req.setTimeout(2_000, () => {
      req.destroy();
      resolve(0);
    });
  });
}

async function waitReady() {
  const deadline = Date.now() + 240_000;
  while (Date.now() < deadline) {
    if ((await ping()) === 200) return;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error(`e2e server did not answer ${origin}`);
}

function startServer(skipBuild) {
  const child = spawn('node', ['scripts/e2e-server.mjs'], {
    cwd: root,
    env: {
      ...process.env,
      E2E_PORT: '8788',
      E2E_HOST: 'localhost',
      E2E_SKIP_BUILD: skipBuild ? '1' : '0',
    },
    stdio: 'inherit',
  });
  return child;
}

async function stopServer(child) {
  if (!child || child.exitCode !== null) return;
  child.kill('SIGTERM');
  const deadline = Date.now() + 15_000;
  while (child.exitCode === null && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  if (child.exitCode === null) child.kill('SIGKILL');
}

function runBrowser(name) {
  return new Promise((resolve) => {
    const child = spawn(
      'npx',
      [
        'playwright',
        'test',
        '--config',
        'playwright.full-app.config.ts',
        '--project',
        name,
        '--headed',
        '--workers=1',
      ],
      { cwd: root, env: process.env, stdio: 'inherit' },
    );
    child.on('exit', (code) => resolve(code ?? 1));
  });
}

const built = existsSync(join(root, 'apps/web/dist/index.html'));
let failed = 0;
for (const [index, name] of ['chromium', 'webkit'].entries()) {
  console.log(`\n[e2e:full] ${name}: fresh database on ${origin}`);
  const server = startServer(built || index > 0);
  try {
    await waitReady();
    const code = await runBrowser(name);
    if (code !== 0) {
      failed = code;
      console.error(`[e2e:full] ${name} exited ${code}`);
    }
  } finally {
    await stopServer(server);
  }
}
process.exit(failed);
