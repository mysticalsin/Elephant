#!/usr/bin/env node
/**
 * Deterministic SQL migrations bundler for ElephantStore (SQLite Durable Object).
 * Reads `packages/db/migrations/meta/_journal.json` in `idx` order and embeds every
 * migration SQL file into `packages/db/src/migrations-bundle.ts` so a Worker without
 * D1 bindings can apply all migrations atomically at runtime.
 *
 * Usage:
 *   node scripts/gen-db-migrations-bundle.mjs          # regenerate migrations-bundle.ts
 *   node scripts/gen-db-migrations-bundle.mjs --check  # fail with exit 1 if drifted
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const migrationsDir = resolve(root, 'packages/db/migrations');
const journalPath = resolve(migrationsDir, 'meta/_journal.json');
const outPath = resolve(root, 'packages/db/src/migrations-bundle.ts');
const checkOnly = process.argv.includes('--check');

const journal = JSON.parse(readFileSync(journalPath, 'utf8'));
if (!Array.isArray(journal.entries) || journal.entries.length === 0) {
  throw new Error(`Invalid or empty migrations journal at ${journalPath}`);
}

const entries = [...journal.entries].sort((a, b) => a.idx - b.idx);
const journalTags = new Set();

for (const entry of entries) {
  if (typeof entry.idx !== 'number' || typeof entry.tag !== 'string' || entry.tag.length === 0) {
    throw new Error(`Malformed journal entry: ${JSON.stringify(entry)}`);
  }
  if (journalTags.has(entry.tag)) {
    throw new Error(`Duplicate migration tag in journal: ${entry.tag}`);
  }
  journalTags.add(entry.tag);
}

const sqlFiles = readdirSync(migrationsDir)
  .filter((name) => name.endsWith('.sql'))
  .sort();
for (const file of sqlFiles) {
  const tag = file.slice(0, -'.sql'.length);
  if (!journalTags.has(tag)) {
    throw new Error(`Unjournaled migration file found: packages/db/migrations/${file}`);
  }
}

const lines = [
  '/**',
  ' * AUTO-GENERATED from packages/db/migrations via scripts/gen-db-migrations-bundle.mjs.',
  ' * DO NOT EDIT BY HAND. Re-run `node scripts/gen-db-migrations-bundle.mjs`.',
  ' */',
  '',
  'export interface BundledMigration {',
  '  readonly idx: number;',
  '  readonly tag: string;',
  '  readonly sql: string;',
  '}',
  '',
  'export const MIGRATIONS_BUNDLE: readonly BundledMigration[] = [',
];

for (const entry of entries) {
  const sqlFile = resolve(migrationsDir, `${entry.tag}.sql`);
  const sql = readFileSync(sqlFile, 'utf8').replace(/\r\n/g, '\n');
  lines.push('  {');
  lines.push(`    idx: ${entry.idx},`);
  lines.push(`    tag: ${JSON.stringify(entry.tag)},`);
  lines.push(`    sql: ${JSON.stringify(sql)},`);
  lines.push('  },');
}

lines.push('] as const;');
lines.push('');

const output = lines.join('\n');

if (checkOnly) {
  let current;
  try {
    current = readFileSync(outPath, 'utf8');
  } catch {
    current = '';
  }
  if (current !== output) {
    console.error(
      'packages/db/src/migrations-bundle.ts is out of date. Run `node scripts/gen-db-migrations-bundle.mjs`.',
    );
    process.exit(1);
  }
  console.log(
    `migrations-bundle check OK (${entries.length} migrations up to date in packages/db/src/migrations-bundle.ts).`,
  );
} else {
  writeFileSync(outPath, output, 'utf8');
  console.log(
    `Bundled ${entries.length} migrations -> packages/db/src/migrations-bundle.ts (${output.length} bytes).`,
  );
}
