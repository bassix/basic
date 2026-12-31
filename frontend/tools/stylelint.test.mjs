import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import stylelint from 'stylelint';

const FONT_FACE =
  '@font-face { font-family: "Test Variable"; src: url("/fonts/test.woff2") format("woff2"); font-display: swap; }';
const lint = (codeFilename, code = FONT_FACE) =>
  stylelint.lint({
    code,
    codeFilename,
    configFile: '.stylelintrc.json',
  });

describe('stylesheet declaration boundaries', () => {
  it('permits font-face declarations in the global entry point', async () => {
    assert.equal((await lint('apps/public/src/styles.scss')).errored, false);
  });

  it('still rejects declarations in component stylesheets', async () => {
    const result = await lint('apps/public/src/app/app.scss');

    assert.ok(
      result.results[0].warnings.some(warning => warning.rule === 'property-disallowed-list'),
    );
  });

  it('permits custom properties in component stylesheets (R-93-10) but no other declaration', async () => {
    const custom = await lint(
      'libs/core/templates/logo/logo.scss',
      ':host { --x: var(--y, var(--z)); }',
    );
    const plain = await lint('libs/core/templates/logo/logo.scss', ':host { display: block; }');

    assert.equal(custom.errored, false);
    assert.ok(
      plain.results[0].warnings.some(warning => warning.rule === 'property-disallowed-list'),
    );
  });

  it('rejects colour and length literals in custom properties of component stylesheets (R-93-10, R-93-12)', async () => {
    const component = 'libs/core/templates/logo/logo.scss';

    for (const value of [
      '13px',
      '1.5rem',
      '2em',
      '50%',
      'rgb(1 2 3)',
      'hsl(0 0% 0%)',
      '#fff',
      'calc(var(--y) * 4px)',
    ]) {
      const result = await lint(component, `:host { --x: ${value}; }`);

      assert.equal(result.errored, true, value);
      assert.ok(
        result.results[0].warnings.some(
          warning =>
            warning.rule === 'declaration-property-value-disallowed-list' ||
            warning.rule === 'color-no-hex',
        ),
        value,
      );
    }
  });

  it('keeps variable based custom properties and rejects a plain declaration', async () => {
    const component = 'libs/core/templates/logo/logo.scss';
    const variables = await lint(
      component,
      ':host {\n  --accent: var(--bx-accent, var(--bx-brand-orange));\n  --y: inherit;\n  --z: "text";\n}\n',
    );
    const plain = await lint(component, ':host { display: block; }');

    assert.equal(variables.errored, false);
    assert.ok(
      plain.results[0].warnings.some(warning => warning.rule === 'property-disallowed-list'),
    );
  });
  describe('basic/page-frame: no horizontal sizing or spacing on the host or a landmark (#398)', () => {
    const page = 'libs/project/pages/about/about-page.scss';
    const count = async (css, file = page) =>
      (await lint(file, css)).results[0].warnings.filter(
        warning => warning.rule === 'basic/page-frame',
      ).length;

    it('rejects every way to set width or side spacing of a page', async () => {
      const bad = [
        ':host { @apply mx-auto max-w-content px-6; }',
        ':host { @apply mx-auto w-3/4; }',
        ':host { @apply p-6; }',
        ':host { @apply pl-6 pr-6; }',
        ':host { @apply md:px-8; }',
        ':host { @apply -mx-4 !ps-2 min-w-80 max-w-reading container inset-x-0 size-10 w-[40rem]; }',
        ':host { @apply flex\n    px-4\n    gap-4; }',
        ':host { @apply flex; @apply px-4; }',
        ':host { padding-inline: 2rem; }',
        ':host { max-width: 60rem; }',
        ':host { margin: 0 auto; }',
        ':host { padding-left: 1rem; }',
        ':host { width: 50%; }',
        ':host { min-width: 20rem; }',
        ':host { inline-size: 40rem; }',
        ':host(.page) { @apply px-6; }',
        ':host-context(.dark) { @apply px-6; }',
        'main, header { @apply px-4; }',
        '.other, :host { @apply mx-auto; }',
        'main.wide { @apply lg:px-8; }',
        'footer { @apply px-6; }',
        'article { @apply max-w-prose; }',
        ':host { main { @apply px-6; } }',
        ':host { &.wide { @apply px-6; } }',
        ':host { @media (min-width: 40rem) { @apply px-6; } }',
      ];

      for (const css of bad) {
        assert.ok((await count(css)) > 0, css);
      }
    });

    it('rejects max-w-content and a centred max-w box in any selector', async () => {
      const bad = [
        ':host { .contact { @apply mx-auto max-w-content px-6; } }',
        '.wrapper { @apply max-w-content; }',
        '.card { @apply mx-auto; @apply max-w-reading; }',
        '.card { @apply md:mx-auto lg:max-w-3xl; }',
      ];

      for (const css of bad) {
        assert.ok((await count(css)) > 0, css);
      }

      assert.equal(await count('.card { @apply mx-auto; }'), 0);
      assert.equal(await count('.card { @apply max-w-reading; } .other { @apply mx-auto; }'), 0);
    });

    it('reports max-w-content, the centred box, mx-auto and px-6 of a landmark once each', async () => {
      assert.equal(
        await count(':host { main { @apply mx-auto w-full max-w-content flex-1 px-6; } }'),
        4,
      );
    });

    it('allows what does not size or space the page horizontally', async () => {
      const good = [
        ':host { @apply block w-full py-6 gap-4 min-w-0 mt-2; }',
        ':host { width: 100%; min-width: 0; padding-block: 1rem; }',
        ':host { @apply frame-full frame-subgrid; > * { @apply frame-content; } }',
        ':host { .text { @apply max-w-reading; } .item { @apply px-3; } }',
        ':host(.bleed) img { @apply w-full rounded-none; }',
        ':host { .page { section { @apply px-6; } } }',
        ':host { --x: var(--y); }',
      ];

      for (const css of good) {
        assert.equal(await count(css), 0, css);
      }
    });

    it('exempts the frame, admin-layout, the components and the style guide', async () => {
      const css = ':host { @apply px-6 mx-auto max-w-content; }';

      for (const file of [
        'libs/core/templates/page-frame/page-frame.scss',
        'libs/core/templates/admin-layout/admin-layout.scss',
        'libs/core/components/toast/toast-item.scss',
        'libs/core/pages-default/styleguide/styleguide.scss',
      ]) {
        assert.equal(await count(css, file), 0, file);
      }
    });

    it('rejects a page width or gutter on an admin page and on the auth shell (#399)', async () => {
      for (const file of [
        'libs/core/contexts/accounts/admin/profile/profile.scss',
        'libs/core/contexts/accounts/admin/users/users.scss',
        'libs/core/templates/shells/auth/auth-shell.scss',
      ]) {
        assert.ok(
          (await count(':host { @apply flex max-w-reading flex-col px-6; }', file)) > 0,
          file,
        );
        assert.ok((await count(':host { max-width: 60rem; }', file)) > 0, file);
      }
    });
  });
});
