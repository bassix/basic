// R-93-03: brackets are arbitrary; parentheses may only reference a token custom property.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import { deadDarkUtilities } from './dark-apply.mjs';

const root = resolve(process.argv[2]);

function stylesheets(directory) {
  if (!existsSync(directory)) return [];

  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name);
    if (['node_modules', 'basics-generated'].includes(entry.name)) return [];
    if (entry.isDirectory()) return stylesheets(path);
    return entry.isFile() && entry.name.endsWith('.scss') ? [path] : [];
  });
}

// Replacing comments with spaces keeps diagnostic line numbers and prevents examples from becoming statements.
function withoutComments(source) {
  let quote = '';
  let comment = '';
  let result = '';

  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    const next = source[index + 1];
    const pair = char + next;

    if (comment) {
      result += char === '\n' ? '\n' : ' ';
      if (comment === '//' && char === '\n') comment = '';
      else if (comment === '/*' && pair === '*/') {
        result += ' ';
        index++;
        comment = '';
      }
    } else if (quote) {
      result += char;
      if (char === '\\' && next !== undefined) result += source[++index];
      else if (char === quote) quote = '';
    } else if (pair === '//' || pair === '/*') {
      comment = pair;
      result += '  ';
      index++;
    } else {
      result += char;
      if (char === '"' || char === "'") quote = char;
    }
  }

  return result;
}

function arbitraryValue(utility) {
  if (utility.includes('[')) return true;
  // A local layout property can be derived from tokens, like --footer-details. Literal fallbacks stay forbidden.
  const withoutReferences = utility.replaceAll(/\((?:[a-z-]+:)?--[a-zA-Z_][\w-]*\)/g, '');
  return /[()]/.test(withoutReferences);
}

function check(file) {
  const source = withoutComments(readFileSync(file, 'utf8'));
  const errors = [];

  for (const { utility, line } of deadDarkUtilities(source)) {
    errors.push(
      `${relative(root, file)}:${line}: dead dark: selector in @apply: ${utility}; ` +
        'use a project.colors role or dark:before:/dark:after: on the element rule',
    );
  }

  for (const statement of source.matchAll(/@apply\s+([^;]*);/g)) {
    const body = statement[1];
    const start = statement.index + statement[0].indexOf(body);
    for (const utility of body.matchAll(/\S+/g)) {
      if (!arbitraryValue(utility[0])) continue;
      const line = source.slice(0, start + utility.index).split('\n').length;
      errors.push(`${relative(root, file)}:${line}: arbitrary value in @apply: ${utility[0]}`);
    }
  }

  return errors;
}

if (!existsSync(root) || !statSync(root).isDirectory()) {
  console.error(`no-arbitrary-apply: directory not found: ${root}`);
  process.exitCode = 1;
} else {
  const files = ['apps', 'libs'].flatMap(directory => stylesheets(join(root, directory)));
  const errors = files.flatMap(check);
  if (errors.length > 0) {
    for (const error of errors) console.error(error);
    console.error(
      'no-arbitrary-apply: use tokens in @apply; bracket values and parenthesis literals are forbidden (R-93-03)',
    );
    process.exitCode = 1;
  } else {
    console.log(`no-arbitrary-apply: ${files.length} stylesheets checked, no arbitrary values`);
  }
}
