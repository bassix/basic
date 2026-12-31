import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { JSON_SCHEMA, load } from 'js-yaml';

import { KNOWN_LOCALES } from '../libs/core/i18n/src/locales.ts';
import { TOPICS, TOPIC_SLUGS } from '../libs/core/i18n/src/topic-slugs.ts';

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function fields(value, allowed) {
  check(
    value &&
      Object.getPrototypeOf(value) === Object.prototype &&
      Object.keys(value).every(key => allowed.includes(key)),
    'Unexpected topic fields',
  );
}

function list(value) {
  check(Array.isArray(value) && value.length > 0 && value.length <= 32, 'Expected non-empty list');
  return value;
}

function plain(value) {
  check(
    typeof value === 'string' &&
      value.trim() &&
      value.length <= 2000 &&
      !/^(?:[-+] |\d+\. )|~~|(?:claude|codex|openai|anthropic|gitea|gpt)\b/iu.test(value) &&
      !/[<>[\]{}`*_#@/\\|\p{Cc}]|\bon\w+\s*=|\w+:|\w\.\w/iu.test(value),
    'Expected plain text',
  );
  for (const sentence of value.split(/[.!?]+/u)) {
    check(sentence.trim().split(/\s+/u).length <= 20, 'Sentence too long: ' + sentence);
  }
  const words = value.split(/\s+/u).filter(word => /\p{L}|\p{N}/u.test(word));
  check(words.length > 0, 'Expected words');
  return words.length;
}

/** The picture of a topic: plain labels, one text alternative and one caption. */
function picture(value) {
  fields(value, ['alt', 'caption', 'labels']);
  plain(value.alt);
  plain(value.caption);
  check(
    value.labels && Object.getPrototypeOf(value.labels) === Object.prototype,
    'Expected picture labels',
  );
  for (const label of Object.values(value.labels)) {
    if (Array.isArray(label)) check(label.length === 2, 'Expected a title and a text');
    for (const line of [label].flat()) check(plain(line) <= 20, 'Label too long: ' + line);
  }
}

export function parseTopic(source, id) {
  const article = load(source, { schema: JSON_SCHEMA, maxDepth: 8, maxTotalMergeKeys: 0 });
  fields(article, ['title', 'description', 'sections']);
  check(plain(article.title) <= 12, 'Title too long');
  plain(article.description);
  check(/^[^.!?]+[.!?]$/u.test(article.description), 'Expected one description sentence');
  list(article.sections);
  let words = 0;
  check(
    article.sections.filter(section => 'picture' in section).length === 1,
    'Expected one picture',
  );
  for (const [index, section] of article.sections.entries()) {
    fields(section, ['heading', 'paragraphs', 'items', 'planned', 'moduleList', 'picture']);
    if ('picture' in section) picture(section.picture);
    check(plain(section.heading) <= 12, 'Heading too long');
    check(
      section.planned === (id === 'outlook' && index > 0 ? true : undefined) &&
        section.moduleList === (id === 'modules' && index === 0 ? true : undefined),
      'Incorrect topic slot',
    );
    for (const line of [
      ...list(section.paragraphs),
      ...('items' in section ? list(section.items) : []),
    ]) {
      words += plain(line);
    }
  }
  // Polish and Italian need fewer words for the same content; a higher minimum invites padding
  check(words >= 340 && words <= 800, 'Expected 340–800 words, got ' + words);
  return article;
}

export function readTopics(root) {
  const articles = {};
  for (const id of TOPICS) {
    let shape;
    for (const locale of KNOWN_LOCALES) {
      const file = join(root, id, locale + '.yaml');
      try {
        check(statSync(file).size <= 32768, 'Topic exceeds 32 KiB');
        const source = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(file));
        const article = parseTopic(source, id);
        const sizes = article.sections.map(s => [
          s.paragraphs.length,
          s.items?.length,
          Object.entries(s.picture?.labels ?? {}).map(([key, label]) => [
            key,
            Array.isArray(label),
          ]),
        ]);
        const structure = JSON.stringify(sizes);
        shape ??= structure;
        check(shape === structure, 'Translation structure differs');
        articles[locale] ??= {};
        articles[locale][id] = article;
      } catch (error) {
        throw new Error(file + ': ' + error.message);
      }
    }
  }
  return articles;
}

export function topicPathsYaml() {
  const paths = KNOWN_LOCALES.map(
    locale =>
      '        ' + locale + ': [' + TOPICS.map(id => TOPIC_SLUGS[id][locale]).join(', ') + ']',
  );
  return [
    '# Generated from topic-slugs.ts with node tools/starter-topics.mjs --paths in frontend.',
    'parameters:',
    '    app.starter_topic_paths:',
    ...paths,
    '',
  ].join('\n');
}

if (import.meta.main && process.argv.includes('--paths')) {
  writeFileSync('../backend/config/topic-paths.yaml', topicPathsYaml());
} else if (import.meta.main) {
  const site = readFileSync('libs/project/site.ts', 'utf8');
  const flag = /^export const STARTER_PRESENTATION = (true|false);$/m.exec(site);
  check(flag, 'Expected a literal STARTER_PRESENTATION switch');
  const enabled = flag[1] === 'true';
  const articles = enabled ? readTopics('libs/core/pages-default/starter-topics/content') : {};
  const out = 'libs/project/basics-generated';
  mkdirSync(out, { recursive: true });
  for (const locale of KNOWN_LOCALES) {
    writeFileSync(
      join(out, 'starter-topics-' + locale + '.json'),
      JSON.stringify(articles[locale] ?? {}),
    );
  }
}
