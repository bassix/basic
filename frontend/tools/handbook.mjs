import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { parsers } from 'prettier/plugins/markdown';

import { safeEditorialUrl } from '../libs/core/components/rich-text/editorial-url.ts';
import { KNOWN_LOCALES } from '../libs/core/i18n/src/locales.ts';
import { MODULE_HOMES } from '../libs/core/module-homes.ts';

const modules = [
  'dashboard',
  ...MODULE_HOMES.flatMap(home =>
    home.nested ? [home.handbook, home.nested.handbook] : [home.handbook],
  ),
].sort((a, b) => b.length - a.length);

const directory = '../docs/handbook';
const tags = new Map(
  Object.entries({
    paragraph: 'p',
    emphasis: 'em',
    strong: 'strong',
    delete: 'del',
    listItem: 'li',
    blockquote: 'blockquote',
    tableRow: 'tr',
    tableCell: 'td',
  }),
);

function escapeHtml(text) {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function chapterLink(url, source) {
  if (url.startsWith('#')) url = source + '.md' + url;
  return /^(?:\.\/)?(?:project\/)?(README|[a-z][a-z0-9-]*)\.md(#.*)?$/u.exec(url);
}

function address(url, source, files) {
  const match = chapterLink(url, source);
  if (!match) return safeEditorialUrl(url) ? escapeHtml(url) : null;
  if (!files.has(match[1])) {
    throw new Error(source + ': missing handbook chapter ' + match[1]);
  }
  const path = match[1] === 'README' ? '/admin/help' : '/admin/help/' + match[1];
  const href = path + (match[2] ?? '');
  return safeEditorialUrl(href) ? escapeHtml(href) : null;
}

// Use the pinned workspace Markdown parser for structure only. Never copy input HTML or attributes.
function render(node, source, files) {
  const body = node.children?.map(child => render(child, source, files)).join('') ?? '';
  switch (node.type) {
    case 'text':
      return escapeHtml(node.value);
    case 'inlineCode':
      return '<code>' + escapeHtml(node.value) + '</code>';
    case 'code':
      return '<pre><code>' + escapeHtml(node.value) + '</code></pre>';
    case 'heading': {
      const tag = 'h' + Math.max(2, node.depth);
      return '<' + tag + '>' + body + '</' + tag + '>';
    }
    case 'list':
      return node.ordered ? '<ol>' + body + '</ol>' : '<ul>' + body + '</ul>';
    case 'link': {
      const href = address(node.url, source, files);
      return href === null ? body : '<a href="' + href + '">' + body + '</a>';
    }
    case 'table':
      return '<table><tbody>' + body + '</tbody></table>';
    case 'break':
      return '<br>';
    case 'thematicBreak':
      return '<hr>';
    default: {
      const tag = tags.get(node.type);
      return tag ? '<' + tag + '>' + body + '</' + tag + '>' : body;
    }
  }
}

export function plain(node) {
  if (node.type === 'text' || node.type === 'inlineCode') return node.value;
  return node.children?.map(plain).join('') ?? '';
}

export function blocks(markdown) {
  return parsers.markdown.parse(markdown, {}).children;
}

export function chapter(id, markdown, files) {
  const [heading, ...content] = blocks(markdown);
  if (heading?.type !== 'heading' || heading.depth !== 1 || !plain(heading).trim()) {
    throw new Error('Missing handbook title in ' + id);
  }
  const html = content.map(node => render(node, id, files)).join('');
  return { id, title: plain(heading).trim(), html };
}

export function chapterFiles(dir) {
  const files = new Map();
  if (!existsSync(dir)) return files;
  for (const file of readdirSync(dir, { withFileTypes: true })) {
    if (!file.isFile() || !file.name.endsWith('.md')) continue;
    if (!/^(README|[a-z][a-z0-9-]*)\.md$/u.test(file.name)) {
      throw new Error('Invalid handbook chapter name: ' + file.name);
    }
    files.set(file.name.slice(0, -3), join(dir, file.name));
  }
  return files;
}

// Ignore wording and inline formatting, but preserve list boundaries and nesting.
function structure(markdown) {
  function children(nodes) {
    return nodes.filter(node => node.type !== 'html').map(block);
  }
  function block(node) {
    switch (node.type) {
      case 'heading':
        return ['heading', node.depth];
      case 'list':
        return ['list', node.ordered, children(node.children)];
      case 'listItem':
      case 'blockquote':
      case 'table':
      case 'tableRow':
        return [node.type, children(node.children)];
      default:
        return node.type;
    }
  }
  return JSON.stringify(children(blocks(markdown)));
}

export function translation(path, english) {
  const text = readFileSync(path, 'utf8');
  const header = /^---\r?\nsource: ([a-f0-9]{64})\r?\n---(?:\r?\n|$)/u.exec(text);
  const markdown = header ? text.slice(header[0].length) : text;
  return {
    lineOffset: header ? header[0].split('\n').length - 1 : 0,
    markdown,
    current: structure(markdown) === structure(english),
  };
}

export function handbook(locale = 'en', root = directory) {
  const project = join(root, 'project');
  const overrides = chapterFiles(project);
  const files = new Map([...chapterFiles(root), ...overrides]);
  const local = chapterFiles(join(root, locale));
  const custom = chapterFiles(join(project, locale));
  // The opening chapter's contents list orders the sidebar. Keep unlisted project chapters.
  const intro = localizedChapter('README');
  const contents = intro.html.match(/<ul>(.*?)<\/ul>/su)?.[1] ?? '';
  const links = contents.matchAll(/<a href="\/admin\/help\/([a-z][a-z0-9-]*)"/gu);
  const listed = Array.from(links, link => link[1]);
  const ids = new Set(['README', ...listed, ...[...files.keys()].sort()]);
  return Array.from(ids, id => {
    if (id === 'README') return intro;
    const parent = modules.find(key => files.has(key) && id.startsWith(key + '-'));
    const item = localizedChapter(id);
    return parent && !modules.includes(id) ? { ...item, parent } : item;
  });

  function localizedChapter(id) {
    if (!files.has(id)) throw new Error('Missing handbook chapter: ' + id);
    const english = readFileSync(files.get(id), 'utf8');
    if (locale === 'en') return chapter(id, english, files);
    const path = custom.get(id) ?? (overrides.has(id) ? undefined : local.get(id));
    const version = path && translation(path, english);
    if (version?.current) return chapter(id, version.markdown, files);
    return { ...chapter(id, english, files), fallback: version ? 'outdated' : 'missing' };
  }
}

if (import.meta.main) {
  const output = 'libs/project/basics-generated';
  mkdirSync(output, { recursive: true });
  for (const locale of KNOWN_LOCALES) {
    const file = join(output, 'handbook-' + locale + '.json');
    writeFileSync(file, JSON.stringify(handbook(locale)) + '\n');
  }
}
