import { existsSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';

import ts from 'typescript';

import { exceptions, fakeApi, published } from '../context-entries.mjs';

const contexts = 'libs/core/contexts/';
const alias = '@basic/contexts/';
const legacy = new Map(
  exceptions.flatMap(group =>
    group.imports.map(([file, path, names]) => [file + ':' + path, names.split(' ')]),
  ),
);

function lazyAccess(node) {
  const member = node.parent;
  if (member.type === 'AwaitExpression' && member.parent.type === 'ExpressionStatement') {
    return 'await';
  }
  // The existing lazy routes select a single component with .then(m => m.Component).
  const call = member.parent;
  if (member.property?.name !== 'then' || member.computed || call.type !== 'CallExpression') {
    return null;
  }
  const [callback] = call.arguments;
  if (callback?.type !== 'ArrowFunctionExpression') return null;
  const { body, params } = callback;
  if (body.type === 'MemberExpression' && !body.computed && body.object.name === params[0]?.name) {
    return 'lazy:' + body.property.name;
  }
  return null;
}

function permitted(file, target, path, node, entries) {
  if (fakeApi.test(file) && fakeApi.test(target)) return true;
  const allowed = legacy.get(file + ':' + path);
  if (node.type === 'ImportExpression') return allowed?.includes(lazyAccess(node));
  const names = node.specifiers?.map(specifier => {
    if (specifier.type === 'ImportSpecifier') return specifier.imported.name;
    if (specifier.type === 'ExportSpecifier') return specifier.local.name;
    return null;
  });
  if (!names?.length) return false;
  const symbols = entries.has(path) ? published.get(path.slice(alias.length)) : undefined;
  return names.every(
    name =>
      symbols?.includes(name) || (node.type === 'ImportDeclaration' && allowed?.includes(name)),
  );
}

const shell =
  /^(?:apps\/(?:public|admin)\/src\/app\/layout\/|libs\/project\/shell\.ts$|libs\/core\/(?:templates|features\/admin-layout|components\/contact-cta)\/)/;
const descriptor = /^libs\/core\/contexts\/[^/]+\/descriptor\.ts$/;
const contextPath = /^(libs\/core\/contexts\/[^/]+)\/(.+)$/;
const compatibility = /^libs\/core\/pages-default\/(?:blog|legal)\/index\.ts$/;
// Only published aliases can cross a context boundary. Shell consumers need a smaller set
// of platform contracts, never an optional module or a page implementation.
const shellEntries = new Set(
  [
    'accounts/admin/auth',
    'accounts/session',
    'accounts/shared',
    'website/admin/site',
    'website/palette',
    'media/uploads',
    'content/list',
    'blog/metadata',
  ].map(path => 'libs/core/contexts/' + path),
);

/** Check aliases as well as relative paths, including lazy routes and re-exports. */
export function contextZone(root) {
  const entries = new Set(
    Object.keys(
      ts.readConfigFile(resolve(root, 'tsconfig.json'), ts.sys.readFile).config.compilerOptions
        .paths,
    ).filter(path => path.startsWith('@basic/contexts/')),
  );
  const local = file => relative(root, file).split(sep).join('/');
  const targetOf = (file, path) => {
    if (path.startsWith('@basic/')) return local(resolve(root, 'libs/core', path.slice(7)));
    if (path.startsWith('@project/')) return local(resolve(root, 'libs/project', path.slice(9)));
    return path.startsWith('.') ? local(resolve(dirname(file), path)) : '';
  };
  function importsContext(target) {
    if (target === 'libs/core/api') return false;
    if (!/^(libs|apps)\//.test(target)) return false;
    const base = resolve(root, target.replace(/\.ts$/, ''));
    const file = [base + '.ts', resolve(base, 'index.ts')].find(existsSync);
    if (!file) return false;
    return ts.preProcessFile(readFileSync(file, 'utf8')).importedFiles.some(({ fileName }) => {
      const dependency = targetOf(file, fileName);
      if (local(file) === 'libs/core/module-homes.generated.ts' && descriptor.test(dependency)) {
        return false;
      }
      return dependency.startsWith('libs/core/contexts/') && !shellEntries.has(dependency);
    });
  }
  return {
    meta: {
      type: 'problem',
      schema: [],
      messages: {
        shell: 'The shell consumes shared contracts. Register contexts outside the shell.',
        entry: 'Import a context through its @basic/contexts/<id> entry point.',
        contract:
          'Use only published context symbols from tools/context-entries.mjs for "{{path}}".',
      },
    },
    create(context) {
      const file = local(context.filename);
      const owner = contextPath.exec(file)?.[1];
      const isShell = shell.test(file) && !file.endsWith('.spec.ts');
      function check(node) {
        const source =
          node.source ?? node.argument?.literal ?? node.expression ?? node.arguments?.[0];
        const path =
          source?.type === 'TemplateLiteral' ? source.quasis[0].value.cooked : source?.value;
        if (typeof path !== 'string') return;
        const target = targetOf(context.filename, path);
        if (owner && target.startsWith(contexts)) {
          if (target === owner || target.startsWith(owner + '/')) return;
          const consumer = file.slice(contexts.length);
          const dependency = target.slice(contexts.length);
          if (!permitted(consumer, dependency, path, node, entries)) {
            context.report({ node, messageId: 'contract', data: { path } });
          }
          return;
        }
        if (file === 'libs/core/module-homes.generated.ts' && descriptor.test(target)) {
          return;
        }
        if (entries.has(path) && (!isShell || shellEntries.has(target))) return;
        if (descriptor.test(file) && descriptor.test(target)) return;
        if (isShell && (target.startsWith('libs/core/contexts/') || importsContext(target))) {
          context.report({ node, messageId: 'shell' });
          return;
        }
        const match = contextPath.exec(target);
        if (!match || file.startsWith(match[1] + '/') || file.endsWith('.spec.ts')) return;
        // API clients and fakes stay available via the shared API barrels during migration.
        if (match[2].startsWith('api/') && /\/api\//.test(file)) return;
        if (compatibility.test(file) && node.type === 'ExportAllDeclaration') return;
        if (!['index', 'index.ts'].includes(match[2])) {
          context.report({ node, messageId: 'entry' });
        }
      }
      return {
        ImportDeclaration: check,
        ExportAllDeclaration: check,
        ExportNamedDeclaration: check,
        ImportExpression: check,
        ...(owner && {
          TSImportType: check,
          TSExternalModuleReference: check,
          'CallExpression[callee.name="require"]': check,
        }),
      };
    },
  };
}
