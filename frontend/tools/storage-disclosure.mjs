import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const LOCALES = ['de', 'en', 'fr', 'es', 'it', 'nl', 'pl'];

function walk(node, visit) {
  visit(node);
  ts.forEachChild(node, child => walk(child, visit));
}

function filesBelow(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = resolve(directory, entry.name);
    return entry.isDirectory() ? filesBelow(path) : [path];
  });
}

/** Fixtures, test helpers and the explicit fake API are not shipped storage implementations. */
export function productionSource(path) {
  return !/(?:\.(?:spec|test)\.[cm]?[jt]s$|\/testing\/|\/api\/fake\/|\.fake\.ts$|(?:-|\/)fixture\.[jt]s$)/.test(
    path,
  );
}

export function normalizeKey(key) {
  if (!/^(?:__Host-)?[a-zA-Z][\w-]*(?::[^=;]*)?$/.test(key)) {
    throw new Error(`Unrecognized storage key: ${key}`);
  }
  // The documented family covers all account/list suffixes, including URI-encoded suffixes.
  return key.includes(':') ? `${key.split(':')[0]}:*` : key;
}

/** Resolve actual writer arguments through constants, imports, serializers and private key methods. */
export function frontendInventory(sources) {
  const config = ts.readConfigFile(resolve(root, 'frontend/tsconfig.json'), ts.sys.readFile).config;
  const options = ts.convertCompilerOptionsFromJson(
    config.compilerOptions,
    resolve(root, 'frontend'),
  ).options;
  const files = new Map(
    [...sources]
      .filter(([path]) => productionSource(path))
      .map(([path, text]) => [resolve(path), text]),
  );
  const host = ts.createCompilerHost(options);
  // Only supplied production sources are visible. No declarations, dependencies or fixtures can add keys.
  host.fileExists = path => files.has(path);
  host.readFile = path => files.get(path);
  host.directoryExists = path => [...files.keys()].some(file => file.startsWith(`${path}/`));
  host.getSourceFile = (path, target) =>
    files.has(path) ? ts.createSourceFile(path, files.get(path), target, true) : undefined;
  const program = ts.createProgram(
    [...files.keys()],
    { ...options, allowJs: true, noLib: true, noEmit: true, types: [] },
    host,
  );
  const checker = program.getTypeChecker();
  const inventory = new Set();
  const fail = node => {
    throw new Error(
      `Unrecognized storage writer/value at ${node?.getSourceFile().fileName}: ${node?.getText()}`,
    );
  };
  const symbolAt = node => {
    const symbol = checker.getSymbolAtLocation(node);
    return symbol?.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
  };
  const combine = (left, right) => left.flatMap(a => right.map(b => a + b));
  function values(node, env = new Map(), trail = new Set()) {
    if (!node || trail.has(node)) return fail(node);
    const next = new Set([...trail, node]);
    if (ts.isStringLiteralLike(node)) return [node.text];
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node))
      return values(node.expression, env, next);
    if (ts.isConditionalExpression(node))
      return [...values(node.whenTrue, env, next), ...values(node.whenFalse, env, next)];
    if (ts.isTemplateExpression(node)) {
      let parts = [node.head.text];
      for (const span of node.templateSpans) {
        // Variable cookie payloads and account IDs are intentionally symbolic; the prefix stays literal.
        let interpolation;
        try {
          interpolation = values(span.expression, env, next);
        } catch {
          interpolation = ['*'];
        }
        parts = combine(parts, interpolation).map(part => part + span.literal.text);
      }
      return parts;
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      return combine(values(node.left, env, next), values(node.right, env, next));
    }
    if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) {
      const symbol = symbolAt(ts.isPropertyAccessExpression(node) ? node.name : node);
      if (env.has(symbol)) return env.get(symbol);
      const declaration = symbol?.valueDeclaration;
      if (declaration && ts.isVariableDeclaration(declaration) && declaration.initializer)
        return values(declaration.initializer, env, next);
      if (declaration && ts.isParameter(declaration)) {
        const owner = declaration.parent;
        const index = owner.parameters.indexOf(declaration);
        const found = [];
        // e.g. ThemeService.write(cookie): follow every caller, rather than a list of known cookies.
        walk(owner.getSourceFile(), call => {
          if (
            ts.isCallExpression(call) &&
            symbolAt(
              ts.isPropertyAccessExpression(call.expression)
                ? call.expression.name
                : call.expression,
            ) === symbolAt(owner.name)
          ) {
            found.push(...values(call.arguments[index], env, next));
          }
        });
        if (found.length) return found;
      }
    }
    if (ts.isCallExpression(node)) {
      if (node.expression.getText() === 'encodeURIComponent')
        return values(node.arguments[0], env, next);
      const symbol = symbolAt(
        ts.isPropertyAccessExpression(node.expression) ? node.expression.name : node.expression,
      );
      const declaration = symbol?.valueDeclaration;
      if (
        declaration &&
        (ts.isFunctionDeclaration(declaration) || ts.isMethodDeclaration(declaration)) &&
        declaration.body
      ) {
        const bindings = new Map(env);
        declaration.parameters.forEach((parameter, index) => {
          let argument;
          try {
            argument = values(node.arguments[index], env, next);
          } catch {
            argument = ['*'];
          }
          bindings.set(symbolAt(parameter.name), argument);
        });
        const returned = [];
        for (const statement of declaration.body.statements) {
          if (ts.isReturnStatement(statement) && statement.expression)
            returned.push(...values(statement.expression, bindings, next));
        }
        if (returned.length) return returned;
      }
    }
    return fail(node);
  }
  for (const source of program.getSourceFiles()) {
    walk(source, node => {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'setItem'
      ) {
        for (const key of values(node.arguments[0])) inventory.add(normalizeKey(key));
      }
      if (ts.isCallExpression(node) && /\bcookieStore\b/.test(node.expression.getText()))
        fail(node);
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        /^(?:cookie|setCookie)$/.test(node.expression.name.text)
      )
        fail(node);
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        if (ts.isPropertyAccessExpression(node.left) && node.left.name.text === 'cookie') {
          for (const cookie of values(node.right)) {
            if (!cookie.includes('=')) fail(node);
            inventory.add(normalizeKey(cookie.slice(0, cookie.indexOf('='))));
          }
        } else if (/(?:localStorage|sessionStorage|\[['"]cookie['"]\])/.test(node.left.getText())) {
          fail(node);
        }
      }
      // Computed/aliased storage writers require an explicit resolver, never silent exclusion.
      if (
        (ts.isElementAccessExpression(node) &&
          /(?:Storage|['"](?:setItem|cookie)['"])/.test(node.getText())) ||
        (ts.isPropertyAccessExpression(node) &&
          node.name.text === 'setItem' &&
          !(ts.isCallExpression(node.parent) && node.parent.expression === node))
      )
        fail(node);
    });
  }
  return inventory;
}

// The legal inventory describes the default installation. Only this exact optional suffix is empty there.
function defaultCookieName(value) {
  return normalizeKey(value.replace(/^['"]|['"]$/g, '').replace(/%app\.cookie_suffix%$/, ''));
}

/** Symfony names come from configuration; custom PHP cookie writers must be recognized explicitly. */
export function backendInventory(sources) {
  const result = new Set();
  for (const [path, source] of sources) {
    if (/\.ya?ml$/.test(path)) {
      const stack = [];
      for (const line of source.split('\n')) {
        // A session cookie whose name stands in a parameter, because a storage factory of its own sets it
        // (`app.customer_session.cookie`): every value counts, the `dev` alias included.
        const parameter = /^\s*app\.[\w.]*session\.cookie:\s*([^#\s]+)/.exec(line);
        if (parameter) result.add(defaultCookieName(parameter[1]));
        // A cookie name the wiring hands to a writer with one instance per area (`$cookie` of the remember-me
        // service): every wired value counts; the default of the class is read from its PHP source below.
        const wired = /^\s*\$cookie:\s*([^#\s]+)/.exec(line);
        if (wired) result.add(defaultCookieName(wired[1]));
        const match = /^(\s*)([\w@-]+):\s*([^#]*?)(?:\s+#.*)?$/.exec(line);
        if (!match) continue;
        while (stack.length && stack.at(-1).indent >= match[1].length) stack.pop();
        if (
          match[2] === 'name' &&
          stack.some(item => ['session', 'remember_me'].includes(item.key))
        ) {
          result.add(defaultCookieName(match[3]));
        }
        stack.push({ indent: match[1].length, key: match[2] });
      }
    } else if (/\.php$/.test(path)) {
      const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
      if (
        /\bset(?:raw)?cookie\s*\(|->setCookie\s*\(|Cookie::\w+\s*\(|['"]Set-Cookie['"]/i.test(code)
      )
        throw new Error(`Unrecognized PHP cookie writer: ${path}`);
      for (const match of code.matchAll(/new\s+\\?[\w\\]*Cookie\s*\(([^,\n]+)/g)) {
        // `$this->cookie` is accepted only as a constructor argument named `$cookie` whose default is a constant
        // of the class; the names a wiring sets instead are read from the YAML above.
        const injected =
          match[1].trim() === '$this->cookie' &&
          /private\s+(?:readonly\s+)?string\s+\$cookie\s*=\s*(self::\w+)\s*[,)]/.exec(code);
        const constant = /self::(\w+)$/.exec(injected ? injected[1] : match[1].trim());
        const literal = /^['"]([^'"]+)['"]$/.exec(match[1].trim());
        const declared =
          constant &&
          new RegExp(`const\\s+(?:string\\s+)?${constant[1]}\\s*=\\s*['"]([^'"]+)['"]`).exec(code);
        const key = literal?.[1] ?? declared?.[1];
        if (!key) throw new Error(`Unrecognized PHP cookie writer: ${path}`);
        result.add(normalizeKey(key));
      }
    }
  }
  return result;
}

export function documentedNames(markdown) {
  const tables = markdown.replace(/<!--[\s\S]*?-->/g, '').split(/\n\s*\n/);
  return tables.flatMap(table => {
    const cells = table
      .split('\n')
      .filter(line => line.trim().startsWith('|'))
      .map(line => line.split('|')[1].trim());
    // Read every row in the storage table, even an obsolete name without code formatting.
    if (
      !cells.some(cell => /^`[^`]+`$/.test(cell)) &&
      !/^(?:Name|Nom|Nombre|Nome|Naam|Nazwa)$/.test(cells[0] ?? '')
    )
      return [];
    const separator = cells.findIndex(cell => /^:?-+:?$/.test(cell));
    return cells.slice(separator < 0 ? 0 : separator + 1).map(cell => cell.replace(/^`|`$/g, ''));
  });
}

export function assertDisclosure(inventory, templates) {
  for (const [locale, text] of templates) {
    const names = documentedNames(text);
    const missing = [...inventory].filter(key => !names.includes(key));
    const obsolete = names.filter(key => !inventory.has(key));
    const duplicates = names.filter((key, index) => names.indexOf(key) !== index);
    if (missing.length || obsolete.length || duplicates.length) {
      throw new Error(
        `${locale}: undocumented [${missing}]; obsolete [${obsolete}]; duplicate [${duplicates}]`,
      );
    }
  }
}

export function shippedInventory() {
  const frontend = ['frontend/libs', 'frontend/apps', 'frontend/assets']
    .flatMap(dir => filesBelow(resolve(root, dir)))
    .filter(path => /\.[cm]?[jt]s$/.test(path) && productionSource(path));
  const load = paths => new Map(paths.map(path => [path, readFileSync(path, 'utf8')]));
  const sources = load(frontend);
  // Inline scripts are production too, including any future writer added before hydration.
  for (const path of filesBelow(resolve(root, 'frontend/apps')).filter(path =>
    path.endsWith('.html'),
  )) {
    let index = 0;
    for (const match of readFileSync(path, 'utf8').matchAll(
      /<script\b[^>]*>([\s\S]*?)<\/script>/gi,
    )) {
      sources.set(`${path}.${index++}.js`, match[1]);
    }
  }
  const backend = [
    ...filesBelow(resolve(root, 'backend/src')),
    ...filesBelow(resolve(root, 'backend/config')),
  ].filter(path => /\.(?:php|ya?ml)$/.test(path));
  return new Set([...frontendInventory(sources), ...backendInventory(load(backend))]);
}

export function checkShippedDisclosure() {
  const inventory = shippedInventory();
  const templates = new Map(
    LOCALES.map(locale => [
      locale,
      readFileSync(resolve(root, `content/legal/${locale}/privacy.md`), 'utf8'),
    ]),
  );
  assertDisclosure(inventory, templates);
  assertDisclosure(
    inventory,
    new Map([
      ['docs/legal-templates.md', readFileSync(resolve(root, 'docs/legal-templates.md'), 'utf8')],
    ]),
  );
  return inventory;
}
