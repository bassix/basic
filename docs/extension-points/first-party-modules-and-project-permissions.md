# First-party modules and project permissions

Every starter module has a context in `frontend/libs/core/contexts/<id>/`. The context owns its
API clients, lazy admin screens and public pages where applicable. In `descriptor.ts`, export
`registration` with the module and its registry order, for example
`export const registration = { order: 20, module: mediaModule };`. The sidebar still uses the
module's own `slot` and `order`. A nested module declares its parent's context folder in
`parent` and the parent exports a factory that takes the child. Run `yarn tokens:build` in
`frontend/` to regenerate the registry. The admin app builds routes, navigation, palette entries, settings
links and dashboard permissions from that registry. Blog shares the Content home. The manifest
ids `pages`, `admin` and `email` map to Content, Accounts and E-mail. Existing sidebar ids remain
stable for saved preferences. The app supplies project block providers through lazy editor adapters.
Public route collections live in `module.ts`. Import through the context index or a published subpath
in `frontend/tsconfig.json` to keep admin and public bundles separate.

Contact, Comments and E-mail register counts through `ADMIN_NAV_COUNTS`. The backend definition
for Contact lives in `Core/Contact/Module/ModuleDefinition.php`.
Contact reads its own module settings, adapts the verified inbox and accepted mail references in
`Infrastructure/Mail` and handles `StaffAccessRevoked` inside the account transaction.

The starter's `backend/config/modules.yaml` is the module manifest. It references the existing permission catalogue
constants and declares contexts, defaults, route prefixes and scheduler tasks. Privacy fragments, templates and fixtures
remain optional metadata for later packages. Each module's `ModuleDefinition` declares its kind: Website, Accounts (admin), Content (pages), Media and E-mail are `kind: 'platform'` and always active; the manifest records `available`, `default` and optional `services`.
Contact and blog are optional and default on. Newsletter and statistics are also switchable and keep their existing
`default: true` in v3.3; AI follows in v4. Counting follows the Statistics module in **Modules**.

A build-out can append [external services](../module-services.md) in `backend/config/project/modules.yaml`. It can override availability and defaults as follows.

```yaml
modules:
  newsletter: { available: false }
  statistics: { default: false }
```

Switching a starter module off this way does not turn the inherited backend tests red (#2111): in the `test`
environment (only there, `Kernel::modules()`, guarded by `KernelModulesTest`) the Kernel gives the starter's modules the
starter manifest's `services`, `available` and `default`, in both directions, whatever this file says; a project's own `project_*`
modules stay as declared. Order in `test`: the starter manifest, the project file (project modules only), then
`APP_MODULES_OVERRIDE`, which applies last. In `dev` and `prod` the project file is honoured exactly.

Inherited Playwright journeys use the running installation (#2116). For `newsletter`, `statistics`, `contact`
and `blog`, the shared checks distinguish the starter from a build-out by the project root file
`.starter.lock`. In a build-out, a case that requires an unavailable module reports `module unavailable: <id>`. A mixed journey still checks the applicable routes. The starter fails
on the same missing precondition. A failed request or malformed module catalogue also fails the test.

Use `requireModules` from `frontend/e2e/helpers/modules.ts` for a public case that needs an active module.
It checks the effective list from `/api/site`, which cannot distinguish an inactive module from an unavailable
one. To exercise a switchable module such as statistics even with `default: false`, use `withActiveModule`
with an authorised admin client. It checks availability, enables the module for the journey and restores
the previous active flag in `finally`. Handle the unavailable branch explicitly in mixed journeys.

Keep `customers` available for the full inherited browser suite. The native customer account journey needs
to switch that module itself. Issue #2511 tracks the Identity journey for installations without it.
The German nightly run with Newsletter unavailable still has open failures (#2568).
Visual references belong to the starter and remain outside this guarantee.

Tests of your own that need a starter module in another state than the starter's: `ModuleStates::save()` switches an
available module on or off; a gate built from `StarterModules::configured()` has the state your module file configures
(for example a module you made available, or one you switched off); `APP_MODULES_OVERRIDE` sets it for a whole run. The
conformance example shows the second way. `ModuleOffContractTest` is not such a test: it switches every module off itself
and only reads module ids, routes and actions from the manifest.

Comments remain unavailable/off until step 6 of issue #1968. An isolated v4 demo or a build-out explicitly
sets `comments: { available: true, default: false }` in this project manifest and keeps Blog active.
The Content settings module switch uses the same module command, with `confirmPrivacy: true` for activation;
it does not change the manifest. See [moderated comments](../comments.md) for settings, translated mail,
privacy templates and explicit demo loading. An operator's own privacy policy is never rewritten.

Unknown module ids, unknown fields and non-boolean values fail the container build; core modules cannot be disabled.
Active means available and the stored operator choice, falling back to the manifest/project default when no choice exists.
The Admin-only `GET /api/admin/modules` and `PUT /api/admin/modules/{id}` (`{"active": false}`) read and persist choices.
Core writes and unmet activation prerequisites return 409 with the fixed
[module-switch prerequisite codes](../api/topics/module-switches.md); unknown or unavailable modules return 404.
Gated modules retain their data and stop their features
and module-owned new sends (already queued contact notifications and replies continue). Core migrations always create
every module's tables; activation runs no migration. The upgrade preserves
used newsletter and statistics modules with explicit active rows.

Data-protection duties are an exception to R-42-02 (#1487): lookup, access/export, erasure, retention purges, unsubscribe, preferences and
confirmation keep working while a module is off, including when the project marks it unavailable. The manifest's
`exempt` list contains regular-expression `pattern` values and explicit HTTP `methods`. `ModuleGate::allowsPath`
checks these before the owning module's route prefixes; exemptions bypass only the module gate, never token validation,
same-origin checks or authorization. Newsletter exempts exactly:

- `GET`/`HEAD`/`POST /newsletter/unsubscribe/{token}`, including the RFC 8058 one-click target;
- `POST /api/newsletter/unsubscribe`, `/api/newsletter/preferences`, `/api/newsletter/preferences/read` and
  `/api/newsletter/confirm`;
- `GET /api/admin/newsletter/subscribers` for lookup/search, `GET /api/admin/newsletter/subscribers/{id}` for detail
  and `GET /api/admin/newsletter/subscribers/{id}/export` for the individual access export;
- `DELETE /api/admin/newsletter/subscribers/{id}` for erasure, with no descendant paths or other methods.

The confirmation website page belongs to SSR, so no backend GET exemption is needed; it confirms through the POST API.
The manifest's `always_actions: [newsletter.subscribers.read, newsletter.export, newsletter.erase]` preserves those
actions only when the account already holds `always_actions_requires: newsletter.erase` (Admin in the starter).
This prerequisite is a retained module action; it grants nothing new and does not affect public token routes. Other newsletter
actions, signup, subscription, public lists, bulk CSV export, imports, editing and campaign routes stay disabled.
`PurgePendingSubscribersTask` keeps enforcing the 14/7/56-day pending-signup retention in
every module state. It is intentionally outside the manifest's gated scheduler tasks. `app:newsletter:replay-erasures`
always replays the private ledger after restore and still fails if the ledger is unavailable or invalid. Newsletter
retention infrastructure has no module gate.

Contact uses the same exemption mechanism: `GET /api/admin/contact-requests` (lookup/search),
`GET /api/admin/contact-requests/{id}` (detail/access), `GET /api/admin/contact-requests/{id}/conversation`,
`GET`/`HEAD /api/admin/contact-requests/{id}/attachments/{attachmentId}` (individual access downloads) and
`DELETE /api/admin/contact-requests/{id}` remain available while off.
The manifest's `always_actions: [contact.read, contact.delete]` retains existing grants only for accounts with
`always_actions_requires: contact.delete` (Admin in the starter). Contact service staff with `contact.read` alone get
403 on these exempt operations. Conversation reads include the stored replies and notes for data-protection access
without restoring `contact.reply` or enabling writes.
Authentication, authorization and
same-origin checks still apply. Its daily spam retention, hourly pending-attachment cleanup and deletion-ledger
replay/reconciliation are never gated. `/contact`, the public contact API, editing, sending replies, uploads, staff and import-status
endpoints return 404 while off. Already queued operator notifications, visitor confirmations and replies continue;
the send handler's module hold is deliberately newsletter-only. Contact reply import is a gated scheduler task: while
off, mail stays in the mailbox and the IMAP cursor is untouched; reactivation resumes from that cursor.

Blog gates are kind-aware in legacy and v4 content. Switching Blog off hides public articles,
Blog/News listings, their taxonomy surfaces, feeds and sitemap entries, and refuses ordinary Blog
operations. Core Pages and shared Content CRUD, structure and publication remain available under
their existing permissions. Legacy Pages retain assigned terms when ordinary edits omit those fields;
switching Blog off neither unlinks nor deletes them. Retained-data legal disclosures and the existing
authorized privacy exceptions remain available; they grant no new permissions.

Messenger's module-off behavior holds work rather than dropping it:

- `SendMailIntentHandler` re-releases pending newsletter campaign, test and confirmation intents after 60 seconds,
  logging `result: module_off`. Each acknowledged job has a delayed replacement; it consumes neither an attempt nor a
  new send-budget charge. Reactivation resumes normal sending and consent checks automatically. Terminal intents keep
  their usual handling. `QueueBacklog::queued()` excludes queued newsletter intents while the module is off, including
  those whose worker has not yet observed the switch, so `BudgetCheck` and `MailAdmission` preserve contact/system
  capacity. Reactivation includes them in admission accounting again.
  Holds last at most until the 90-day content retention (from intent creation) cancels the intent and drops its content,
  with the retention run logged; expired mail is never sent after reactivation.
- `ArchiveMailIntentHandler` has no module gate: filing mail already accepted by SMTP continues through the ordinary
  source checks, bounded retries and filing outcomes. It never silently drops a pending archive because a module is off.
- `RestartFailedMailIntentMiddleware` has no module gate: a manual failure-transport retry restarts the failed intent and
  queues a new async delivery as usual. The send handler then holds it while off. Acknowledging the failure entry never
  discards the delivery; it remains queued with a message and resumes after reactivation.

`backend/config/project/permissions.yaml` adds project-only actions to the three fixed, combinable profiles:

```yaml
profiles:
  admin: ["project.records.write"]
  editorial: ["project.records.read"]
  contact: ["project.requests.read"]
```

Unknown profiles, malformed actions and any action already in the starter catalogue fail loudly. This file cannot widen
starter grants, including Admin-only actions. Both project files are optional data files, excluded from container imports
but tracked as container file resources so edits invalidate the compiled parameters in dev.
A build-out's own modules are declared in the same two files: see [Project modules](project-modules.md).

## Public module guards (#1488)

Build-out routes can import `publicModuleActive` from `@basic/api` and compose it in `canMatch`
with their existing guards. For example, `canMatch: [publicModuleActive('contact')]` protects both a
Contact form and its Thanks route before the lazy component loads. Missing or failed `SiteApi` state
fails closed, and off state sets the SSR response to 404 with private, no-store caching. Keep custom
paths, SEO, providers and guards; a build-out without Contact routes need not add them. The updater
preserves project routes: follow [the upgrade instructions](../../UPGRADING.md#contact-routes-2086).
