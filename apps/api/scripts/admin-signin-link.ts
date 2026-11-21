/**
 * Prints a single-use sign-in URL for an existing admin and stores its hash in D1.
 * The URL is valid for 15 minutes and works once. Run from apps/api:
 *   npm run admin:signin-link -w @vision/api -- sam.staff@mantu.com --origin https://vision.example
 * Needs `wrangler login` for production. Nothing secret is written to the database or the SQL shown.
 */
import { spawnSync } from 'node:child_process';
import { USAGE, buildAdminSigninLink, parseCliArgs, wranglerArgs } from './admin-link.js';

async function main(): Promise<void> {
  const options = parseCliArgs(process.argv.slice(2));
  const link = await buildAdminSigninLink({
    email: options.email,
    origin: options.origin,
    now: Date.now(),
  });

  console.log(`SQL (${options.env}${options.dryRun ? ', dry run' : ''}):\n${link.sql}\n`);
  if (!options.dryRun) {
    // execFile-style argv, no shell: nothing in the SQL can be interpreted by a shell.
    const run = spawnSync('npx', wranglerArgs(options.env, link.sql), { stdio: 'inherit' });
    if (run.status !== 0) throw new Error('wrangler failed; no link was created');
  }
  console.log(
    `Sign-in URL (single use, expires ${new Date(link.expiresAt).toISOString()}):\n${link.url}`,
  );
  if (options.dryRun)
    console.log('\n(dry run: this URL will not work until the SQL above is executed)');
}

main().catch((err: unknown) => {
  console.error(`${err instanceof Error ? err.message : String(err)}\n\n${USAGE}`);
  process.exit(1);
});
