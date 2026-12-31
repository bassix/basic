import { basename, dirname, relative, sep } from 'node:path';

/** Existing names are grandfathered explicitly; new components cannot reuse a directory exception. */
export function componentLayoutRule(root, legacy = {}) {
  return {
    meta: {
      type: 'problem',
      schema: [],
      messages: {
        directory: 'Place {{name}} in its own {{directory}}/{{file}} component directory.',
        multiple: 'Keep one production component per file.',
        resource: 'Keep {{property}} beside the component and use its filename: {{path}}.',
      },
    },
    create(context) {
      const filename = context.filename;
      if (filename.endsWith('.spec.ts')) return {};
      const file = relative(root, filename).split(sep).join('/');
      const stem = basename(filename, '.ts');
      const allowed = legacy[file] ?? [];
      const imports = new Set();
      const namespaces = new Set();
      const components = [];
      const angularCall = node =>
        node?.type === 'CallExpression' &&
        ((node.callee.type === 'Identifier' && imports.has(node.callee.name)) ||
          (node.callee.type === 'MemberExpression' &&
            node.callee.object.type === 'Identifier' &&
            namespaces.has(node.callee.object.name) &&
            (node.callee.computed ? node.callee.property.value : node.callee.property.name) ===
              'Component'));
      const checkResource = (node, property, suffix) => {
        if (node?.type !== 'Literal' || typeof node.value !== 'string') return;
        const value = node.value;
        const name = basename(value);
        const validName =
          property === 'templateUrl'
            ? name === `${stem}.html`
            : name === `${stem}${suffix}` || (name.startsWith(`${stem}-`) && name.endsWith(suffix));
        if (dirname(value) !== '.' || !validName) {
          context.report({ node, messageId: 'resource', data: { property, path: value } });
        }
      };
      return {
        ImportDeclaration(node) {
          if (node.source.value !== '@angular/core') return;
          for (const specifier of node.specifiers) {
            if (specifier.type === 'ImportNamespaceSpecifier') namespaces.add(specifier.local.name);
            if (specifier.type === 'ImportSpecifier' && specifier.imported.name === 'Component') {
              imports.add(specifier.local.name);
            }
          }
        },
        ClassDeclaration(node) {
          const decorator = node.decorators?.find(item => angularCall(item.expression));
          if (!decorator) return;
          const name = node.id?.name ?? '(anonymous)';
          const grandfathered = allowed.includes(name);
          components.push({ node, grandfathered });
          if (!grandfathered && basename(dirname(filename)) !== stem) {
            context.report({
              node,
              messageId: 'directory',
              data: { name, directory: stem, file: basename(filename) },
            });
          }
          if (grandfathered) return;
          const metadata = decorator.expression.arguments[0];
          if (metadata?.type !== 'ObjectExpression') return;
          for (const property of metadata.properties) {
            if (property.type !== 'Property') continue;
            const key = property.key.name ?? property.key.value;
            if (key === 'templateUrl') checkResource(property.value, key, '.html');
            if (key === 'styleUrl') checkResource(property.value, key, '.scss');
            if (key === 'styleUrls' && property.value.type === 'ArrayExpression') {
              for (const value of property.value.elements) checkResource(value, key, '.scss');
            }
          }
        },
        'Program:exit'() {
          if (components.length < 2) return;
          for (const component of components.filter(item => !item.grandfathered)) {
            context.report({ node: component.node, messageId: 'multiple' });
          }
        },
      };
    },
  };
}
