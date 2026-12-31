// ESLint flat config of the basic workspace (R-12-06/R-12-07).
// Deliberate reductions are documented in docs/quality-tooling.md. Biome and Prettier handle formatting.
import js from '@eslint/js';
import stylistic from '@stylistic/eslint-plugin';
import angular from 'angular-eslint';
import importPlugin from 'eslint-plugin-import';
import globals from 'globals';
import tseslint from 'typescript-eslint';

import legacyComponentLayout from './tools/eslint/component-layout-legacy.json' with {
  type: 'json',
};
import { componentLayoutRule } from './tools/eslint/component-layout.mjs';
import { contextZone } from './tools/eslint/context-zone.mjs';
import { noMotionRule, noSmilRule } from './tools/eslint/motion.mjs';

const concreteAssertion = {
  selector: 'CallExpression[callee.property.name=/^(toBeTruthy|toBeFalsy)$/]',
  message: 'No toBeTruthy/toBeFalsy: assert a concrete value.',
};

const ssrGlobals =
  'Use inject(DOCUMENT) / isPlatformBrowser / afterNextRender instead of browser globals (SSR)';

// A compact check for common utilities in static class attributes, including variant prefixes.
// The value vocabulary is matched, so semantic names such as `text-lead` or `bg-hero` pass. Dynamic class bindings and
// token-valued utilities (`text-primary`) need a full Tailwind-aware plugin (see docs/quality-tooling.md).
const utility =
  /^(?:flex|inline-flex|grid|inline-grid|block|inline-block|inline|hidden|contents|(?:flex|grid|items|justify|gap|p[trblxyse]?|m[trblxyse]?|space-[xy]|w|min-w|max-w|h|min-h|max-h|text|bg|font|leading|tracking|rounded|border|shadow|opacity|overflow|outline|z|order|col|row)-(?:\d.*|\[.*|auto|full|screen|px|none|xs|sm|base|md|lg|xl|center|between|start|end|wrap|col|row|bold|medium|semibold|normal|light|italic|transparent|current|inherit))$/;
const noMotion = noMotionRule(import.meta.dirname);
const basicRules = {
  meta: { name: 'basic', version: noMotion.meta.exceptions.join() },
  rules: {
    'no-motion': noMotion,
    'no-smil': noSmilRule,
    'context-zone': contextZone(import.meta.dirname),
    'component-layout': componentLayoutRule(import.meta.dirname, legacyComponentLayout),
    'no-tailwind': {
      meta: {
        type: 'problem',
        schema: [],
        messages: { utility: 'Use semantic classes; put "{{name}}" in SCSS @apply.' },
      },
      create(context) {
        return {
          TextAttribute(node) {
            if (node.name !== 'class') return;
            for (const name of node.value.split(/\s+/)) {
              if (utility.test(name.split(':').at(-1).replace(/^[!-]/, ''))) {
                context.report({ node, messageId: 'utility', data: { name } });
              }
            }
          },
        };
      },
    },
  },
};

const apiSelectors = ['Literal[value', 'TemplateElement[value.raw'].map(node => ({
  selector: `${node}=/^\\/api(\\/|$)/]`,
  message: 'Use the generated api-client instead of hand-written /api URLs.',
}));
const appsMessage = 'Public and admin applications must not import each other.';
// Forbidden module specifiers for a layer folder: the alias (`@folder`, `@folder/...`) or a path with a
// `folder` segment
function boundary(folder, message) {
  const group = [`@${folder}`, `@${folder}/**`, `**/${folder}`, `**/${folder}/**`];
  const regex = `^(@${folder}(\\/.*)?|(.*\\/)?${folder}(\\/.*)?)$`;
  return {
    imports: { patterns: [{ group, message }] },
    selector: { selector: `ImportExpression[source.value=/${regex}/]`, message },
  };
}
const newsletterBoundary = boundary(
  'admin-communication',
  'Newsletter uses shared mail helpers and typed APIs.',
);
const emailBoundary = boundary(
  'admin-newsletter',
  'Email consumes Newsletter through its public entry point.',
);
const coreBoundary = boundary('project', 'Core libraries must not import project libraries.');

export default tseslint.config(
  {
    ignores: [
      '**/dist',
      '**/.angular',
      '**/out-tsc',
      'coverage',
      'tmp/**',
      'tools/fixtures/**',
      'libs/project/basics-generated/**',
    ],
  },
  {
    files: ['**/*.ts'],
    extends: [
      js.configs.recommended,
      ...tseslint.configs.recommendedTypeChecked,
      ...tseslint.configs.stylisticTypeChecked,
      ...angular.configs.tsRecommended,
    ],
    processor: angular.processInlineTemplates,
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    settings: {
      'import/resolver': { node: { extensions: ['.ts', '.mjs', '.js', '.json', '.node'] } },
    },
    plugins: { import: importPlugin, '@stylistic': stylistic, basic: basicRules },
    rules: {
      'basic/context-zone': 'error',
      'basic/component-layout': 'error',
      'basic/no-motion': 'error',
      // The frontend images ship frontend/ and design/ only; a full checkout must not hide missing build inputs.
      'import/no-restricted-paths': [
        'error',
        {
          basePath: import.meta.dirname,
          zones: [
            { target: '.', from: '..', except: ['./frontend', './design'] },
            {
              target: './libs/core/contexts/newsletter/admin',
              from: './libs/core/contexts/email/admin',
            },
            {
              target: './libs/core/contexts/email/admin',
              from: './libs/core/contexts/newsletter/admin',
            },
          ],
        },
      ],
      '@angular-eslint/directive-selector': [
        'error',
        { type: 'attribute', prefix: 'bx', style: 'camelCase' },
      ],
      '@angular-eslint/component-selector': [
        'error',
        { type: 'element', prefix: 'bx', style: 'kebab-case' },
      ],
      '@angular-eslint/prefer-on-push-component-change-detection': 'error',
      '@angular-eslint/prefer-standalone': 'error',
      '@angular-eslint/prefer-inject': 'error',
      '@angular-eslint/no-host-metadata-property': 'off',
      // Angular 22 style guide: no file suffixes such as .component.ts, class names without the type suffix
      '@angular-eslint/component-class-suffix': 'off',
      '@angular-eslint/directive-class-suffix': 'off',
      'max-len': [
        'error',
        {
          code: 120,
          comments: 120,
          ignoreUrls: true,
          ignoreStrings: true,
          ignoreTemplateLiterals: true,
        },
      ],
      'no-console': ['error', { allow: ['warn', 'error'] }],
      eqeqeq: 'error',
      'import/order': [
        'error',
        { 'newlines-between': 'always', alphabetize: { order: 'asc', caseInsensitive: true } },
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          args: 'after-used',
          argsIgnorePattern: '^_',
          caughtErrors: 'all',
          caughtErrorsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          ignoreRestSiblings: true,
        },
      ],
      '@typescript-eslint/explicit-function-return-type': [
        'error',
        { allowExpressions: true, allowTypedFunctionExpressions: true },
      ],
      '@typescript-eslint/explicit-member-accessibility': [
        'error',
        { accessibility: 'explicit', overrides: { constructors: 'no-public' } },
      ],
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { fixStyle: 'inline-type-imports', prefer: 'type-imports' },
      ],
      '@typescript-eslint/consistent-type-definitions': ['error', 'interface'],
      '@typescript-eslint/prefer-readonly': 'error',
      '@stylistic/eol-last': ['error', 'always'],
    },
  },
  // Hand-written /api URLs are banned everywhere except the api-client (specs are exempt). Flat config replaces the
  // options of an earlier block for the same rule, so the boundary blocks below repeat these selectors.
  {
    files: ['apps/**/*.ts', 'libs/**/*.ts'],
    ignores: [
      '**/*.spec.ts',
      'libs/core/api-client/**',
      'libs/core/api/**',
      'libs/core/contexts/*/api/**',
    ],
    rules: { 'no-restricted-syntax': ['error', ...apiSelectors] },
  },
  // Layer boundaries: static imports (aliases and relative paths) via no-restricted-imports, dynamic import() via an
  // ImportExpression selector. Core must not import project; public and admin must not import each other.
  ...[
    {
      files: ['libs/core/**/*.ts'],
      ...boundary('project', 'Core libraries must not import project libraries.'),
    },
    { files: ['apps/public/**/*.ts'], ...boundary('admin', appsMessage) },
    { files: ['apps/admin/**/*.ts'], ...boundary('public', appsMessage) },
  ].flatMap(({ files, imports, selector }) => [
    { files, rules: { 'no-restricted-imports': ['error', imports] } },
    {
      files,
      ignores: [
        '**/*.spec.ts',
        'libs/core/api-client/**',
        'libs/core/api/**',
        'libs/core/contexts/*/api/**',
      ],
      rules: { 'no-restricted-syntax': ['error', selector, ...apiSelectors] },
    },
  ]),
  {
    files: ['libs/core/contexts/newsletter/admin/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [...coreBoundary.imports.patterns, ...newsletterBoundary.imports.patterns] },
      ],
      'no-restricted-syntax': [
        'error',
        coreBoundary.selector,
        newsletterBoundary.selector,
        ...apiSelectors,
      ],
    },
  },
  {
    files: ['libs/core/contexts/email/admin/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [...coreBoundary.imports.patterns, ...emailBoundary.imports.patterns] },
      ],
      'no-restricted-syntax': [
        'error',
        coreBoundary.selector,
        emailBoundary.selector,
        ...apiSelectors,
      ],
    },
  },
  // R-32-04: the admin app holds routes and providers only; its one component is the root (pages live in libs/core).
  // Repeats the selectors of the admin boundary block, because a later block replaces the rule's options.
  {
    files: ['apps/admin/src/app/**/*.ts'],
    ignores: ['**/*.spec.ts', 'apps/admin/src/app/app.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        boundary('public', appsMessage).selector,
        ...apiSelectors,
        {
          selector: 'Decorator[expression.callee.name="Component"]',
          message:
            'apps/admin/src/app/ contains only routes and providers; the root component is app.ts (R-32-04).',
        },
      ],
    },
  },
  // The api-client may contain /api literals but still obeys the core -> project boundary
  {
    files: [
      'libs/core/api-client/**/*.ts',
      'libs/core/api/**/*.ts',
      'libs/core/contexts/*/api/**/*.ts',
    ],
    ignores: ['**/*.spec.ts'],
    rules: { 'no-restricted-syntax': ['error', coreBoundary.selector] },
  },
  // Browser globals are banned in code that also runs on the SSR server (server files and specs are Node-side or tests)
  {
    files: ['apps/public/src/**/*.ts', 'libs/**/*.ts'],
    ignores: [
      '**/*.spec.ts',
      'apps/public/src/server.ts',
      'apps/public/src/server/**',
      'apps/public/src/main.server.ts',
    ],
    rules: {
      'no-restricted-globals': [
        'error',
        ...['window', 'document', 'localStorage', 'sessionStorage', 'navigator', 'location'].map(
          name => ({ name, message: ssrGlobals }),
        ),
      ],
    },
  },
  {
    files: ['**/*.spec.ts'],
    rules: {
      'max-len': 'off',
      '@typescript-eslint/unbound-method': 'off',
      '@typescript-eslint/consistent-type-assertions': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/explicit-function-return-type': 'off',
      'no-restricted-syntax': ['error', concreteAssertion],
    },
  },
  {
    files: ['e2e/native/**/*.spec.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@playwright/test',
              importNames: ['test'],
              message:
                'Take `test` (or `unwatched`) from ../helpers/browser: without it a click on rows that have just moved is lost.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['e2e/visual/**/*.spec.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        concreteAssertion,
        {
          selector:
            'MemberExpression:matches([property.name="toHaveScreenshot"], [property.value="toHaveScreenshot"])' +
            ':not([object.callee.name="expect"][object.arguments.0.name="page"])' +
            ':not([object.callee.name="expect"][object.arguments.0.type="AwaitExpression"][object.arguments.0.argument.callee.name="alignedSection"])',
          message:
            'Capture page sections with expect(await alignedSection(locator)).toHaveScreenshot(...).',
        },
      ],
    },
  },
  // Node tools and root configuration use plain JavaScript rules.
  {
    files: ['tools/**/*.mjs', '*.mjs'],
    extends: [js.configs.recommended],
    languageOptions: {
      globals: globals.node,
    },
    plugins: { import: importPlugin },
    rules: {
      eqeqeq: 'error',
      'prefer-const': 'error',
      'no-var': 'error',
      'no-unused-vars': [
        'error',
        {
          args: 'after-used',
          argsIgnorePattern: '^_',
          caughtErrors: 'all',
          caughtErrorsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          ignoreRestSiblings: true,
        },
      ],
      'import/order': [
        'error',
        { 'newlines-between': 'always', alphabetize: { order: 'asc', caseInsensitive: true } },
      ],
      'max-len': [
        'error',
        {
          code: 100,
          comments: 120,
          ignoreUrls: true,
          ignoreStrings: true,
          ignoreTemplateLiterals: true,
          ignoreRegExpLiterals: true,
        },
      ],
      'no-console': ['error', { allow: ['warn', 'error'] }],
    },
  },
  {
    // These command entry points report their check results on stdout.
    files: ['tools/e2e-report-check.mjs', 'tools/no-arbitrary-apply.mjs'],
    rules: { 'no-console': ['error', { allow: ['log', 'warn', 'error'] }] },
  },
  {
    files: ['**/*.html'],
    extends: [...angular.configs.templateRecommended, ...angular.configs.templateAccessibility],
    plugins: { basic: basicRules },
    rules: {
      'basic/no-tailwind': 'error',
      'basic/no-smil': 'error',
      '@angular-eslint/template/prefer-control-flow': 'error',
      '@angular-eslint/template/no-inline-styles': [
        'error',
        { allowNgStyle: false, allowBindToStyle: false },
      ],
    },
  },
);
