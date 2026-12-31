// Component library (issue #434): every component of libs/core/components with its group and where it is used,
// derived from the imports, so the table of the style guide's Components page cannot go stale.
// - Used in: the component is reached from the entry of apps/public (Website) or apps/admin (Admin), following static
//   and lazy imports through the libraries; imports of a barrel count per name, type-only imports do not count, and the
//   style guide itself (libs/core/pages-default/styleguide) is not a use.
// - Group: the page of the style guide that shows the component (its sections import it): Forms first, then the
//   component groups in the order of the navigation, then the other layer pages; a component no page shows of its own
//   takes the group of a component built on it (the menu button of the header menus); the example forms of the Forms
//   page (styleguide/form-examples) show no component of their own.
// Written next to the tokens (libs/project/basics-generated/component-library.json, gitignored) by `yarn tokens:build`,
// which `test`, `build` and `start` run first; `--check` fails when the file is stale.
// Run: `node tools/component-library.mjs [--check]`; needs only the TypeScript compiler of the workspace.
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ALL = '*';

/** Path aliases of tsconfig.json as [prefix, target, wildcard]. */
function aliasesOf(base) {
  const { config } = ts.readConfigFile(join(base, 'tsconfig.json'), ts.sys.readFile);

  return Object.entries(config.compilerOptions.paths).map(([key, [target]]) => [
    key.replace(/\*$/, ''),
    join(base, target),
    key.endsWith('*'),
  ]);
}

/** A scanner of the TypeScript sources below `base`: module resolution, export maps and the files a start reaches. */
export function scanner(base = root) {
  const aliases = aliasesOf(base);
  const parsed = new Map();
  const exportMaps = new Map();

  const imported = new Map();
  const asFile = path =>
    [path, `${path}.ts`, join(path, 'index.ts')].find(
      file => file.endsWith('.ts') && existsSync(file) && statSync(file).isFile(),
    );

  const resolveFrom = (from, specifier) => {
    if (specifier.startsWith('.')) {
      return asFile(join(dirname(from), specifier));
    }

    for (const [prefix, target, wildcard] of aliases) {
      if (wildcard ? specifier.startsWith(prefix) : specifier === prefix) {
        return asFile(
          wildcard ? target.replace('*', () => specifier.slice(prefix.length)) : target,
        );
      }
    }

    return undefined; // a package or a subpath import (`#basic.css`): not a source of the workspace
  };

  const source = file => {
    if (!parsed.has(file)) {
      parsed.set(
        file,
        ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true),
      );
    }

    return parsed.get(file);
  };

  /** Each exported name of a module and the file that defines it, through `export * from` and `export {} from`. */
  const exportsOf = file => {
    if (exportMaps.has(file)) {
      return exportMaps.get(file);
    }

    const map = new Map();

    exportMaps.set(file, map);

    for (const node of source(file).statements) {
      if (ts.isExportDeclaration(node)) {
        const target = node.moduleSpecifier && resolveFrom(file, node.moduleSpecifier.text);
        const inner = target ? exportsOf(target) : new Map();

        if (!node.exportClause) {
          inner.forEach((defining, name) => map.set(name, defining));
        } else if (ts.isNamedExports(node.exportClause)) {
          for (const element of node.exportClause.elements) {
            const name = (element.propertyName ?? element.name).text;

            map.set(element.name.text, inner.get(name) ?? target ?? file);
          }
        }
      } else if (
        ts.canHaveModifiers(node) &&
        ts.getModifiers(node)?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)
      ) {
        const names = ts.isVariableStatement(node)
          ? node.declarationList.declarations.map(d => d.name.getText())
          : [node.name?.getText() ?? 'default'];

        names.forEach(name => map.set(name, file));
      }
    }

    return map;
  };

  /** Imports as [module file, runtime names or ALL, lazy]. */
  const importsOf = file => {
    if (imported.has(file)) {
      return imported.get(file);
    }

    const found = [];
    const add = (specifier, names, lazy = false) => {
      const target = resolveFrom(file, specifier);

      if (target && names.length > 0) {
        found.push([target, names, lazy]);
      }
    };

    const visit = node => {
      if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly) {
        const bindings = node.importClause?.namedBindings;
        const names =
          bindings && ts.isNamedImports(bindings)
            ? bindings.elements.filter(e => !e.isTypeOnly).map(e => (e.propertyName ?? e.name).text)
            : [ALL];

        add(node.moduleSpecifier.text, names);
      } else if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword
      ) {
        const [specifier] = node.arguments;
        // `import('x').then(m => m.Name)` loads one name; any other use of the module counts as all of it
        const then = node.parent?.parent;
        const callback = ts.isCallExpression(then) ? then.arguments[0] : undefined;
        const body = callback && ts.isArrowFunction(callback) ? callback.body : undefined;
        const name = body && ts.isPropertyAccessExpression(body) ? body.name.text : ALL;

        if (specifier && ts.isStringLiteral(specifier)) {
          add(specifier.text, [name], true);
        }
      }

      ts.forEachChild(node, visit);
    };

    visit(source(file));
    imported.set(file, found);

    return found;
  };

  /** The files reached from `start`; `follow(file)` decides whether the imports of a reached file are followed. */
  const reach = (start, follow = () => true, { staticOnly = false } = {}) => {
    const seen = new Set();
    const queue = [start];

    while (queue.length > 0) {
      const file = queue.shift();

      if (seen.has(file)) {
        continue;
      }

      seen.add(file);

      if (file !== start && !follow(file)) {
        continue;
      }

      for (const [target, names, lazy] of importsOf(file)) {
        if (staticOnly && lazy) {
          continue;
        }

        const map = exportsOf(target);
        const defining = names.includes(ALL)
          ? [target, ...map.values()]
          : names.map(name => map.get(name) ?? target);

        queue.push(...defining);
      }
    }

    return seen;
  };

  return { reach };
}

/**
 * The files of each component (folder of libs/core/components): those that declare an Angular component, directive or
 * pipe, so that a service or helper next to it (the theme service, the locale of `format`) is no use of the component;
 * a folder without one counts with all its files.
 */
function componentFiles(dir) {
  return readdirSync(dir)
    .filter(name => statSync(join(dir, name)).isDirectory())
    .sort()
    .map(name => {
      const files = readdirSync(join(dir, name))
        .filter(file => file.endsWith('.ts') && !file.endsWith('.spec.ts'))
        .map(file => join(dir, name, file));
      const declaring = files.filter(file =>
        /@(Component|Directive|Pipe)\(/.test(readFileSync(file, 'utf8')),
      );

      return [name, declaring.length > 0 ? declaring : files];
    });
}

/**
 * The pages that can be the group of a component, in the order of precedence: Forms first (form controls appear in the
 * demos of other groups too), the component groups in the order of the navigation, then the other layer pages.
 */
const groupPages = styleguide => [
  'forms',
  ...[
    ...readFileSync(join(styleguide, 'styleguide-pages.ts'), 'utf8').matchAll(
      /path: 'components\/([a-z-]+)'/g,
    ),
  ].map(([, key]) => key),
  ...['basics', 'templates', 'features', 'applications'],
];

/** The rows of the component library, sorted by name. */
export function componentLibrary(base = root) {
  const { reach } = scanner(base);
  const components = join(base, 'libs', 'core', 'components');
  const styleguide = join(base, 'libs', 'core', 'pages-default', 'styleguide');
  const outside = dir => file => !file.startsWith(dir);
  const website = reach(join(base, 'apps/public/src/main.ts'), outside(styleguide));
  const admin = reach(join(base, 'apps/admin/src/main.ts'), outside(styleguide));
  // a page shows the components its sections and templates import, not those the components import themselves; the
  // frame of every style guide page (navigation, contents, presets) shows none
  // Lazy routes reachable through navigation (such as the command palette) are not demos on the page.
  const demoFiles = (start, follow) => reach(start, follow, { staticOnly: true });
  const frame = demoFiles(join(styleguide, 'layout', 'styleguide-layout.ts'), outside(components));
  // Complete forms and ancillary option examples combine components; their dependencies are not primary demos.
  const examples = ['form-examples', 'examples'].map(dir => join(styleguide, dir));
  const pages = groupPages(styleguide);
  const shown = pages.map(key => {
    const page = join(styleguide, 'pages', `${key}-page.ts`);
    const follow = file => outside(components)(file) && examples.every(dir => outside(dir)(file));
    const files = existsSync(page) ? demoFiles(page, follow) : new Set();

    return [key, new Set([...files].filter(file => !frame.has(file)))];
  });
  const rows = componentFiles(components).map(([name, files]) => ({
    name,
    files,
    group: shown.find(([, reached]) => files.some(file => reached.has(file)))?.[0] ?? null,
  }));
  const imports = new Map(
    rows.flatMap(row => row.files.map(file => [file, demoFiles(file, () => false)])),
  );

  // a component no page shows of its own belongs to the group of a component built on it, until no row changes
  for (let changed = true; changed; ) {
    changed = false;

    for (const row of rows.filter(item => item.group === null)) {
      const users = rows.filter(
        user =>
          user.group !== null &&
          user.files.some(file => row.files.some(own => imports.get(file).has(own))),
      );

      row.group = pages.find(key => users.some(user => user.group === key)) ?? null;
      changed ||= row.group !== null;
    }
  }

  return rows.map(({ name, files, group }) => ({
    name,
    group,
    website: files.some(file => website.has(file)),
    admin: files.some(file => admin.has(file)),
  }));
}

function main() {
  const file = join(root, 'libs', 'project', 'basics-generated', 'component-library.json');
  const content = `${JSON.stringify(componentLibrary(), null, 2)}\n`;
  const stale = !existsSync(file) || readFileSync(file, 'utf8') !== content;

  if (process.argv.includes('--check')) {
    process.stdout.write(
      `component library: ${stale ? 'stale (run yarn tokens:build)' : 'current'}\n`,
    );
    process.exit(stale ? 1 : 0);
  }

  if (stale) {
    writeFileSync(file, content);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
