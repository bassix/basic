import assert from 'node:assert/strict';
import { it } from 'node:test';

import { definesPage } from '../e2e/helpers/page-script.ts';

it('matches page definitions before and after Angular chunk optimization', () => {
  const selector = 'bx-contact-page';
  // The same component definition after esbuild and after the Rolldown pass.
  assert.equal(definesPage('defineComponent({selectors:[["bx-contact-page"]]});', selector), true);
  assert.equal(definesPage('defineComponent({selectors:[[`bx-contact-page`]]});', selector), true);
  assert.equal(definesPage("c({selectors: [['bx-contact-page']]})", selector), true);
  assert.equal(definesPage('c({selectors:[["bx-contact-page-extra"]]})', selector), false);
  assert.equal(
    definesPage('c({selectors:[["bx-legal-page"]],example:"bx-contact-page"})', selector),
    false,
  );
});
