import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// Shared by the settings pages, which render the failure of their instance.
const WITHOUT_TEMPLATE = 'libs/core/features/admin-settings/settings-page.ts';

/** The failures that a source file creates, as its template names them. */
const owners = source => [
  ...Array.from(source.matchAll(/(\w+) = new AdminSaveFailure\(/g), ([, name]) => name),
  ...Array.from(
    source.matchAll(/(\w+) = new SettingsPage\(/g),
    ([, name]) => name + '.saveFailure',
  ),
];

/**
 * The ways into a save that check the form before they clear what the attempt before said: by `submit()` of the
 * signal forms, or by an error of their own with an early return. A private step without a guard against a second
 * click runs inside such a way and is none itself.
 */
function lateClears(source) {
  const late = [];
  const visit = node => {
    if (ts.isMethodDeclaration(node) && /^(?:save|submit|onSubmit)/.test(node.name.getText())) {
      const text = node.body?.getText() ?? '';
      const check = text.search(
        /\bawait submit\(|\.set\([^;]*\);\s*(?:this\.[^;]*;\s*)*return;|settle\w*\(\)/,
      );
      const clear = text.search(
        /this\.(?:saveFailure\.clear|editor\?\.recovery\.clear|begin|start)\(\)/,
      );
      const entry =
        /\b(?:busy|saving|working|writing|locked)\(\)/.test(text) ||
        !node.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.PrivateKeyword);
      if (entry && check >= 0 && (clear < 0 || clear > check)) late.push(node.name.getText());
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile('source.ts', source, ts.ScriptTarget.ESNext, true));
  return late;
}

/** Where a rate limit, an unknown outcome or a known cause would be lost or stand beside another message. */
function gaps(source, template) {
  const found = owners(source)
    .filter(name => !template.includes(`[failure]="${name}"`))
    .map(name => `${name} is not shown by bx-admin-save-recovery`);
  if (/failure: this\./.test(source) && !/\.(?:capture\(|told\(\))/.test(source))
    found.push('a refused save goes to the general message without capture() or told()');
  if (/(?:saveFailure|recovery)(?:\(\))?\??\.unknown\(\)/.test(source))
    found.push('unknown() leaves the other causes out: ask told()');
  if (/AdminSaveFailure/.test(source))
    found.push(...lateClears(source).map(name => `${name}() checks the form before it clears`));
  return found;
}

it('finds a failure that is not shown and a catch that asks for too little', () => {
  const shown = '<bx-admin-save-recovery [failure]="saveFailure" />';
  const save =
    'saveFailure = new AdminSaveFailure(); adminMutation(call, { failure: this.saveFailure });';
  assert.equal(gaps(save + 'if (this.saveFailure.told()) return;', '<form></form>').length, 1);
  assert.equal(gaps(save, shown).length, 1);
  assert.equal(gaps(save + 'if (this.saveFailure.unknown()) return;', shown).length, 2);
  assert.deepEqual(gaps(save + 'if (this.saveFailure.capture(error, retry)) return;', shown), []);
  assert.equal(gaps("page = new SettingsPage('content');", shown).length, 1);
  const method = body => `class Form { failure = AdminSaveFailure; async save() { ${body} } }`;
  const guard = 'if (this.busy()) return;';
  const field = "if (!name) { this.error.set('empty'); return; }";
  assert.equal(gaps(method(guard + field + 'await this.run();'), '').length, 1);
  assert.equal(
    gaps(method(guard + 'await submit(this.form); this.saveFailure.clear();'), '').length,
    1,
  );
  assert.deepEqual(gaps(method(guard + 'this.begin();' + field), ''), []);
});

it('shows every failure of an admin save beside its draft and never a general message as well', () => {
  const files = globSync('libs/**/*.ts', { cwd: root }).filter(path => !path.endsWith('.spec.ts'));
  let count = 0;
  const found = files.flatMap(path => {
    const source = readFileSync(join(root, path), 'utf8');
    if (path === WITHOUT_TEMPLATE) return gaps(source, '[failure]="saveFailure"');
    count += owners(source).length;
    const url = /templateUrl: '(.+?)'/.exec(source)?.[1];
    const template = url ? readFileSync(join(root, dirname(path), url), 'utf8') : source;
    return gaps(source, template).map(gap => `${path}: ${gap}`);
  });
  assert.deepEqual(found, []);
  assert.ok(count >= 30, `only ${count} failures found: the pattern no longer matches the sources`);
});
