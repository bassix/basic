import assert from 'node:assert/strict';
import { it } from 'node:test';

import { siteAppearanceItem } from '../e2e/helpers/browser.ts';

function pageWithMenus(menus) {
  const locator = items => ({
    or: other => locator([...items, ...other.items]),
    items,
    locator: selector => {
      if (selector === 'bx-appearance-menu:visible') {
        return locator(items.filter(item => item.visible));
      }
      assert.equal(selector, 'button.trigger');

      return {
        press: async key => {
          assert.equal(key, 'ArrowDown');
          items[0].expanded = true;
          items[0].opens++;
        },
      };
    },
    first: () => locator(items.slice(0, 1)),
    getByRole: (role, options) => {
      assert.equal(role, 'menuitemradio');
      assert.equal(options.exact, true);

      return { menu: items[0].landmark, name: options.name };
    },
  });

  return { getByRole: role => locator(menus.filter(menu => menu.landmark === role)) };
}

for (const landmark of ['banner', 'contentinfo']) {
  it(`opens the ${landmark} appearance menu in both open and closed states`, async () => {
    const menu = { landmark, visible: true, expanded: false, opens: 0 };
    const page = pageWithMenus([menu]);

    assert.deepEqual(await siteAppearanceItem(page, 'Dark'), { menu: landmark, name: 'Dark' });
    assert.equal(menu.expanded, true);
    assert.equal(menu.opens, 1);
    assert.deepEqual(await siteAppearanceItem(page, 'Light'), { menu: landmark, name: 'Light' });
    assert.equal(menu.expanded, true);
    assert.equal(menu.opens, 2);
  });
}

it('ignores a hidden footer menu when the header provides the visible control', async () => {
  const footer = { landmark: 'contentinfo', visible: false, expanded: false, opens: 0 };
  const header = { landmark: 'banner', visible: true, expanded: false, opens: 0 };

  assert.deepEqual(await siteAppearanceItem(pageWithMenus([footer, header]), 'Dark'), {
    menu: 'banner',
    name: 'Dark',
  });
  assert.equal(footer.opens, 0);
  assert.equal(header.opens, 1);
});
