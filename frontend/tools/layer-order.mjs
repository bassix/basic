import postcss from 'postcss';

import globalProperties from './postcss-global-properties.cjs';

const { properties: tailwindProperties } = await globalProperties.registrations();

/** Only variables Tailwind registers globally need an inline @property before their first read. */
export function checkInlineProperties(html) {
  const registered = new Set();
  let reads = 0;
  for (const match of html.matchAll(/<style\b([^>]*)>([\s\S]*?)<\/style\s*>/gi)) {
    const media = /\bmedia\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(match[1]);
    const unconditional =
      !media || ['', 'all'].includes((media[1] ?? media[2] ?? media[3]).trim().toLowerCase());
    postcss.parse(match[2]).walk(node => {
      if (
        unconditional &&
        node.type === 'atrule' &&
        node.name === 'property' &&
        node.parent.type === 'root'
      ) {
        registered.add(node.params);
      }
      if (node.type !== 'decl') return;
      for (const [, name] of node.value.matchAll(/\bvar\(\s*(--tw-[\w-]+)/g)) {
        if (tailwindProperties.has(name) && !registered.has(name)) {
          throw new Error(`Inline CSS reads ${name} before its inline @property`);
        }
        reads++;
      }
    });
  }
  return { registered: registered.size, reads };
}

/** Check inline CSS in document order, where the browser first establishes the cascade layers. */
export function checkLayerOrder(html) {
  const css = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)]
    .map(match => match[1].replace(/\/\*[\s\S]*?\*\//g, ''))
    .join('\n');
  const statement = /@layer\s+theme\s*,\s*base\s*,\s*components\s*,\s*utilities\s*;/i.exec(css);
  const firstBlock = /@layer\s+[^;{}]+\{/i.exec(css);

  if (!statement) {
    throw new Error('Inline CSS is missing @layer theme, base, components, utilities;');
  }

  if (!/@layer\s+base\s*\{/i.test(css)) {
    throw new Error('Inline CSS is missing an @layer base block; check critical CSS inlining.');
  }

  if (statement.index > firstBlock.index) {
    throw new Error('Layer order statement must precede the first @layer block in inline CSS.');
  }
}
