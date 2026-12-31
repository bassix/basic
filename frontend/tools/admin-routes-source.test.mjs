// Static checks of the admin route configuration against the E2E specs (issue 1297): what a release run used to find
// after the PR merged (A10 sweep, A8b navigation per role, layout journey parameter samples) fails here in the PR.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { dirname, extname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

// Node needs explicit extensions for the relative TypeScript imports in the module descriptors.
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.endsWith('.ts') && specifier.startsWith('.') && !extname(specifier)) {
      return nextResolve(`${specifier}.ts`, context);
    }

    return nextResolve(specifier, context);
  },
});
const { websiteFields } = await import('../libs/core/contexts/website/admin/palette.ts');
const {
  contentPermissionActions,
  declaredSegments,
  expectedNavigation,
  framePaths,
  navEntries,
  permissionProfiles,
  STARTER_ADMIN_MODULES,
} = await import('./admin-routes-source.mjs').finally(() => hooks.deregister());

const FRONTEND = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (...path) => readFileSync(join(FRONTEND, ...path), 'utf8');
const ROUTES = read('apps', 'admin', 'src', 'app', 'app.routes.ts');
const V4_ACTIONS = contentPermissionActions(
  read(
    '..',
    'backend',
    'src',
    'Core',
    'Identity',
    'Infrastructure',
    'ContentPermissionCatalog.php',
  ),
);
const ADMIN_SPEC = read('e2e', 'native', 'admin.spec.ts');
const LAYOUT_SPEC = read('e2e', 'native', 'layout-admin.spec.ts');

/** The array literal `const NAME ... = [ ... ]` of a spec, brackets balanced. */
const block = (source, name) => {
  const open = source.indexOf('= [', source.search(new RegExp(`const ${name}\\b`))) + 2;
  let depth = 0;

  for (let index = open; index < source.length; index++) {
    if (source[index] === '[') depth++;
    if (source[index] === ']' && --depth === 0) return source.slice(open, index + 1);
  }

  return '';
};
const strings = text => [...text.matchAll(/'([^']*)'/g)].map(match => match[1]);

describe('admin routes against the specs', () => {
  it('includes platform pages and nested taxonomy paths in the sweep', () => {
    assert.ok(framePaths(ROUTES).includes('content/tags'));
    assert.ok(declaredSegments(ROUTES).includes('blog-settings'));
  });
  it('loads operator section and field labels for the website settings route in Node', () => {
    const labels = STARTER_ADMIN_MODULES.flatMap(home =>
      home.paletteFields ? websiteFields(STARTER_ADMIN_MODULES) : (home.fields ?? []),
    )
      .filter(field => field.route === '/settings/website')
      .flatMap(field => field.labels);

    assert.ok(labels.includes('admin.operator.section.company'));
    assert.ok(labels.includes('admin.operator.field.legalName'));
  });

  it('A10 sweep: every path segment of the route configuration has a SWEEP entry (admin.spec.ts)', () => {
    const swept = new Set(
      [...block(ADMIN_SPEC, 'SWEEP').matchAll(/route: '([^']*)'/g)].flatMap(m => m[1].split('/')),
    );
    const missing = [...new Set(declaredSegments(ROUTES))].filter(s => !swept.has(s));

    assert.deepEqual(
      missing,
      [],
      `app.routes.ts declares path segments with no SWEEP entry in admin.spec.ts: ${missing.join(', ')}`,
    );
  });

  it('layout journey: every parameterized frame path has a PARAMETER_SAMPLES key (layout-admin.spec.ts)', () => {
    const samples = new Set(
      [
        ...LAYOUT_SPEC.slice(LAYOUT_SPEC.indexOf('const PARAMETER_SAMPLES'))
          .split('\n};')[0]
          .matchAll(/^ {2}'([^']+)':/gm),
      ].map(m => m[1]),
    );
    const missing = [...new Set(framePaths(ROUTES))].filter(
      p => p.includes(':') && !samples.has(p),
    );

    assert.deepEqual(
      missing,
      [],
      `parameterized routes with no PARAMETER_SAMPLES key in layout-admin.spec.ts: ${missing.join(', ')}`,
    );
  });

  describe('A8b navigation per role (admin.spec.ts)', () => {
    // the modules a fresh installation has on (backend/config/modules.yaml) and the customer module the journey
    // switches on
    const modules = new Set(['contact', 'blog', 'newsletter', 'customers']);
    const holders = permissionProfiles(
      readFileSync(join(FRONTEND, '..', 'docs', 'permissions.md'), 'utf8'),
    );
    const texts = Object.fromEntries(
      ['admin', 'mail'].map(name => [
        name,
        JSON.parse(read('libs', 'core', 'i18n', 'en', `${name}.json`)),
      ]),
    );
    const checkedKey = key => {
      const [file, ...path] = key.split('.');
      const text = path.reduce((node, part) => node?.[part], texts[file]);

      assert.equal(typeof text, 'string', `no English text for navigation title "${key}"`);

      // The spec passes these keys to adminText in the first enabled language.
      return key;
    };
    const roles = block(ADMIN_SPEC, 'roles');
    const listed = name => strings(roles.slice(roles.indexOf(`'${name}'`)).match(/\[[^\]]*\]/s)[0]);
    const contact = strings(block(ADMIN_SPEC, 'CONTACT_NAVIGATION'));

    for (const [role, profile, actual] of [
      ['Admin', 'ROLE_ADMIN', () => listed('Admin')],
      ['Editorial', 'ROLE_EDITORIAL', () => listed('Editorial')],
      ['Contact', 'ROLE_CONTACT', () => contact],
    ]) {
      it(`${role} sees exactly the entries and sections its permissions give, in navigation order`, () => {
        const expected = expectedNavigation({
          homes: STARTER_ADMIN_MODULES,
          holders,
          profile,
          label: checkedKey,
          modules,
          v4Actions: V4_ACTIONS,
        });

        assert.deepEqual(
          actual(),
          expected,
          `A8b list for ${role} differs from the module descriptors and docs/permissions.md`,
        );
      });
    }
  });
});

it('permission profiles keep their column when the freshness policy is present', () => {
  for (const suffix of ['', ' no |']) {
    const holders = permissionProfiles(
      '| POST | `/api/admin/example` | `example.write` | ROLE_ADMIN, ROLE_CONTACT |' + suffix,
    );
    assert.deepEqual([...holders.get('example.write')], ['ROLE_ADMIN', 'ROLE_CONTACT']);
  }
});

it('validates v4-only navigation permissions against the backend catalog before excluding them from v3', () => {
  const entries = navEntries(STARTER_ADMIN_MODULES);
  const pages = entries.find(
    entry => entry.title === 'admin.nav.pages' && entry.contentModel === 'v4',
  );
  assert.equal(pages?.contentModel, 'v4');
  assert.equal(pages.permission, 'page.read');
  assert.ok(V4_ACTIONS.has('page.read'));
  const navigation = entry =>
    expectedNavigation({
      homes: [{ id: 'x', label: 'x', slot: 'work', order: 1, entries: [entry] }],
      holders: new Map(),
      profile: 'ROLE_ADMIN',
      label: key => key,
      modules: new Set(),
      v4Actions: V4_ACTIONS,
    });
  assert.deepEqual(navigation(pages), []);
  const comments = entries.find(entry => entry.permission === 'comments.read');
  assert.deepEqual(
    expectedNavigation({
      homes: [{ id: 'x', label: 'x', slot: 'work', order: 1, entries: [comments] }],
      holders: new Map([['comments.read', new Set(['ROLE_ADMIN', 'ROLE_EDITORIAL'])]]),
      profile: 'ROLE_ADMIN',
      label: key => key,
      modules: new Set(['comments']),
      v4Actions: V4_ACTIONS,
    }),
    [],
  );
  assert.throws(
    () => navigation({ ...pages, permission: 'page.raed' }),
    /page.raed.*ContentPermissionCatalog/,
  );
  assert.throws(
    () => navigation({ ...pages, contentModel: undefined }),
    /page.read.*docs\/permissions.md/,
  );
});
