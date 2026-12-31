import { expect, test } from '@playwright/test';

import { ENABLED_LOCALES, FIRST_LOCALE } from '../helpers/site-languages';

// A security journey that every project keeps (issue 2156): the addresses are those of the enabled languages, so that the
// 404 proves the access rule and not the missing language. The starter checks `/en` and `/de` as it always did.
const SECOND_LOCALE = ENABLED_LOCALES[1] ?? FIRST_LOCALE;

for (const path of [
  '/styleguide',
  `/${FIRST_LOCALE}/styleguide`,
  `/${FIRST_LOCALE}/styleguide/build-outs`,
  `/${SECOND_LOCALE}/styleguide/forms`,
  `/${FIRST_LOCALE}/styleguide/components/actions`,
]) {
  test(`anonymous ${path} returns 404 without style guide HTML`, async ({ request }) => {
    // On a slow machine the session check can take too long: the guide stays closed with 503, and the test asks again.
    await expect
      .poll(
        async () => {
          const response = await request.get(path);
          const html = await response.text();

          expect([404, 503]).toContain(response.status());
          expect(html).not.toMatch(/<bx-styleguide-(?:layout|section|toc|page-frame)\b/);
          expect(html).not.toContain('"permissions":');
          return response.status();
        },
        { timeout: 25_000 },
      )
      .toBe(404);
  });
}
