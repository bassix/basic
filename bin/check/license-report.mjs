import { closeSync, lstatSync, openSync, readdirSync, readFileSync, readSync } from 'node:fs';
import { join } from 'node:path';

import { licenseOf } from '../../frontend/tools/license-lib.mjs';

import { command } from './license-locks.mjs';

// Exact releases from the previous inventory. Yarn can omit the whole WASM subtree
// and fsevents has no sibling binary. Never carry these declarations to a new version.
const offline = new Map([
  ['@emnapi/core@1.10.0', 'MIT'],
  ['@emnapi/runtime@1.10.0', 'MIT'],
  ['@emnapi/wasi-threads@1.2.1', 'MIT'],
  ['@napi-rs/wasm-runtime@1.2.6', 'MIT'],
  ['fsevents@2.3.3', 'MIT'],
]);

function directory(path) {
  return lstatSync(path, { throwIfNoEntry: false })?.isDirectory();
}

function* packages(modules) {
  if (!directory(modules)) return;
  for (const entry of readdirSync(modules, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const path = join(modules, entry.name);
    if (entry.name.startsWith('@')) {
      yield* packages(path);
      continue;
    }
    const file = join(path, 'package.json');
    if (lstatSync(file, { throwIfNoEntry: false })?.isFile()) {
      yield { path, manifest: JSON.parse(readFileSync(file, 'utf8')) };
    }
    yield* packages(join(path, 'node_modules'));
  }
}

function installed(root, locked) {
  const local = new Map();
  const family = new Map();
  for (const { path, manifest } of packages(join(root, 'frontend/node_modules'))) {
    const { name, version, optionalDependencies } = manifest;
    if (!locked.get('npm ' + name)?.some(pkg => pkg.version === version)) continue;
    const licence = licenseOf(manifest);
    local.set(name + '@' + version, { path, manifest, licence });
    for (const [binary, release] of Object.entries(optionalDependencies ?? {})) {
      if (release === version) family.set(binary + '@' + release, licence);
    }
  }
  const composer = new Map();
  const vendor = join(root, 'backend/vendor');
  const file = join(vendor, 'composer/installed.json');
  if (
    directory(vendor) &&
    directory(join(vendor, 'composer')) &&
    lstatSync(file, { throwIfNoEntry: false })?.isFile()
  ) {
    for (const { name, version } of JSON.parse(readFileSync(file, 'utf8')).packages) {
      composer.set(name, version);
    }
  }
  return { local, family, composer };
}

function cell(value) {
  return value
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[&<>|\\[\]\x60]/g, char => '&#' + char.charCodeAt(0) + ';');
}

function credit(value) {
  return value
    .replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g, '$1')
    .replace(/\(https?:\/\/[^)]+\)|<[^>]*>|https?:\/\/\S+|\S+@\S+\.\S+/g, '')
    .replace(/\s+,/g, ',')
    .trim();
}

function notice(line) {
  if (line.length > 1024) return null;
  const text = credit(line.replace(/^[\s*/]+/, ''));
  if (
    !/^Copyright\s/.test(text) ||
    /^(?:Copyright (?:notice|holder|owner|law|and|license|protection))\b|yyyy|name of copyright owner|\bunknown\b|\[name\]/i.test(
      text,
    )
  )
    return null;
  const holder = text
    .replace(/^Copyright\s+(?:\(c\)|©)?[\d\s,.-]*/i, '')
    .replace(/^present\b/i, '')
    .replace(/all rights reserved\.?$/i, '');
  return /\p{L}/u.test(holder) ? text : null;
}

// Some packages publish credits only in source headers. Bound the fallback scan per release.
function* headers(path, budget = { files: 512 }, depth = 0) {
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (!budget.files) return;
    const file = join(path, entry.name);
    if (entry.isDirectory() && entry.name !== 'node_modules' && depth < 5) {
      yield* headers(file, budget, depth + 1);
    } else if (entry.isFile() && /\.(?:[cm]?js|ts)$/.test(entry.name)) {
      budget.files--;
      const fd = openSync(file, 'r');
      try {
        const buffer = Buffer.alloc(2048);
        yield* buffer.toString('utf8', 0, readSync(fd, buffer)).split('\n').slice(0, 15);
      } finally {
        closeSync(fd);
      }
    }
  }
}

function attribution(path, manifest) {
  const lines = [];
  if (typeof manifest.copyright === 'string') {
    const text = notice(manifest.copyright.replace(/^(?:copyright\s+)?/i, 'Copyright '));
    if (text) lines.push(text);
  }
  const authors = Array.isArray(manifest.authors) ? manifest.authors : [manifest.author];
  const names = authors
    .map(author => credit(typeof author === 'string' ? author : (author?.name ?? '')))
    .filter(Boolean);
  if (path && directory(path)) {
    for (const file of readdirSync(path, { withFileTypes: true })) {
      if (
        !file.isFile() ||
        !/^(?:licen[cs]e|notice|copying)(?:[.-].*)?$/i.test(file.name) ||
        /3rd|third/i.test(file.name)
      )
        continue;
      for (const line of readFileSync(join(path, file.name), 'utf8').split('\n')) {
        const text = notice(line);
        if (text) lines.push(text);
      }
    }
    if (!lines.length && !names.length) {
      for (const line of headers(path)) {
        const text = notice(line);
        if (text) lines.push(text);
        const author = /^\s*\*\s+@author (.+)/.exec(line);
        if (author && credit(author[1])) names.push(credit(author[1]));
      }
    }
  }
  if (lines.length) return lines;
  return names.length
    ? ['Holder unknown. Author credit — ' + names.join(', ')]
    : ['Holder unknown (no named credit in metadata)'];
}

function metadata(root, pkg, sources) {
  if (pkg.ecosystem === 'Composer') {
    const vendor = join(root, 'backend/vendor');
    if (sources.composer.get(pkg.name) !== pkg.version) {
      throw new Error('Install the locked Composer version of ' + pkg.name + ' before writing.');
    }
    const path =
      directory(vendor) && directory(join(vendor, pkg.name.split('/')[0]))
        ? join(vendor, pkg.name)
        : null;
    return { licence: (pkg.license ?? []).join(' OR '), credits: attribution(path, pkg) };
  }
  const id = pkg.name + '@' + pkg.version;
  const local = sources.local.get(id);
  if (local) return { licence: local.licence, credits: attribution(local.path, local.manifest) };
  const licence = offline.get(id) ?? (pkg.platform && sources.family.get(id));
  if (!licence)
    throw new Error(
      'Missing metadata for ' + id + '. Install the locked dependencies before writing.',
    );
  return { licence, credits: ['Holder unknown (package not installed)'] };
}

const unique = values => [...new Set(values.map(cell))];

// Build the entire document from lock entries and metadata without reading the old table.
export function render(root, locked) {
  const sources = installed(root, locked);
  const rows = [
    '# Dependency licence inventory',
    '',
    '[backend/composer.lock](../backend/composer.lock) and [frontend/yarn.lock](../frontend/yarn.lock) pin the versions. Each package appears once per ecosystem, including development dependencies and optional binaries for other platforms. A slash between licence expressions separates declarations from different locked versions.',
    '',
    'After installing the locked dependencies, run `' +
      command +
      '` from the repository root. Review the changes and run `bin/check/license-check.sh` to check coverage.',
    '',
    'For missing platform binaries the table uses the licence of the package that declares the binary as an optional dependency at the same version. For fsevents and four WebAssembly dependencies the generator retains the previous inventory’s licence for specific versions only. Attribution summarises copyright lines from installed notices and falls back to authors or source headers. Author credits do not establish ownership. An unknown holder means the inspected metadata named none. Where a package is absent, its holder is unverified. Verify original notices before distribution and retain them as described in [NOTICE.md](../NOTICE.md).',
    '',
    '| Ecosystem | Package | Licence | Attribution |',
    '|---|---|---|---|',
  ];
  for (const key of [...locked.keys()].sort()) {
    const releases = locked.get(key).map(pkg => metadata(root, pkg, sources));
    const licences = unique(releases.map(entry => entry.licence)).sort();
    if (licences.includes('UNKNOWN') || licences.includes(''))
      throw new Error('Missing licence for ' + key);
    const credits = unique(releases.flatMap(entry => entry.credits));
    rows.push(
      '| ' +
        [key.replace(' ', ' | '), licences.join(' / '), credits.join(' / ')].join(' | ') +
        ' |',
    );
  }
  return rows.join('\n') + '\n';
}
