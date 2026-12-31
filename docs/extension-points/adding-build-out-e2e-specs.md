# Adding build-out E2E specs

A build-out keeps its Playwright journeys (for example the acceptance flows of the customer) in `frontend/libs/project/e2e/`. The path is already a build-out path (`frontend/libs/project/**`, R-41-01), so `starter-guard` accepts it and `starter-update` never overwrites it. No starter file needs an edit:

- `frontend/e2e/playwright.config.ts` has the project `project` (Desktop Chrome, `testDir` `../libs/project/e2e`, every `*.spec.ts`), so `make e2e` and the CI job `Frontend · E2E site` (group `site` of `frontend/tools/e2e-groups.mjs`) picks up every new spec by name. Jest ignores that folder (`jest.config.mjs`).
- Import the starter helpers by relative path: `../../../e2e/helpers/browser` (`test` with console-error guards, `gotoHydrated`) and `../../../e2e/helpers/axe` (`expectNoAxeViolations`, `setScheme`). Set the viewport per test (the starter uses 390, 1024 and 1440 px); the project has no viewport matrix of its own.
- Address nothing by a constant that your project can change. `followHeader` (`../../../e2e/helpers/header-link`) follows the header to a page by its target, whether the menu entry or the header button leads there. `blogAddress` (`../../../e2e/helpers/managed-pages`) reads from the running site the address of the listing that takes a new post, in one language. That is the Blog, unless your project shows another listing and hides the Blog. It needs a signed-in session that may read the structure. A journey with the fixture `blog` (`../../../e2e/helpers/blog-fixture`) places its post with `blog.place` and adds the pictures it uploads to `blog.media`; both are removed after the test, also after a failure (#2716).
- The starter's specs are never skipped or replaced; the project only adds tests. Starter coverage does not shrink.
- PR gate (opt-in, #1171): tag a spec `{ tag: '@smoke' }` and set the repository variable `CI_E2E_SMOKE=true`; add `CI_E2E_SMOKE_SCOPE=project` to run only these specs (not the starter journeys, which assume the starter site) and `CI_E2E_CONTENT_SET=<set>` to load `fixtures/project/<set>/` into the E2E stack. See [docs/ci.md](../ci.md#e2e-smoke-pr-to-develop-1057).

```ts
// frontend/libs/project/e2e/contact-journey.spec.ts
import { expect } from "@playwright/test";

import { expectNoAxeViolations } from "../../../e2e/helpers/axe";
import { gotoHydrated, test } from "../../../e2e/helpers/browser";

for (const width of [390, 1440]) {
  test(`home to contact at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await gotoHydrated(page, "/en");
    await page.getByRole("link", { name: "Contact" }).first().click();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expectNoAxeViolations(page, `home ${width}`);
  });
}
```

Run one file with `cd frontend && corepack yarn e2e --project=project libs/project/e2e/contact-journey.spec.ts` against a running stack. Specs that need the mail sink or the admin belong in the native stack (`E2E_NATIVE_MAIL=1`, as in CI) and use `../../../e2e/helpers/real-admin` and `smtp4dev`.
