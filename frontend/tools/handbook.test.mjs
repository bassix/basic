import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { headingSlug } from '../libs/core/features/admin-layout/admin-help/heading-slug.ts';
import { KNOWN_LOCALES } from '../libs/core/i18n/src/locales.ts';
import { MODULE_HOMES } from '../libs/core/module-homes.ts';

import { missingTranslations } from './handbook-changes.mjs';
import {
  blocks,
  chapter,
  chapterFiles,
  chapterLink,
  handbook,
  plain,
  translation,
} from './handbook.mjs';
import { tempBase } from './temp-base.mjs';

const libs = join(import.meta.dirname, '../libs');
const handbookRoot = join(import.meta.dirname, '../../docs/handbook');

test('every context descriptor, including nested modules, names its own handbook file', () => {
  const descriptors = MODULE_HOMES.flatMap(home => (home.nested ? [home, home.nested] : [home]));
  const directory = join(libs, 'core/contexts');
  const contexts = readdirSync(directory).filter(id =>
    existsSync(join(directory, id, 'descriptor.ts')),
  );
  assert.deepEqual(descriptors.map(home => home.handbook).sort(), contexts.sort());
  const chapters = handbook('en', handbookRoot);
  for (const { handbook: id } of descriptors) {
    assert.ok(
      chapters.some(item => item.id === id),
      'Missing chapter for ' + id,
    );
  }
});

// Chapters the contents leave out on purpose: only another chapter links to them.
const UNLISTED_CHAPTERS = ['website-languages'];

test('the sidebar follows the contents in every language', () => {
  const project = chapterFiles(join(handbookRoot, 'project'));
  for (const locale of KNOWN_LOCALES) {
    const [intro, ...chapters] = handbook(locale, handbookRoot);
    // The entry page links to chapters above its contents (issue 3030).
    // Read that list only, as the build does.
    const contents = intro.html.match(/<ul>(.*?)<\/ul>/su)?.[1] ?? '';
    const links = contents.matchAll(/href="\/admin\/help\/([a-z-]+)"/gu);
    const ids = Array.from(links, link => link[1]);
    assert.ok(ids.length > 1);
    // A newcomer begins with the quick start; a project with its own entry page decides itself.
    if (!project.has('README')) assert.equal(ids[0], 'quick-start', locale);
    assert.deepEqual(
      chapters.slice(0, ids.length).map(item => item.id),
      ids,
    );
    // A new chapter file is listed or named above; chapters of the project may stay unlisted.
    const unlisted = chapters.slice(ids.length).map(item => item.id);
    assert.deepEqual(
      unlisted.filter(id => !project.has(id)),
      UNLISTED_CHAPTERS,
      locale,
    );
  }
});

test('handbook emits escaped text and chapter links without active markup', () => {
  const { html } = chapter(
    'example',
    [
      '# Example',
      '',
      '<script>alert(1)</script>',
      '',
      '[Unsafe](javascript:alert) [Next](next.md) **bold** `<img>`',
    ].join('\n'),
    new Set(['next']),
  );
  assert.equal(
    html,
    '<p>Unsafe <a href="/admin/help/next">Next</a> <strong>bold</strong> <code>&lt;img&gt;</code></p>',
  );
});

test('chapter links retain fragments and local links stay on their chapter', () => {
  const { html } = chapter(
    'example',
    '# Example\n\n[Next](next.md#tasks) [Here](#details) [Home](README.md#contents)',
    new Set(['next', 'example', 'README']),
  );
  assert.equal(
    html,
    '<p><a href="/admin/help/next#tasks">Next</a> <a href="/admin/help/example#details">Here</a> <a href="/admin/help#contents">Home</a></p>',
  );
});

test('project chapters override English and translations fall back independently', t => {
  const root = mkdtempSync(join(tempBase(), 'handbook-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'project/de'), { recursive: true });
  mkdirSync(join(root, 'de'));
  writeFileSync(join(root, 'README.md'), '# Contents');
  writeFileSync(join(root, 'de/README.md'), '---\nsource: ' + '0'.repeat(64) + '\n---\n# Inhalt');
  writeFileSync(join(root, 'dashboard.md'), '# Dashboard');
  writeFileSync(join(root, 'project/dashboard.md'), '# Custom');
  writeFileSync(join(root, 'project/de/dashboard.md'), '# Alt\n\nText');
  writeFileSync(join(root, 'project/extra.md'), '# Extra');
  writeFileSync(join(root, 'dashboard-details.md'), '# Details');
  writeFileSync(join(root, 'style-guide.md'), '# Style guide');
  assert.deepEqual(handbook('de', root), [
    { id: 'README', title: 'Inhalt', html: '' },
    { id: 'dashboard', title: 'Custom', html: '', fallback: 'outdated' },
    {
      id: 'dashboard-details',
      title: 'Details',
      html: '',
      fallback: 'missing',
      parent: 'dashboard',
    },
    { id: 'extra', title: 'Extra', html: '', fallback: 'missing' },
    { id: 'style-guide', title: 'Style guide', html: '', fallback: 'missing' },
  ]);
  writeFileSync(join(root, 'project/de/dashboard.md'), '# Übersicht');
  assert.equal(handbook('de', root)[1].title, 'Übersicht');
  writeFileSync(join(root, 'README.md'), '# Contents\n\n[Extra](project/extra.md#tasks)');
  assert.match(handbook('en', root)[0].html, /href="\/admin\/help\/extra#tasks"/u);
  rmSync(join(root, 'project/extra.md'));
  assert.throws(() => handbook('en', root), /README: missing handbook chapter extra/u);
});

test('merged prose edits preserve translations, but changed block order or steps do not', t => {
  const root = mkdtempSync(join(tempBase(), 'handbook-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'de.md');
  writeFileSync(file, '# Titel\n\nAbsatz\n\n## Aufgabe\n\n1. Eins\n2. Zwei');
  const english = '# Updated title\n\nNew **wording**\n\n## Task\n\n1. First\n2. Second';
  assert.ok(translation(file, english).current);
  for (const changed of [
    english.replace('## Task', '### Task'),
    english.replace('New **wording**\n\n## Task', '## Task\n\nText'),
    english.replace('New **wording**', 'One\n\nTwo'),
    english.replace('1. First\n2.', '- First\n-'),
    english + '\n3. Third',
    english.replace('2.', '   1.'),
  ]) {
    assert.equal(translation(file, changed).current, false, changed);
  }
});

test('nested HTML comments leave chapter structure and adjacent changes visible', t => {
  const root = mkdtempSync(join(tempBase(), 'handbook-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'de.md');
  for (const [original, annotated, changed] of [
    ['- One', '- One\n  <!-- note -->', '\n- Two'],
    ['> Text', '> Text\n> <!-- note -->', '\n> ## Task'],
    ['- One', '- One\n  <!-- first\n  second -->', '\n  - Nested'],
    ['| A |\n| --- |\n| One |', '| A |\n| --- |\n| One <!-- note --> |', '\n| Two |'],
  ]) {
    writeFileSync(file, original);
    assert.ok(translation(file, annotated).current, annotated);
    assert.equal(translation(file, annotated + changed).current, false, changed);
  }
});

test('PRs pair English edits with all six translations and scope exceptions to one file', () => {
  const path = 'docs/handbook/blog.md';
  const files = ['de', 'pl', 'fr', 'es', 'nl', 'it'].map(l => 'docs/handbook/' + l + '/blog.md');
  const check = (paths, body = '') => missingTranslations(paths, body, p => p !== '.starter.lock');
  assert.deepEqual(check([path]), files);
  assert.deepEqual(check([path, ...files.slice(1)]), [files[0]]);
  assert.deepEqual(check([path, ...files]), []);
  assert.deepEqual(check([files[0]]), []);
  assert.deepEqual(check([path], 'Handbook-no-translation: ' + path + '.old'), files);
  assert.deepEqual(check([path], 'Text\r\nHandbook-no-translation: ' + path), []);
});

test('build-outs pair only existing translations of their own chapters', () => {
  const path = 'docs/handbook/project/blog.md';
  const de = 'docs/handbook/project/de/blog.md';
  const files = new Set(['.starter.lock', 'docs/handbook/blog.md', path, de]);
  const check = paths => missingTranslations(paths, '', file => files.has(file));
  assert.deepEqual(check(['docs/handbook/blog.md']), []);
  assert.deepEqual(check([path]), [de]);
  assert.deepEqual(check([path, de]), []);
  files.delete(de);
  assert.deepEqual(check([path]), []);
});

const budget = JSON.parse(readFileSync(new URL('./handbook-budget.json', import.meta.url), 'utf8'));
const sections = [
  'Tasks',
  'States and what they mean',
  'Mistakes and how to undo them',
  'Related settings',
];

// Read a complete ICU branch, including nested parameters.
function closingBrace(value, start) {
  let depth = 0;
  for (let i = start; i < value.length; i++) {
    if (value[i] === '{') depth++;
    if (value[i] === '}' && --depth === 0) return i;
  }
  throw new Error('Unclosed plural in ' + value);
}

function expandPlurals(value) {
  const plural = /\{\s*[\w.-]+\s*,\s*plural\s*,/u.exec(value);
  if (!plural) return [value];
  const end = closingBrace(value, plural.index);
  const variants = [];
  let cursor = plural.index + plural[0].length;
  while (cursor < end) {
    const start = value.indexOf('{', cursor);
    if (start < 0 || start >= end) break;
    const close = closingBrace(value, start);
    const branch = value.slice(start + 1, close).replaceAll('#', '{count}');
    variants.push(...expandPlurals(value.slice(0, plural.index) + branch + value.slice(end + 1)));
    cursor = close + 1;
  }
  return variants;
}

function labelCatalogue(strings) {
  const values = new Set();
  const patterns = [];
  for (const string of strings) {
    for (const value of expandPlurals(string)) {
      const parts = value.split(/\{\{?\s*([\w.-]+)\s*\}\}?/u);
      if (parts.length === 1) {
        values.add(value);
        continue;
      }
      if (!parts.some((part, index) => index % 2 === 0 && /\p{L}{3}/u.test(part))) continue;
      const pattern = parts.map((part, index) => {
        if (index % 2 === 0) return RegExp.escape(part);
        if (/^(count|number|total)$/u.test(part)) return '(?:\\d+|…)';
        const word = "[\\p{L}\\p{N}][\\p{L}\\p{M}\\p{N}.’'-]*";
        return '(?:…|' + word + '(?: ' + word + ')*)';
      });
      const regex = new RegExp('^' + pattern.join('') + '$', 'u');
      patterns.push(part => part.startsWith(parts[0]) && regex.test(part));
    }
  }
  function known(part) {
    return values.has(part) || patterns.some(matches => matches(part));
  }
  return { has: label => label.split(' › ').every(known) };
}

function labels(locale) {
  const values = new Set();
  function collect(value) {
    if (typeof value === 'string') values.add(value);
    else if (value && typeof value === 'object') Object.values(value).forEach(collect);
  }
  for (const area of ['core', 'project']) {
    const dir = join(libs, area, 'i18n', locale);
    if (!existsSync(dir)) continue;
    for (const file of readdirSync(dir)) {
      if (file.endsWith('.json')) collect(JSON.parse(readFileSync(join(dir, file), 'utf8')));
    }
  }
  return labelCatalogue(values);
}

test('handbook paths and examples still require the catalogue wording', () => {
  const catalogue = labelCatalogue([
    'Content',
    'Posts',
    'Edit',
    '{{count}} new',
    'Notify {{name}} by e-mail',
    'Unused ({{count}})',
    'Hidden: sending paused',
    'Send {count, plural, one {# copy} other {{count} copies}} to {name}.',
  ]);
  for (const label of [
    'Content › Posts › Edit',
    '12 new',
    'Notify … by e-mail',
    'Notify Zoë Li by e-mail',
    'Unused (3)',
    'Send 1 copy to Alice.',
    'Send … copies to ….',
    'Send 12 copies to Anne-Marie.',
  ]) {
    assert.ok(catalogue.has(label), label);
  }
  for (const label of [
    'Content › Post › Edit',
    'content › Posts',
    'many new',
    'Notify … by mail',
    'Unused',
    'Hidden: …',
    'Send 1 copy to Alice!',
    'Send 12 copies to .',
  ]) {
    assert.ok(!catalogue.has(label), label);
  }
});

test('parameter matching requires a literal word of at least three letters', () => {
  const catalogue = labelCatalogue([
    '{{heading}}: {{reasons}}',
    'To {{name}}',
    'Für {{name}}',
    'OK',
  ]);
  assert.equal(catalogue.has('Hidden: …'), false);
  assert.equal(catalogue.has('To Alice'), false);
  assert.equal(catalogue.has('Für Alice'), true);
  assert.equal(catalogue.has('OK'), true);
});

test('one exception covers only one occurrence in the named chapter', () => {
  const exceptions = [{ chapter: 'blog.md', text: 'Unused' }];
  const errors = [];
  const catalogue = new Set();
  const blog = join(handbookRoot, 'blog.md');
  const other = join(handbookRoot, 'project/blog.md');
  inspect('**Unused**', other, catalogue, errors, false, exceptions);
  inspect('**Unused** **Unused** **unused**', blog, catalogue, errors, false, exceptions);
  assert.deepEqual(errors, [
    other + ': unknown label "Unused"',
    blog + ': unknown label "Unused"',
    blog + ': unknown label "unused"',
  ]);
});

function wordCount(text) {
  return text.match(/\p{L}[\p{L}\p{M}\p{N}'’-]*|\p{N}+/gu)?.length ?? 0;
}

function checkAnchors(chapters, errors) {
  for (const [id, { path, links, lineOffset = 0 }] of chapters) {
    for (const { url, position } of links) {
      const match = chapterLink(url, id);
      if (!match?.[2]) continue;
      const [, target, fragment] = match;
      if (!chapters.get(target)?.slugs.has(fragment.slice(1))) {
        const line = position.start.line + lineOffset;
        errors.push(path + ':' + line + ': missing anchor ' + target + '.md' + fragment);
      }
    }
  }
}

test('a translated chapter must link to the localized heading on the target chapter', () => {
  const errors = [];
  const path = 'es/dashboard.md';
  const markdown = '# Panel\n\n[Correcto](README.md#módulos) [Incorrecto](README.md#modules)';
  const chapters = new Map([
    ['dashboard', { ...inspect(markdown, path, new Set(), errors), lineOffset: 3 }],
    ['README', inspect('# Manual\n\n## Módulos', 'es/README.md', new Set(), errors)],
  ]);
  checkAnchors(chapters, errors);
  assert.deepEqual(errors, ['es/dashboard.md:6: missing anchor README.md#modules']);
});

function inspect(markdown, path, catalogue, errors, translated = false, exceptions = []) {
  const slugs = new Set();
  const links = [];
  const headings = [];
  const tasks = [];
  let inTasks = false;
  let task;
  function visit(node) {
    if (node.type === 'heading') slugs.add(headingSlug(plain(node)));
    if (node.type === 'link') links.push(node);
    if (node.type === 'strong' && !catalogue.has(plain(node))) {
      const text = plain(node);
      const index = exceptions.findIndex(
        entry => path === join(handbookRoot, entry.chapter) && entry.text === text,
      );
      if (index < 0) errors.push(path + ': unknown label "' + text + '"');
      else exceptions.splice(index, 1);
    }
    if (task && node.type === 'list' && node.ordered) task.steps += node.children.length;
    node.children?.forEach(visit);
  }
  for (const node of blocks(markdown)) {
    if (node.type === 'heading' && node.depth <= 3) {
      task = undefined;
      if (node.depth <= 2) {
        if (node.depth === 2) headings.push(plain(node));
        // Translations follow the same fixed section order with localized headings.
        inTasks =
          node.depth === 2 && (translated ? headings.length === 1 : plain(node) === 'Tasks');
      } else if (inTasks) {
        task = { title: plain(node), steps: 0, words: 0 };
        tasks.push(task);
      }
    }
    if (task) {
      const { start, end } = node.position;
      task.words += wordCount(markdown.slice(start.offset, end.offset));
    }
    visit(node);
  }
  return { path, slugs, links, headings, tasks };
}

function validateExceptions(exceptions) {
  for (const [id, entry] of Object.entries(exceptions)) {
    assert.ok(
      Number.isInteger(entry?.maxWords) && entry.maxWords > budget.chapterWords,
      id + ': maxWords must exceed the chapter limit',
    );
    validateJustification(id, entry);
  }
}

function validateJustification(id, entry) {
  assert.ok(typeof entry.reason === 'string' && entry.reason.trim(), id + ': missing reason');
  assert.ok(Number.isInteger(entry.issue) && entry.issue > 0, id + ': missing issue number');
}

function checkSize(path, markdown, tasks, exception, report, errors) {
  const words = wordCount(markdown);
  const limit = exception?.maxWords ?? budget.chapterWords;
  const note = words < budget.shortChapterWords ? ' (short chapter, information only)' : '';
  report(`${path}: ${words} words${note}`);
  if (exception)
    report(`${path}: ${limit} words allowed by #${exception.issue} — ${exception.reason}`);
  if (words > limit) errors.push(`${path}: chapter exceeds ${limit} words`);
  for (const task of tasks) {
    const name = path + ': ' + task.title;
    if (task.words > budget.taskWords) errors.push(name + ': too many words');
    if (task.steps > budget.stepsPerTask) errors.push(name + ': too many steps');
  }
}

test('chapter limits include the introduction and require documented exceptions', () => {
  const errors = [];
  const messages = [];
  const report = message => messages.push(message);
  const entry = { maxWords: 2600, reason: 'Extra examples', issue: 2412 };
  validateExceptions({ README: entry });
  assert.throws(() => validateExceptions({ README: { ...entry, reason: ' ' } }), /reason/u);
  assert.throws(() => validateExceptions({ README: { ...entry, issue: '2412' } }), /issue/u);
  const check = (count, exception) =>
    checkSize('README.md', 'word '.repeat(count), [], exception, report, errors);
  check(299);
  assert.match(messages.at(-1), /short chapter/u);
  check(300);
  assert.doesNotMatch(messages.at(-1), /short chapter/u);
  check(2500);
  check(2600, entry);
  assert.match(messages.at(-1), /Extra examples/u);
  assert.deepEqual(errors, []);
  check(2501);
  check(2601, entry);
  assert.equal(errors.length, 2);
});

test('each task has independent word and numbered step limits only inside Tasks', () => {
  const errors = [];
  const list = '1. Step\n'.repeat(7);
  const markdown = [
    '## Tasks',
    '### Exact',
    'word '.repeat(499),
    '### Long',
    'word '.repeat(500),
    '### Seven',
    list,
    '### Eight',
    list + '1. Step',
    '## Related settings',
    '### Other',
    list + '1. Step',
  ].join('\n\n');
  const { tasks } = inspect(markdown, 'fixture', new Set(), errors);
  checkSize('fixture', markdown, tasks, undefined, assert.ok, errors);
  assert.deepEqual(errors, ['fixture: Long: too many words', 'fixture: Eight: too many steps']);
});

test('handbook labels, translation coverage, structure and word budgets', t => {
  const errors = [];
  const catalogues = new Map(KNOWN_LOCALES.map(locale => [locale, labels(locale)]));
  const starter = !existsSync(join(handbookRoot, '../../.starter.lock'));
  const sources = new Map();
  const chapters = new Map(KNOWN_LOCALES.map(locale => [locale, new Map()]));
  const report = message => t.diagnostic(message);
  validateExceptions(budget.exceptions);
  const remaining = [...budget.labelExceptions];
  for (const entry of remaining) validateJustification(entry.chapter, entry);
  for (const dir of [handbookRoot, join(handbookRoot, 'project')]) {
    const files = chapterFiles(dir);
    for (const [id, path] of files) {
      const english = readFileSync(path, 'utf8');
      const shape = inspect(english, path, catalogues.get('en'), errors, false, remaining);
      sources.set(id, english);
      for (const versions of chapters.values()) versions.set(id, shape);
      checkSize(path, english, shape.tasks, budget.exceptions[id], report, errors);
      if (id === 'README') continue;
      if (JSON.stringify(shape.headings) !== JSON.stringify(sections)) {
        errors.push(path + ': expected sections ' + sections.join(', '));
      }
    }
    for (const [locale, catalogue] of catalogues) {
      if (locale === 'en') continue;
      const versions = chapterFiles(join(dir, locale));
      const missing = [...files.keys()].filter(id => !versions.has(id));
      if (starter && dir === handbookRoot) {
        for (const id of missing)
          errors.push(join(dir, locale, id + '.md') + ': missing translation');
      } else if (missing.length) t.diagnostic(`${dir}/${locale} missing: ${missing.join(', ')}`);
      for (const [id, path] of versions) {
        const source = sources.get(id);
        if (!source) throw new Error('No English source for ' + path);
        const version = translation(path, source);
        const shape = inspect(version.markdown, path, catalogue, errors, true);
        chapters.get(locale).set(id, { ...shape, lineOffset: version.lineOffset });
        if (!version.current && (starter || dir !== handbookRoot)) {
          errors.push(path + ': structure differs from ' + id + '.md');
        }
      }
    }
  }
  for (const versions of chapters.values()) checkAnchors(versions, errors);
  assert.deepEqual(remaining, [], 'Remove unused label exceptions');
  assert.deepEqual(errors, []);
});
