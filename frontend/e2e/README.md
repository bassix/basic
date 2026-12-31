# Browser journeys

In a build-out (`.starter.lock`), the full CI jobs load `CI_E2E_CONTENT_SET` and run the
`project` specs together with content-agnostic starter journeys. Tests or describes that
require seeded demo pages, navigation, operator values or demo locales carry
`{ tag: '@starter-demo' }`. Journeys of platform behaviour on the style guide pages do not: they open `FIRST_LOCALE`. The configuration excludes this tag only in build-outs; a
reporter lists the skipped journey names and their count. Keep the tag on the journey,
never add a separate filename exclusion list. The starter still selects every case.
An empty selection fails; `--list` needs no stack or browser and is also used by conformance.

The guest comments journey is selected with `E2E_COMMENTS=1 E2E_CONTENT_MODEL=v4`
in the `content-v4` project. It uses the development fixture's References page and
requires comments to be explicitly available on that isolated stack. It enables the module
through Settings › Content with privacy confirmation, walks guest submission, moderation/reply,
post closing/reopening and the dashboard, then disables it and restores the original active state.
It never changes availability or installation configuration. The journey carries `@starter-demo`
because it depends on that seeded page. Customer submission joins this journey in step 3.

Run `make e2e` from the repository root against the running frontend and backend. Setup, Chromium installation, base URL and local TLS instructions are in [local development](../../docs/development.md#browser-smoke-tests).

The suite checks user journeys from the home page or a mail link through the visible result and side effect (record, mail in smtp4dev, session). After #754 it registers 101 tests with `E2E_NATIVE_MAIL=1` (previously 241), including layout setup/teardown; the separate visual suite is unchanged. Component details and translation completeness belong to Jest; page geometry belongs to [layout measurement](../../docs/ci.md#layout-measurement). Counts describe registrations; every case runs once in a full run (the job split is in `tools/e2e-groups.mjs`).

| Journey                                                                                                                                                          | File                                                                                  | Project                                                                          |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| W1 home in en/de/pl, W2 language, W3 appearance, W4/W8 legal pages and axe, W9–W11 entry and redirects; footer and authenticated picker                          | `public/website.spec.ts`                                                              | `website`                                                                        |
| Style guide SSR (17 English pages, two per other locale), seven representative axe scans, eight interactions; anonymous access guard                             | `public/styleguide*.spec.ts`                                                          | `website`                                                                        |
| W5 contact with JavaScript, W6 without, W7 abuse                                                                                                                 | `public/contact.spec.ts`                                                              | `contact` (`E2E_NATIVE_MAIL=1`)                                                  |
| A1–A15 and RC2 against the real backend; A5/A6/A12 theme/A13 share a sign-in; blog create/publish/read                                                           | `native/admin.spec.ts`, `native/blog.spec.ts`                                         | `admin` (`E2E_NATIVE_MAIL=1`)                                                    |
| L1 every public page at 390/1440 px, home maximum at 3840; CLS below 0.02 and long-contact legal reflow; L2 every admin page at 1440, dashboard at 390/1024/3840 | `public/layout.spec.ts`, `public/layout-shift.spec.ts`, `native/layout-admin.spec.ts` | `layout`, `layout-shift`, `layout-admin` (`E2E_NATIVE_MAIL=1` or `E2E_LAYOUT=1`) |

`corepack yarn e2e` runs the enabled projects; `corepack yarn e2e:smoke` selects `website.spec.ts`. Style guide smoke and interaction tests belong to `website` and run in CI; `E2E_STYLEGUIDE` is not a configuration switch. Screenshots belong to `visual`, enabled only with `E2E_VISUAL=1`. Each test has an isolated browser context. Shared browser-error listeners (`helpers/browser.ts`) fail on console errors (including `NG0` hydration codes) and uncaught page exceptions; expected authentication and conflict responses are tolerated. Specs that click use `gotoHydrated`, never `networkidle` or fixed waits. `helpers/axe.ts` holds the [axe gate](../../docs/quality-tooling.md#axe-core-mpl-20-as-a-test-dependency-package-specific-exception-93-185). Output stays under ignored `tmp/`.

`public/deferred-click.spec.ts` is a deliberate exception to `gotoHydrated`: it clicks the
server-rendered tabs and button before releasing application scripts. The existing Actions and
Navigation examples use `@defer (on idle; hydrate on interaction)` so the click owns hydration.
The same cases run unthrottled and with Chromium CDP applying 562 ms latency, 180 kB/s throughput
and 4x CPU slowdown; both disable the cache and hold scripts until after the first click.
Each first click must take effect without another click, and the button counter checks single replay.
The test carries no `@smoke` tag, so it runs in the full/nightly website group only. Run it on a
prepared native stack with `bin/frontend.sh e2e --project=website public/deferred-click.spec.ts`
from the repository root. The reproduction exposed Angular 22 replay caching a null block registry
before a routed page's template enabled the incremental-hydration runtime. The public root's empty
hydrate block enables that runtime before replay. A second cause was viewport hydration starting
before click replay: Angular 22.2.7 returns early for a block already hydrating and skips the replay
callback (issue #1982). These cases cover interaction hydration; controls inside blocks that must
hydrate on viewport are early-click-safe only after hydration.

The `layout-shift` project scrolls production SSR pages in light at 390/1440 px, keeping home/legal/text-only managed CLS below 0.02 and three API-created managed pages with header/block images plus `/de/kontakt` below 0.1. Home, image-bearing managed pages and contact repeat with font/image responses delayed by 400 ms and the HTTP cache disabled, using the same thresholds. Each run attaches its measurement; failures include sources and the actual threshold, and measurements await hydration, fonts and visible images. The layout helper's geometry, API relay and SSR masking regressions run in Jest under `libs/core/testing/`; one browser canary still checks fragmented text lines and an injected footer margin. `styleguide-texts.spec.ts` checks key parity, non-empty values and placeholders in all seven locales. Mail previews retain delivery/structure/sandbox assertions and capture light desktop only.

With `E2E_NATIVE_MAIL=1` (all three CI E2E jobs) Playwright also builds the admin and serves it on 10244 with `server/admin-static.ts` (nginx's CSP and nonce, `/api` to PHP); the projects `contact` and `admin` follow the others. The admin journeys create their accounts with `app:admin:create` (`helpers/real-admin.ts`) and restore the operator and settings rows ([mail in the e2e job](../../docs/ci.md#mail-in-the-e2e-job)).

A15 in `native/admin.spec.ts` walks the mail account against the persona mailboxes (`MAIL_PERSONAS=1`, all three CI jobs; skipped elsewhere with that reason): the Admin mailbox that set-up left with SMTP and IMAP verified, the IMAP login cleared and entered again by the operator, SMTP and IMAP verification with the explicit `canAppend: null` and its note shown at once, a test message found by its Message-ID only in the Editorial INBOX and its copy in the Admin Sent folder, and an interrupted filing recovered by "Save the copy again" without a second submission. It holds the workers and stops the sink through its settings API for the filing step only; the Admin mailbox password never passes the browser or a traced request ([communication-mail-account.md](../../docs/communication-mail-account.md#real-mailbox-journey-1669)).

CI runs three jobs by project group (`tools/e2e-groups.mjs`, `E2E_GROUP=admin`, `site` or `layout`) on separate native stacks with two workers each and one retry. A group holds whole projects with their dependencies, so every case runs in exactly one job; the serial admin journeys stay together in the `admin` job (#1838). CI keeps `list` output and writes blobs under `tmp/e2e/blob-report/`. Each job always uploads its blobs as a distinct artifact. After the three jobs finish, including failures, the final report job downloads the blobs, merges HTML and uploads `e2e-report`. All report artifacts have seven-day retention (PO decision #754; [CI reports](../../docs/ci.md)).

## Session cookies of the two areas (plan 31, AK-31-06)

`native/customer-cookies.spec.ts` belongs to the serial native `admin` project. A browser signs a customer and a staff
member in and out through the API of the site it is on, with requests of the page itself, and reads what it kept: name
and flags of each cookie, that each one reaches only its own area, and that each one is gone after its own sign-out
while the other session goes on. A second journey does the same with "Stay signed in" and the two cookies
`__Host-bx_remember` and `__Host-bx_customer_remember`. No page of the customer area is loaded.

The journey needs a stack where `customer_account` is available (`APP_MODULES_AVAILABLE=customer_account` in the
environment file of the native stack) and skips itself on every other one. The stacks of CI do not make the area
available, so CI lists the journey as skipped until the area is released.

The run says which backend it expects, and the journey asks for both complete names of that profile:

| `E2E_COOKIE_PROFILE`             | Address       | Session cookies                           | `Secure`        |
| -------------------------------- | ------------- | ----------------------------------------- | --------------- |
| `prod` (default over `https://`) | HTTPS only    | `__Host-bx_session`, `__Host-bx_customer` | yes             |
| `dev` (default over `http://`)   | HTTP or HTTPS | `bx_session`, `bx_customer`               | over HTTPS only |

So a production that lost a prefix fails, and development over HTTPS is asked for with `E2E_COOKIE_PROFILE=dev`. The
remember cookies have one name and `Secure` on both profiles. The journey creates its accounts with the console and
the database of the working copy, so the HTTPS profile runs against that backend behind a front that terminates TLS:
`E2E_BASE_URL` and `E2E_API_URL` name the HTTPS origin, `E2E_IGNORE_HTTPS_ERRORS=1` lets the browser accept a local
certificate and `NODE_EXTRA_CA_CERTS` does the same for the API calls of the test. The native stacks, CI's included,
serve plain HTTP only.

## Customer account slice 1 (#1925)

`native/customer-account.spec.ts` always belongs to the serial native `admin` project.
Start the test installation with `bin/dev-native.sh --e2e --detach` (also used by CI); `--gate` shares the setup.
This writes the ignored `var/dev-native.modules.yaml` and sets `APP_MODULES_OVERRIDE` for the backend and workers,
without editing the build-out's tracked project manifest; native stop removes it.
See [Customer account](../../docs/customer-account.md) for the override validation and cache lifecycle.
C1 asserts that precondition, activates the module with the existing admin API and chooses Open, Invitation
only and Closed through Settings › Identity in a separate administrator browser context. It restores the
previous registration and module state, uses `resetLimits` for each independent journey, `createAdmin` and
the native worker helpers for setup, and `waitForMailsTo`/`mailPart` for the real sink. It does not raise mail
budgets. The repeat registration starts a fresh limiter window to exercise the new mail without waiting
15 minutes. No HTTP responses are stubbed. English covers duplicate registration, reset and the admin
boundary; German and Polish repeat home → registration → mail → confirmation → sign-in → sign-out.
Only mail links, the closed Register route and the explicit admin-boundary probe use a deep address.
Run it on the prepared stack with `E2E_NATIVE_MAIL=1 corepack yarn e2e --project=admin --no-deps native/customer-account.spec.ts`.
Customer credentials, link tokens and failure DOM snapshots are excluded from artifacts.

click a plain link, then wait until the page is active.

## Journey cleanup

Run the native admin and content-v4 jobs on isolated, disposable SQLite stacks.
In CI the Pages and Navigation specs and every content-v4 case restore their site tables
from connection-local copies in fixture teardown, including on timeout. They require
exclusive access during each case. The isolated CI job reserves a new private file
before migration and passes its device and inode in `E2E_SNAPSHOT_DB`. The fixture
checks the file and default loopback endpoints before running and before restoring.
An exclusive directory lock prevents overlapping cases. CI refuses to run these
cases without a valid reservation. Never reuse a reservation.

Locally, when `CI` is not `true` and `E2E_SNAPSHOT_DB` is unset, these cases run
their usual cleanup. Each case records a report annotation that no site snapshot
was used. Changes outside that cleanup can remain on the local stack.

The parallel layout workers share seeded contact requests, subscribers and campaigns
until measurement ends. In CI each job has its own disposable database. Discarding
that database removes these rows together without one worker deleting another
worker's input. Use a throwaway stack for local layout runs too.

## Media library UX evidence (#765)

Post cleanup checks the recorded creation and publication revisions and every
navigation root. Both trash and permanent deletion require the server to reject
new placements or edits under the page write lock.

Folder cleanup starts with the creation version and follows only successful
renames from the last recorded version. It checks the ID and version before
sending that same version for nonrecursive deletion. A concurrent rename
or new child prevents deletion.

If placement cleanup fails, the fixture retains the images and reports the failure.
The journal follows the upload revision through successful edits, bulk actions,
folder removal and publication. Only IDs in the publication response’s
`releasedMediaIds` count as releases by this request. A concurrent release
leaves the recorded revision unchanged. Cleanup refuses an unexpected version, folder,
trash state or release revision. It checks the next version again after trash.
Cleanup never confirms deletion of a referenced image. The API checks usage again
before both trash and permanent deletion.

The real journey in `native/media.spec.ts` creates folders, drops three fixture PNGs, edits metadata,
moves an image (including undo), searches across folders, selects a blog teaser, publishes it, and
checks the image on the website. Only disposable native runs confirm deletion of a used image and check
both website fallbacks. Shared runs cancel the preview. The browser route blocks
single image trash and purge requests. After removing the owned post, the fixture
checks for other uses before deleting the teaser. Another use keeps the image
available and causes a cleanup conflict. CI uses a fresh account from `createAdmin`.
Playwright must run against a working API and media-processing worker.

For an evidence pack on your own preview, set `UX_EVIDENCE_DIR` to a private output directory,
`UX_EVIDENCE_ENV=local` (or `dev` or `stage`), `E2E_BASE_URL` to the public website and
`E2E_ADMIN_URL` to the admin URL ending in `/admin/`. Run from `frontend/`:

```sh
UX_EVIDENCE_DIR=tmp/e2e/ux-765 UX_EVIDENCE_ENV=local \
  corepack yarn e2e --project=admin --no-deps native/media.spec.ts
```

Evidence mode reads the matching admin from the git-ignored repository-root `.accounts.json`
(`{version: 1, accounts: [{id, environment, label, username, role, password}]}`, role `admin` or
`ROLE_ADMIN`). It refuses other environments. Never pass credentials as command arguments.
The journey runs at 390 and 1440 px in light and dark. Each admin/site step writes a masked
`<nn>-<step>-<width>-<scheme>.png` and appends `step | action | visible result` to `steps.md`.
All evidence tests and variants reuse one worker-local session held only in memory, with the
`/api/me` administrator role checked before each test. Cleanup retries an unauthorized request after
signing in again at most once per cleanup; it still requires the original expected statuses.
Sign-in fields and the user menu are masked; traces, video, automatic screenshots and the failure
page snapshot in `error-context.md` are disabled. The journey keeps the QA account
and restores its language preference even when folder cleanup fails. It removes
only this run's content. Evidence mode starts no browser or server unless native
stack flags were explicitly enabled.

The media, release and publication journeys record successful creation responses
by ID before returning them to the browser. The browser context keeps recording
while the page releases delayed uploads and removes its routes. A serial journey keeps these IDs across
phases until completion or failure. Cleanup never searches by title or file name
and never confirms recursive folder removal on a shared installation.
Even the empty folder dialog sends a recursive request. Shared runs cancel both
previews and move only the recorded image back for the bulk checks. Teardown
uses nonrecursive deletion, so a new child keeps its ancestors in place and
reports a cleanup conflict. Only disposable native runs without evidence
confirm deletion and check restoration from the removed folder.

Media deletion journeys and owned-asset teardown move normal files to Trash first, read the resulting version, then permanently delete only those owned files. Coverage includes the read-only trash viewer, single-file confirmation texts, editor notices, authorized private previews, closed public delivery, picker exclusion, duplicates, retained storage and folder refusal.

## Visual screenshots

Use `expect(await alignedSection(locator)).toHaveScreenshot(...)` for every part of a page so fractional heights above it cannot change the starting pixel.
Whole-page captures use `expect(page).toHaveScreenshot(...)` directly.

For public style guide screenshots, use `waitForHydratedPicture(page)` to check the skip link and main content without moving focus. Wait for fonts before capture. After opening a dialog, pass its CSS selector as the second argument to check that the dialog is open and both it and its panel have positive client dimensions. Keep the actual size assertions separate so an incorrect layout still fails.
