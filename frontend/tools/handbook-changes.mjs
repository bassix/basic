import { existsSync, readFileSync } from 'node:fs';

import { KNOWN_LOCALES } from '../libs/core/i18n/src/locales.ts';

export function missingTranslations(paths, body, exists = existsSync) {
  const changed = new Set(paths);
  const exceptions = new Set(body.split(/\r?\n/u).map(line => line.trim()));
  const buildOut = exists('.starter.lock');
  const missing = [];
  for (const path of changed) {
    const match = /^(docs\/handbook\/(project\/)?)(README|[a-z][a-z0-9-]*)\.md$/u.exec(path);
    if (!match || (buildOut && !match[2]) || !exists(path)) continue;
    if (exceptions.has('Handbook-no-translation: ' + path)) continue;
    for (const locale of KNOWN_LOCALES) {
      if (locale === 'en') continue;
      const file = match[1] + locale + '/' + match[3] + '.md';
      if (match[2] && !exists(file)) continue;
      if (!changed.has(file) || !exists(file)) missing.push(file);
    }
  }
  return missing;
}

function description() {
  const { HANDBOOK_EVENT_PATH, HANDBOOK_PR_BODY, GITHUB_EVENT_PATH } = process.env;
  if (HANDBOOK_EVENT_PATH === undefined && HANDBOOK_PR_BODY !== undefined) return HANDBOOK_PR_BODY;
  const path = HANDBOOK_EVENT_PATH ?? GITHUB_EVENT_PATH;
  if (path === undefined) return '';
  try {
    const body = JSON.parse(readFileSync(path, 'utf8')).pull_request.body;
    if (body === null || body === undefined || typeof body === 'string') return body ?? '';
  } catch {
    // JSON errors can quote private event data.
  }
  throw new Error('Cannot read the handbook exceptions from the CI event.');
}

if (import.meta.main) {
  const paths = readFileSync(0, 'utf8').split('\0');
  const missing = missingTranslations(paths, description());
  if (missing.length) {
    console.error(
      'Update these handbook translations in the same pull request:\n' + missing.join('\n'),
    );
    process.exitCode = 1;
  }
}
