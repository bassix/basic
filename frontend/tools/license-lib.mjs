// Pure logic of the license gate (tools/license-check.mjs): SPDX expression evaluation and the walk over the
// dependency tree. Kept free of process state so that `tools/license-check.test.mjs` can test it.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, parse, resolve } from 'node:path';

/** Allowlist of plan/10-foundation/14-pipeline.md R-14-18. */
export const ALLOWED = new Set([
  'MIT',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'Apache-2.0',
  'ISC',
  '0BSD',
  'CC0-1.0',
  'Unlicense',
]);

/**
 * Justified exceptions (package name to reason); each one is listed in the PR and reviewed with dependency updates.
 */
export const EXCEPTIONS = new Map([
  [
    '@fontsource-variable/jetbrains-mono',
    'OFL-1.1 font approved by R-23-33; license distributed with the font assets',
  ],
  [
    'argparse',
    'Python-2.0 (PSF) is permissive and OSI-approved; transitive dependency of js-yaml, no copyleft',
  ],
]);

const AXE =
  'automated accessibility tests, e2e only, unmodified (test/build only), product owner decision #185';

/**
 * Reviewed exceptions for the test/build tree (`devDependencies` and what they pull in): the only packages there that
 * may carry a license outside the allowlist. An entry matches by exact name AND exact license expression (no
 * wildcards, the production `EXCEPTIONS` do not count here), so a license change of an excepted package fails the check
 * again. Copyleft entries need a product owner decision (see docs/quality-tooling.md).
 */
export const DEV_EXCEPTIONS = [
  { name: '@axe-core/playwright', license: 'MPL-2.0', reason: AXE },
  { name: 'axe-core', license: 'MPL-2.0', reason: AXE },
  {
    name: 'lightningcss',
    license: 'MPL-2.0',
    reason: 'CSS transformer of the Angular/Tailwind build (test/build only)',
  },
  // the platform packages are the optionalDependencies of lightningcss itself
  ...[
    'darwin-x64',
    'linux-x64-gnu',
    'win32-x64-msvc',
    'win32-arm64-msvc',
    'darwin-arm64',
    'linux-arm64-gnu',
    'linux-arm-gnueabihf',
    'linux-arm64-musl',
    'linux-x64-musl',
    'freebsd-x64',
    'android-arm64',
  ].map(platform => ({
    name: `lightningcss-${platform}`,
    license: 'MPL-2.0',
    reason: 'platform binary of lightningcss (test/build only)',
  })),
  {
    name: 'argparse',
    license: 'Python-2.0',
    reason: 'transitive dependency of js-yaml in the toolchain, permissive PSF (test/build only)',
  },
  {
    name: 'caniuse-lite',
    license: 'CC-BY-4.0',
    reason: 'browser support data of the build toolchain (test/build only)',
  },
  ...[
    'lru-cache',
    'minimatch',
    'jackspeak',
    'minipass',
    'package-json-from-dist',
    'path-scurry',
    'glob',
  ].map(name => ({
    name,
    license: 'BlueOak-1.0.0',
    reason:
      'permissive license outside the SPDX list of R-14-18, used by the glob toolchain (test/build only)',
  })),
  ...[
    '@csstools/color-helpers',
    '@csstools/css-syntax-patches-for-csstree',
    '@csstools/selector-resolve-nested',
    '@csstools/selector-specificity',
  ].map(name => ({
    name,
    license: 'MIT-0',
    reason:
      'permissive MIT variant without attribution clause, used by the stylelint/PostCSS tooling (test/build only)',
  })),
];

/**
 * Evaluates an SPDX license expression with the usual grouping: `AND` binds tighter than `OR`, parentheses group.
 * `X WITH <exception>` is not supported and not allowed. Anything that does not parse is not allowed (fails closed).
 */
export function allowed(expression, allowlist = ALLOWED) {
  const tokens = expression.match(/\(|\)|[^\s()]+/g) ?? [];
  let position = 0;

  const peek = () => tokens[position];
  const take = () => tokens[position++];

  function atom() {
    const token = take();

    if (token === '(') {
      const value = or();

      if (take() !== ')') {
        throw new Error('missing )');
      }

      return value;
    }

    if (
      token === undefined ||
      token === ')' ||
      token === 'AND' ||
      token === 'OR' ||
      token === 'WITH'
    ) {
      throw new Error(`unexpected ${token ?? 'end'}`);
    }

    if (peek() === 'WITH') {
      // exceptions are not supported yet: fail closed instead of judging the license by its base identifier
      throw new Error('WITH is not supported');
    }

    return allowlist.has(token);
  }

  function and() {
    let value = atom();

    while (peek() === 'AND') {
      take();
      // evaluate the right side even when the left is false, so that syntax errors are not hidden
      value = atom() && value;
    }

    return value;
  }

  function or() {
    let value = and();

    while (peek() === 'OR') {
      take();
      value = and() || value;
    }

    return value;
  }

  try {
    const result = or();

    return position === tokens.length && result;
  } catch {
    return false;
  }
}

/** Normalizes the `license` / legacy `licenses` fields of a package.json to an SPDX expression string. */
export function licenseOf(manifest) {
  const value = manifest.license ?? manifest.licenses;

  if (Array.isArray(value)) {
    return value.map(entry => entry.type ?? entry).join(' OR ');
  }

  return typeof value === 'object' && value !== null ? value.type : (value ?? 'UNKNOWN');
}

/**
 * Walks `dependencies` of the package.json at `root` (transitively, as resolved in node_modules). A required
 * dependency that cannot be resolved is reported in `unresolved` (the gate fails); optional and platform-specific
 * packages are not part of `dependencies` and are not walked. With `{ dev: true }` the walk starts from
 * `devDependencies` and also follows `optionalDependencies` (an optional one that is not installed is ignored).
 */
// Node's require.resolve cannot be used: packages with an `exports` map often do not expose ./package.json.
function findManifest(name, fromDir) {
  // resolve first: the loop ends at the filesystem root, which a relative path never reaches (dirname('.') is '.')
  for (let dir = resolve(fromDir); ; dir = dirname(dir)) {
    const candidate = join(dir, 'node_modules', name, 'package.json');

    if (existsSync(candidate)) {
      return candidate;
    }

    if (dir === parse(dir).root) {
      return null;
    }
  }
}

export function collect(rootDir, { dev = false } = {}) {
  const root = resolve(rootDir);
  const seen = new Map();
  const unresolved = [];

  function visit(name, fromDir, requiredBy, optional = false) {
    const manifestPath = findManifest(name, fromDir);

    if (manifestPath === null) {
      if (!optional) {
        unresolved.push(`${name} (required by ${requiredBy})`);
      }

      return;
    }

    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    const key = `${manifest.name}@${manifest.version}`;

    if (seen.has(key)) {
      return;
    }

    seen.set(key, licenseOf(manifest));

    for (const dependency of Object.keys(manifest.dependencies ?? {})) {
      visit(dependency, dirname(manifestPath), key);
    }

    for (const dependency of dev ? Object.keys(manifest.optionalDependencies ?? {}) : []) {
      visit(dependency, dirname(manifestPath), key, true);
    }
  }

  const own = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

  for (const dependency of Object.keys((dev ? own.devDependencies : own.dependencies) ?? {})) {
    visit(dependency, root, 'package.json');
  }

  return { seen, unresolved };
}

/** Packages whose license is neither allowlisted nor a justified exception. */
export function rejected(seen) {
  return [...seen].filter(
    ([key, license]) => !allowed(license) && !EXCEPTIONS.has(key.slice(0, key.lastIndexOf('@'))),
  );
}

/**
 * Packages of the dev walk whose license is not allowlisted and not covered by DEV_EXCEPTIONS (exact name AND exact
 * license expression). The production `EXCEPTIONS` do not apply here.
 */
export function devRejected(seen) {
  return [...seen].filter(
    ([key, license]) =>
      !allowed(license) &&
      !DEV_EXCEPTIONS.some(
        entry => entry.name === key.slice(0, key.lastIndexOf('@')) && entry.license === license,
      ),
  );
}

/**
 * Committed font files (not npm packages, so the walk above does not see them): every directory under `fontsRoot` that
 * holds a font file must hold a license file next to it (OFL.txt or LICENSE). Returns the offending directories.
 */
export function fontsWithoutLicense(fontsRoot) {
  const missing = [];

  function visit(dir) {
    const entries = readdirSync(dir, { withFileTypes: true });

    if (
      entries.some(entry => entry.isFile() && /\.(woff2?|ttf|otf)$/i.test(entry.name)) &&
      !entries.some(entry => entry.isFile() && /^(OFL|LICEN[CS]E)(\.\w+)?$/i.test(entry.name))
    ) {
      missing.push(dir);
    }

    for (const entry of entries) {
      if (entry.isDirectory()) {
        visit(join(dir, entry.name));
      }
    }
  }

  if (existsSync(fontsRoot)) {
    visit(fontsRoot);
  }

  return missing;
}
