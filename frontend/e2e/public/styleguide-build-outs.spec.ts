import { expect } from '@playwright/test';

import { gotoHydrated } from '../helpers/browser';
import { expectMotionContract } from '../helpers/motion';
import { drainGuideRoutes, test } from '../helpers/styleguide';

test.afterEach(drainGuideRoutes);

test('Build-outs uses isolated module and consent fixtures', { tag: '@starter-demo' }, async ({
  page,
}) => {
  const mutations: string[] = [];
  const providerRequests: string[] = [];
  page.on('request', request => {
    if (/youtube|vimeo/.test(request.url())) providerRequests.push(request.url());
    if (request.url().includes('/api/admin/') && request.method() !== 'GET')
      mutations.push(request.url());
  });
  await gotoHydrated(page, '/en/styleguide/build-outs');
  await expect(page.locator('.intro')).toContainText('This style guide is for signed-in staff.');
  await expect(page.locator('.intro')).toContainText('libs/project/pages/routes.ts');
  await expect(page.locator('main')).not.toContainText('styleguide.buildOuts.');
  const module = page.locator('bx-build-out-module-demo').first();
  await expect(module.locator('bx-build-out-services-demo')).toHaveCount(0);
  await expect(module.locator('bx-module-card')).toContainText('Nothing.');
  const switchOn = module.getByRole('switch', { name: 'Switch on Services', exact: true });
  await switchOn.press('Space');
  await expect(module.getByRole('dialog')).toBeVisible();
  await expect(module.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  await module.getByRole('dialog').getByRole('button', { name: 'Switch on', exact: true }).click();
  await expect(switchOn).toHaveCount(0);
  await expect(module.locator('bx-module-card')).toContainText(
    'The Services page and its navigation entry.',
  );
  await module.getByLabel('Area', { exact: true }).selectOption({ label: 'Web' });
  await module.getByLabel('Status', { exact: true }).selectOption({ label: 'Live' });
  await expect(module.getByLabel('Area', { exact: true })).toHaveValue('web');
  await expect(module.getByLabel('Status', { exact: true })).toHaveValue('live');
  await expect(module.locator('[bar-status][role="status"]')).toHaveText('1 service');
  const consent = page.locator('bx-build-out-consent-demo').first();
  await consent.getByRole('button', { name: 'Accept all', exact: true }).click();
  await expect(consent.getByRole('status')).toContainText('Video permitted in this example.');
  await consent.getByRole('button', { name: 'Necessary only', exact: true }).click();
  await expect(consent.getByRole('status')).toHaveCount(0);
  await expect(consent.locator('iframe')).toHaveCount(0);
  expect(mutations).toEqual([]);
  expect(providerRequests).toEqual([]);
  const language = page.locator('bx-build-out-language-demo').first();
  await expect(language.locator('bx-public-footer')).toHaveAttribute('inert', '');
  await expect(language.locator('bx-operator-block')).toContainText('Example Operator');
  await expect(language.locator('bx-operator-block')).toContainText('Meßweg 7');
  await expect(language.locator('bx-operator-block')).toContainText('41542 Dormagen');
  await expect(language.locator('bx-public-header > header bx-navigation')).toContainText(
    'Contact',
  );
  await expect(language.locator('footer a[href="/en/legal-notice"]')).toContainText('Legal notice');
  await expect(language.locator('footer a[href="/en/privacy"]')).toContainText('Privacy');
  await expect(language.locator('bx-language-menu, bx-language-switch')).toHaveCount(0);
});

test('Build-outs motion retains the shared runtime contract', { tag: '@starter-demo' }, async ({
  page,
}) => {
  await gotoHydrated(page, '/en/styleguide/build-outs');
  await expect(page.locator('bx-motion-pause')).toHaveCount(1);
  await expect(page.locator('bx-motion-examples bx-motion')).toHaveCount(12);
  await expect(
    page.locator('bx-motion-examples bx-motion[data-motion-control-mode="none"]'),
  ).toHaveCount(12);
  await expect(page.locator('bx-motion [data-motion-control]')).toHaveCount(0);
  await expect(page.locator('bx-motion-examples .viewport')).toHaveCount(0);
  await expect(page.locator('bx-motion-examples [tabindex="0"]')).toHaveCount(0);
  await expectMotionContract(page);
});

test('a list with two filters keeps them behind one button on a phone', {
  tag: '@starter-demo',
}, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoHydrated(page, '/en/styleguide/build-outs');
  const module = page.locator('bx-build-out-module-demo').first();
  // keys, because the sticky index of the style guide can cover a control after the scroll
  await module.getByRole('switch', { name: 'Switch on Services', exact: true }).press('Space');
  await module.getByRole('dialog').getByRole('button', { name: 'Switch on', exact: true }).click();
  const list = module.locator('bx-build-out-services-demo');
  const opener = list.getByRole('button', { name: 'Filters', exact: true });
  const area = list.getByLabel('Area', { exact: true });
  await expect(area).toBeHidden();
  await opener.press('Enter');
  await area.selectOption({ label: 'Web' });
  await list.getByLabel('Status', { exact: true }).selectOption({ label: 'Live' });
  await list.getByRole('button', { name: 'Show results', exact: true }).click();
  await expect(area).toBeHidden();
  await expect(list.getByRole('button', { name: 'Filters (2)', exact: true })).toBeFocused();
  await expect(list.locator('bx-active-filters bx-chip')).toHaveText(['Area: Web', 'Status: Live']);
  await expect(list.locator('[bar-status]')).toHaveText('1 service');
  await list.getByRole('button', { name: 'Remove Area: Web', exact: true }).press('Enter');
  await expect(
    list.getByRole('button', { name: 'Remove Status: Live', exact: true }),
  ).toBeFocused();
  // from md up the same fields stand in the bar, with what was chosen, and need no chips
  await page.setViewportSize({ width: 1024, height: 844 });
  await expect(list.getByLabel('Status', { exact: true })).toBeVisible();
  await expect(list.getByLabel('Status', { exact: true })).toHaveValue('live');
  await expect(list.locator('bx-active-filters bx-chip')).toBeHidden();
  await expect(list.getByRole('button', { name: /^Filters/ })).toBeHidden();
});
