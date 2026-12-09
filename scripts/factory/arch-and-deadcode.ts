#!/usr/bin/env node
/**
 * Architecture Boundary, Circular Dependency, and Orphan/Dead-Code Static Analyzer.
 *
 * Uses the TypeScript Compiler API (`ts.createSourceFile` + AST traversal) across:
 *   - packages/core/src
 *   - packages/gtm-contract/src
 *   - apps/api/src
 *   - apps/web/src
 *
 * Usage:
 *   node --import tsx scripts/factory/arch-and-deadcode.ts [--json]
 *
 * Exit code:
 *   0 when 0 boundary violations, 0 runtime cycles, and 0 orphan modules.
 *   1 on any violation.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

export interface BoundaryViolation {
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly specifier: string;
  readonly rule: string;
  readonly message: string;
}

export interface CycleReport {
  readonly scope: string;
  readonly cycle: readonly string[];
}

export interface ExportedSymbol {
  readonly name: string;
  readonly kind: 'value' | 'type';
  readonly line: number;
}

export interface UnusedExportEntry {
  readonly file: string;
  readonly symbol: string;
  readonly kind: 'value' | 'type';
  readonly line: number;
}

export interface ArchitectureReport {
  readonly ok: boolean;
  readonly scannedFiles: {
    readonly core: number;
    readonly gtmContract: number;
    readonly api: number;
    readonly web: number;
    readonly total: number;
  };
  readonly boundaryViolations: readonly BoundaryViolation[];
  readonly runtimeCycles: readonly CycleReport[];
  readonly typeOnlyCycles: readonly CycleReport[];
  readonly orphanModules: readonly string[];
  readonly reachability: {
    readonly apiGtmEmbeddedChecked: number;
    readonly apiGtmEmbeddedReachable: number;
    readonly webInsightsChecked: number;
    readonly webInsightsReachable: number;
  };
  readonly unusedExportsTelemetry: {
    readonly totalExportsScanned: number;
    readonly unusedCount: number;
    readonly unusedValueExports: number;
    readonly unusedTypeExports: number;
    readonly entries: readonly UnusedExportEntry[];
  };
}

interface ParsedImportEdge {
  readonly specifier: string;
  readonly line: number;
  readonly column: number;
  readonly isTypeOnly: boolean;
  readonly kind: 'import' | 'export-from' | 'dynamic-import' | 'require';
  readonly importedNames: readonly string[];
  readonly importsNamespace: boolean;
  readonly importsDefault: boolean;
}

interface ParsedModuleInfo {
  readonly relPath: string;
  readonly absPath: string;
  readonly imports: readonly ParsedImportEdge[];
  readonly exports: readonly ExportedSymbol[];
}

const TEST_FILE_RE = /(?:^|\/)__tests__\/|\.(?:test|spec)\.[cm]?[jt]sx?$/i;
const SOURCE_EXT_RE = /\.(?:ts|tsx|mts|cts)$/;
const RESOLVE_CANDIDATE_EXTS = [
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
] as const;

function toPosix(p: string): string {
  return p.replace(/\\/g, '/');
}

function isProductionSourceFile(relPosix: string): boolean {
  if (!SOURCE_EXT_RE.test(relPosix)) return false;
  if (relPosix.endsWith('.d.ts') || relPosix.endsWith('.d.mts') || relPosix.endsWith('.d.cts')) {
    return false;
  }
  if (TEST_FILE_RE.test(relPosix)) return false;
  return true;
}

function walkProductionFiles(repoRoot: string, relDir: string): string[] {
  const absDir = path.join(repoRoot, relDir);
  if (!fs.existsSync(absDir)) return [];
  const results: string[] = [];

  function visit(currentAbs: string): void {
    const entries = fs.readdirSync(currentAbs, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.wrangler') {
        continue;
      }
      const nextAbs = path.join(currentAbs, entry.name);
      if (entry.isDirectory()) {
        visit(nextAbs);
      } else {
        const relPosix = toPosix(path.relative(repoRoot, nextAbs));
        if (isProductionSourceFile(relPosix)) {
          results.push(relPosix);
        }
      }
    }
  }

  visit(absDir);
  results.sort();
  return results;
}

function getLineCol(sf: ts.SourceFile, pos: number): { line: number; column: number } {
  const lc = sf.getLineAndCharacterOfPosition(pos);
  return { line: lc.line + 1, column: lc.character + 1 };
}

function hasExportModifier(node: ts.Node): boolean {
  const modifiers = ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined;
  return Boolean(modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
}

function hasDefaultModifier(node: ts.Node): boolean {
  const modifiers = ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined;
  return Boolean(modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword));
}

function collectBindingNames(name: ts.BindingName, out: string[]): void {
  if (ts.isIdentifier(name)) {
    out.push(name.text);
  } else if (ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name)) {
    for (const el of name.elements) {
      if (ts.isBindingElement(el)) {
        collectBindingNames(el.name, out);
      }
    }
  }
}

function parseModuleAst(repoRoot: string, relPath: string): ParsedModuleInfo {
  const absPath = path.join(repoRoot, relPath);
  const sourceText = fs.readFileSync(absPath, 'utf8');
  const scriptKind = relPath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(absPath, sourceText, ts.ScriptTarget.Latest, true, scriptKind);

  const imports: ParsedImportEdge[] = [];
  const exports: ExportedSymbol[] = [];

  function visit(node: ts.Node): void {
    // 1. Static import declarations
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      const importedNames: string[] = [];
      let importsNamespace = false;
      let importsDefault = false;
      let isTypeOnly = false;

      if (clause) {
        if (clause.name) {
          importsDefault = true;
        }
        if (clause.namedBindings) {
          if (ts.isNamespaceImport(clause.namedBindings)) {
            importsNamespace = true;
          } else if (ts.isNamedImports(clause.namedBindings)) {
            for (const el of clause.namedBindings.elements) {
              importedNames.push(el.propertyName ? el.propertyName.text : el.name.text);
            }
          }
        }
        if (clause.isTypeOnly) {
          isTypeOnly = true;
        } else if (
          !clause.name &&
          clause.namedBindings &&
          ts.isNamedImports(clause.namedBindings) &&
          clause.namedBindings.elements.length > 0 &&
          clause.namedBindings.elements.every((el) => el.isTypeOnly)
        ) {
          isTypeOnly = true;
        }
      }

      const { line, column } = getLineCol(sf, node.moduleSpecifier.getStart(sf));
      imports.push({
        specifier: node.moduleSpecifier.text,
        line,
        column,
        isTypeOnly,
        kind: 'import',
        importedNames,
        importsNamespace,
        importsDefault,
      });
    }

    // 2. Re-export declarations (`export ... from '...'`) and local `export { ... }`
    if (ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        const importedNames: string[] = [];
        let importsNamespace = false;
        let isTypeOnly = Boolean(node.isTypeOnly);

        if (!node.exportClause) {
          importsNamespace = true;
        } else if (ts.isNamespaceExport(node.exportClause)) {
          importsNamespace = true;
          const { line } = getLineCol(sf, node.exportClause.name.getStart(sf));
          exports.push({
            name: node.exportClause.name.text,
            kind: isTypeOnly ? 'type' : 'value',
            line,
          });
        } else if (ts.isNamedExports(node.exportClause)) {
          for (const el of node.exportClause.elements) {
            importedNames.push(el.propertyName ? el.propertyName.text : el.name.text);
            const { line } = getLineCol(sf, el.name.getStart(sf));
            exports.push({
              name: el.name.text,
              kind: isTypeOnly || el.isTypeOnly ? 'type' : 'value',
              line,
            });
          }
          if (
            !isTypeOnly &&
            node.exportClause.elements.length > 0 &&
            node.exportClause.elements.every((el) => el.isTypeOnly)
          ) {
            isTypeOnly = true;
          }
        }

        const { line, column } = getLineCol(sf, node.moduleSpecifier.getStart(sf));
        imports.push({
          specifier: node.moduleSpecifier.text,
          line,
          column,
          isTypeOnly,
          kind: 'export-from',
          importedNames,
          importsNamespace,
          importsDefault: importedNames.includes('default'),
        });
      } else if (node.exportClause && ts.isNamedExports(node.exportClause)) {
        for (const el of node.exportClause.elements) {
          const { line } = getLineCol(sf, el.name.getStart(sf));
          exports.push({
            name: el.name.text,
            kind: node.isTypeOnly || el.isTypeOnly ? 'type' : 'value',
            line,
          });
        }
      }
    }

    // 3. Dynamic `import('...')` and `require('...')`
    if (ts.isCallExpression(node) && node.arguments.length >= 1) {
      const firstArg = node.arguments[0];
      if (firstArg && ts.isStringLiteralLike(firstArg)) {
        if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
          const { line, column } = getLineCol(sf, firstArg.getStart(sf));
          imports.push({
            specifier: firstArg.text,
            line,
            column,
            isTypeOnly: false,
            kind: 'dynamic-import',
            importedNames: [],
            importsNamespace: true,
            importsDefault: true,
          });
        } else if (ts.isIdentifier(node.expression) && node.expression.text === 'require') {
          const { line, column } = getLineCol(sf, firstArg.getStart(sf));
          imports.push({
            specifier: firstArg.text,
            line,
            column,
            isTypeOnly: false,
            kind: 'require',
            importedNames: [],
            importsNamespace: true,
            importsDefault: true,
          });
        }
      }
    }

    // 4. Top-level export statements (for unused-export telemetry)
    if (node.parent === sf) {
      if (ts.isExportAssignment(node)) {
        const { line } = getLineCol(sf, node.getStart(sf));
        exports.push({ name: 'default', kind: 'value', line });
      } else if (hasExportModifier(node)) {
        const isDefault = hasDefaultModifier(node);
        const { line } = getLineCol(sf, node.getStart(sf));
        if (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) {
          exports.push({
            name: isDefault ? 'default' : (node.name?.text ?? 'default'),
            kind: 'value',
            line,
          });
        } else if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) {
          exports.push({ name: node.name.text, kind: 'type', line });
        } else if (ts.isEnumDeclaration(node)) {
          exports.push({ name: node.name.text, kind: 'value', line });
        } else if (ts.isVariableStatement(node)) {
          for (const decl of node.declarationList.declarations) {
            const names: string[] = [];
            collectBindingNames(decl.name, names);
            for (const name of names) {
              exports.push({ name, kind: 'value', line });
            }
          }
        }
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sf);
  return { relPath, absPath, imports, exports };
}

/**
 * Resolves a local or `@/` import specifier to a repo-relative POSIX path if it exists on disk.
 */
function resolveLocalSpecifier(
  repoRoot: string,
  fromRelPath: string,
  specifier: string,
  knownFiles: ReadonlySet<string>,
): string | null {
  let candidateBaseAbs: string;

  if (specifier.startsWith('./') || specifier.startsWith('../')) {
    candidateBaseAbs = path.resolve(path.dirname(path.join(repoRoot, fromRelPath)), specifier);
  } else if (specifier.startsWith('@/') && fromRelPath.startsWith('apps/web/src/')) {
    candidateBaseAbs = path.resolve(repoRoot, 'apps/web/src', specifier.slice(2));
  } else {
    return null;
  }

  const candidateBases = [candidateBaseAbs];
  // ESM TypeScript imports use `.js` / `.jsx` / `.mjs` extensions pointing to `.ts` / `.tsx` sources.
  if (/\.(?:js|jsx|mjs|cjs)$/.test(candidateBaseAbs)) {
    candidateBases.push(candidateBaseAbs.replace(/\.(?:js|jsx|mjs|cjs)$/, ''));
  }

  for (const base of candidateBases) {
    const exactRel = toPosix(path.relative(repoRoot, base));
    if (knownFiles.has(exactRel)) return exactRel;

    for (const ext of RESOLVE_CANDIDATE_EXTS) {
      const withExtRel = toPosix(path.relative(repoRoot, `${base}${ext}`));
      if (knownFiles.has(withExtRel)) return withExtRel;
    }

    for (const ext of ['.ts', '.tsx', '.mts', '.js', '.jsx']) {
      const indexRel = toPosix(path.relative(repoRoot, path.join(base, `index${ext}`)));
      if (knownFiles.has(indexRel)) return indexRel;
    }
  }

  return null;
}

function checkImportBoundaries(
  repoRoot: string,
  modules: readonly ParsedModuleInfo[],
): BoundaryViolation[] {
  const violations: BoundaryViolation[] = [];

  for (const mod of modules) {
    for (const imp of mod.imports) {
      const spec = imp.specifier;
      const resolvedRel =
        spec.startsWith('./') || spec.startsWith('../')
          ? toPosix(path.relative(repoRoot, path.resolve(path.dirname(mod.absPath), spec)))
          : null;

      // Rule 1: packages/core/src/** (non-test)
      if (mod.relPath.startsWith('packages/core/src/')) {
        if (
          spec.startsWith('cloudflare:') ||
          spec.startsWith('@cloudflare/') ||
          spec.startsWith('node:') ||
          spec === '@vision/api' ||
          spec.startsWith('@vision/api/') ||
          spec === '@vision/web' ||
          spec.startsWith('@vision/web/') ||
          spec.startsWith('apps/') ||
          (resolvedRel !== null && resolvedRel.startsWith('apps/'))
        ) {
          violations.push({
            file: mod.relPath,
            line: imp.line,
            column: imp.column,
            specifier: spec,
            rule: 'core-runtime-agnostic-boundary',
            message: `packages/core/src must remain runtime-agnostic and never import "${spec}"`,
          });
        }
      }

      // Rule 2: packages/gtm-contract/src/**
      if (mod.relPath.startsWith('packages/gtm-contract/src/')) {
        if (
          spec.startsWith('cloudflare:') ||
          spec.startsWith('@cloudflare/') ||
          spec.startsWith('apps/') ||
          spec === '@vision/api' ||
          spec.startsWith('@vision/api/') ||
          spec === '@vision/web' ||
          spec.startsWith('@vision/web/') ||
          (resolvedRel !== null && resolvedRel.startsWith('apps/'))
        ) {
          violations.push({
            file: mod.relPath,
            line: imp.line,
            column: imp.column,
            specifier: spec,
            rule: 'gtm-contract-boundary',
            message: `packages/gtm-contract/src must never import platform or app module "${spec}"`,
          });
        }
      }

      // Rule 3: apps/web/src/**
      if (mod.relPath.startsWith('apps/web/src/')) {
        const forbiddenServerPkg =
          spec.startsWith('cloudflare:') ||
          spec.startsWith('@cloudflare/') ||
          spec.startsWith('node:') ||
          spec.startsWith('apps/api/') ||
          spec === 'apps/api' ||
          spec.startsWith('services/') ||
          spec === '@vision/api' ||
          spec.startsWith('@vision/api/') ||
          spec === '@vision/db' ||
          spec.startsWith('@vision/db/') ||
          spec === '@vision/cf' ||
          spec.startsWith('@vision/cf/') ||
          spec === 'hono' ||
          spec.startsWith('hono/') ||
          spec === 'drizzle-orm' ||
          spec.startsWith('drizzle-orm/') ||
          (resolvedRel !== null &&
            (resolvedRel.startsWith('apps/api/') || resolvedRel.startsWith('services/')));

        if (forbiddenServerPkg) {
          violations.push({
            file: mod.relPath,
            line: imp.line,
            column: imp.column,
            specifier: spec,
            rule: 'web-client-only-boundary',
            message: `apps/web/src must never import server/API/platform module "${spec}"`,
          });
        }
      }
    }
  }

  return violations;
}

/**
 * Tarjan's strongly connected components + deterministic DFS cycle extraction.
 */
function detectCyclesInScope(
  scopeName: string,
  nodes: readonly string[],
  adjacency: ReadonlyMap<string, readonly string[]>,
): CycleReport[] {
  const nodeSet = new Set(nodes);
  let indexCounter = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const sccs: string[][] = [];

  function strongConnect(v: string): void {
    indices.set(v, indexCounter);
    lowlink.set(v, indexCounter);
    indexCounter += 1;
    stack.push(v);
    onStack.add(v);

    for (const w of adjacency.get(v) ?? []) {
      if (!nodeSet.has(w)) continue;
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const component: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        component.push(w);
      } while (w !== v);
      component.sort();
      sccs.push(component);
    }
  }

  for (const node of [...nodes].sort()) {
    if (!indices.has(node)) strongConnect(node);
  }

  const cycles: CycleReport[] = [];

  for (const scc of sccs) {
    if (scc.length === 1) {
      const single = scc[0]!;
      if ((adjacency.get(single) ?? []).includes(single)) {
        cycles.push({ scope: scopeName, cycle: [single, single] });
      }
      continue;
    }

    // Extract one concrete minimal cycle inside this SCC via BFS from its lexicographically first node.
    const sccSet = new Set(scc);
    const start = scc[0]!;
    const queue: string[][] = [[start]];
    const visited = new Set<string>();
    let foundCycle: string[] | null = null;

    while (queue.length > 0 && !foundCycle) {
      const currentPath = queue.shift()!;
      const tail = currentPath[currentPath.length - 1]!;
      for (const next of adjacency.get(tail) ?? []) {
        if (!sccSet.has(next)) continue;
        if (next === start) {
          foundCycle = [...currentPath, start];
          break;
        }
        if (!visited.has(next)) {
          visited.add(next);
          queue.push([...currentPath, next]);
        }
      }
    }

    cycles.push({
      scope: scopeName,
      cycle: foundCycle ?? [...scc, start],
    });
  }

  return cycles;
}

function computeReachable(
  entrypoints: readonly string[],
  adjacency: ReadonlyMap<string, readonly string[]>,
): Set<string> {
  const visited = new Set<string>();
  const queue = [...entrypoints];
  for (const ep of entrypoints) visited.add(ep);

  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const next of adjacency.get(current) ?? []) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }

  return visited;
}

export function analyzeArchitecture(repoRoot: string): ArchitectureReport {
  const coreFiles = walkProductionFiles(repoRoot, 'packages/core/src');
  const contractFiles = walkProductionFiles(repoRoot, 'packages/gtm-contract/src');
  const apiFiles = walkProductionFiles(repoRoot, 'apps/api/src');
  const webFiles = walkProductionFiles(repoRoot, 'apps/web/src');

  const allFiles = [...coreFiles, ...contractFiles, ...apiFiles, ...webFiles];
  const knownFiles = new Set(allFiles);
  const parsedByPath = new Map<string, ParsedModuleInfo>();

  for (const relPath of allFiles) {
    parsedByPath.set(relPath, parseModuleAst(repoRoot, relPath));
  }

  const allModules = [...parsedByPath.values()];

  // 1. Import boundary rules
  const boundaryViolations = checkImportBoundaries(repoRoot, allModules);

  // Build adjacency lists (runtime-only vs all-imports including type-only)
  const runtimeAdj = new Map<string, string[]>();
  const allAdj = new Map<string, string[]>();

  for (const mod of allModules) {
    const runtimeTargets = new Set<string>();
    const allTargets = new Set<string>();
    for (const imp of mod.imports) {
      const target = resolveLocalSpecifier(repoRoot, mod.relPath, imp.specifier, knownFiles);
      if (!target) continue;
      allTargets.add(target);
      if (!imp.isTypeOnly) {
        runtimeTargets.add(target);
      }
    }
    runtimeAdj.set(mod.relPath, [...runtimeTargets].sort());
    allAdj.set(mod.relPath, [...allTargets].sort());
  }

  // 2. Circular dependency detector across apps/api/src/gtm-embedded/*.ts & packages/core/src/*.ts
  const gtmEmbeddedFiles = apiFiles.filter(
    (f) => f.startsWith('apps/api/src/gtm-embedded/') && f.endsWith('.ts'),
  );
  const coreTopLevelFiles = coreFiles.filter((f) => /^packages\/core\/src\/[^/]+\.ts$/.test(f));

  const runtimeCycles: CycleReport[] = [
    ...detectCyclesInScope('apps/api/src/gtm-embedded', gtmEmbeddedFiles, runtimeAdj),
    ...detectCyclesInScope('packages/core/src', coreTopLevelFiles, runtimeAdj),
    ...detectCyclesInScope('packages/core/src/**', coreFiles, runtimeAdj).filter(
      (c) => !c.cycle.every((node) => /^packages\/core\/src\/[^/]+\.ts$/.test(node)),
    ),
  ];

  const runtimeCycleKeys = new Set(runtimeCycles.map((c) => `${c.scope}:${c.cycle.join('->')}`));
  const allScopeCycles: CycleReport[] = [
    ...detectCyclesInScope('apps/api/src/gtm-embedded', gtmEmbeddedFiles, allAdj),
    ...detectCyclesInScope('packages/core/src', coreTopLevelFiles, allAdj),
  ];
  const typeOnlyCycles = allScopeCycles.filter(
    (c) => !runtimeCycleKeys.has(`${c.scope}:${c.cycle.join('->')}`),
  );

  // 3. Orphan file detector for apps/api/src/gtm-embedded/*.ts and apps/web/src/components/insights/*.tsx
  const apiEntrypoints = [
    'apps/api/src/worker.ts',
    'apps/api/src/app.ts',
    'apps/api/src/node.ts',
    'apps/api/src/scheduled.ts',
    'apps/api/src/index.ts',
  ].filter((ep) => knownFiles.has(ep));

  const webEntrypoints = ['apps/web/src/main.tsx', 'apps/web/src/router.tsx'].filter((ep) =>
    knownFiles.has(ep),
  );

  const apiReachable = computeReachable(apiEntrypoints, allAdj);
  const webReachable = computeReachable(webEntrypoints, allAdj);

  const webInsightsFiles = webFiles.filter(
    (f) => f.startsWith('apps/web/src/components/insights/') && f.endsWith('.tsx'),
  );

  const orphanModules: string[] = [];
  let apiGtmEmbeddedReachable = 0;
  for (const modPath of gtmEmbeddedFiles) {
    if (apiReachable.has(modPath)) {
      apiGtmEmbeddedReachable += 1;
    } else {
      orphanModules.push(modPath);
    }
  }

  let webInsightsReachable = 0;
  for (const modPath of webInsightsFiles) {
    if (webReachable.has(modPath)) {
      webInsightsReachable += 1;
    } else {
      orphanModules.push(modPath);
    }
  }

  // 4. Unused export telemetry across apps/api/src/gtm-embedded/*.ts & apps/web/src/components/insights/*.tsx
  const exportTargets = new Set([...gtmEmbeddedFiles, ...webInsightsFiles]);
  const usedExportsByTarget = new Map<string, Set<string>>();
  const wildcardUsedTargets = new Set<string>();

  for (const mod of [...apiFiles, ...webFiles]) {
    const info = parsedByPath.get(mod);
    if (!info) continue;
    for (const imp of info.imports) {
      const target = resolveLocalSpecifier(repoRoot, info.relPath, imp.specifier, knownFiles);
      if (!target || target === info.relPath || !exportTargets.has(target)) continue;
      if (imp.importsNamespace) {
        wildcardUsedTargets.add(target);
      }
      let bucket = usedExportsByTarget.get(target);
      if (!bucket) {
        bucket = new Set<string>();
        usedExportsByTarget.set(target, bucket);
      }
      if (imp.importsDefault) bucket.add('default');
      for (const name of imp.importedNames) bucket.add(name);
    }
  }

  let totalExportsScanned = 0;
  let unusedValueExports = 0;
  let unusedTypeExports = 0;
  const unusedEntries: UnusedExportEntry[] = [];

  for (const target of [...exportTargets].sort()) {
    const info = parsedByPath.get(target);
    if (!info) continue;
    const seenNames = new Set<string>();
    const usedSet = usedExportsByTarget.get(target);
    const allUsed = wildcardUsedTargets.has(target);

    for (const exp of info.exports) {
      if (seenNames.has(exp.name)) continue;
      seenNames.add(exp.name);
      totalExportsScanned += 1;
      if (!allUsed && !usedSet?.has(exp.name)) {
        if (exp.kind === 'value') unusedValueExports += 1;
        else unusedTypeExports += 1;
        unusedEntries.push({
          file: target,
          symbol: exp.name,
          kind: exp.kind,
          line: exp.line,
        });
      }
    }
  }

  const ok =
    boundaryViolations.length === 0 && runtimeCycles.length === 0 && orphanModules.length === 0;

  return {
    ok,
    scannedFiles: {
      core: coreFiles.length,
      gtmContract: contractFiles.length,
      api: apiFiles.length,
      web: webFiles.length,
      total: allFiles.length,
    },
    boundaryViolations,
    runtimeCycles,
    typeOnlyCycles,
    orphanModules,
    reachability: {
      apiGtmEmbeddedChecked: gtmEmbeddedFiles.length,
      apiGtmEmbeddedReachable,
      webInsightsChecked: webInsightsFiles.length,
      webInsightsReachable,
    },
    unusedExportsTelemetry: {
      totalExportsScanned,
      unusedCount: unusedEntries.length,
      unusedValueExports,
      unusedTypeExports,
      entries: unusedEntries,
    },
  };
}

function formatHumanReport(report: ArchitectureReport): string {
  const lines: string[] = [];
  lines.push('Elephant Architecture & Dead-Code Static Analysis');
  lines.push('=================================================');
  lines.push(
    `Scanned files: ${report.scannedFiles.total} (core=${report.scannedFiles.core}, gtm-contract=${report.scannedFiles.gtmContract}, api=${report.scannedFiles.api}, web=${report.scannedFiles.web})`,
  );
  lines.push(`Import boundary violations: ${report.boundaryViolations.length}`);
  for (const v of report.boundaryViolations) {
    lines.push(`  [FAIL] ${v.file}:${v.line}:${v.column} (${v.rule}): ${v.message}`);
  }

  lines.push(`Runtime circular dependencies: ${report.runtimeCycles.length}`);
  for (const c of report.runtimeCycles) {
    lines.push(`  [FAIL] (${c.scope}) ${c.cycle.join(' -> ')}`);
  }

  lines.push(`Type-only erased cycles (telemetry): ${report.typeOnlyCycles.length}`);
  for (const c of report.typeOnlyCycles) {
    lines.push(`  [INFO] (${c.scope}) ${c.cycle.join(' -> ')}`);
  }

  lines.push(
    `Orphan production modules: ${report.orphanModules.length} (gtm-embedded=${report.reachability.apiGtmEmbeddedReachable}/${report.reachability.apiGtmEmbeddedChecked} reachable, insights=${report.reachability.webInsightsReachable}/${report.reachability.webInsightsChecked} reachable)`,
  );
  for (const orphan of report.orphanModules) {
    lines.push(`  [FAIL] Orphan module: ${orphan}`);
  }

  lines.push(
    `Unused exports telemetry: ${report.unusedExportsTelemetry.unusedCount}/${report.unusedExportsTelemetry.totalExportsScanned} (values=${report.unusedExportsTelemetry.unusedValueExports}, types=${report.unusedExportsTelemetry.unusedTypeExports})`,
  );

  lines.push(`Verdict: ${report.ok ? 'PASS' : 'FAIL'}`);
  return lines.join('\n');
}

function runCli(): void {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const rootArg = args.find((a) => a.startsWith('--root='));
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const defaultRoot = path.resolve(scriptDir, '../..');
  const repoRoot = rootArg ? path.resolve(rootArg.slice('--root='.length)) : defaultRoot;

  const report = analyzeArchitecture(repoRoot);
  if (asJson) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`${formatHumanReport(report)}\n`);
  }
  process.exitCode = report.ok ? 0 : 1;
}

const isDirectEntry =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  runCli();
}
