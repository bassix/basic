import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import { load } from 'js-yaml';

import { parseTopic, readTopics, topicPathsYaml } from './starter-topics.mjs';

test('the PHP route guard uses the current localized topic paths', () => {
  assert.equal(readFileSync('../backend/config/topic-paths.yaml', 'utf8'), topicPathsYaml());
});

test('the frontend presentation switch agrees with the backend project override or default', () => {
  const project = load(readFileSync('../backend/config/project/services.yaml', 'utf8'));
  const services = readFileSync('../backend/config/services.yaml', 'utf8');
  const fallback = /^ {4}app\.starter_presentation: (true|false)$/m.exec(services);
  assert.ok(fallback);
  const enabled = project?.parameters?.['app.starter_presentation'] ?? fallback[1] === 'true';
  const site = readFileSync('libs/project/site.ts', 'utf8');
  const flag = /^export const STARTER_PRESENTATION = (true|false);$/m.exec(site);
  assert.ok(flag);
  assert.equal(flag[1] === 'true', enabled);
});

const root = 'libs/core/pages-default/starter-topics/content';
const paragraph = 'A complete sentence. '.repeat(46);
const picture = {
  alt: 'A box on the left, a box on the right.',
  caption: 'Two boxes.',
  labels: { left: 'Left', right: ['Right', 'with a text'] },
};
const valid = JSON.stringify({
  title: 'Modules',
  description: 'Read about the modules.',
  sections: ['First', 'Second', 'Third'].map((heading, index) => ({
    heading,
    paragraphs: [paragraph],
    moduleList: index === 0 || undefined,
    picture: index === 2 ? picture : undefined,
  })),
});

test('accepts plain text only and keeps the live list in its designated slot', () => {
  assert.equal(parseTopic(valid, 'modules').sections.length, 3);
  const longer = JSON.parse(valid);
  longer.sections.push(longer.sections[1]);
  assert.equal(parseTopic(JSON.stringify(longer), 'modules').sections.length, 4);
  for (const invalid of [
    valid.replace('"title":', '"extra":'),
    valid.replace('"title":', '"title":"Other","title":'),
    valid.replace('"First"', 'false'),
    valid.replace('"First"', '"~~text~~"'),
    valid.replace('"First"', '"- list"'),
    valid.replace('"First"', '"   "'),
    valid.replace('"First"', '"<script>alert(1)</script>"'),
    valid.replace('"First"', '"onload=run()"'),
    valid.replace('"First"', '"[text](https://example.invalid)"'),
    valid.replace('"First"', '!!js/function "bad"'),
    valid.replace('"heading":', '"url":"bad","heading":'),
    valid.replace('"moduleList":true', '"planned":true'),
    valid.replace('"moduleList":true', '"moduleList":"true"'),
    valid.replace('"Second"', '"Second","moduleList":true'),
    valid.replace('"Second"', '"Second","items":[]'),
    valid.replace(paragraph, ''),
    valid.replace('"picture":', '"image":'),
    valid.replace('"heading":"Second"', `"heading":"Second","picture":${JSON.stringify(picture)}`),
    valid.replace('"with a text"', '"with a text","and more"'),
    valid.replace('"with a text"', '"<b>bold</b>"'),
    valid.replace('"caption":"Two boxes."', '"caption":""'),
    valid.replace('"alt":', '"src":'),
  ])
    assert.throws(() => parseTopic(invalid, 'modules'));
});

test('reads the complete starter catalogue with matching translations', () => {
  if (!existsSync(root)) {
    assert.equal(existsSync('../.starter.lock'), true);
    return;
  }
  const translations = Object.values(readTopics(root));
  assert.equal(translations.length, 7);
  for (const articles of translations) assert.equal(Object.keys(articles).length, 5);
});
