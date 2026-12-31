import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

import { siteValues } from './site-values.mjs';

// Playwright loads the browser tests without the Angular compiler. A file with a component on the way stops it with
// "DefaultTranspiler needs JIT", and a file of the project can get one at any time (issue 3037).
const root = fileURLToPath(new URL('..', import.meta.url));
const options = {
  allowJs: true,
  baseUrl: root,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  paths: ts.readConfigFile(join(root, 'tsconfig.json'), ts.sys.readFile).config.compilerOptions
    .paths,
};

/** TypeScript and JavaScript modules, without type declarations. */
const MODULE = /(?<!\.d)\.[cm]?[jt]s$/;

/** Code of the application. An `import()` there belongs to a lazy route, which only the browser runs. */
const APPLICATION = /\/(?:libs|apps)\/(?!.*\/(?:e2e|tools)\/)/;

/** A token alone is no component: the registry of the admin modules takes it, and Playwright loads that today. */
function takesOnlyTokens(node) {
  if (!ts.isImportDeclaration(node) || node.moduleSpecifier.text !== '@angular/core') return false;
  const { name, namedBindings } = node.importClause ?? {};
  if (name || !namedBindings || !ts.isNamedImports(namedBindings)) return false;
  const taken = namedBindings.elements.map(one => (one.propertyName ?? one.name).text);
  return taken.length > 0 && taken.every(one => one === 'InjectionToken');
}

/**
 * What a file loads when it runs; types are gone by then. `require()` and `import()` of a fixed text count, the second
 * outside the application.
 */
export function loaded(source, file) {
  // JavaScript runs as it is written: Node loads an import there also when nothing uses it.
  const code = /\.[cm]?js$/.test(file)
    ? source
    : ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      }).outputText;
  const names = [];
  const visit = node => {
    let from;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) from = node.moduleSpecifier;
    else if (ts.isCallExpression(node)) {
      const { kind, text } = node.expression;
      const late = kind === ts.SyntaxKind.ImportKeyword && !APPLICATION.test(file);
      if (late || text === 'require') from = node.arguments[0];
    }
    if (from && ts.isStringLiteralLike(from) && !takesOnlyTokens(node)) names.push(from.text);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile('loaded.js', code, ts.ScriptTarget.Latest));
  return names;
}

/** The way from a browser test to a file it must not load, or null. `strict`: also any file of the project. */
export function wayToAngular(file, read, resolve, strict = true, seen = new Set()) {
  seen.add(file);
  for (const name of loaded(read(file), file)) {
    if (name.startsWith('@angular/')) return [file, name];
    const next = resolve(name, file);
    if (!next || seen.has(next)) continue;
    if (strict && /\/libs\/project\/(?!e2e\/)/.test(next)) return [file, next];
    const way = wayToAngular(next, read, resolve, strict, seen);
    if (way) return [file, ...way];
  }
  return null;
}

const files = dir =>
  readdirSync(dir, { recursive: true })
    .map(file => join(dir, file))
    .filter(file => MODULE.test(file) && statSync(file).isFile());

const inRepository = (name, from) => {
  const found = ts.resolveModuleName(name, from, options, ts.sys).resolvedModule?.resolvedFileName;
  if (!found || found.includes('/node_modules/')) return null;
  // The compiler stops at a type declaration; what runs is the JavaScript beside it.
  const file = found.replace(/\.d\.([cm]?)ts$/, '.$1js');
  return MODULE.test(file) && existsSync(file) ? file : null;
};

it('no browser test loads a file with components or one of the project', () => {
  const own = join(root, 'libs/project/e2e');
  const tests = [...files(join(root, 'e2e')), ...(existsSync(own) ? files(own) : [])];
  // What a project writes for itself may load its own files, as long as no component comes with them.
  const buildOut = existsSync(join(root, '../.starter.lock'));
  assert.ok(tests.length > 50, 'the browser tests were not found');
  const ways = tests.flatMap(file => {
    const strict = !buildOut || !file.startsWith(own);
    const way = wayToAngular(file, path => readFileSync(path, 'utf8'), inRepository, strict);
    return way
      ? [way.map(step => (existsSync(step) ? relative(root, step) : step)).join(' -> ')]
      : [];
  });
  assert.deepEqual(ways, [], 'read values with e2e/helpers/site-values.ts instead');
});

it('finds a component behind other files, and lets types and own tests of a project pass', () => {
  const tree = {
    '/e2e/a.spec.ts': "import { x } from '/libs/core/x.ts'; x();",
    '/e2e/b.spec.ts': "import { SITE_NAME } from '/libs/project/site.ts'; SITE_NAME;",
    '/e2e/c.spec.ts': "import { type T } from '/libs/project/site.ts'; let t: T;",
    '/e2e/d.spec.ts': "import { h } from '/libs/project/e2e/h.ts'; h();",
    '/e2e/e.spec.ts': "import { t } from '/libs/core/t.ts'; t;",
    '/e2e/f.spec.ts': "import { u } from '/libs/core/u.ts'; u;",
    '/libs/core/t.ts':
      "import { InjectionToken } from '@angular/core'; new InjectionToken('t'); () => import('/libs/core/x.ts');",
    '/libs/core/u.ts':
      "import { Component, InjectionToken } from '@angular/core'; Component; InjectionToken;",
    '/libs/core/x.ts': "import { Component } from '@angular/core'; Component;",
    '/libs/project/site.ts': 'export const SITE_NAME = 1;',
    '/libs/project/e2e/h.ts': 'export const h = 1;',
  };
  const way = (file, strict = true) =>
    wayToAngular(
      file,
      path => tree[path],
      name => (name in tree ? name : null),
      strict,
    );
  assert.deepEqual(way('/e2e/a.spec.ts'), ['/e2e/a.spec.ts', '/libs/core/x.ts', '@angular/core']);
  assert.deepEqual(way('/e2e/b.spec.ts'), ['/e2e/b.spec.ts', '/libs/project/site.ts']);
  assert.equal(way('/e2e/b.spec.ts', false), null);
  assert.equal(way('/e2e/c.spec.ts'), null);
  assert.equal(way('/e2e/d.spec.ts'), null);
  assert.equal(way('/e2e/e.spec.ts'), null);
  assert.deepEqual(way('/e2e/f.spec.ts'), ['/e2e/f.spec.ts', '/libs/core/u.ts', '@angular/core']);
});

it('follows the JavaScript modules of the repository, also behind their type declarations', () => {
  const tree = realpathSync(mkdtempSync(join(tmpdir(), 'e2e-imports-')));
  const write = (file, source) => {
    mkdirSync(dirname(join(tree, file)), { recursive: true });
    writeFileSync(join(tree, file), source);
  };
  const way = file =>
    wayToAngular(join(tree, file), path => readFileSync(path, 'utf8'), inRepository)?.map(step =>
      step.replace(`${tree}/`, ''),
    ) ?? null;
  const site = 'libs/project/site.ts';
  try {
    write(site, "export const SITE_NAME = 'a';");
    // Node loads an import of JavaScript also when nothing uses it.
    write('tools/values.mjs', "import { SITE_NAME } from '../libs/project/site.ts';");
    write('tools/typed.mjs', "export { SITE_NAME } from '../libs/project/site.ts';");
    write('tools/typed.d.mts', 'export declare const SITE_NAME: string;');
    write(
      'tools/late.js',
      `const quote = /['"]/; export const late = () => import('../libs/project/site.ts');`,
    );
    write('tools/late.d.ts', 'export declare const late: () => Promise<unknown>;');
    write('tools/old.cjs', "module.exports = () => require('@angular/core');");
    write('tools/plain.mjs', "// import '../libs/project/site.ts';\nexport const a = 'import';");
    write('e2e/values.spec.ts', "import '../tools/values.mjs';");
    write('e2e/typed.spec.ts', "import { SITE_NAME } from '../tools/typed.mjs'; SITE_NAME;");
    write('e2e/late.spec.ts', 'const { late } = await import(`../tools/late.js`); late();');
    write('e2e/old.spec.ts', "import old from '../tools/old.cjs'; old();");
    write('e2e/plain.spec.ts', "import { a } from '../tools/plain.mjs'; a;");

    assert.deepEqual(way('e2e/values.spec.ts'), ['e2e/values.spec.ts', 'tools/values.mjs', site]);
    assert.deepEqual(way('e2e/typed.spec.ts'), ['e2e/typed.spec.ts', 'tools/typed.mjs', site]);
    assert.deepEqual(way('e2e/late.spec.ts'), ['e2e/late.spec.ts', 'tools/late.js', site]);
    assert.deepEqual(way('e2e/old.spec.ts'), ['e2e/old.spec.ts', 'tools/old.cjs', '@angular/core']);
    assert.equal(way('e2e/plain.spec.ts'), null);
  } finally {
    rmSync(tree, { recursive: true, force: true });
  }
});

it('reads the name and the presentation from the text of site.ts, with a component in a slot', () => {
  const site = `import { HeaderClaim } from './header-claim';
    // export const SITE_NAME = 'old';
    export const SITE_NAME: string = 'Müller\\'s "Café"';
    export const STARTER_PRESENTATION = false as const;
    export const SITE_HEADER = { claim: HeaderClaim };`;
  assert.deepEqual(siteValues(site), { name: 'Müller\'s "Café"', presentation: false });
  assert.equal(siteValues("export const SITE_NAME = 'a';").presentation, false);
  assert.throws(() => siteValues('export const SITE_NAME = NAME;'), /SITE_NAME as a plain text/);
  assert.throws(
    () => siteValues("export const SITE_NAME = 'a'; export const STARTER_PRESENTATION = on;"),
    /STARTER_PRESENTATION as true or false/,
  );
});
