// Regression tests of the component library (`yarn test:tools`): "used in" and group derived from the imports of a
// small workspace, and the rows of the real one.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';

import { componentLibrary } from './component-library.mjs';

const component = name =>
  `@Component({ selector: 'bx-${name}' })\nexport class ${name.replace('-', '')} {}\n`;
const workspace = files => {
  const base = mkdtempSync(join(tmpdir(), 'component-library-'));

  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(base, path)), { recursive: true });
    writeFileSync(join(base, path), content);
  }

  return base;
};

const sg = 'libs/core/pages-default/styleguide';
const base = workspace({
  'tsconfig.json': `/* aliases */ { "compilerOptions": { "paths": {
    "@basic/components": ["./libs/core/components/index.ts"],
    "@basic/admin/*": ["./libs/core/admin/*.ts"],
    "@basic/features/*": ["./libs/core/features/*"] } } }`,
  'libs/core/components/index.ts': [
    'alpha',
    'beta',
    'gamma',
    'delta',
    'field',
    'menu-button',
    'menu',
  ]
    .map(name => `export * from './${name}/${name}';`)
    .join('\n'),
  'libs/core/components/alpha/alpha.ts': component('alpha'),
  'libs/core/components/beta/beta.ts': component('beta'),
  'libs/core/components/gamma/gamma.ts': `${component('gamma')}export const helper = 1;\n`,
  'libs/core/components/gamma/gamma-service.ts': 'export class GammaService {}\n',
  'libs/core/components/delta/delta.ts': 'export const deltaOnly = 1;\n',
  'libs/core/components/field/field.ts': component('field'),
  'libs/core/components/menu-button/menu-button.ts': component('menu-button'),
  'libs/core/components/menu/menu.ts': `import { menubutton } from '../menu-button/menu-button';\n${component('menu')}`,
  'libs/core/features/shop/index.ts': `import { alpha, type beta } from '@basic/components';\nexport const shop = 1;\n`,
  'apps/public/src/main.ts': `import { menu } from '@basic/components';
export const routes = [() => import('@basic/features/shop').then(m => m.shop), () => import('../../../${sg}/index')];\n`,
  'libs/core/admin/modules.ts': `export const routes = [() => import('@basic/components').then(m => m.beta)];`,
  'apps/admin/src/main.ts': `import { routes } from '@basic/admin/modules';
import { GammaService } from '../../../libs/core/components/gamma/gamma-service';
import { deltaOnly } from '@basic/components';\n`,
  [`${sg}/index.ts`]: `import { field } from '@basic/components';\n`,
  [`${sg}/styleguide-pages.ts`]: `[{ path: 'components/actions' }, { path: 'components/data' }]`,
  [`${sg}/layout/styleguide-layout.ts`]: `import { gamma } from '@basic/components';\n`,
  [`${sg}/pages/actions-page.ts`]: `import { alpha, field, gamma } from '@basic/components';
import { routes } from '@basic/admin/modules';\n`,
  [`${sg}/pages/data-page.ts`]: `import { beta, menu } from '@basic/components';\n`,
  [`${sg}/pages/forms-page.ts`]: `import { field } from '@basic/components';\nimport { x } from '../form-examples/x';\nimport { options } from '../examples/options';\n`,
  [`${sg}/form-examples/x.ts`]: `import { beta } from '@basic/components';\nexport const x = 1;\n`,
  [`${sg}/examples/options.ts`]: `import { beta, deltaOnly } from '@basic/components';\nexport const options = 1;\n`,
});
const rows = Object.fromEntries(componentLibrary(base).map(({ name, ...row }) => [name, row]));

after(() => rmSync(base, { recursive: true, force: true }));

describe('componentLibrary', () => {
  it('lists every folder of libs/core/components, sorted', () => {
    assert.deepEqual(Object.keys(rows), [
      'alpha',
      'beta',
      'delta',
      'field',
      'gamma',
      'menu',
      'menu-button',
    ]);
  });

  it('follows barrels per name and lazy imports per loaded name, and ignores type-only imports', () => {
    assert.deepEqual(rows.alpha, { group: 'actions', website: true, admin: false });
    assert.equal(rows.beta.website, false);
  });

  it('counts lazy admin routes through a wildcard alias without treating them as Actions demos', () => {
    assert.equal(rows.beta.admin, true);
    assert.equal(rows.beta.group, 'data');
  });

  it('counts the components a component is built on, but not the style guide or a service next to a component', () => {
    assert.deepEqual(
      [rows['menu-button'].website, rows.field.website, rows.gamma.admin],
      [true, false, false],
    );
  });

  it('counts all files of a folder that declares no component', () => {
    assert.equal(rows.delta.admin, true);
  });

  it('puts Forms first, ignores the style guide frame and lets a component take the group of its user', () => {
    assert.deepEqual(
      [rows.field.group, rows.gamma.group, rows['menu-button'].group, rows.delta.group],
      ['forms', null, 'data', null],
    );
  });

  it('does not assign components to the complete forms or ancillary option examples that combine them', () => {
    assert.equal(rows.beta.group, 'data');
    assert.equal(rows.delta.group, null);
  });
});

describe('the library of this workspace', () => {
  const library = componentLibrary();
  const folders = readdirSync(join(import.meta.dirname, '..', 'libs', 'core', 'components'), {
    withFileTypes: true,
  })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort();

  it('has one row per component folder', () => {
    assert.deepEqual(
      library.map(row => row.name),
      folders,
    );
  });

  it('gives the form controls the group forms and finds the button in both applications', () => {
    const of = name => library.find(row => row.name === name);

    assert.deepEqual(
      ['input', 'select', 'checkbox', 'switch'].map(name => of(name)?.group),
      ['forms', 'forms', 'forms', 'forms'],
    );
    assert.deepEqual(of('button'), {
      name: 'button',
      group: 'actions',
      website: true,
      admin: true,
    });
    assert.equal(of('icon')?.group, 'actions');
    assert.equal(of('page-frame-options')?.group, 'templates');
  });
});
