// Draws the pictures of the README and docs/description with the drawing code and the colours of the website diagrams.
// `node tools/description-pictures.mjs` writes docs/images/description/*.svg; description-pictures.test.mjs compares.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveThemes } from '../libs/core/basics/resolve.ts';
import { draw } from '../libs/core/pages-default/starter-pictures/scenes.ts';

import { ownScenes } from './description-scenes.mjs';
import { parseTopic } from './starter-topics.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const CONTENT = 'frontend/libs/core/pages-default/starter-topics/content';
export const PICTURES = 'docs/images/description';

/**
 * A picture in a README loads no font. Arial and its metric twins are on every system; at nine tenths of the size a
 * line is about as wide as in the website typeface, which the drawing code measures.
 */
const FONT = "Arial, Helvetica, 'Liberation Sans', sans-serif";
const FONT_SCALE = 0.9;
const MARGIN = 16;

/** The topic articles whose diagram also stands in the description. A build-out has no topic articles. */
const TOPICS = {
  parts: ['foundation', 'layers'],
  change: ['factory', 'change'],
  module: ['modules', 'module'],
  project: ['project', 'project'],
};

const read = file => readFileSync(join(ROOT, file), 'utf8');

function flowLabels() {
  const { flow } = JSON.parse(read('frontend/libs/core/i18n/en/core.json')).starter;
  return Object.fromEntries(
    Object.entries(flow)
      .filter(([key]) => !key.endsWith('Text'))
      .map(([key, title]) => [key, flow[`${key}Text`] ? [title, flow[`${key}Text`]] : title]),
  );
}

/** Every picture by its file name: the scene and its text for people who do not see it. */
export function scenes() {
  const start = JSON.parse(read('frontend/libs/core/i18n/en/core.json')).starter;
  const all = {
    factory: { scene: draw('flow', flowLabels(), 'middle'), alt: start.how.alt },
    ...ownScenes(),
  };
  for (const [file, [topic, diagram]] of Object.entries(TOPICS)) {
    const source = join(CONTENT, topic, 'en.yaml');
    if (!existsSync(join(ROOT, source))) continue;
    const { labels, alt } = parseTopic(read(source), topic).sections.find(s => s.picture).picture;
    all[file] = { scene: draw(diagram, labels, 'wide'), alt };
  }
  return all;
}

const escape = text =>
  String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** The look of the website diagram (starter-diagram.scss) for one colour scheme. */
function look(roles) {
  const colour = name => roles[name].hex;
  const line = `stroke:${colour('diagram-line')};stroke-width:2`;
  const accent = `stroke:${colour('diagram-accent')}`;
  return [
    `.page{fill:${colour('surface')}}`,
    `.group{fill:none;stroke:${colour('outline')}}`,
    `.band{fill:${colour('secondary-container')};fill-opacity:.6;${line}}`,
    `.own{fill:${colour('primary-container')};fill-opacity:.6;${accent};stroke-width:2}`,
    `path{fill:none;${line}}path.accent{${accent}}`,
    `path.head{fill:${colour('diagram-line')};stroke:none}`,
    `path.head.accent{fill:${colour('diagram-accent')}}`,
    `.box{fill:${colour('surface-container-lowest')};${line}}`,
    `.box.accent{${accent}}`,
    `.box.own{fill:${colour('primary-container')};${accent}}`,
    `.box.planned{fill:none}`,
    `.box.step{fill:${colour('diagram-step')};stroke:none}`,
    `.box.bar{fill:${colour('outline')};stroke:none}`,
    `.box.field{stroke:${colour('outline')};stroke-width:1}`,
    `.box.button{fill:${colour('diagram-line')};stroke:none}`,
    `text{fill:${colour('heading')};font-weight:700}`,
    `text.text{fill:${colour('on-surface-variant')};font-weight:400}`,
    `text.digit{fill:${colour('on-diagram-step')}}`,
  ].join('');
}

const attributes = pairs =>
  Object.entries(pairs)
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => ` ${name}="${escape(value).replaceAll('"', '&quot;')}"`)
    .join('');

const rectangle = (rect, name) => {
  const { x, y, width, height, radius: rx, dash } = rect;
  return `<rect${attributes({ class: name, x, y, width, height, rx, 'stroke-dasharray': dash })}/>`;
};

function svg({ scene, alt }, schemes) {
  const [width, height] = [scene.width + 2 * MARGIN, scene.height + 2 * MARGIN];
  const box = `${-MARGIN} ${-MARGIN} ${width} ${height}`;
  const round = value => Math.round(value * 100) / 100;
  const texts = scene.texts.map(text => {
    const place = {
      class: text.look,
      transform: text.place,
      'font-size': round(text.size * FONT_SCALE),
      'text-anchor': text.anchor,
    };
    return `<text${attributes(place)}>${escape(text.text)}</text>`;
  });
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" width="${width}" height="${height}" role="img">`,
    `<title>${escape(alt)}</title>`,
    `<style>text{font-family:${FONT}}${look(schemes.light)}`,
    `@media (prefers-color-scheme:dark){${look(schemes.dark)}}</style>`,
    rectangle({ x: -MARGIN, y: -MARGIN, width, height, radius: 12 }, 'page'),
    ...scene.frames.map(rect => rectangle(rect, rect.look)),
    ...scene.lines.map(
      ({ look: name, d, dash }) =>
        `<path${attributes({ class: name, d, 'stroke-dasharray': dash })}/>`,
    ),
    ...scene.boxes.map(rect => rectangle(rect, `box ${rect.look}`)),
    ...texts,
    '</svg>',
    '',
  ].join('\n');
}

/** The finished files: name and content. The colours are those of the default theme of the starter. */
export function files() {
  const tokens = JSON.parse(read('design/tokens.default.json'));
  const [theme] = resolveThemes(tokens, JSON.parse(read('design/contrast-pairs.json')));
  return Object.fromEntries(
    Object.entries(scenes()).map(([name, picture]) => [`${name}.svg`, svg(picture, theme.schemes)]),
  );
}

if (import.meta.main) {
  mkdirSync(join(ROOT, PICTURES), { recursive: true });
  for (const [name, content] of Object.entries(files())) {
    writeFileSync(join(ROOT, PICTURES, name), content);
  }
}
