#!/usr/bin/env node
/**
 * Deterministic OpenAPI 3.1 -> TypeScript contract generator for Elephant GTM Core.
 * Single-source contract per ADR-001: Rust `utoipa` emits `packages/gtm-contract/openapi.json`,
 * and this script emits `packages/gtm-contract/src/generated.ts` with zero duplicate hand-written types.
 *
 * Usage:
 *   node scripts/gen-gtm-contract.mjs          # regenerate src/generated.ts
 *   node scripts/gen-gtm-contract.mjs --check  # fail with exit 1 if drifted
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const specPath = resolve(root, 'packages/gtm-contract/openapi.json');
const outPath = resolve(root, 'packages/gtm-contract/src/generated.ts');
const checkOnly = process.argv.includes('--check');

/** @param {string} name */
function safeProp(name) {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) ? name : JSON.stringify(name);
}

/** @param {string} ref */
function refName(ref) {
  const parts = ref.split('/');
  const raw = parts[parts.length - 1] ?? 'unknown';
  return `components['schemas'][${JSON.stringify(raw)}]`;
}

/** @param {any} schema @param {number} depth */
function schemaToTs(schema, depth = 0) {
  if (!schema || typeof schema !== 'object') return 'unknown';
  if (typeof schema.$ref === 'string') return refName(schema.$ref);

  if (Array.isArray(schema.enum)) {
    return schema.enum.map((v) => JSON.stringify(v)).join(' | ') || 'never';
  }

  if (Array.isArray(schema.oneOf)) {
    const parts = schema.oneOf.map((s) => schemaToTs(s, depth));
    return `(${parts.join(' | ')})`;
  }
  if (Array.isArray(schema.anyOf)) {
    const parts = schema.anyOf.map((s) => schemaToTs(s, depth));
    return `(${parts.join(' | ')})`;
  }
  if (Array.isArray(schema.allOf)) {
    const parts = schema.allOf.map((s) => schemaToTs(s, depth));
    return `(${parts.join(' & ')})`;
  }

  // OpenAPI 3.1 nullable array type: e.g. ["string", "null"]
  if (Array.isArray(schema.type)) {
    const nonNull = schema.type.filter((t) => t !== 'null');
    const hasNull = schema.type.includes('null');
    const mapped = nonNull.map((t) => schemaToTs({ ...schema, type: t }, depth));
    if (hasNull) mapped.push('null');
    return mapped.length > 1 ? `(${mapped.join(' | ')})` : (mapped[0] ?? 'unknown');
  }

  if (schema.type === 'string') return 'string';
  if (schema.type === 'integer' || schema.type === 'number') return 'number';
  if (schema.type === 'boolean') return 'boolean';
  if (schema.type === 'null') return 'null';
  if (schema.type === 'array') {
    const itemType = schemaToTs(schema.items, depth);
    return `(${itemType})[]`;
  }

  if (schema.type === 'object' || schema.properties || schema.additionalProperties !== undefined) {
    const props = schema.properties ?? {};
    const required = new Set(Array.isArray(schema.required) ? schema.required : []);
    const keys = Object.keys(props).sort();
    const indent = '  '.repeat(depth + 1);
    const closeIndent = '  '.repeat(depth);

    if (keys.length === 0) {
      if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
        return `Record<string, ${schemaToTs(schema.additionalProperties, depth)}>`;
      }
      return 'Record<string, unknown>';
    }

    const lines = keys.map((k) => {
      const opt = required.has(k) ? '' : '?';
      return `${indent}${safeProp(k)}${opt}: ${schemaToTs(props[k], depth + 1)};`;
    });
    if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
      lines.push(`${indent}[key: string]: ${schemaToTs(schema.additionalProperties, depth + 1)};`);
    }
    return `{\n${lines.join('\n')}\n${closeIndent}}`;
  }

  return 'unknown';
}

const spec = JSON.parse(readFileSync(specPath, 'utf8'));
const schemas = spec.components?.schemas ?? {};
const schemaNames = Object.keys(schemas).sort();
const pathsObj = spec.paths ?? {};
const pathKeys = Object.keys(pathsObj).sort();

const out = [];
out.push('/**');
out.push(' * AUTO-GENERATED from packages/gtm-contract/openapi.json via scripts/gen-gtm-contract.mjs.');
out.push(' * DO NOT EDIT BY HAND. Re-run `cargo run -p gtm-openapi` + `node scripts/gen-gtm-contract.mjs`.');
out.push(' */');
out.push('');
out.push('export interface components {');
out.push('  schemas: {');
for (const name of schemaNames) {
  out.push(`    ${safeProp(name)}: ${schemaToTs(schemas[name], 2)};`);
}
out.push('  };');
out.push('}');
out.push('');

// Top-level named type aliases for every Rust utoipa schema
for (const name of schemaNames) {
  if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)) {
    out.push(`export type ${name} = components['schemas'][${JSON.stringify(name)}];`);
  }
}
out.push('');

// Path/method map for typed API calls
out.push('export interface paths {');
for (const p of pathKeys) {
  const ops = pathsObj[p] ?? {};
  const methods = Object.keys(ops)
    .filter((m) => ['get', 'post', 'put', 'patch', 'delete'].includes(m.toLowerCase()))
    .sort();
  out.push(`  ${JSON.stringify(p)}: {`);
  for (const m of methods) {
    const op = ops[m];
    const reqSchema = op?.requestBody?.content?.['application/json']?.schema;
    const reqTs = reqSchema ? schemaToTs(reqSchema, 3) : 'never';
    const resp200 =
      op?.responses?.['200']?.content?.['application/json']?.schema ??
      op?.responses?.['201']?.content?.['application/json']?.schema;
    const respTs = resp200 ? schemaToTs(resp200, 3) : 'unknown';
    out.push(`    ${m.toLowerCase()}: {`);
    out.push(`      operationId: ${JSON.stringify(op?.operationId ?? `${m}_${p}`)};`);
    out.push(`      requestBody: ${reqTs};`);
    out.push(`      response: ${respTs};`);
    out.push('    };');
  }
  out.push('  };');
}
out.push('}');
out.push('');
out.push(`export const GTM_OPENAPI_VERSION = ${JSON.stringify(spec.openapi ?? '3.1.0')} as const;`);
out.push(`export const GTM_PATH_COUNT = ${pathKeys.length} as const;`);
out.push(`export const GTM_SCHEMA_COUNT = ${schemaNames.length} as const;`);
out.push('');

const generated = out.join('\n');

if (checkOnly) {
  let existing = '';
  try {
    existing = readFileSync(outPath, 'utf8');
  } catch {
    console.error(`Missing generated contract: ${outPath}`);
    process.exit(1);
  }
  if (existing !== generated) {
    console.error(
      'DRIFT DETECTED: packages/gtm-contract/src/generated.ts does not match openapi.json. Run `node scripts/gen-gtm-contract.mjs`.',
    );
    process.exit(1);
  }
  console.log(
    `OK: @vision/gtm-contract in sync (${pathKeys.length} paths, ${schemaNames.length} schemas).`,
  );
} else {
  writeFileSync(outPath, generated, 'utf8');
  console.log(
    `Generated ${outPath} (${pathKeys.length} paths, ${schemaNames.length} schemas).`,
  );
}
