// S1: Tailwind emits global registrations even for @reference component stylesheets. Emit one complete
// registry in each application's global entry and generated HTML head, retaining the compiler's definitions and polyfill.
// A component's declarations stay local; an unknown registration fails rather than disappearing silently.
const { readFileSync } = require('node:fs');
const postcss = require('postcss');

let registry;
async function registrations() {
  if (!registry) {
    registry = (async () => {
      const { compile, __unstable__loadDesignSystem, Polyfills } = await import('tailwindcss');
      const { optimize } = await import('@tailwindcss/node');
      const theme = readFileSync(require.resolve('tailwindcss/theme.css'), 'utf8');
      const source = `${theme}\n@tailwind utilities;`;
      const design = await __unstable__loadDesignSystem(source);
      const candidates = [
        ...design.getClassList().map(([name]) => name),
        'before:block',
        'after:block',
      ];
      const compiler = await compile(source, { polyfills: Polyfills.AtProperty });
      const root = postcss.parse(compiler.build(candidates));
      const properties = new Map();
      root.walkAtRules('property', (rule) => {
        if (rule.params.startsWith('--tw-')) properties.set(rule.params, rule);
      });
      const fallback = root.nodes.filter(
        (node) =>
          node.type === 'atrule' &&
          node.name === 'layer' &&
          node.params === 'properties' &&
          node.nodes
      );
      const optimized = new Map();
      const production = postcss.parse(
        optimize([...properties.values()].join('\n'), { minify: true }).code
      );
      production.walkAtRules('property', (rule) => optimized.set(rule.params, rule));
      return { properties, fallback, optimized, root };
    })();
  }
  return registry;
}

module.exports = () => ({
  postcssPlugin: 'basic-global-properties',
  async OnceExit(root, { result }) {
    const global = /[\\/]apps[\\/](public|admin)[\\/]src[\\/]styles\.scss$/.test(
      result.opts.from ?? ''
    );
    const { properties, fallback, optimized } = await registrations();
    root.walkAtRules('property', (rule) => {
      if (!rule.params.startsWith('--tw-')) return;
      const definition = properties.get(rule.params);
      const values = (node) =>
        node.nodes
          .filter((child) => child.type === 'decl')
          .map((child) => [child.prop, child.value]);
      const signature = JSON.stringify(values(rule));
      if (
        !definition ||
        (signature !== JSON.stringify(values(definition)) &&
          signature !== JSON.stringify(values(optimized.get(rule.params))))
      ) {
        throw rule.error(`Global Tailwind registration differs: ${rule.params}`);
      }
      rule.remove();
    });
    root.walkAtRules('layer', (layer) => {
      if (layer.params !== 'properties') return;
      // Only Tailwind's fallback values belong to the shared registry.
      layer.walkDecls(/^--tw-/, (declaration) => declaration.remove());
      layer.walkRules((rule) => {
        if (!rule.nodes.length) rule.remove();
      });
      layer.walkAtRules((rule) => {
        if (rule.nodes && !rule.nodes.length) rule.remove();
      });
      if (!layer.nodes || !layer.nodes.length) layer.remove();
    });
    if (global) {
      root.prepend(postcss.atRule({ name: 'layer', params: 'properties' }));
      root.append(...[...properties.values(), ...fallback].map((node) => node.clone()));
    }
  },
});
module.exports.postcss = true;
module.exports.registrations = registrations;
