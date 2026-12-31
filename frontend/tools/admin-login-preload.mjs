// Add hints after Angular has calculated the initial budget. The route stays lazy.
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { NONCE, checkIndex } from './admin-index-check.mjs';

function staticImports(outputs, entry) {
  const files = new Set([entry]);
  for (const file of files) {
    if (!/^[\w-]+\.js$/.test(file) || !outputs[file]) {
      throw new Error(`Invalid or missing admin chunk in browser stats: ${file}`);
    }
    for (const item of outputs[file].imports ?? []) {
      if (item.kind === 'import-statement' && !item.external) files.add(item.path);
    }
  }
  return files;
}

export function preloadLogin(directory) {
  const { outputs } = JSON.parse(readFileSync(join(directory, 'browser-stats.json'), 'utf8'));
  const files = Object.keys(outputs);
  const main = files.filter(file => /^main-[\w-]+\.js$/.test(file) && outputs[file].entryPoint);
  const login = files.filter(file =>
    /(?:^|\/)libs\/core\/contexts\/accounts\/admin\/auth\/admin-login\.ts$/.test(
      outputs[file].entryPoint,
    ),
  );
  if (main.length !== 1 || login.length !== 1) {
    throw new Error('Expected one admin main entry and one lazy sign-in chunk (admin-login.ts)');
  }

  const initial = staticImports(outputs, main[0]);
  if (initial.has(login[0])) throw new Error('Admin sign-in chunk must stay lazy');
  const browser = join(directory, 'browser');
  const index = join(browser, 'index.html');
  const html = readFileSync(index, 'utf8');
  const problems = checkIndex(html);
  if (problems.length || !html.includes('</head>')) {
    throw new Error(`Invalid admin index: ${problems.join(', ') || 'missing </head>'}`);
  }

  const existing = new Set(
    Array.from(html.matchAll(/<link\b[^>]*rel="modulepreload"[^>]*href="([^"]+)"/gi), m => m[1]),
  );
  const links = [];
  for (const file of staticImports(outputs, login[0])) {
    if (!statSync(join(browser, file), { throwIfNoEntry: false })?.isFile()) {
      throw new Error(`Missing admin sign-in file: ${file}`);
    }
    if (initial.has(file) || existing.has(file)) continue;
    links.push(`<link rel="modulepreload" href="${file}" nonce="${NONCE}">`);
  }
  writeFileSync(index, html.replace('</head>', links.join('') + '</head>'));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) preloadLogin(process.argv[2]);
