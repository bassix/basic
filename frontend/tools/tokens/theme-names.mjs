// Tailwind 4.3 resolves these namespaces through the same utility name (issue 216).
// Check emitted declarations, including fixed layout names, rather than only input token keys.
const RESOLVERS = [
  ['w', ['--width', '--spacing', '--container']],
  ['min-w', ['--min-width', '--spacing', '--container']],
  ['max-w', ['--max-width', '--spacing', '--container']],
  ['text', ['--text-color', '--color', '--text']],
  ['font', ['--font', '--font-weight']],
  ['bg', ['--background-image', '--background-color', '--color']],
  ['shadow', ['--shadow', '--box-shadow-color', '--color']],
  ['inset-shadow', ['--inset-shadow', '--box-shadow-color', '--color']],
  ['drop-shadow', ['--drop-shadow', '--drop-shadow-color', '--color']],
  ['text-shadow', ['--text-shadow', '--text-shadow-color', '--color']],
];
// Longer namespaces must win: --font-weight-bold is not a font family named weight-bold.
const NAMESPACES = [
  ...new Set([
    ...RESOLVERS.flatMap(([, namespaces]) => namespaces),
    '--font-feature-settings',
    '--font-variation-settings',
  ]),
].sort((a, b) => b.length - a.length);

export function assertUnambiguousThemeNames(declarations) {
  const emitted = [];

  for (const line of declarations) {
    const variable = /^\s*(--[\w-]+):/.exec(line)?.[1];
    const namespace = NAMESPACES.find(prefix => variable?.startsWith(`${prefix}-`));

    if (namespace) {
      emitted.push({ variable, namespace, name: variable.slice(namespace.length + 1) });
    }
  }

  for (const [utility, namespaces] of RESOLVERS) {
    const seen = new Map();

    for (const { variable, namespace, name } of emitted) {
      if (!namespaces.includes(namespace)) continue;

      const previous = seen.get(name);

      if (previous && previous !== variable) {
        throw new Error(
          `ambiguous Tailwind utility ${utility}-${name}: ${previous} and ${variable}; rename one theme token`,
        );
      }

      seen.set(name, variable);
    }
  }
}
