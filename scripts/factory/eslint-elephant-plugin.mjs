/**
 * Custom ESLint flat-config plugin for Elephant static architecture & safety invariants.
 *
 * Zero external dependencies. Compatible with ESLint v9 and v10 flat config and
 * `@typescript-eslint/parser`.
 *
 * Rules:
 *   - elephant/no-unbounded-ai
 *   - elephant/no-unsafe-dom-sink
 *   - elephant/no-nondeterministic-random
 *   - elephant/no-legacy-brand-literals
 *   - elephant/no-purple-palette
 */

const TEST_FILE_RE = /(?:^|\/)__tests__\/|\.(?:test|spec)\.[cm]?[jt]sx?$/i;
const API_SRC_RE = /(?:^|\/)apps\/api\/src\//;
const WEB_SRC_RE = /(?:^|\/)apps\/web\/src\//;
const DETERMINISTIC_SCOPE_RE =
  /(?:^|\/)(?:apps\/web\/src\/components\/insights|apps\/api\/src\/gtm-embedded)\//;
const PURPLE_GUARD_SCOPE_RE =
  /(?:^|\/)apps\/web\/src\/(?:components\/insights|components\/landings|routes\/gtm)\//;
const PRIVACY_SCRUBBER_PATH_RE = /(?:PrivacyNotice|scrubber|privacy-scrubber)/i;

const AI_RECEIVER_RE = /workersAi|ai$/i;
const TIMEOUT_HELPER_RE = /^(?:withTimeout|runWithTimeout|raceWithTimeout)$/i;
const ALLOW_UNBOUNDED_AI_COMMENT_RE = /elephant-allow-unbounded-ai/i;

const LEGACY_BRAND_RE =
  /\b(Mantu|Amaris|Cal\.diy|Sellbird|Mandoc|DocuSign|Macro OS|Macro CRM|Aria Bridge)\b/i;

const PURPLE_TAILWIND_RE =
  /\b(?:bg|text|border|ring|from|to|via)-(?:purple|violet|indigo|fuchsia)-/;
const PURPLE_HEX_RE = /#(?:8b5cf6|7c3aed|a855f7|9333ea|6d28d9|c084fc)\b/i;

function getNormalizedFilename(context) {
  const raw =
    typeof context.filename === 'string'
      ? context.filename
      : typeof context.getFilename === 'function'
        ? context.getFilename()
        : '';
  return raw.replace(/\\/g, '/');
}

function getSourceCode(context) {
  if (context.sourceCode) return context.sourceCode;
  if (typeof context.getSourceCode === 'function') return context.getSourceCode();
  return null;
}

function getAncestors(context, node) {
  const sourceCode = getSourceCode(context);
  if (sourceCode && typeof sourceCode.getAncestors === 'function') {
    return sourceCode.getAncestors(node);
  }
  if (typeof context.getAncestors === 'function') {
    return context.getAncestors();
  }
  const chain = [];
  let current = node.parent;
  while (current) {
    chain.unshift(current);
    current = current.parent;
  }
  return chain;
}

function unwrapExpression(node) {
  let current = node;
  while (current) {
    if (
      current.type === 'ChainExpression' ||
      current.type === 'TSAsExpression' ||
      current.type === 'TSTypeAssertion' ||
      current.type === 'TSNonNullExpression' ||
      current.type === 'TSSatisfiesExpression'
    ) {
      current = current.expression;
      continue;
    }
    break;
  }
  return current;
}

function getMemberPropertyName(memberNode) {
  if (!memberNode || memberNode.type !== 'MemberExpression') return null;
  if (!memberNode.computed && memberNode.property.type === 'Identifier') {
    return memberNode.property.name;
  }
  if (
    memberNode.computed &&
    memberNode.property.type === 'Literal' &&
    typeof memberNode.property.value === 'string'
  ) {
    return memberNode.property.value;
  }
  return null;
}

function getPropertyKeyName(keyNode, computed) {
  if (!keyNode) return null;
  if (!computed && keyNode.type === 'Identifier') return keyNode.name;
  if (keyNode.type === 'Literal' && typeof keyNode.value === 'string') return keyNode.value;
  return null;
}

function getReceiverTerminalName(node) {
  const unwrapped = unwrapExpression(node);
  if (!unwrapped) return null;
  if (unwrapped.type === 'Identifier') return unwrapped.name;
  if (unwrapped.type === 'MemberExpression') return getMemberPropertyName(unwrapped);
  return null;
}

function isWorkersAiModelArg(arg) {
  if (!arg) return false;
  const unwrapped = unwrapExpression(arg);
  if (!unwrapped) return false;
  if (unwrapped.type === 'Literal') {
    return typeof unwrapped.value === 'string' && unwrapped.value.startsWith('@cf/');
  }
  if (unwrapped.type === 'TemplateLiteral') {
    const first = unwrapped.quasis[0]?.value?.raw ?? '';
    return first.startsWith('@cf/') || unwrapped.expressions.length > 0;
  }
  return (
    unwrapped.type === 'Identifier' ||
    unwrapped.type === 'MemberExpression' ||
    unwrapped.type === 'ConditionalExpression' ||
    unwrapped.type === 'LogicalExpression'
  );
}

function isPromiseRaceCall(node) {
  if (!node || node.type !== 'CallExpression') return false;
  const callee = unwrapExpression(node.callee);
  if (!callee || callee.type !== 'MemberExpression') return false;
  const obj = unwrapExpression(callee.object);
  const prop = getMemberPropertyName(callee);
  if (prop !== 'race' || !obj) return false;
  if (obj.type === 'Identifier' && obj.name === 'Promise') return true;
  if (obj.type === 'MemberExpression' && getMemberPropertyName(obj) === 'Promise') return true;
  return false;
}

function isTimeoutHelperCall(node) {
  if (!node || node.type !== 'CallExpression') return false;
  const callee = unwrapExpression(node.callee);
  if (!callee) return false;
  if (callee.type === 'Identifier') return TIMEOUT_HELPER_RE.test(callee.name);
  if (callee.type === 'MemberExpression') {
    const name = getMemberPropertyName(callee);
    return name !== null && TIMEOUT_HELPER_RE.test(name);
  }
  return false;
}

function isInsideTryBlock(ancestors, node) {
  for (let i = ancestors.length - 1; i >= 0; i -= 1) {
    const ancestor = ancestors[i];
    if (ancestor.type === 'TryStatement') {
      const childInChain = i + 1 < ancestors.length ? ancestors[i + 1] : node;
      if (childInChain === ancestor.block) return true;
    }
    if (
      ancestor.type === 'FunctionDeclaration' ||
      ancestor.type === 'FunctionExpression' ||
      ancestor.type === 'ArrowFunctionExpression'
    ) {
      break;
    }
  }
  return false;
}

function isRunnerForwardingAdapter(ancestors, callNode) {
  if (callNode.arguments.length < 2) return false;
  const secondArg = unwrapExpression(callNode.arguments[1]);
  if (!secondArg || secondArg.type !== 'Identifier') return false;

  for (let i = ancestors.length - 1; i >= 0; i -= 1) {
    const ancestor = ancestors[i];
    if (ancestor.type === 'Property' || ancestor.type === 'MethodDefinition') {
      const name = getPropertyKeyName(ancestor.key, Boolean(ancestor.computed));
      if (name === 'run') return true;
      break;
    }
    if (ancestor.type === 'FunctionDeclaration') {
      break;
    }
  }
  return false;
}

function getNumericMaxTokens(optionsArg) {
  const unwrapped = unwrapExpression(optionsArg);
  if (!unwrapped || unwrapped.type !== 'ObjectExpression') return null;
  for (const prop of unwrapped.properties) {
    if (prop.type !== 'Property') continue;
    const key = getPropertyKeyName(prop.key, Boolean(prop.computed));
    if (key !== 'max_tokens') continue;
    const val = unwrapExpression(prop.value);
    if (
      val &&
      val.type === 'Literal' &&
      typeof val.value === 'number' &&
      Number.isFinite(val.value)
    ) {
      return val.value;
    }
  }
  return null;
}

function hasEscapeComment(context, node, ancestors) {
  const sourceCode = getSourceCode(context);
  if (!sourceCode || typeof sourceCode.getAllComments !== 'function') return false;
  const comments = sourceCode.getAllComments();
  if (comments.length === 0) return false;

  const callStartLine = node.loc?.start.line;
  const callEndLine = node.loc?.end.line;
  if (callStartLine === undefined || callEndLine === undefined) return false;

  let stmtStartLine = callStartLine;
  for (let i = ancestors.length - 1; i >= 0; i -= 1) {
    const ancestor = ancestors[i];
    if (
      ancestor.type === 'VariableDeclaration' ||
      ancestor.type === 'ExpressionStatement' ||
      ancestor.type === 'ReturnStatement'
    ) {
      if (ancestor.loc) stmtStartLine = ancestor.loc.start.line;
      break;
    }
  }

  return comments.some((comment) => {
    if (!ALLOW_UNBOUNDED_AI_COMMENT_RE.test(comment.value)) return false;
    const cEnd = comment.loc?.end.line;
    const cStart = comment.loc?.start.line;
    if (cEnd === undefined || cStart === undefined) return false;
    const nearCall = cEnd >= callStartLine - 1 && cStart <= callEndLine;
    const nearStmt = cEnd >= stmtStartLine - 1 && cStart <= stmtStartLine;
    return nearCall || nearStmt;
  });
}

function isModuleSpecifierNode(node) {
  const parent = node.parent;
  if (!parent) return false;
  if (
    (parent.type === 'ImportDeclaration' ||
      parent.type === 'ExportNamedDeclaration' ||
      parent.type === 'ExportAllDeclaration' ||
      parent.type === 'ImportExpression') &&
    parent.source === node
  ) {
    return true;
  }
  if (parent.type === 'TSExternalModuleReference' && parent.expression === node) {
    return true;
  }
  return false;
}

const noUnboundedAi = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Require Workers AI .run(...) calls in apps/api/src to be bounded by Promise.race or a timeout helper.',
    },
    schema: [
      {
        type: 'object',
        properties: {
          strictTimeout: { type: 'boolean' },
          maxUntimedTokens: { type: 'integer', minimum: 0 },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      unboundedAi:
        'Unbounded AI call `{{receiver}}.run(...)` must be wrapped in `Promise.race(...)`, `withTimeout(...)`, or `runWithTimeout(...)` (or explicitly exempted with `// elephant-allow-unbounded-ai`).',
    },
  },
  create(context) {
    const filename = getNormalizedFilename(context);
    if (!API_SRC_RE.test(filename) || TEST_FILE_RE.test(filename)) {
      return {};
    }

    const opts = context.options[0] ?? {};
    const strictTimeout = Boolean(opts.strictTimeout);
    const maxUntimedTokens =
      typeof opts.maxUntimedTokens === 'number' ? opts.maxUntimedTokens : 300;

    return {
      CallExpression(node) {
        const callee = unwrapExpression(node.callee);
        if (!callee || callee.type !== 'MemberExpression') return;
        if (getMemberPropertyName(callee) !== 'run') return;

        const receiverName = getReceiverTerminalName(callee.object);
        if (!receiverName || !AI_RECEIVER_RE.test(receiverName)) return;

        if (!isWorkersAiModelArg(node.arguments[0])) return;

        const ancestors = getAncestors(context, node);

        if (hasEscapeComment(context, node, ancestors)) return;
        if (isRunnerForwardingAdapter(ancestors, node)) return;

        const hasTimeoutAncestor = ancestors.some(
          (ancestor) => isPromiseRaceCall(ancestor) || isTimeoutHelperCall(ancestor),
        );
        if (hasTimeoutAncestor) return;

        if (!strictTimeout && isInsideTryBlock(ancestors, node)) {
          const maxTokens = getNumericMaxTokens(node.arguments[1]);
          if (maxTokens !== null && maxTokens > 0 && maxTokens <= maxUntimedTokens) {
            return;
          }
        }

        context.report({
          node,
          messageId: 'unboundedAi',
          data: { receiver: receiverName },
        });
      },
    };
  },
};

const noUnsafeDomSink = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Forbid dangerouslySetInnerHTML, innerHTML/outerHTML assignment, eval(), and new Function() in apps/web/src.',
    },
    schema: [],
    messages: {
      dangerouslySetInnerHTML:
        'Forbidden unsafe DOM sink `dangerouslySetInnerHTML`; render structured React elements instead.',
      htmlAssignment:
        'Forbidden unsafe DOM sink `.{{prop}} = ...`; use textContent or safe React rendering.',
      evalCall: 'Forbidden dynamic code execution `eval(...)` in web application source.',
      functionConstructor:
        'Forbidden dynamic code execution `Function(...)` / `new Function(...)` in web application source.',
    },
  },
  create(context) {
    const filename = getNormalizedFilename(context);
    if (!WEB_SRC_RE.test(filename) || TEST_FILE_RE.test(filename)) {
      return {};
    }

    function isGlobalOrBare(node, targetName) {
      const unwrapped = unwrapExpression(node);
      if (!unwrapped) return false;
      if (unwrapped.type === 'Identifier' && unwrapped.name === targetName) return true;
      if (unwrapped.type === 'MemberExpression') {
        const prop = getMemberPropertyName(unwrapped);
        const obj = unwrapExpression(unwrapped.object);
        if (
          prop === targetName &&
          obj?.type === 'Identifier' &&
          (obj.name === 'window' || obj.name === 'globalThis' || obj.name === 'self')
        ) {
          return true;
        }
      }
      return false;
    }

    return {
      JSXAttribute(node) {
        if (node.name?.type === 'JSXIdentifier' && node.name.name === 'dangerouslySetInnerHTML') {
          context.report({ node, messageId: 'dangerouslySetInnerHTML' });
        }
      },
      AssignmentExpression(node) {
        const left = unwrapExpression(node.left);
        if (!left || left.type !== 'MemberExpression') return;
        const prop = getMemberPropertyName(left);
        if (prop === 'innerHTML' || prop === 'outerHTML') {
          context.report({
            node,
            messageId: 'htmlAssignment',
            data: { prop },
          });
        }
      },
      CallExpression(node) {
        if (isGlobalOrBare(node.callee, 'eval')) {
          context.report({ node, messageId: 'evalCall' });
        } else if (isGlobalOrBare(node.callee, 'Function')) {
          context.report({ node, messageId: 'functionConstructor' });
        }
      },
      NewExpression(node) {
        if (isGlobalOrBare(node.callee, 'Function')) {
          context.report({ node, messageId: 'functionConstructor' });
        }
      },
    };
  },
};

const noNondeterministicRandom = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Forbid Math.random() inside deterministic insights components and embedded GTM runtime.',
    },
    schema: [],
    messages: {
      noMathRandom:
        'Avoid nondeterministic `Math.random()`; use deterministic seeded hashing or Web Crypto (`crypto.getRandomValues`).',
    },
  },
  create(context) {
    const filename = getNormalizedFilename(context);
    if (!DETERMINISTIC_SCOPE_RE.test(filename) || TEST_FILE_RE.test(filename)) {
      return {};
    }

    return {
      CallExpression(node) {
        const callee = unwrapExpression(node.callee);
        if (!callee || callee.type !== 'MemberExpression') return;
        if (getMemberPropertyName(callee) !== 'random') return;
        const obj = unwrapExpression(callee.object);
        if (!obj) return;
        const isMath =
          (obj.type === 'Identifier' && obj.name === 'Math') ||
          (obj.type === 'MemberExpression' && getMemberPropertyName(obj) === 'Math');
        if (isMath) {
          context.report({ node, messageId: 'noMathRandom' });
        }
      },
    };
  },
};

const noLegacyBrandLiterals = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Forbid legacy pre-rebrand product names in apps/web/src string, template, and JSX literals.',
    },
    schema: [],
    messages: {
      legacyBrand:
        'Forbidden legacy brand literal "{{match}}" in web source; use Elephant / Rain naming.',
    },
  },
  create(context) {
    const filename = getNormalizedFilename(context);
    if (
      !WEB_SRC_RE.test(filename) ||
      TEST_FILE_RE.test(filename) ||
      PRIVACY_SCRUBBER_PATH_RE.test(filename)
    ) {
      return {};
    }

    function checkText(node, text) {
      if (typeof text !== 'string' || text.length === 0) return;
      const match = LEGACY_BRAND_RE.exec(text);
      if (match?.[0]) {
        context.report({
          node,
          messageId: 'legacyBrand',
          data: { match: match[0] },
        });
      }
    }

    return {
      Literal(node) {
        if (typeof node.value !== 'string') return;
        if (isModuleSpecifierNode(node)) return;
        checkText(node, node.value);
      },
      TemplateElement(node) {
        checkText(node, node.value?.cooked ?? node.value?.raw ?? '');
      },
      JSXText(node) {
        checkText(node, node.value);
      },
    };
  },
};

const noPurplePalette = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Forbid purple/violet/indigo/fuchsia Tailwind classes and hex codes in insights, landings, and GTM routes.',
    },
    schema: [],
    messages: {
      purpleClass:
        'Forbidden purple Tailwind palette token "{{match}}"; use Elephant semantic palette tokens.',
      purpleHex: 'Forbidden purple hex color "{{match}}"; use Elephant semantic palette colors.',
    },
  },
  create(context) {
    const filename = getNormalizedFilename(context);
    if (!PURPLE_GUARD_SCOPE_RE.test(filename) || TEST_FILE_RE.test(filename)) {
      return {};
    }

    function checkText(node, text) {
      if (typeof text !== 'string' || text.length === 0) return;
      const twMatch = PURPLE_TAILWIND_RE.exec(text);
      if (twMatch?.[0]) {
        context.report({
          node,
          messageId: 'purpleClass',
          data: { match: twMatch[0] },
        });
        return;
      }
      const hexMatch = PURPLE_HEX_RE.exec(text);
      if (hexMatch?.[0]) {
        context.report({
          node,
          messageId: 'purpleHex',
          data: { match: hexMatch[0] },
        });
      }
    }

    return {
      Literal(node) {
        if (typeof node.value !== 'string') return;
        if (isModuleSpecifierNode(node)) return;
        checkText(node, node.value);
      },
      TemplateElement(node) {
        checkText(node, node.value?.cooked ?? node.value?.raw ?? '');
      },
      JSXText(node) {
        checkText(node, node.value);
      },
    };
  },
};

const MOTION_LAYOUT_PROPS = new Set(['top', 'left', 'right', 'bottom']);
const MOTION_ANIM_ATTRS = new Set(['animate', 'whileHover', 'whileTap']);

function isMotionJsxElement(jsxOpeningElement) {
  if (!jsxOpeningElement || jsxOpeningElement.type !== 'JSXOpeningElement') return false;
  const name = jsxOpeningElement.name;
  if (!name || name.type !== 'JSXMemberExpression') return false;
  return (
    name.object?.type === 'JSXIdentifier' &&
    (name.object.name === 'motion' || name.object.name === 'm')
  );
}

function extractObjectExpressionFromJsxAttr(attrNode) {
  if (!attrNode || attrNode.type !== 'JSXAttribute') return null;
  const val = attrNode.value;
  if (!val || val.type !== 'JSXExpressionContainer') return null;
  const expr = unwrapExpression(val.expression);
  if (!expr) return null;
  if (expr.type === 'ObjectExpression') return [expr];
  if (expr.type === 'ConditionalExpression') {
    const out = [];
    const cons = unwrapExpression(expr.consequent);
    const alt = unwrapExpression(expr.alternate);
    if (cons?.type === 'ObjectExpression') out.push(cons);
    if (alt?.type === 'ObjectExpression') out.push(alt);
    return out;
  }
  return null;
}

const noJankyMotionProperties = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Enforce luxury motion Rules 1 and 6 on motion.* JSX elements: forbid scale: 0 entrances and layout-position animations (top/left/right/bottom).',
    },
    schema: [],
    messages: {
      noScaleZeroEntrance:
        'Motion Rule 1 violation: entrances must never start from `scale: 0`; start from `scale: 0.97` + `opacity: 0`.',
      noLayoutPositionAnimation:
        'Motion Rule 6 violation: animate GPU transform (`x`/`y`/`scale`) and `opacity` instead of layout property `{{prop}}`.',
    },
  },
  create(context) {
    const filename = getNormalizedFilename(context);
    if (!WEB_SRC_RE.test(filename) || TEST_FILE_RE.test(filename)) {
      return {};
    }

    return {
      JSXAttribute(node) {
        if (node.name?.type !== 'JSXIdentifier') return;
        const attrName = node.name.name;
        if (attrName !== 'initial' && !MOTION_ANIM_ATTRS.has(attrName)) return;
        if (!isMotionJsxElement(node.parent)) return;

        const objects = extractObjectExpressionFromJsxAttr(node);
        if (!objects) return;

        for (const obj of objects) {
          for (const prop of obj.properties) {
            if (prop.type !== 'Property') continue;
            const key = getPropertyKeyName(prop.key, Boolean(prop.computed));
            if (!key) continue;

            if (attrName === 'initial' && key === 'scale') {
              const val = unwrapExpression(prop.value);
              if (val && val.type === 'Literal' && val.value === 0) {
                context.report({ node: prop, messageId: 'noScaleZeroEntrance' });
              }
            }

            if (MOTION_ANIM_ATTRS.has(attrName) && MOTION_LAYOUT_PROPS.has(key)) {
              context.report({
                node: prop,
                messageId: 'noLayoutPositionAnimation',
                data: { prop: key },
              });
            }
          }
        }
      },
    };
  },
};

const plugin = {
  meta: {
    name: 'eslint-plugin-elephant',
    version: '1.1.0',
  },
  rules: {
    'no-unbounded-ai': noUnboundedAi,
    'no-unsafe-dom-sink': noUnsafeDomSink,
    'no-nondeterministic-random': noNondeterministicRandom,
    'no-legacy-brand-literals': noLegacyBrandLiterals,
    'no-purple-palette': noPurplePalette,
    'no-janky-motion-properties': noJankyMotionProperties,
  },
};

export default plugin;
