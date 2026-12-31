import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { SUPPORTED_LOCALES, TOPICS } from '@basic/i18n';

import { TOPIC_DIAGRAMS } from '../starter-topics/topic';

import { arrangements, type DiagramName, draw } from './scenes';
import { type Labels, overflows, type Scene } from './sketch';
import { textWidth, wrap } from './text-width';

type Content = Record<string, { sections: { picture?: { labels: Labels } }[] }>;

const GENERATED = join(__dirname, '../../../project/basics-generated');
const CATALOGUES = join(__dirname, '../../i18n');

function read<T>(file: string): T {
  return JSON.parse(readFileSync(file, 'utf8')) as T;
}

/** The labels of every picture in one language: the topics from their content files, the factory from the catalogue. */
function pictures(locale: string): readonly (readonly [DiagramName, Labels])[] {
  const { starter } = read<{ starter: { flow: Record<string, string> } }>(
    join(CATALOGUES, locale, 'core.json'),
  );
  const flow: Labels = Object.fromEntries(
    Object.entries(starter.flow)
      .filter(([key]) => !key.endsWith('Text'))
      .map(([key, title]) => {
        const text = starter.flow[`${key}Text`];
        return [key, text === undefined ? title : ([title, text] as const)];
      }),
  );
  // a build-out has no topic articles
  const content = read<Content>(join(GENERATED, `starter-topics-${locale}.json`));
  const topics = TOPICS.flatMap(id => {
    const labels = content[id]?.sections.find(section => section.picture)?.picture?.labels;
    return labels ? [[TOPIC_DIAGRAMS[id], labels] as const] : [];
  });
  return [['flow', flow], ...topics];
}

/** Remembers which labels a diagram asks for. */
function watched(labels: Labels): { labels: Labels; used: Set<string> } {
  const used = new Set<string>();
  return {
    used,
    labels: new Proxy(labels, {
      get: (target, key: string) => {
        used.add(key);
        return target[key];
      },
    }),
  };
}

const outside = ({ width, height, frames, boxes }: Scene): unknown[] =>
  [...frames, ...boxes].filter(
    rect =>
      rect.x < 0 || rect.y < 0 || rect.x + rect.width > width || rect.y + rect.height > height,
  );

describe('the diagrams of the presentation', () => {
  it.each(SUPPORTED_LOCALES)('have room for every label in %s and use each of them', locale => {
    const all = pictures(locale);

    for (const [name, labels] of all) {
      for (const arrangement of arrangements(name)) {
        const watch = watched(labels);
        const scene = draw(name, watch.labels, arrangement);
        const where = `${locale} ${name} ${arrangement}`;

        expect([where, scene.texts.filter(overflows).map(text => text.text)]).toEqual([where, []]);
        expect([where, outside(scene)]).toEqual([where, []]);
        expect([where, [...watch.used].sort()]).toEqual([where, Object.keys(labels).sort()]);
      }
    }
  });

  it('covers a picture for each topic of the starter', () => {
    // a build-out may still hold the articles of an earlier release while its presentation is off
    if (existsSync(join(__dirname, '../../../../../.starter.lock'))) return;

    expect(pictures('en')).toHaveLength(6);
  });

  it('names a label that is missing', () => {
    expect(() => draw('project', {}, 'wide')).toThrow('Missing diagram label: starter');
  });
});

describe('the text measure', () => {
  it('breaks at spaces and keeps every word', () => {
    const lines = wrap('one two three four', 50, 14, 'regular');

    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join(' ')).toBe('one two three four');
    expect(lines.every(line => textWidth(line, 14, 'regular') <= 50)).toBe(true);
  });

  it('takes an unknown letter for a wide one', () => {
    expect(textWidth('\u4e2d', 10, 'regular')).toBe(10);
  });
});
