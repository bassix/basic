# Creating and upgrading a build-out

## [3.12.1] - 2026-12-31

### Mailboxes over IMAP on servers without Docker (#3124)

**Affected installations.** Those without Docker that file copies in Sent or read a mailbox over IMAP. With Docker there is nothing to do.

**Action.** None in most cases. The website finds the command line program of PHP by itself. Set `PHP_CLI_PATH` to its full path in the environment of PHP-FPM and of the worker only if it lies in another folder than the PHP of the web server, or if the web server has `open_basedir` and several versions of PHP share the folder.

If the IMAP check said before that this server cannot limit the wait for the mail server, repeat it after the update. Mails whose copy shows **Copy not saved** in the outbox can be filed with **Save the copy again**.

**Verify.** Run `php bin/console app:mail:check` with the PHP and the user of the worker; it says `IMAP on the command line (worker): OK.` or names what is missing. Then open **E-mail › Settings** and choose **Verify IMAP**; it lists the folders.

## [3.12.0] - 2026-12-31

### Name your Git server and your image registry (#1997)

This concerns every project that uses the scripts for Gitea or the prebuilt job image. The starter can be published now, so the address of our own server is no longer built in.

1. Before you adopt the release, set two repository variables: `CI_JOB_IMAGE` to `true`, and `CI_IMAGE_REGISTRY` to the host name of the registry that holds the job image, without `https://`. A project needs both. When one of them is missing, the jobs run on the stock images. They take longer there, and `Tooling · Tests` turns red, because its stock image installs an older PHP than the scripts need. The job image has a new tag. Build it, or make sure that your runners can pull it ([Job image](docs/ci.md#job-image)).
2. Check that `GITEA_URL` in the `.env` of your checkout holds the address of your Git server. Set it if it is empty or missing. Do the same where the scripts read their settings from the environment, for example in a job of your own. `bin/status.sh` reads only exported variables.
3. If a person with a login other than `bassix` reserves pull requests for a manual review, set `AI_REVIEW_HUMAN_APPROVERS` to the logins, separated by commas.
4. Leave the remote `upstream` of your project as it is, also when the starter is public at <https://github.com/bassix/basic>. That repository will have a history of its own, and an update from there would fail, because the two share no commit.

**Verify.** `make doctor` lists `GITEA_TOKEN` and `GITEA_TOKEN_CODEX` and prints no line that begins with `SKIPPED`. `bash -c '. bin/lib/common.sh && gitea_api GET /user' | jq -r .login` prints the login of your bot. In the next pipeline the log of a job names your registry when it pulls the image.

### Back up and restore with v3.12.0 (#2978)

**Affected installations.** Every installation for the version of the tools, and every site with newsletter subscribers for the lists.

**Before the upgrade.** Keep `newsletter-erasures.jsonl` and `newsletter-withdrawals.jsonl` together in the private mail volume. If one of them was lost, recover it before you run `app:seed`, which creates a missing list empty.

**The upgrade.**

1. Upgrade all workers before you reopen the site.
2. Run `bin/backup.sh --container` for a new starting point.
3. With a copy outside the host, keep the first successful receipt of `bin/backup-copy.sh check --erasures`. Leave the private file `.backup-erasures` in the directory of the stack, also at later deployments and when you change the key. Never delete it to clear an error.

**A restore.** Use the restore scripts and the PHP image of the same version, v3.12.0 or later, for every restore, also of a backup from an earlier version.

1. Close the source and stop its workers. In its mail volume, with pipe failures enabled, run `cat newsletter-erasures.jsonl newsletter-withdrawals.jsonl | sha256sum`. If the source never recorded withdrawals and has no such file, run `sha256sum < newsletter-erasures.jsonl`.
2. Check that the command succeeded, and keep the checksum apart from the lists.
3. Give the restore the path of `newsletter-erasures.jsonl` and the checksum (`--newsletter-ledger`, `--newsletter-sha256`). It finds the other list beside it.
4. If a proof is missing and there are subscribers, campaigns stay on hold. Compare the unsubscribes since the backup, then release the campaigns with a reason, as [The host is gone](docs/operations.md#the-host-is-gone) describes.

**A rollback to an earlier version.** Keep both lists and use the recovery tools of v3.12.0 with the former PHP image. If that image cannot take the unsubscribes into account, the restore switches **Newsletter** off. Compare the later unsubscribes before you switch it on again under **Modules**. After the return to v3.12.0 make a new backup as a starting point.

**Verify.** Rehearse on an isolated target with stopped workers, as described under [newsletter recovery](docs/newsletter.md#erasure-ledger-and-restore). A person who unsubscribed after the backup stays unsubscribed. Without `--newsletter-sha256` the site opens with campaigns on hold when there are subscribers.

### Verify off-host backups after seeding (#2983)

If you use an off-host backup target, update the scripts and PHP image together. Run `bin/backup-copy.sh check --read`. If the newest copy lacks proof of schema, migration and base data, run `bin/backup.sh --container && bin/backup-copy.sh copy` on the seeded stack and repeat the check. When the schema of an older copy cannot be verified, only a trial restore proves recovery. Keep the private `.backup-ready` file beside `.backup-copies` on the host. See [installation readiness](docs/operations.md#a-copy-outside-the-host-2626).

### Changed labels and removed translation keys (#3030, #3041, #3058, #3063)

**Affected installations.** Projects with browser tests or texts of their own that quote labels of the starter, and projects whose own code uses its translation keys. Texts under `frontend/libs/project/i18n/` stay as they are. No migration.

**What has changed.** The keys keep their names, only the values are new. The files lie in `frontend/libs/core/i18n/<language>/`.

- **Public website, Dutch:** "verzenden" replaces "versturen", for example "Bericht verzenden", "Link verzenden", "Bevestigingslink verzenden" and "Reactie verzenden". Keys in `core.json`: `contact.form.submit`, `contact.attachments.needsJs`, `contact.attachments.error.busy`, `contact.attachments.lost.text`, `contact.error.failed.title`, `contact.error.expired.text`, `newsletter.signup.error.expired.text`, `newsletter.confirm.text`, `topics.fallback.email`, `auth.forgot.submit`, `account.register.submit`, `account.area.email.submit`, `comments.send` and `comments.failed`. The texts of the contact form without JavaScript follow (`backend/templates/core/contact/texts.nl.html.twig`).
- **All seven languages:** `palette.invite` offers "Invite staff member", `addresses.invalidPhone` also names slashes and periods, and `modules.details.customers.navigation` says "Customers".
- **Administration, one language or several:** the e-mail settings and the outbox (`mail.json`) in Dutch, Polish, Spanish, French and Italian, and many Dutch and Polish labels in `admin.json`.

**Removed** from `mail.json` in all seven languages, because no screen used them:

- `sendingState.` with `queued`, `sending`, `accepted`, `failed`, `cancelled`, `unknown`, `scheduled`, `paused` and `sent`
- `filingState.` with `unavailable`, `pending`, `stored`, `failed`, `unknown`, `storing` and `skipped`

**Action.**

1. List every old and new value: `git diff v3.11.2 v3.12.0 -- frontend/libs/core/i18n`.
2. Search your own tests and texts for the old wording and take over the new one.
3. Search your own code for `sendingState.` and `filingState.`. If you use one of these keys, put the text into a key of your project.

**Verify.** Run the browser tests of the project in every language it offers.

### Tests of the starter in a project, and the minute of the nightly run (#3037)

**Affected installations.** Every project with a repository and runners of its own. No migration, nothing changes for visitors.

**Action.**

1. Give the nightly run a minute of its own: change the line `- cron: '17 2 * * *'` in `.gitea/workflows/ci.yml` to another minute and hour (UTC). `bin/starter-check.sh` accepts this one line and an update keeps it. New projects get theirs from `bin/starter-init.sh`. See [the minute of the nightly run](docs/build-out-guide.md#the-minute-of-the-nightly-run).
2. If you kept a component out of `frontend/libs/project/site.ts` with a second file and `Object.assign(SITE_HEADER, …)`, put it into `SITE_HEADER` again and delete that file. The browser tests of the starter no longer load `site.ts`. Your own must not either: `frontend/libs/project/e2e/home.spec.ts` takes `SITE_DEFAULT_LOCALE` from `../../../e2e/helpers/site-languages` now. Keep `SITE_NAME` and `STARTER_PRESENTATION` as plain literals there.
3. If you changed starter tests because of `app.contact.require_acknowledgement` or own menu entries of `NavigationSeeder`, take the starter's versions again: the test environment gives both the values of the starter. A test of your own that needs your value sets it in its kernel.
4. If your logo is an SVG and `frontend/libs/project/brand/assets/mail/logo.png` is missing, `yarn tokens:build` names the command that puts it there. Commit the file, because the pipeline has no vips.
5. Look into the `set.json` of your content sets: an empty `terms.categories` or `terms.tags` must be `{}`. The loader refuses `[]` now and stops before it changes anything.
6. After a merge by hand (`git merge` instead of `bin/starter-update.sh`), run `bin/starter-check.sh` and remove the files of the presentation it names with `git rm`. It names the version posts below `fixtures/demo/starter` also in a project that never had that folder.

**Verify.** `bin/starter-check.sh` ends with `OK`.

### The export of a customer names what was confirmed (#3050)

**Affected installations.** Projects with a client of their own for `GET /api/admin/customer-records/{id}/export` or `GET /api/admin/customers/{id}/export` with the new customer model, and projects with a section of their own (`CustomerRecords`). The administration of the starter already sends both parameters; `GET /api/admin/legacy-customers/{id}/export` stays as it is.

**Action.** Read the customer first (`GET /api/admin/customer-records/{id}` or `GET /api/admin/customers/{id}`) and add `?version=<version>&scope=<kind>` from that answer: `version` is its field `version`, `scope` is `company` for a company and `person` for a private customer. Without them, or with another value, the answer is 400. If it is 409 `version_conflict`, somebody has changed the customer or its kind: read it again, show it again and ask again. Neither answer spends an export. The new file of one contact person, `GET /api/admin/customer-records/{id}/persons/{personId}/export`, takes `scope=contact_person`. In `export()` of an own section, compare `$since` with the moment a record was created, never with its last change, and leave out what has no such moment.

**Verify.** The export answers 200 with the version just read, 400 without parameters and 409 with an older version. See [Data export](docs/api/customer-administration.md#data-export).

### Check the order of the languages (#3053)

The order of `SITE_LOCALES` in `frontend/libs/project/site.ts` is now the order of the site. Until v3.11 the starter sorted the languages itself, always as `en`, `de`, `pl`, `fr`, `es`, `nl`, `it`. A site with `['de', 'en']` therefore showed English first in the language switch and in the tabs of the editors. It now shows German first. Sites with one language and sites that list their languages in the order of the starter see no change.

- Every editor with language tabs opens in the first language of the site. The editors of pages and contents and the details of a media file opened in the language of the administration until now. A language in the address wins (`contentLocale`), as the link "Edit this page" of the website sends it.
- To keep the old order everywhere, write `SITE_LOCALES` in the order of the starter, for example `['en', 'de']`. The default language stays the one of `SITE_DEFAULT_LOCALE`.
- To keep it only in the language switch of the website, set `languageOrder` in `SITE_HEADER`, for example `['en', 'de']`. A list that is already set stays in force.

Addresses, texts and stored content do not change. The backend needs no change: `app.locales` must name the same languages, their order may differ. Run the project's own browser tests, because a test that takes the first language tab or the first link of the language switch now finds another language. Renew reference pictures that show the language switch or the tabs.

### The Message-ID carries the domain of your site (#3057)

**Affected installations.** Projects that evaluate the Message-ID of outgoing e-mails, for example in a mailbox rule, a log report, a test or code of their own that compares it with `<id>@basic.invalid`.

**Action.** Expect `<id>@<domain>` with the domain of the sender address. If that is a local or reserved name, the host of `APP_PUBLIC_BASE_URL` takes its place. Only a site without any public name still sends `basic.invalid`. Do not build the Message-ID yourself: read it from the outbox (`mail_intent.message_id`), which now also holds it for account e-mails. To recognise an e-mail of the website without the outbox, use the header `X-Basic-Intent`.

E-mails from before the update keep the old form, also when they are tried again later. Expect both for as long as you keep them. No migration and no new setting are needed.

**Verify.** Send a test message under **E-mail › Settings** and read its Message-ID in the outbox or in the source of the received e-mail. It ends in your own domain.

### "Frontend · Quality" checks the types of the test files (#3069)

**Affected installations.** Projects with Jest specs of their own, `*.spec.ts` below `frontend/apps/` or `frontend/libs/`. The check applies since v3.11.0 (#2805). The notes of that version did not name it.

**Action.** The job "Frontend · Quality" (`bin/check/frontend-quality.sh`) has the step `typecheck:spec`. It runs `tsc -p tsconfig.spec.json --noEmit` in `frontend/` over every TypeScript file below `apps/` and `libs/`, the specs included. Jest does not check the types of a spec, so a spec can be green there and still fail this step. Run the command below before you adopt the version and correct what it reports.

**Verify.** In `frontend/`, `corepack yarn tsc -p tsconfig.spec.json --noEmit` ends with status 0 and prints no error.

### Page addresses of a project survive a file change (#3072)

**Affected installations.** Projects that keep the table in `frontend/libs/project/pages/page-slugs.ts` at `globalThis`, so that `make dev` survives a file change.

**Action.** Remove the interim solution: export the plain table and call `definePageSlugs(PROJECT_PAGE_SLUGS)` as in [Adding a public page](docs/extension-points/adding-a-public-page.md).

**Verify.** Run `make dev`, save `page-slugs.ts` again and open a page of the project: it answers 200. After changing an address, restart the frontend container.

## [3.11.2] - 2026-12-30

### Variable fonts of a project need the table STAT (#3065)

**Affected installations.** Projects with a variable font of their own under `frontend/libs/project/brand/fonts/`. Projects that use the starter's Jost get the repaired file with the update and have nothing to do.

**Action.** Run `yarn tokens:build`. If it names a variable font without `STAT`, take the file as its publisher offers it, or subset it again and keep the table, as [Fonts](docs/fonts.md#a-variable-font-needs-stat) describes. Give the repaired file a new name, in `brand.json` as well, because a running Safari keeps a preloaded font without asking again.

**Verify.** `yarn tokens:build` reports `brand: ok`. Open the website and the admin in Safari or on an iPhone: headings and bold text are clearly heavier than running text.

## [3.11.1] - 2026-12-30

### Language of the test browser and own motion frames (#3051)

**Affected installations.** Projects with E2E specs of their own under `frontend/libs/project/e2e/` whose first language is not English, and projects that build an animation with `new KeyframeEffect()` or `new Animation()`.

**Action.** The browser of the journeys now speaks the first language of `SITE_LOCALES` instead of English. A spec that needs another language sets it with `test.use({ locale: 'en-US' })`. Remove workarounds that set the first language by hand.

Move motion into a score where one can express it. For the remaining files add `frontend/libs/project/motion-exceptions.json` with `file`, `issue` and `reason` for each, as the [motion guide](docs/extension-points/continuous-motion-r-93-30-1958.md) describes. The list is temporary until #3052.

**Verify.** Run the E2E journeys of the groups `admin` and `site`, then `bin/frontend.sh lint`.

## [3.11.0] - 2026-12-30

### Mail template paths and status permissions (#2088)

**Affected installations.** Projects with mail template overrides, custom permission catalogues or clients that check mail status permissions.

**Action.** Leave existing flat overrides and their lock entries in place. The report follows each Core leaf into its lowercase context folder. For new copies use the [current template paths](UPGRADING.md#templates-and-override-reports). Keep only one project copy per locale and format. The base layouts and partials have not moved.

Replace `mail.status.contact` with `mail.status.read.service` and `mail.status.news` with `mail.status.read.editorial` in custom grants and checks. Keep `mail.outbox.read`. Review each module's `statusMail` declarations before extending either audience.

**Verify.** Run `bin/starter-check.sh --overrides` and review each move before confirming. Preview an overridden mail in both formats. In Outbox verify that contact service sees contact mail without assignment notices and editorial staff see only comment notifications.

### Confirm project modules that gain a privacy fragment (#2130)

All installations must run the core migrations before starting the updated application and restarting workers. The migration adds a confirmation flag to the module state. Existing choices for modules without a fragment still apply.

If a project module changes from `privacy: none` to `privacy: fragment`, follow the [project module instructions](docs/extension-points/project-modules.md#project-privacy-sections) and rebuild the container. In Modules, verify that the module is off even if it was previously active. Review the text and provider hosts, confirm activation and reload Modules. Check that the module is on and its section appears in the privacy policy in each offered language.

Update the installed deployment wrappers and libraries before deploying the first release with fragment support. Custom clients must return `disclosure.version` as `disclosureVersion` on activation. Reload and review the disclosure if the version changes.

The host deployment clears obsolete confirmations after a successful switch in either direction. Retire removed services and one-off containers before deploying. For custom deployments, wait until the old writers have stopped and the replacement passes health checks. Run `php bin/console app:modules:clear-obsolete-confirmations` in the replacement image. If returning to a release that predates fragment support, run the command in the departing image with `--legacy-release` to clear all confirmations. Keep the newer schema. Verify success before deploying again. If the host reports pending cleanup, follow the recovery instructions in `docs/cd.md` before retrying. Seeding alone leaves old confirmations intact. Repeat the activation check above when restoring a fragment.

### Move custom motion into the score (#2678)

Build-outs with their own animation file or a private import of `MotionState` should remove that file, its lint exception and the private import. Existing scores need no changes.

Keep the complete still drawing in the template. Wrap it in `bx-motion` and give each moving element a `bxMotionPart` matching a score entry. Import `motionScore` from `@basic/components`. For example, a cursor can hold its position between lines.

```ts
const score = motionScore({
  cursor: {
    kind: "keyframes",
    period: 4,
    curve: "step",
    frames: [
      { at: 0 },
      { at: 1, y: 12, scaleX: 0.5 },
      { at: 2, y: 24, scaleY: 0.8 },
      { at: 3, opacity: 0 },
      { at: 4 },
    ],
  },
});
```

For flight, sample each arc into the same list and omit `curve` for linear interpolation. See the [motion guide](docs/extension-points/continuous-motion-r-93-30-1958.md) for units, limits and the public registration function.

Run ESLint after removing the exception. Direct calls to `.animate()`, `new KeyframeEffect()` and `new Animation()` are forbidden in project code.

If a scene cannot be written as a score, because parts move inside moving parts, turn, grow beyond the limits or follow measured text, stay on v3.10 or go straight to v3.11.1. From v3.11.1 on, `frontend/libs/project/motion-exceptions.json` names single files that may use the two constructors, each with a ticket and a reason ([when and how](docs/extension-points/continuous-motion-r-93-30-1958.md)). This is temporary: #3052 lets the starter play such frames, and the list has to be empty again after it.

Run `expectMotionContract(page)` on the hydrated page. Check keyboard pause and resume, resize while paused and the complete still drawing under reduced motion, forced colours and print.

### Recover erasures after host loss (#2754)

Operators with encrypted offsite backups should run `bin/backup-copy.sh --env-file <file> check --erasures` after deployment and every hour. Keep the timer and archive logs independently of the host and share. Check that the timer records an `erasures for restore` line and still checks the archive. Monitor the age of archives and exports separately and allow space for hourly copies. Rehearse [recovery after host loss](docs/operations.md#the-host-is-gone) with the latest logged export and both trusted checksums. Plain `check` remains read only. Preserve `.backup-erasures` in the stack directory. Before the first run, verify the live lists against any previous export because the timer has no earlier record yet.

### Keep maintenance in place during deployments and recovery (#2757)

For hosts using the deployment scripts, route any outer proxy to Caddy over HTTPS. Set `APP_PUBLIC_BASE_URL` to the public HTTPS origin and `NGINX_HTTP_REDIRECT=auto` on the host. A deployment now refuses direct application access on the published HTTP listener. Manually started stacks are unchanged. Check both the requested release and the current one. Automatic rollback can restart the current images. If the current release predates nginx redirect support (starter v3.7.0), first upgrade to an intermediate release with that support under your existing deployment procedure.

Repeat [step 2 of host setup](docs/deploy-host-setup.md#step-2-install-the-scripts) for the installation. Deploy a release containing this change through the pipeline and keep it available. Until a compatible script is present, the updated `again` and `back` commands refuse to start. Older installed scripts can still open the site too soon.

Check that the published HTTP port returns 308 to the HTTPS origin. During a test switch the public HTTPS address must return 503 with `Retry-After: 30` until the checks succeed. Verify that the expected release then answers at `/api/health`.

### Check production mail routing before deployment (#2759)

If the environment file has no `DOCKER_MODE`, setup now assumes production.

All build-outs must synchronize their local and host environment files. Keep a private backup with mode 600. From the new release run `bin/env-check.sh --sync <host-env-path>` and then `bin/env-check.sh <host-env-path>`. Resolve any remaining layout errors without printing values.

1. In production set `DOCKER_MODE=prod` and `MAIL_PERSONAS=0`. Clear old persona addresses and passwords. Setup preserves existing values. Set `MAIL_FROM_ADDRESS` to a sender on your domain and check `MAIL_BOUNCE_ADDRESS` and `MAIL_PUBLIC_REPLY_ADDRESS`.
2. Before upgrading, open Website owner on the running site. Replace reserved contact, system and moderation recipients and sender, bounce and reply addresses. Empty transport overrides inherit the environment. Contact and system each need a monitored recipient. Restrict system notices to trusted staff. Empty moderation uses contact. Replace example.com, example.org, example.net, their subdomains and .invalid. A .test address gives a notice.
3. Leave the new keys `MAIL_INITIAL_CONTACT_RECIPIENT` and `MAIL_INITIAL_SYSTEM_RECIPIENT` empty on upgrades. Both default to empty. Only for a first deployment set one monitored address each, then clear both after success. They cannot correct an existing record.
4. Run `make doctor` for the environment. The production deployment checks stored routing before backup even on retries. Verify `make exec ARGS="php php bin/console app:mail:check"` succeeds after seeding and confirm delivery as described in [Go live](docs/go-live.md).

### Separate sign-ins for Dev and Stage on one host (#2802)

Everyone on Dev and Stage must sign in once again on each installation, including people who chose to stay signed in. Deployment sets `APP_COOKIE_SUFFIX` automatically. No host file edit is needed for deployment. Production keeps its current sign-ins with the empty default.

Before the next local `make up` or `make dev`, sync the new key as described in [the deployment guide](docs/cd.md#host-layout-and-tls). For other installations sharing a host, choose a distinct suffix for each in [the deployment settings](docs/cd.md#host-layout-and-tls). Changing a suffix requires a fresh sign-in.

To verify, sign in to Dev and Stage in two tabs of the same browser. Reload both tabs, then sign out on Dev and check that Stage still shows the signed-in account. Repeat in the customer area if enabled.

### Accented names in MariaDB search (#2880)

There is no migration for existing rows, so if MariaDB misses a name, title or label with a separate accent, enter it again in composed form, save it and check the list and command palette.

Records import stops before saving any records if a composed name exceeds its column limit. Shorten that name on the original site and export again.

In `customers.json`, remove leading and trailing spaces, including nonbreaking spaces, from first and last names of people and registrations. The importer reports the field and stops if it would otherwise trim the name.

### Customer directory and numbers (#2905)

All installations need the three core migrations ending in `144500`, `160000` and `173000` on 2026-12-26.
Stop writes and workers. Take a full backup with the latest erasure ledgers. Apply the migrations in order
on SQLite, MariaDB or PostgreSQL. MariaDB can commit schema changes separately. Keep the site offline on failure.
Do not run records import for this upgrade. Existing accounts stay in Identity.

On your own database server, check the migration role before starting. Replace the example names below.
MariaDB needs the TRIGGER privilege on app_user and customer. With binary logging enabled, ask the
database administrator to check log_bin_trust_function_creators. If it is off, creating triggers also
requires SUPER. The trigger definer must retain the rights to read, insert and update number data.
The trigger definer also needs DELETE on `customer_number_change` when a customer or legacy user is deleted.

```sql
GRANT TRIGGER ON basic.app_user TO 'migrator'@'localhost';
GRANT TRIGGER ON basic.customer TO 'migrator'@'localhost';
```

PostgreSQL needs permission to create functions in the target schema, use PL/pgSQL and create triggers.
The function owner can execute the functions it creates. The application role needs the table rights
used by these functions, which run with the caller's privileges. This includes DELETE on
`customer_number_change` when deleting a customer or a legacy user.

```sql
GRANT USAGE, CREATE ON SCHEMA public TO migrator;
GRANT USAGE ON LANGUAGE plpgsql TO migrator;
GRANT TRIGGER ON TABLE public.app_user, public.customer TO migrator;
```

Run the [collision report](docs/api/customer-administration.md#customer-numbers) and resolve ownership conflicts
before enabling identity changes. Check that the [register checks](docs/records-carry-over.md#customer-numbers-and-recovery)
return no missing assignments. With Customers enabled, find an existing account by number, check its sign-in
and address book, then add a private customer with just a last name. Confirm that no invitation was sent.
Custom clients should use the combined directory and dispatch by owner. No project import paths moved.

For application rollback, suspend customer writes and retain the new schema, triggers and data. A downgrade
cannot discard populated fields. If the database must be restored, follow the recovery instructions above
before restarting workers or reopening the site.

### Menu labels on existing pages (#3001)

On content model v4 (`APP_CONTENT_MODEL=v4`), pages created before v3.11.0 keep their stored menu label when renamed. To make the menu follow the published title, edit the entry in Structure, clear **Label** in each affected language and save. On v3 do not clear it: the label is the name of the page, and an empty one removes the page in that language.

### Check custom fields in content sets (#3001)

**Affected.** Build-outs that added their own JSON members to records under `fixtures/project/`. The loader now rejects unknown fields before replacing records. For example, a project field in `set.json` or in image metadata can stop the load even if the starter used to ignore it.

**Action.** Move project data into a separate file that your project reads. Remove extra members from the starter records and correct misspelled field names.

**Verify.** Load each set on a disposable installation with `php bin/console app:fixtures <set> --force` from `backend/`. Check that the load succeeds and your project still reads its data.

### Leave space for hourly erasure exports (#3001)

**Affected.** Sites running `bin/backup-copy.sh check --erasures`.

**Action.** Leave at least 194 MiB free on the share before each export. This covers all three lists at their maximum size, framing and the safety margin.

**Verify.** Run the timer command and check for both the erasure receipt and a good archive. A successful archive check alone does not confirm an export.

### Allow space for replaced originals in v3.11.0 (#3001)

**Affected.** Unlike v3.10.1, v3.11.0 keeps superseded private image originals until the operator runs `app:media:prune`. No rule deletes them.

**Action.** Allow space for those files. To free it, run `php bin/console app:media:prune --force` from `backend/`; it removes originals that were replaced more than 30 days ago. Files without a known replacement date get a full retention period from the first check.

**Verify.** The command reports the number of removed files and their bytes. A second run reports 0.

### Register writing routes and tables of project modules (#3021)

**Affected.** Build-outs whose modules write through `/api/admin/project/` with a controller of their own, or that have tables named `project_*`.

**Action.** Add each of them to `backend/tests/Project/localized-writers.txt`, one per line with a reason, for example `POST project/services/entries # names without translations`. The generated settings route of a module needs no entry. [Project modules](docs/extension-points/project-modules.md) shows the form.

**Verify.** `vendor/bin/phpunit --filter LocalizedWriterRegistryTest` in `backend/` names every route or table that is missing.

## [3.10.1] - 2026-12-29

### Update or restore a v3.10.0 site (#2996)

**Before updating from v3.10.0.** In the administration, open **Modules** and switch off **Statistics**. While v3.10.0 serves requests, it can still store personal newsletter links during the migration. The migration runs only once. Switch Statistics back on only when all instances run v3.10.1 and the migration has finished.

Pause writes, scheduled publication and workers. Verify a separate backup of the database, media and mail. For SQLite, check that the backup contains the database file the site uses. Keep backups and migrations separate in time. Restore the first remote copy in an isolated stack and check its contents.

**Update.** Deploy v3.10.1 and run the normal database migration. The deployment script runs it automatically. For a local installation, run `make migrate`.

**Allow time for the migration.** The migration reads visitor statistics in batches of 200 rows. The time on your site depends on the number of statistics entries, how many need changing, the database engine and the speed of its storage. Time the migration on a copy of your database before choosing the maintenance window.

**What changes in the database.** The migration combines earlier newsletter links under the corresponding page address in `insights_daily`. It keeps each day separate and counts page visits and missing pages separately. The daily totals stay the same. The personal parts of the links are removed. The database schema and backup format stay the same.

A migration preview counts the statements it would run against the current data. It cannot do so before the statistics table exists. During a real migration, Doctrine may report no queued SQL because the cleanup runs directly inside the transaction. Check the daily totals and the newsletter page addresses after the migration.

**Earlier copies.** Restrict access to earlier exports and backups. Review who could read the statistics and those copies. Cleaning the database does not invalidate a link that someone has already copied. If exposure cannot be ruled out, follow [the newsletter guide](docs/newsletter.md) before resuming delivery.

**Go back to v3.10.0.** Before going back, open **Modules** in the administration and switch off **Statistics**. Version 3.10.0 can store personal newsletter links again. Returning to v3.10.1 does not repeat the cleanup. Switch Statistics back on only when all instances run v3.10.1 again.

Keep the current database, media and mail. On a deployment host, follow [Go back to the previous release](docs/cd.md#go-back-to-the-previous-release). An administrator runs the following command with the environment and stack of the site.

```sh
sudo /usr/local/lib/example-deploy/deploy-admin.sh <environment> <stack> back
```

Choose the previous v3.10.0 deployment and confirm its version. Check `/api/health` afterwards. Running the migration down does not recreate the removed links.

Keep newsletter delivery and scheduled publication paused. Review pending image replacements before restarting workers. An image released while its replacement was being prepared remains available on v3.10.0. That version cannot show the waiting replacement for review. Return to v3.10.1 before editing that image or releasing its replacement.

**After restoring a backup.** Follow the [restore procedure](docs/operations.md) in an isolated stack with workers stopped. Use the application version matching the archive if necessary, then upgrade before opening access.

Before reopening the site, check the following.

- The archive is complete and readable. The restored database, media and mail belong to the intended backup.
- The restored database contains the expected records. For SQLite, check the database file in use.
- No temporary administrator account remains.
- Staff and customer sessions and remembered devices are empty. Clear them before reopening if an older restore tool was used.
- Account erasures have been replayed against the available deletion records.
- Newsletter unsubscribes and topic changes since the backup agree with independent records. Keep delivery paused wherever consent is uncertain.

If a restore cannot be verified, keep the target offline and discard it.

## [3.10.0] - 2026-12-26

### `EmailAddress` moved from Identity to Shared (#2506)

**Affected:** build-outs whose own PHP code uses `App\Core\Identity\Domain\EmailAddress` or `App\Core\Identity\Domain\InvalidEmailAddress`. Find them with `rg 'Identity\\Domain\\(Invalid)?EmailAddress' backend/src/Project backend/tests/Project`.

**Action.** Replace the two names with `App\Core\Shared\Domain\EmailAddress` and `App\Core\Shared\Domain\InvalidEmailAddress`. Nothing else changed: the methods, the normalisation and the exception are the same. The old names remain as aliases of the new classes and are removed in v4.0.0. Until then code that creates an address, takes one as a parameter or catches the exception under an old name works as before.

**Verify.** `make check-fast` is green, and the `rg` command above finds nothing.

### Name the cookie of the customer area in your own privacy text (#2508)

**Affected:** build-outs that keep their own privacy text under `content/project/legal/<locale>/privacy.md` or publish a revision of their own in the administration, and that make the module `customer_account` available and switch it on. The starter does not make the module available, so an installation that leaves it alone has nothing to do.

**Action.** The customer area sets the session cookie `__Host-bx_customer` (`bx_customer` in a development build) when a customer signs in. The seven shipped templates name it in the storage table from this release on. A project text is never changed by an update: add the row from [the browser storage inventory](docs/legal-templates.md#browser-storage-inventory-2106) to each language of your own text before you switch the area on.

**Verify.** Open the privacy page of the website in every language you publish and find `__Host-bx_customer` in the storage table.

### `symfony/http-foundation` 8.1.15 is the lowest version (#2508)

**Affected:** build-outs that keep a `backend/composer.lock` of their own, or that install with `composer update` and a constraint of their own. An installation that takes the lock file of the starter already has 8.1.15.

**Why.** Staff and customer sessions are rows in the database. A request that started before a sign-out or a revocation must not bring the destroyed row back when it finishes. Up to this release the staff session handler did that itself; it now relies on `PdoSessionHandler`, which does it from `symfony/http-foundation` 8.1.15 on. With 8.1.9 to 8.1.14 a late request wrote the signed-out session back. `backend/composer.json` therefore names `"symfony/http-foundation": "<8.1.15"` under `conflict`, so Composer refuses an older version instead of installing it.

**Action.** Take the `conflict` entry with the update. If Composer then reports a conflict, run `composer update symfony/http-foundation` in `backend/` and commit the lock file.

**Verify.** `composer show symfony/http-foundation` in `backend/` prints 8.1.15 or later, and `php vendor/bin/phpunit tests/Integration/Identity/StaffSessionHandlerTest.php tests/Integration/CustomerAccount/CustomerSessionHandlerTest.php` is green: both classes read a session, sign out and let the late write come, and no row may be there afterwards.

### Name the "Stay signed in" cookie of the customer area in your own privacy text (#2509)

**Affected:** build-outs that keep their own privacy text under `content/project/legal/<locale>/privacy.md` or publish a revision of their own in the administration, and that make the module `customer_account` available and switch it on. The starter does not make the module available, so an installation that leaves it alone has nothing to do.

**Action.** A customer who chooses "Stay signed in" gets the cookie `__Host-bx_customer_remember`. It lives as long as the field **Days to stay signed in** under **Settings › Security** says. The seven shipped templates name it in the storage table from this release on. A project text is never changed by an update: add the row from [the browser storage inventory](docs/legal-templates.md#browser-storage-inventory-2106) to each language of your own text before you switch the area on.

**Verify.** Open the privacy page of the website in every language you publish and find `__Host-bx_customer_remember` in the storage table.

### Update the installed deployment scripts (#2768)

For hosts with a forced command, [repeat step 2](docs/deploy-host-setup.md#step-2-install-the-scripts) from the release tag. The wrapper reports the wait and gives the recovery command even when the host script cannot finish. Verify the installed checksums with the probe in step 9. A second request while a deployment holds the lock should report its wait immediately.

Before a build, Docker now needs 5632 MiB free by default. The releases disk also needs room for one more unpacked release. On a shared disk, add both amounts. A host that built with less free space until now will refuse the build from this release on, even with the older installed scripts.

Run `df -h` on the disks that hold Docker data and the releases. Make room or, with a warm cache, lower `DEPLOY_BUILD_MIB` in the host settings to a positive whole number of MiB. Check the free space again before retrying.

### Load-failure import path and beforeunload on guarded project pages (#2807)

This concerns build-outs that import `LoadFailure` directly or define project pages with `confirmLeave`.

1. **Updated `LoadFailure` import path.** The shared `LoadFailure` component moved from `@basic/features/admin-layout/load-failure/load-failure` to `@basic/features/load-failure`. Update any import of `@basic/features/admin-layout/load-failure/load-failure` to `@basic/features/load-failure`.
2. **`beforeunload` handler on project pages with `confirmLeave`.** After an update, an old tab that navigates to a lazy route whose chunk no longer exists loads the wanted page anew. Because the router loads `loadChildren` chunks before running `canDeactivate`, only a `beforeunload` handler protects unsaved input in that case. Add `host: { '(window:beforeunload)': 'unload($event)' }` with an `unload(event: BeforeUnloadEvent): void` method calling `event.preventDefault()` while the page has unsaved changes or an active save to every project page that uses `confirmLeave`.

Check:

- `rg '@basic/features/admin-layout/load-failure' frontend/` prints no matches.
- Every project page using `confirmLeave` or `canLeave()` registers a `(window:beforeunload)` handler.
- The frontend build and unit tests pass.

### Tables with actions use `TableEntryRow`, and lists hold back a click for 0.3 seconds (#2810)

This concerns build-outs with a `bx-table` or a `bx-list-rows` of their own.

1. **Rows with a button, a menu or a selection.** Type them as `TableEntryRow` from `@basic/components`. It requires `selectionId`, the id of the entry, which stands only once in the table. The compiler then names every table where it is missing. Without it, an open menu and the focus go over to whichever entry stands there next. Rows that only show values keep `TableRow`.
2. **Clicks right after a change.** `bx-list-rows` ignores a click of the pointer on a row that has moved less than 0.3 seconds ago. While that lasts, `bx-list-rows` has the attribute `data-settling`. Browser tests that use `test` from `e2e/helpers/browser.ts` wait for it. A test of your own that uses `test` from `@playwright/test` needs the same `addLocatorHandler`.
3. **Entries inside entries.** A plain list in `bx-list-rows` may have a list inside a row. It counts as facts of that row. If its entries have actions of their own, such as the children of a category, put `data-entry` on each `<li>`. Then a click right after a change is held back for them as well, and the focus goes on to the next of them.
4. **Focus in `bx-tabs`.** When the panel with the focus gives way to another one without a click on a tab, for example on Back, the selected tab takes the focus. Before, it was lost. A page of your own that sets the focus afterwards still wins, unless it only does so while nothing has the focus.

Check:

- `rg 'TableRow\b' frontend/libs/project` shows only tables whose rows have no button, no menu and no selection.
- The frontend build, the unit tests and your browser tests pass.

### Repeat the erasure of accounts once if you have restored a backup (#2811)

This concerns you if both are true:

- You have restored a backup into a site that people use, with v3.7.0 up to v3.9.1.
- The site runs on SQLite, or your project has a class of its own that implements `AccountRecords`.

A restore erases again who was deleted for good after the backup. In these releases the account went, but the postal addresses of the customer stayed in the database, and so did the records of your own class. No screen shows them any more.

Do this once after the update, on the host of the site. The site keeps a list of the accounts that were deleted for good, and the command below works through such a list. A restore can leave the site with an older list or with none, so first look which lists there are.

The site can stay open: the command takes the same locks as the deletion in the administration, and whoever is signed in with such an account is signed out. Only right after a restore visitors and workers stay stopped until every list went through.

1. Find the lists. This names the one of the site and the backups in the container that hold one, the newest backup first:

   ```sh
   docker exec <stack>_php sh -c 'ls -l var/mail/account-erasures.jsonl; for backup in $(ls -r var/data/backups/*-backup-*.tar.gz); do tar -tzf "$backup" | grep -q "mail/account-erasures.jsonl$" && echo "$backup"; done'
   ```

   A list of 0 bytes names nobody and counts as missing. The command does not see three other places:

   - The file that you gave the restore as `--account-ledger`.
   - Backups that somebody made on the host with `bin/backup.sh` and without `--container`. They lie in `docker-data/backups` of the checkout, or in the folder that `BACKUP_DIR` names. Put one into the container, then the command finds it: `docker exec -i <stack>_php sh -c 'umask 077; cat > var/data/backups/<name>' < docker-data/backups/<name>`.
   - The list in a [copy outside the host](docs/operations.md#a-copy-outside-the-host-2626).

2. Repeat the erasure with the list of the site, if it has one:

   ```sh
   docker exec <stack>_php php bin/console app:account:replay-erasures var/mail/account-erasures.jsonl
   ```

3. Repeat it with every list that is kept, once for each backup from step 1 that is older than a restore, the newest first. After several restores an older list can name somebody who is neither in the list of the site nor in the newest one. From a backup it goes like this, with the name from step 1 in the last line:

   ```sh
   docker exec <stack>_php sh -c '
     umask 077; list=var/data/account-erasures-kept.jsonl
     if name=$(tar -tzf "$1" | grep "^\(\./\)\{0,1\}mail/account-erasures.jsonl$") && tar -xzOf "$1" "$name" > "$list" && [ -s "$list" ]; then
       php bin/console app:account:replay-erasures "$list"; result=$?
     else
       echo "STOP: no list came out of this backup, nothing was erased with it" >&2; result=1
     fi
     rm -f "$list"; exit "$result"
   ' sh "<backup>"
   ```

   If you read `STOP`, this backup is damaged or holds no list. Go on with the next one from step 1.

The command removes what is left of the accounts in the list and nothing else, so you can repeat it at any time and with every list you find. `0 accounts erased again.` is the normal answer, because the accounts themselves are gone already.

**A missing list does not prove that nobody was deleted.** It is also missing if the site was restored from the archive alone or if its mail storage was lost. If you find no list anywhere, ask whoever looks after the accounts, and look into the logs you have kept for `user_deleted`. Only if nobody was deleted for good, there is nothing to do. If somebody was, the list is lost. Look then whether the person is back under **Customers** or **Users** and delete them again. Addresses without an account show up in no list there, so ask for help with them.

**If your project implements `AccountRecords`:** the replay now calls `erase()` as well, for every account in the list. The account may be gone by then, and the call may come more than once. A class that only deletes its rows by the id needs no change. A class that catches an error in `erase()` and returns has said that everything is gone: let it throw instead, then the replay names it and asks again. Keep no entity and no prepared statement between two calls. Settings of the database connection belong into a DBAL middleware, because the connection can be replaced after a failure. If it fails, the command says so and ends with an error, and the security log names the account and the class. It counts as a failure too if the class leaves a transaction open or schedules a change without writing it.

### Lists of pages, contents and newsletter subscribers count with their filters (#2812)

This concerns build-outs that read these answers in code of their own, or that have a stand-in for one of these APIs in their tests.

1. **`GET /api/admin/newsletter/subscribers`**: `counts` now holds the subscribers per status that match the other filters. The new field `totals` holds all of them, as `counts` did before. Read `totals` where you show key figures.
2. **`GET /api/admin/pages` and `GET /api/admin/contents`** (content model v4): `trashTotal` now follows the search, and for pages also type, category and tag. The new field `activeTotal` is the same number for the entries outside the trash. A second request without filters for the numbers on the tabs is no longer needed.
3. **Stand-ins in TypeScript**: `SubscriberPage` needs `totals`; `PageListPage` and `ContentListPage` need `activeTotal`.

A rule of your own for disabled entries in a `bx-menu-button` can go: the menu draws them.

Check:

- `rg 'trashTotal|SubscriberPage|PageListPage|ContentListPage' frontend/libs/project backend/src/Project` shows every place that reads or builds these answers.
- The frontend build and the unit tests pass.

### Taking the profile Customer away has to be said on purpose (#2828)

**If a client of your own calls `PATCH /api/admin/users/{id}/profiles`:** a request that leaves `ROLE_CUSTOMER` out for an account that holds it is now refused with 409 `customer_access_removal`, and nothing changes. Send `"removeCustomerAccess": true` with the profiles when the customer access is meant to go: the addresses and everything else kept of this customer are then erased for good, as before. While the module Customers is off the request is refused with 409 `customers_module_off`, with or without that member. The profile dialog of the administration asks before it sends the word.

**If you ran v3.7.0 to v3.9.1 with the module Customers switched off:** in these releases the profile dialog did not show the profile Customer while the module was off. Ticking a further staff profile for an account that was staff and customer, and saving, took the customer access away and erased its address book. Unticking a profile, or saving without a change, did not. To see whether that happened, look into the logs you have kept from that time for the entry `profiles_changed` of the security log. On a running container:

```sh
docker logs <stack>_php 2>&1 | grep profiles_changed
```

Each entry with `"result":"success"` names the account in `userId` and who changed it in `actorId`. An account that was a customer before and has no profile Customer now lost its addresses then. They are not in the database any more; a backup from before that day still holds them.

### Undeliverable addresses are blocked from now on (#2835)

This concerns you if the website reads its mailbox (**E-mail › Settings**, incoming mail is verified).

Until now the website overlooked nearly all reports about addresses that do not exist. With this update it reads them, so you will see things that were announced before and did not happen:

- The outbox shows such a mail as undeliverable.
- After two reports about two mails within seven days the address is blocked, and it gets no more mail from the website.
- If five or more of the last 200 newsletter mails come back, and at least 5 % of those sent, the newsletter stops until you resume it. An old list of subscribers can reach this with the first newsletter.

Reports about mails from before the update do not count, even if they arrive later.

After the first days, open **E-mail › Delivery** and read the list under **Blocked addresses**. If an address on it is right after all, select it and choose **Lift block**. Some entries show no address: it belonged to somebody who has another one by now or is gone, and there is nothing to do.

### Heap of the website dev server (#2857)

This concerns developers with a local dev stack whose `.env` is older than this release. `bin/env-check.sh` adds missing keys only, so an existing `DEV_PUBLIC_HEAP_MB=1536` stays. With 1.5 GiB the dev server of the website runs out of memory when a pull changes many files, and the website answers 502 until the container has restarted.

1. Set `DEV_PUBLIC_HEAP_MB=2560` in `.env`.
2. Run `make dev` so that the `node` container gets the new value.
3. Check with `bin/docker-exec.sh --mode dev node printenv DEV_PUBLIC_HEAP_MB`: it prints `2560`.

Nothing changes on a server: production runs no dev server.

## [3.9.1] - 2026-12-25

### Rows with buttons or a menu name their entry (#2797)

This concerns a project with a list of its own that has buttons, a menu or a selection in its rows. The lists of the starter need nothing.

A `bx-table` now knows a row by the id of its entry. Give every row that id as `selectionId`. An id stands only once in a table:

```ts
rows = computed(() => this.bookings().map(booking => ({ selectionId: booking.id, name: booking.title })));
```

A list with a loop of its own around `bx-menu-button` or around buttons has the same fault if it says `track $index`. Track the id there:

```html
@for (booking of bookings(); track booking.id) {
```

Nothing breaks without it. Then a row is known by its place only, as in all releases before, and an open menu or a button with the focus can reach the entry below when the list changes.

The focus changes as well. When an entry leaves a `bx-table` with ids while the focus is in its row, the focus goes to the selection or to the link in the first cell of the entry that stands there then. Before, it stayed on the button at the same place. A table that has neither a selection nor such a link sets the focus itself after an action.

Check it like this:

1. Open the list with at least three entries and slow the network down in the developer tools of the browser (for example "3G").
2. Remove the first entry with its own action, for example "Move to trash".
3. Open the menu of the next entry at once, while the list is still loading.
4. Wait until the first entry has gone, then choose an action. It reaches the entry for which you opened the menu.

The menu may close when the page scrolls because the list has become shorter. That is as it should be: open it again.

## [3.9.0] - 2026-12-25

### The deployment host fetches the commit itself (#2095)

This concerns everybody who deploys with `cd.yml`, `release.yml` or `production.yml`. The job no longer sends an archive. It names a commit, and a script that belongs to root fetches it from the Git server, checks its origin and deploys it.

**Dev and stage: nothing breaks with this release.** A host with the entry point of v3.8.0 or older or with a general shell is still served, and the job log shows a `WARNING`. Both work until v4.0.0. That release removes them: then the deployment ends red and the running site stays as it is. Until then the administrator of the host follows [Move an existing stack to this set-up](docs/deploy-host-setup.md#move-an-existing-stack-to-this-set-up). In short:

1. Let dev and stage deploy this release the old way once.
2. Create a new account and a new key. Never use the login of a person.
3. Install the scripts. Write `dev.conf` and `stage.conf` together, because both environments use the same key. The keys `PRIVILEGED`, `DOCKER_HOST` and `ARCHIVE_LIMIT_MB` no longer exist.
4. Move each stack out of `/home` with `deploy-admin.sh ... adopt`. The site is down until the deployment that follows. Plan an hour.
5. For a private repository store a read-only token for root.
6. If you use the persona mailboxes, install `bin/deploy-persona.sh` with its own `sudo` rule and call `bin/mail-accounts.sh` with `--installation` ([Operator access is separate](docs/deploy-host-setup.md#operator-access-is-separate)). The SSH user no longer owns the `.env`.

**There is time.** The move (`adopt`) is tested with stand-ins, power failures included, and not yet on a real server. If you are not in a hurry, wait until the release notes of a later release say that it has been done there.

**If you go straight to v4.0.0 from a release before this one,** there is no overlap: move the host in the same hour in which you adopt it.

**Production** works only with this set-up, and on a machine without a dev or stage stack ([cd.md](docs/cd.md#set-it-up-once)).

What behaves differently:

- Running the deployment job again for a commit that already runs does nothing on a new host. After a change of the `.env` use `deploy-admin.sh <environment> <stack> again`; `bin/mail-accounts.sh` asks for the same.
- A deployment writes its output into `logs/` of the stack directory. A cancelled job or a lost connection no longer stops it or closes the site.
- A backup that was killed leaves nothing any more: the next one removes the rest. Hidden entries `.work.*` and `.part.*` of older releases stay in the backup directory; remove them by hand if no backup is running. The same holds for directories `.backup-*` beside a SQLite database; every backup names them, because they may hold a copy of the database.
- A value of your own for `CADDY_SITE_ADDRESS` must name `127.0.0.1:8443`. Without it a deployment that needs the maintenance page stops before the migration.
- Dev and stage are refused on a machine with a production that somebody set up by hand, unless `prod.conf` accepts it.
- Stage refuses a release that is not on `main` or that does not contain the running release. If stage runs a tag outside `main`, bring that commit to `main` before you move the host.
- Production never removes a backup of the last 14 days, even if `BACKUP_KEEP` is smaller. Check the free space of the data volume if you deploy often. The new setting `BACKUP_KEEP_DAYS` changes the days.
- Dev and stage (`DOCKER_MODE` `dev` or `staging`) keep the newest five backups instead of 14. The first backup after the update removes nothing and lists in its log what goes; **the second one removes it**. From then on every backup removes only what the one before has listed. If you want to keep more there, set `BACKUP_KEEP` in the `.env` of the stack before that, or copy the archives away.
- `worker` and `media-worker` stop during every backup and start again afterwards. A deployment and a backup that starts on the host wait for each other. If your timer runs `bin/backup.sh --container`, let it run from the `current` release, so that it knows this lock.
- During a backup saving media, pages and articles answers 503 `storage_busy` after five seconds; before, the request waited for the end. If you call the API yourself, repeat after the time in `Retry-After`.
- `CADDY_CONFIG_FILE` is a new key of the `.env`. Leave it empty: a deployment fills it itself. `bin/env-check.sh --sync <env-file>` inserts it.
- Caddy goes on running during a deployment. The first deployment after the update still replaces all containers together, once.
- While containers are replaced the site answers 503 with `Retry-After`, no longer 502; below `/api` as problem JSON with the code `maintenance`.

**Build-outs with migrations of their own:** `bin/check/breaking-migrations.php` now fails for a migration that removes, renames or narrows something and is neither listed in `backend/migrations/<engine>/project/needs-maintenance.txt` nor explained with a comment `// Harmless for the previous release: <reason>`. Go through your existing migrations once. After a listed migration has started, a failed deployment keeps the site closed until it is repeated or the backup is put back ([docs/cd.md](docs/cd.md#after-a-failed-breaking-migration)). A revert of such a release keeps the migration and its line, otherwise the deployment refuses it ([docs/cd.md](docs/cd.md#go-back-to-the-previous-release)).

### Production sends Strict-Transport-Security on every page (#2142)

This concerns every stack with `DOCKER_MODE=prod` that is reachable by visitors. So far only the contact page sent the header; now Caddy sends `max-age=31536000; includeSubDomains` on every answer. A browser that has seen it refuses plain HTTP for this host and all its subdomains for one year, and you cannot take that back quickly.

Before the deployment:

1. List the subdomains of the public host. Each one that people open in a browser must answer over HTTPS with a valid certificate.
2. If one does not, set `HSTS_POLICY=host` in the stack's `.env`: the header then covers the public host only.
3. If your outer proxy sets the header itself, set `HSTS_POLICY=off`, or let the proxy replace the upstream header.
4. If you notice later that a subdomain is unreachable: `off` does not help, because browsers keep the policy. `host` frees the subdomains at a visitor's next visit, `HSTS_POLICY=clear` makes browsers forget the policy altogether.
5. A preview stack that you start yourself with `DOCKER_MODE=prod` counts as production. Set `HSTS_POLICY=off` there.
6. Run `bin/env-check.sh --sync <env-file>`: the key is new and may stay empty for the default.

Dev and stage of the pipeline send no such header any more, also not on the contact page, and ignore a value in their `.env` with a notice. A stack that you start yourself in the mode `dev` or `staging` sends it only if its `.env` holds a value.

Check: `curl -sD - -o /dev/null https://<public-host>/ | grep -i strict-transport-security` prints exactly one line with the chosen value.

The production target itself is optional. Nothing changes until the repository sets `DEPLOY_ENABLED_PROD=true`; the set-up is in [docs/cd.md](docs/cd.md#production-2142).

### Percent signs in a database address are written once (#2283)

This concerns installations that set `DATABASE_URL` or `LOCK_DSN` by hand and wrote every percent sign of an encoded password twice (`%%40`) as a workaround. The Docker stack derives both values and needs no change.

Write the address in plain URL encoding, for example `%40` for `@`. The only placeholder that is still replaced in these two values is `%kernel.project_dir%`. Every other percent sign must start an encoded character. A doubled sign (`%%40`) and another placeholder such as `%kernel.environment%`, `%env(NAME)%` or `%database_name%` are refused and the application does not start. For SQLite it would otherwise open a new, empty database file under the literal name, and the site would look like a fresh installation. Write the name out, for example `var/data_prod.db`.

Check: `/api/health` reports `"database":"ok"`.

### Links inside the media and the mail storage (#2284)

`bin/backup.sh` refuses a link, a special file and a name with control characters inside the storage, and a deployment does not start its migration without a backup. The application never served such an entry. Look for one on the host before the update, with the paths of `MEDIA_VOLUME_PATH` and `MAIL_VOLUME_PATH`, or inside the php container:

```bash
docker exec <APP_NAME>_php sh -c 'cd /var/www/html/backend/var && LC_ALL=C find media/ mail/ \( ! -type f ! -type d -o -name "*[[:cntrl:]]*" \) | cat -v'
```

No output: nothing to do. Otherwise look where each entry points, move it out of the storage, and copy the content in its place if it belongs there. The storage folder itself may be a link, see "Storage behind a link in a release layout" in `docs/operations.md`.

### Your own operations scripts live in `bin/project/` (#2285)

This concerns build-outs that keep their own scripts (backup hooks, deployment helpers) somewhere in the repository.

1. Adopt this release first. The boundary comes from the adopted starter commit, so `bin/starter-check.sh` accepts the folder only afterwards.
2. Add one line to the project's `.gitattributes`: `bin/project/** merge=ours`. New build-outs get it from `bin/starter-init.sh`.
3. Move the scripts to `bin/project/` and change the callers on the host (timers, documentation).

Check: `bin/starter-check.sh` ends with `OK`, and no script of the project is left elsewhere in `bin/`.

### No alt text from a file name, documents linked by id (#2598)

#### Content sets: every picture needs an alt text in its sidecar

The pictures of a content set are concerned as well. One without an alt text in its `.json` sidecar is loaded but no longer released, so it is missing on the page, and the import does not stop. Look through the sidecars before the update.

#### What else changes

No migration. One step to take before the update if a publication is scheduled. Three things change behaviour.

**Before the update: describe the pictures a schedule uses.** A publication that releases a picture without an alt text is refused from now on: at the due time nothing is published, the language goes back to draft, and the failure is shown only to who opens the entry. This also hits publications scheduled before the update. [`docs/media.md`](docs/media.md#pictures-that-a-schedule-uses), "Pictures that a schedule uses", has a query for each database that lists them. Run it on the database of the old version, open each picture in the media library and write its alt text.

**An image needs an alt text before it is released.** Until now the upload wrote the words of the file name into the alt text, and a release wrote them again when the field was empty. Both stopped. An image without an alt text in any language is not released: `POST /api/admin/media/{id}/release` answers `422` with the violation `alt` / `alt_missing`, the bulk release fails that file with `alt_missing`, and the publish dialog names the image. What to check in a build-out:

1. **Scripts that upload and release through the API.** Send an alt text first: `PATCH /api/admin/media/{id}` with `{"version": n, "alt": {"en": "..."}}`, then release with the new version.
2. **Own content sets.** A picture takes the alt text of its sidecar (`metadata.alt`) or of its content (`imageAlt`). The loader no longer makes one up from the title or the file name. A picture without one is loaded, stays unreleased, and the report of the load names it (`Media <id> has no alt text and was not released.`); a page that uses it goes public without it. Give every picture an alt text in each language of its content.
3. **Own tests.** A test that uploads a picture and expects an alt text, or releases it at once, needs the alt text set first.
4. **Own PHP code.** `App\Core\Media\Application\MediaDefaultAlt` is removed; `MediaDefaultTitle::fromFilename()` still gives the words of a file name. `MediaPublicName::stored()` is now `MediaPublicName::suggest()`. `DoctrineMediaRelease` and `DoctrineMediaPublication` lost their last optional constructor argument `SiteLanguages`. `DemoMedia::ensure()` lost the argument `releaseDefaults`. An own `MediaReferences` needs the new methods `publicDocuments()` and `publicState()`. `CampaignImages` has a new required constructor argument `MailMarkdownRenderer`, and `RunCampaign` a new one `CampaignImages`.

**Alt texts that exist stay.** Nothing is removed or changed by the upgrade. A picture whose alt text is its file name keeps it, stays public and can be released again. The detail view of such a picture says "This alt text is the file name". To list the public pictures whose alt text was never edited, compare the alt text with the title the upload wrote from the same file name. Put the default language of the site in place of `en`:

```sql
-- MariaDB
SELECT id, filename, JSON_UNQUOTE(JSON_EXTRACT(alt, '$.en')) AS alt_text FROM media_asset
WHERE kind = 'image' AND NOT trashed AND released_profile IS NOT NULL
  AND JSON_UNQUOTE(JSON_EXTRACT(alt, '$.en')) = JSON_UNQUOTE(JSON_EXTRACT(title, '$.en'));

-- PostgreSQL
SELECT id, filename, alt->>'en' AS alt_text FROM media_asset
WHERE kind = 'image' AND NOT trashed AND released_profile IS NOT NULL
  AND alt->>'en' = title->>'en';

-- SQLite
SELECT id, filename, json_extract(alt, '$.en') AS alt_text FROM media_asset
WHERE kind = 'image' AND NOT trashed AND released_profile IS NOT NULL
  AND json_extract(alt, '$.en') = json_extract(title, '$.en');
```

The query also finds a picture whose editor chose the same words for title and alt text, and it misses one whose title was edited afterwards. Read the list; it is a starting point. The media library has no filter for these pictures.

**A document is linked by its id.** A text of a content and the body of a newsletter take `[label](media:<id>)`. Texts and newsletters that hold a full document address are not rewritten and keep working. A content set that is loaded from now on stores `[label]({{document:<name>}})` as `media:<id>`; a placeholder anywhere else still becomes the address. A build-out with an own Markdown renderer for contents must resolve the link itself (`MediaReferences::publicDocuments()`), or its pages show the words without a link, because `media:` is no address the sanitizer lets through.

**An older preview address redirects.** After new previews of a picture were released, its `v1-<hash>` addresses answered `404`. While the picture is released they now answer `301` with `Cache-Control: public, no-cache, must-revalidate` to the released profile. A CDN in front of `/media/` must not store this redirect longer than it stores the one of a renamed file (see the note of #2596).

**A newsletter refuses a `media:` target it cannot read.** Such a link or image was left out of the mail without a word. Saving or scheduling the campaign now answers `422` with `media_link_invalid`: write it as `[text](media:<id>)` or `![alt](media:<id>)` on one line, with at most 500 characters of link text and 200 of alt text. An own `MailMarkdownRenderer` needs the new method `targets()`, an own `BlockMarkdown` or `BlogBody` the methods `documentIds()` and `linksAndCode()`.

**The release inventory needs a description.** `app:media:release-inventory` no longer releases an image without an alt text; its report lists it under `invalid` with `alt_missing`. `MediaAsset::decideRelease()` refuses a first release of a medium without an alt text (image) or a title (document), so own code and test fixtures that call it set one first.

### Records of a live site move to v4.0.0 (#2600)

**Who is affected.** Every build-out whose site already holds enquiries, subscribers, accounts, statistics or settings that were changed in the admin area. An installation with test data only can be rebuilt without this step.

**What to do.** Follow [Records of a live site survive a rebuild](docs/records-carry-over.md). It holds every command for a live site. In short: close the site, stop the workers, make a backup and restore it once beside the site, run `app:records:export`, start the new release without website and workers, let it read the file in a dry run, rebuild with your content set and without accounts, run `app:records:import`, check, open the site, tell your customers. Until the site is open, one command block brings the old site back.

**Before that.**

- Run `app:records:export --dry-run` on the live site early. It lists what moves, what stays behind and what has to be settled first.
- Declare the tables of your project (`migrations/*/project`) as `CarriedRecords`. Otherwise the export refuses and names them. Columns that you added to tables of the starter do not travel: the export names them, and you move their values yourself or accept the loss. Private files that your project stores in a place of its own do not travel: copy them yourself, or declare them as `RecordFiles`.
- Keep `SECRETS_KEY`, `NEWSLETTER_SECRET` and `APP_SECRET` of the live site.
- Bring texts that were edited in the admin area into your content set. Pages, posts and media are not carried over. The same goes for public file names of media (`fileName` in the content set).
- Check your content set: a `project-` receipt, no `activity.json` and no `campaigns.json`. The import refuses an installation that already holds enquiries, subscribers or comments, and one where somebody changed a setting after the rebuild.

**Customers need a new password.** Their name, addresses and comments move, their password does not. With the default setting `Invitation only` they cannot register by themselves. Decide whether you open the registration or invite them, and tell them: the system sends no mail about it. The export prints their number and the current setting, and the guide has a text in English and German. Customers whom staff had invited arrive as invited; send them the invitation again. Switch on the module `Customer account` during the move, it is off in every new installation.

**What else does not come along.** Sessions and remembered devices, open invitation and password links, sign-ups that were never confirmed, former addresses of categories and tags, the addresses of media files, the log files. The output names former addresses of pages, posts and Groups that have no counterpart in your content set.

**How to verify.** In the output of the import, `Written` equals `In the file` in every line, apart from settings of modules the new release does not have. A staff member signs in with the old password. An old address that redirected before still redirects.

### Migrations run before the new release starts (#2602)

This concerns everybody who deploys, and above all build-outs with migrations of their own below `backend/migrations/*/project/`. A deployment used to start the new containers first and migrate afterwards, so visitors met the new code on the old schema. Now the backup and the migration come first and the previous release serves on the new schema until the switch.

Check your next project migrations against three questions:

1. Does every new column of an existing table have a default or allow `NULL`? The previous release does not know the column, so without a default it cannot save rows until the switch.
2. Does the migration remove, rename or narrow something the installed release still uses? Split it: add the new part in one release and remove the old part in the next.
3. Can neither be avoided? List the migration in `backend/migrations/<engine>/project/needs-maintenance.txt` ([docs/cd.md](docs/cd.md#manual-deployment-and-rollback)). Visitors then get a page with status 503 until the new release answers.

Three updates of the starter need care:

- **From a release before v3.4.0:** the migration `Version20261127010000` replaces the column `page_path.entry_id`. It is listed, so the site is closed from the migration to the check of the new release, and there is no way back but the backup. The old Caddy does not know the maintenance page yet: put one on your outer proxy for this one deployment, choose a quiet time and keep the backup at hand.
- **From a release before v3.7.0:** the migration `Version20261217120000` copies the settings of contact, comments, customers, blog and statistics to a new place. A change that somebody saves in the admin area between the migration and the switch is lost. Do not change these settings during the deployment.
- **From a release before v3.8.0:** the migration `Version20261222200100` renames the tables `customer` and `customer_address`. It is listed, so the site is closed for this one deployment as well, and there is no way back but the backup.

An installation with v3.8.0 or later has run every migration that is listed now. Its site stays open, and a failed deployment is rolled back as always.

A backup must finish within two hours, and with the build and the migration within the time of its job: 60 minutes for dev, 90 for stage, 120 for production. The volume with the backups needs room for the archive and an unpacked copy. The deployment now checks the room first and stops before the migration if it is too small.

The deployment itself needs no new setting. The first deployment with this release already uses the new order, because the host runs the script of the release it installs.

### An encrypted copy of the backup outside the host (#2626)

The copy is off until you set `BACKUP_TARGET`. Without it a production deployment prints one more line: the backup stays on this host only.

Two checks are new for every installation, with or without a copy:

- A deployment stops before the migration when a list of erasures in the mail storage is damaged, because the backup made just before could not be put back. The running site stays as it is. The repair is one command: [A damaged list of erasures](docs/operations.md#a-damaged-list-of-erasures).
- A backup and a deployment refuse while a restore was not finished, because erased persons may be back in the database: [A restore was not finished](docs/operations.md#a-restore-was-not-finished).

We recommend the copy for every production. The steps are in [docs/operations.md](docs/operations.md#a-copy-outside-the-host-2626): make a key pair on another machine, mount a directory from another machine, set two values, add a daily timer, and restore once.

Run `bin/env-check.sh --sync <env-file>`: the keys `BACKUP_TARGET`, `BACKUP_PUBLIC_KEY`, `BACKUP_MAX_AGE_HOURS`, `BACKUP_COPY_MINUTES`, `BACKUP_COPY_REQUIRED` and `BACKUP_LISTS_REQUIRED` are new and may stay empty.

The host needs `perl` for the copy. Debian and Ubuntu always have it.

With a copy, a release with a listed migration makes two backups in one deployment. Keep free space for both.

If a script of your own in `bin/project/` already copies the backups, it keeps working.

### Agent log in day folders (#2704)

New entries are written to `ai-log/YYYY/MM/DD/`. No action is needed: every reader still finds the entries at the top of `ai-log/`. Symbolic links in `ai-log/` are no longer read. The job `ai-log` now fails on a name without sender and recipient, such as `20261223-120000-notes.md`. Scripts of your own that list only the top of `ai-log/` no longer see new entries; use `journal_list` or `journal_path` from `bin/lib/journal.sh`.

To sort an existing log, first update every checkout that writes or reads it and restart the control room, because older scripts look only at the top. Then run `bin/ai-log-sort.sh` for the preview. Copy the folder, for example with `cp -Rp ai-log ../ai-log-copy`, and run `bin/ai-log-sort.sh --apply --backup ../ai-log-copy`.

Check that the run ends with "number, size and checksum as before", that a second preview shows "To move: 0" and that the control room shows the same number of log entries and the same token sums.

### The Blog tile of your own start page (#2710)

Affected: a build-out that still shows the start page copied by `bin/starter-init.sh`
(`frontend/libs/project/pages/start/start-page/`) and whose Blog listing is not at `/<language>/blog` in every language,
or that switches Blog off. A build-out with a managed home page has nothing to do.

Copy from the start page of the starter in `frontend/libs/core/pages-default/start/`:

1. In `start-page.ts`, remove your fields `tiles` and `signIn` and your method `address`. Put the fields `site` and `tiles`
   and the method `address` of the starter in their place, below the field `locale`.
2. Add the three imports they need: `toSignal` from `@angular/core/rxjs-interop`, `SiteApi` from `@basic/api`, and
   `catchError` and `of` from `rxjs`. A copy from before v3.8 also imports `administrationSignInAddress` instead of
   `signInAddress`, both from `@basic/templates`. Your other imports stay as they are.
3. In `start-page.html`, replace the block `@for (tile of tiles; …)` with the block `@for (tile of tiles(); …)` of the
   starter.

The address comes from `blog.paths` of `GET /api/site`.

Verify: `yarn build:public` succeeds. Open the start page in every language of your website. The Blog tile opens your
listing; in a language without a published listing it is missing and the other two tiles share the row.

## [3.8.1] - 2026-12-24

### Diagram roles, inherited browser tests and updates without `.env` (#2716)

**1. Diagram roles, missing in the notes of v3.8.0 (#2609).** This concerns every project with its own `design/tokens.json`. With v3.8.0 `yarn tokens:build` stopped with `role "diagram-line" does not exist` until the file named four new colour roles. They are optional now. A role that your file leaves out gets the palette and tone of the starter, in your own colours:

| Role | Light | Dark | Contrast |
| --- | --- | --- | --- |
| `diagram-line` | secondary, tone 50 | secondary, tone 60 | 3:1 on `surface` |
| `diagram-accent` | primary, tone 58 | primary, tone 65 | 3:1 on `surface` |
| `diagram-step` | secondary, tone 49 | secondary, tone 49 | background of `on-diagram-step` |
| `on-diagram-step` | secondary, tone 100 | secondary, tone 100 | 4.5:1 on `diagram-step` |

If you added the roles for v3.8.0, keep or remove them; the values in your file win. Run `corepack yarn tokens:build` in `frontend/` and commit `design/tokens.report.md` if it changed. The build prints one line with the roles your file leaves out and a pointer to this note. The line can also name roles that were optional before, such as `chart-1` or `admin-card`. It asks for nothing: name a role in your file only if you want another colour.

**2. Inherited browser tests.** Remove a local change of an inherited test that you made for `SITE_HEADER.cta.replacesEntry` or for a Blog that is not at `/blog`. The tests now find the way to Contact by its target. They ask your site for the listing that takes a new post, in the order the editor uses, and for its address. Tests of your own can use `followHeader` from `frontend/e2e/helpers/header-link.ts` and `blogAddress` from `frontend/e2e/helpers/managed-pages.ts`. To verify, start a full run of your project.

**3. Updates in a worktree without `.env`.** An update runs the script of the release you come from. To skip the migration in this update already, take the new script first, on the update branch:

```bash
git fetch upstream tag v3.8.1 --no-tags
git checkout v3.8.1 -- bin/starter-update.sh bin/lib/starter.sh
git commit -m "chore(starter): take the update script of v3.8.1"
bin/starter-update.sh v3.8.1
```

Without `.env` the script skips the migration and touches no database. Only the `.env` of the checkout counts: the script ignores an exported `DOCKER_ENV_FILE`, which can name another stack. After the merge, run `make migrate` and `bin/content-upgrade.sh --dry-run` in the checkout that has the `.env` of your stack. A deployment migrates its own database as before.

## [3.8.0] - 2026-12-23

### Runners and required contexts of the pipeline (#1955)

This concerns every build-out that runs the pipeline, most of all one that has few runners or protects `develop` with required contexts.

1. On an ordinary pull request the style guide screenshots now run as `Frontend · Visual library 1/4` to `4/4` on the general runners (`CI_RUNS_ON`, then `ubuntu-latest`), whatever `CI_VISUAL_RUNS_ON` and `CI_HEAVY_RUNS_ON` say. Each part uses the Playwright image with `--ipc=host`, installs the frontend and builds the website. Ask DevOps whether the general runners have the image and the memory for it.
2. An ordinary pull request makes 22 checkouts on the Git host instead of 18, because some jobs run in parts.
3. `Frontend · Visual` runs in full runs only, the library parts on ordinary pull requests only. Gitea takes a skipped required context for a success. If your protection of `develop` requires `CI / Frontend · Visual (pull_request)`, keep it and add `CI / Frontend · Visual library (pull_request)`, the common result of the four parts. The first covers a pull request with the label `ci:full`, the second every other one; with only one of them, the other kind of pull request could be merged although its screenshots failed.
4. Check on the first pull request that changes a component: all four parts and their result are green, and no job waits for a runner.

With a single runner the four parts run one after the other. Each one prepares and builds the website again, so together they take several minutes longer than the one job before. Without project references, or when the pull request changes nothing that the screenshots show, each part ends green before it installs anything.

### Inherited tests with optional modules (#2116)

If your build-out disables newsletter, statistics, contact or blog in `backend/config/project/modules.yaml`, keep that configuration. Run the inherited browser selection against your configured test installation. Keep `.starter.lock` in the project root. The starter treats a missing module precondition as a failure.

For example, with `newsletter: { available: false }`, check the report for `module unavailable: newsletter` on dependent cases and confirm that unrelated cases still run. Review unexpected failures separately. Issue #2568 tracks the remaining German nightly failures. With `statistics: { default: false }`, journeys that switch statistics on restore its previous state. Inherited PHPUnit tests continue to use starter module values in `test`.

The native customer account journey must be able to activate `customers`. Issue #2511 tracks the Identity journey for installations without `customers`. See [module preconditions](docs/extension-points/first-party-modules-and-project-permissions.md) before adapting project tests.

### Heap of the admin dev server (#2317)

This concerns developers with a local dev stack whose `.env` is older than v3.7.0. `bin/env-check.sh` adds missing keys only, so an existing `DEV_ADMIN_HEAP_MB=1024` stays. With 1 GiB the admin dev server can run out of memory when a pull changes many files, and `/admin/` answers 502 until it has restarted.

1. Set `DEV_ADMIN_HEAP_MB=2048` in `.env`.
2. Run `make up` so that the `node` container gets the new value.
3. Check with `docker compose exec node printenv DEV_ADMIN_HEAP_MB`.

Nothing changes on a server: production runs no dev server.

### Rollback exception for customer address books (#2506)

**Rolling back to the previous release requires restoring the backup made by the migration.**
The previous code looks for address books in `customer` and `customer_address`. These names now belong to the new person model. Reverting the application alone breaks address access, export and erasure.

**Before the upgrade.** Keep the pre-migration backup even if Customers is off. Always [restore it into an empty database](docs/operations.md#restore-into-an-empty-isolated-stack-p40-e9) if you roll back.

**During the upgrade.** If deployment fails, `bin/deploy-host.sh` restarts the previous code but leaves the database as it is. If migration has started, stop writes and workers, restore the backup and verify the original row counts and default address links before resuming service.

If the second MariaDB migration (`Version20261222200200`) stops partway through, restore the backup or run `SELECT COUNT(*) FROM <table>` for each new table that exists (`customer`, `customer_address`, `customer_account`). Only if all counts are zero, remove any foreign keys between those tables, drop only those tables and rerun the migration.

**After the upgrade.** Before reopening writes, verify that row counts and default address links in `legacy_customer` and `legacy_customer_address` match the backup. Mail can fail while the backup runs, so check `messenger:failed:show` and retry affected messages with `messenger:failed:retry`.

### Initial browser bundles (#2593)

The admin build now fails above 700 kB, down from 800 kB. The website still warns at 860 kB and fails above 955 kB. Keep the starter budgets in `frontend/angular.json`.

From `frontend/`, run `yarn build:admin` and `yarn check:public-initial` after updating. The latter writes browser statistics to `dist/public-initial/browser-stats.json`. If a project block appears in the initial bundle, follow the [lazy registration guide](docs/extension-points/block-types.md). Keep admin page implementations behind route loaders and import only descriptors at startup.

If your project styles or tests the appearance menu, open it before looking for options. The trigger stays in `bx-appearance-menu`. The scheme and theme groups now sit inside `bx-appearance-options` under the menu. Update direct child selectors and wait for the radio items by role and accessible name. The menu can show a loading message or a reload action before any radio items appear.

### Public media addresses can carry a name (#2596)

A released image with a name is addressed as `/media/{id}/{profile}/{name}-{width}.webp` and a released document as `/media/{id}/{profile}/{name}.{pdf|tgz|zip}`. The migration `Version20261222210000` adds the column `media_asset.public_name`. It changes no row and opens no file.

**The upgrade names nothing.** Every image and document that is public keeps the address it has: `.../1600.webp` and `.../document.pdf` answer `200` as before, a downloaded document keeps its download name, and no visitor loads a picture again. A name in an address reaches search engines and logs and cannot be taken back, so a medium gets one only where a person sees it first.

**How a medium gets a name.** There are three ways, and each shows the name first. A release from the admin area names a medium that has none: the release in the media library, the bulk release and the publish dialog show the proposed name and send it with the release. A page or post that is scheduled keeps the names shown at that moment and gives them when the schedule runs. The field **Public file name** in the detail view of a medium changes the name at any time. And the action **Assign names** names many files in one go. An image is named by the title if an editor wrote it, else the alt text, else the key; a document by its title, else its key. A text that only repeats the uploaded file name comes last, and an e-mail address or a telephone number is never part of a name. The default language is asked first, then the other offered languages. `app:media:release-inventory` gives no name.

**Scripts and other API clients.** The server derives no name at a release. `POST /api/admin/media/{id}/release` takes `publicName`, an item of `POST /api/admin/media/bulk-release` takes `name`, and an entry of `releaseMedia` in a publication takes `name`. A request without it works as before and leaves the medium public under its plain address. To get the proposed name, read `publicNameSuggestion` of the medium and send it back. A page or post that was scheduled before the upgrade holds no names in its plan: its images go public under the plain address when the schedule runs, and **Assign names** names them afterwards.

**Naming the existing files in one go.** In the media library choose "All files", select the files (the action takes 200 at a time), and choose **Assign names**. The dialog lists every file with the name it would get. Read the list: a name comes from the title, the alt text or the key, and an alt text that is still the name of the uploaded file gives that file name. Files whose name should be different are opened and named in the field first; a file that has a name is left alone by the action. Confirm, and each file answers under its new address while the address used so far redirects to it. Nothing forces this step: a site may keep its plain addresses for as long as it likes.

Once a medium has a name, the plain address, an old name and any other name of lower case letters, digits and hyphens answer `301` with `Cache-Control: public, no-cache, must-revalidate` to the current address. Links in sent mails, in texts and at search engines stay valid.

What to check in a build-out:

1. **Own address patterns.** A pattern in project code, in a test or in a frontend check that expects `/<width>.webp` or `/document.<ext>` as the last part must accept a name as well, and still accept the plain form. The last part of a named image is `[a-z0-9][a-z0-9-]{0,79}-<width>.webp`, the one of a named document `[a-z0-9][a-z0-9-]{0,79}.<ext>`. The starter's own check is `shareImageRendition` in `frontend/libs/core/contexts/media/api/media.ts`; a project copy of it would drop `og:image` from every page with a named picture without an error.
2. **Own code that builds an address.** `DocumentProfile::path($id, $profile, $mime)` still returns the plain form, which redirects once the document has a name. Pass the public name as the fourth argument, or call `MediaAddress::document()` and `MediaAddress::image()`. Do not put an address together by hand.
3. **Own nginx, proxy or CDN rules.** A rule that matches the last path part of `/media/` by a fixed pattern (`\d+\.webp`, `document\.pdf`) must let the named form pass. A rule on the prefix `/media/` needs no change. The redirect is a path without a host, and it must not be cached without revalidation: do not override its `Cache-Control`. A CDN or caching proxy that stores redirects whatever their headers say must leave status 301 below `/media/` out of its cache (in nginx: no `301` in `proxy_cache_valid` for this location; in a CDN: a rule that bypasses the cache for 301 answers of `/media/*`). Otherwise a name changed from A to B and back to A can send a browser in a circle.
4. **Tests with a literal address.** A test that releases a medium and then requests it by the plain form sees `301` once the release has named it. Read the address from `publicUrl` or from the public API answer.
5. **An own nginx in front of the media.** It keeps serving both forms as long as it passes every path below `/media/` to the application. Files on disk have no name and did not move.
6. **A generated API client.** In the OpenAPI document the path `/media/{id}/{profile}/document.{extension}` is now `/media/{id}/{profile}/{name}.{extension}` with the new parameter `name`, and `/media/{id}/{profile}/{name}-{width}.webp` is new. Generate the client again if it calls these paths.
7. **Own PHP code that builds the media services.** `DoctrineMediaRelease`, `DoctrineMediaPublication` and `DoctrineMediaAdmin` have new required constructor arguments: `ReleaseName` for all three, `MediaRecords` for the two release services and `MediaWriteLock` for `DoctrineMediaPublication`. The container fills them; a test or a factory that builds one of them with `new` must pass them, and PHP says so at once. An own way to release media that shows the name first calls `ReleaseName::give()` before `decideRelease()`; without it its media stay public under the plain address.
8. **An own `MediaDelivery`.** It must fill `MediaFile::$address` with the current public address. Without it the routes never redirect, and every name serves the bytes.

One step for the operator, after the migration:

- `php bin/console app:media:storage-check --repair` (in production with `--force`) rewrites the records on the media volume. A `record.json` is now `schema: 3` and carries the public name. Records of schema 2 stay readable, and each one is rewritten anyway the next time its medium is saved or released. Until then the check reports it as `record_stale`. The repair opens no original and changes no row. Skipping it costs nothing on the website; it only leaves the check with one finding per medium.

What editors get: the detail view of a medium has the field **Public file name**. For a file that is not public it is filled with the proposed name, which the release sets. Text typed into the field is converted when the field is left ("Unser Team 2026" becomes "unser-team-2026"). A rename is public at once and the address used so far redirects. An emptied field takes the name away. A content set of a build-out may give the name: `"fileName": "team-2024"` under `metadata` in the sidecar of an image, or as `fileName` of an entry of `archives` in `set.json`. A set that gives a name sets it at every load; a set without one leaves the name to the release and to the editors. An invalid name stops the load before anything changes.

Three things an operator should know:

- **Deploy in a quiet hour.** `bin/deploy-host.sh` starts the new containers, then makes the backup with all media files, then migrates. Until the migration has run, every query that names the new column fails: `/media/` answers `503`, and so does every page, listing and newsletter preview with a picture, and the media library. The gap lasts as long as the backup, which is minutes on a large library. Earlier columns of `media_asset` had the same gap.
- **A rollback loses the names.** The older release has no route for a named address, so it answers `404` there, and reverting the migration drops the column with every name given since. The plain addresses work on both releases. Once a newsletter with named addresses has been sent or a search engine has read them, repair forward.
- **A rollback and the records.** The older release knows `record.json` up to schema 2. Its `app:media:storage-check` reports every record written since the upgrade as `record_invalid`, and its `--repair` writes schema 2 again, without the name. After the second upgrade run the repair once more.

Verify: request the address of a picture that was public before the upgrade, it answers `200` as before. `SELECT COUNT(*) FROM media_asset WHERE public_name IS NOT NULL` returns `0` right after the upgrade. Release a new picture: its address ends in `<name>-<width>.webp` and answers `200`, and the same address without the name answers `301` with a `Location` that ends in the named form. After the repair, `php bin/console app:media:storage-check` reports no `record_stale`. See [Speaking names in public addresses](docs/media.md#speaking-names-in-public-addresses-2596).

### Check page addresses before the account move (#2597)

Every build-out reserves `konto`, `compte` and `cuenta` as first segments in **every language**, even with Customers off.
The existing `account` reservation and all former account roots remain reserved. The public account routes take precedence.
In both v3 and v4, affected pages stay in storage. Visitors see these results even with Customers off.

- At the root, for example `/de/konto`, visitors enter the account area. A language redirect may come first.
- Below the root, a page such as `/de/konto/preise` returns **404**. Only account tasks such as
  `/de/konto/anmelden` open under that root. The website never serves the operator's page there.

**Before upgrading**, check all navigation trees, including hidden entries, drafts and groups that contribute an address.
Run the read-only queries for your content model on a backup or read replica.

**v3** stores localized segments. Inspect these results in the navigation tree.
Check earlier addresses in `public_address` too. A page or group below ancestors that contribute no segment
can still own the first segment.
On PostgreSQL, use `slugs::text` and `address::text` on the left of each `LIKE` to search JSON columns.

```sql
SELECT id, owner_id, slugs FROM managed_page
WHERE slugs LIKE '%konto%' OR slugs LIKE '%compte%' OR slugs LIKE '%cuenta%';

SELECT id, address FROM navigation_entry
WHERE address LIKE '%konto%' OR address LIKE '%compte%' OR address LIKE '%cuenta%';

SELECT locale, path, owner FROM public_address
WHERE scope = 'page' AND (path IN ('konto', 'compte', 'cuenta')
   OR path LIKE 'konto/%' OR path LIKE 'compte/%' OR path LIKE 'cuenta/%');
```

The first two searches also match longer names. Check the exact slug in each translation.
After the upgrade, v3 validates the whole tree on every page or menu change. Even one remaining
conflict blocks every save, including changes to unrelated pages and menus.

**v4** stores complete paths without the language prefix. Check current paths and historical aliases.

```sql
SELECT locale, path, page_id, entry_id, current FROM page_path
WHERE path IN ('konto', 'compte', 'cuenta')
   OR path LIKE 'konto/%' OR path LIKE 'compte/%' OR path LIKE 'cuenta/%';

SELECT page_id, locale, slug FROM page_translation
WHERE slug IN ('konto', 'compte', 'cuenta');
```

The second query also finds translations without a current path. Verify their position in the tree.
Rebuilding an affected path fails validation (`translations.<locale>.slug`, code `reserved`).
An API result or a v3 sitemap entry does not prove that visitors can open the page.

Check `frontend/libs/project/pages/page-slugs.ts` too. At startup, `definePageSlugs` rejects a project
page at a current account root with `belongs to "account" already`. For a former root or a path below
it, such as `mein-konto/preise`, the message is `is reserved for account redirects`.

**Before deploying**, give each conflicting page or group a different first segment in every affected
language. Confirm the URL change for published pages and check the new addresses of all descendants.

**Page redirects from the newly reserved addresses stop working at the upgrade.** This includes redirects
from earlier renames, even if the current page address is already safe. Account routes take precedence
over the history in v3 (`public_address` with `scope = 'page'`) and v4 (`page_path` with `current = false`).
Use the query results to match each old link to its new destination. Update menus and links you control
before upgrading. Ask the owners of other sites to update incoming links directly to the new addresses.
Republish affected translations, repeat the queries for current paths and verify the new pages on the website.

Deploy the updated nginx configuration with the application so both generations of mail links have the same log protection.
Update download automation for `account.json`. Check that `/de/mein-konto/anmelden?from=test` returns 308 with
`Location: /de/konto/anmelden?from=test` and that the new sign-in page opens. The My account label stays the same.

### Register project page slugs before routes load (#2604)

Affected: every existing build-out that adds a page with `localizedRoutes(...)` in
`frontend/libs/project/pages/routes.ts` (or plans to add one). Without this change, Jest evaluates `routes.ts` before
`app.routes.ts` registers `PROJECT_PAGE_SLUGS` and throws `has no localized addresses`.

Both `page-slugs.ts` and `routes.ts` belong to your project, so an update keeps your files and prints the starter's
change of both files. Add two lines yourself:

1. In `frontend/libs/project/pages/page-slugs.ts`, import `definePageSlugs` from `@basic/i18n` and call it after the
   constant:

   ```ts
   import { definePageSlugs, type PageSlugs } from '@basic/i18n';

   export const PROJECT_PAGE_SLUGS: Readonly<Record<string, PageSlugs>> = {
     // your entries
   };

   definePageSlugs(PROJECT_PAGE_SLUGS);
   ```

2. At the top of `frontend/libs/project/pages/routes.ts`, import `./page-slugs` before building routes:

   ```ts
   import './page-slugs';
   ```

To verify, run `corepack yarn test` in `frontend/`.

### The texts of the starter presentation changed (#2609)

**1. Projects without the articles.** This affects every project in which the articles under `frontend/libs/core/pages-default/starter-topics/content/` are gone: `bin/starter-init.sh` removed them from v3.7.0 on, or you deleted them. This release rewrites those articles, and the update script of an older release stops at files that the project removed and the release changed: "merge failed: starter defect or boundary violation". Take the script of the new release and its helper first, on the update branch:

```bash
git fetch upstream tag vX.Y.0 --no-tags
git checkout vX.Y.0 -- bin/starter-update.sh bin/lib/starter.sh
git commit -m "chore(starter): take the update script of vX.Y.0"
bin/starter-update.sh vX.Y.0
```

The articles stay removed, and the new script also keeps out the ones a later release adds. The list of these files is `presentationPaths` in `.starter.json`; it also names the pictures under `frontend/apps/public/public/assets/starter/`. The update adds these pictures to an existing project. Nothing shows them while `STARTER_PRESENTATION` is `false`, and you may delete the folder; it then stays away too.

**2. Every project.** Run `corepack yarn tokens:build` in `frontend/` and commit `design/tokens.report.md`. Three contrast pairs are new, which makes 166 results per theme instead of 160. In v3.8.0 this step stops with `role "diagram-line" does not exist` when your own `design/tokens.json` lacks the four new diagram roles; from v3.8.1 on they are optional, see [Diagram roles](#diagram-roles-inherited-browser-tests-and-updates-without-env-2716).

**3. Projects that show the picture of the factory.** The files `factory-light` and `factory-dark` (`.png` and `.webp`) under `assets/starter/` are gone. Copy them into a folder of your own before the update if a page of yours shows them.

To verify, run `bin/starter-check.sh` and open the start page of your project: it is still your own.

### A release needs a run with the job `Release · Proof` (#2611)

This concerns projects that merge a pull request from `release/vX.Y.Z` into `main` with `bin/pr-merge.sh` or use `bin/release-prepare.sh`. Both accept only a run of `ci.yml` in which the new job `Release · Proof` is green. Runs from before this update do not have the job and do not count.

After the update has reached `develop`, wait for the nightly run or start a manual run of `ci.yml` there. To check it, run `bin/release-prepare.sh vX.Y.0 --dry-run` for your next release: it names the run it takes. If your project has added a job to `ci.yml`, add it to `needs` of `release-proof` or to the exceptions in `bin/tests/release-cover.test.sh`.

### One toolbar row on lists with bulk actions (#2614)

This concerns build-outs with an admin list of their own that uses `bx-list-selection-bar`, or `bx-action-bar` with the inputs `selection`, `selected` and `matching`. Both are gone, and the build of the admin names every place that still uses them. A `bx-action-bar` with search and filters stays as it is.

Wrap the filters of the list in `bx-list-toolbar` and give it the actions as data:

```html
<bx-list-toolbar
  [selected]="selection.selectedIds().length"
  [actions]="bulkActions()"
  [busy]="selection.busy()"
  [result]="selection.result()"
  (acted)="prepare($event)"
  (cleared)="selection.clear()"
>
  <bx-action-bar><!-- search and filters as before --></bx-action-bar>
</bx-list-toolbar>
```

```ts
import {
  type ListAction,
  ListToolbar,
  REMOVES,
} from '@basic/features/admin-layout/list-toolbar/list-toolbar';

protected readonly bulkActions = computed((): readonly ListAction[] =>
  this.session.can('orders.write')
    ? [
        { id: 'done', label: this.text('orders.done') },
        { id: 'trash', label: this.text('orders.trash'), ...REMOVES },
      ]
    : [],
);
```

- `REMOVES` gives an action that takes entries away the error tone, the trash icon and the last place, as in the lists of the starter.
- Return only the actions the account may run. Without any there is no bulk bar.
- Remove the list's own "select all" check box. `bx-table` with `selectable` has it in its head and above its cards. A list without `bx-table` puts `bx-list-select-all` (`@basic/features/admin-layout/list-toolbar/list-select-all/list-select-all`) directly above its cards.
- Call `focusSelection()` of the toolbar before an action removes the selected entries, instead of looking for the check box in the page.
- `selectAllLabel` of `bx-table` has a translated default now and can be left out.
- Hand the result of an action to `[result]` and remove the list's own `bx-alert` or `bx-list-result-alert`, which pushed the entries down. The toolbar shows a message when everything was changed, otherwise the numbers in the place of the bar with the reasons behind **Show details**. `[changedLabel]` picks the word for the changed entries; `changedLabelOf(action)` (`@basic/features/admin-layout/admin-list-result.pipe`) finds it for actions with the ids of the starter, such as `trash`, `restore` or `deactivate`. `message` in the result replaces the sentence of the message.
- On a phone the bar is `fixed`. Do not put a size container (`@container`) around the toolbar: some browsers then fix the bar to that container. Put it on the filters or on the rows.

Changes you see without touching your code:

- A `bx-table` with `cards` and `selectable` shows a check box for the whole page above its cards.
- Text, search, select and date fields have one height on every page of the admin.
- These text keys are gone: `media.loading` (the placeholders say "Loading" in every list), `media.selectAll`, `media.bulk.clear`, `admin.newsletter.bulk.selectPage` and `admin.newsletter.bulk.clear` (the shared texts under `admin.selection` replace them). Look for them in templates and overridden texts of your own.

A list of your own can also keep its entries while it loads again. Replace `rxResource` with `listResource` (`@basic/features/admin-layout/list-resource`), put `bx-list-rows` (`@basic/features/admin-layout/list-rows/list-rows`) around the rows and drop the list's own `bx-skeleton`:

```ts
protected readonly orders = listResource(
  { params: () => this.query(), stream: ({ params }) => this.api.list(params) },
  { entries: answer => answer.items.length },
);
```

```html
<bx-list-rows [of]="orders">
  @if (orders.error()) { … } @else if (orders.hasValue()) { … }
</bx-list-rows>
```

Read `orders.current()` wherever a row may be selected or changed. It is empty while the rows on the screen still belong to the previous query.

To verify: open the list, select one entry and all entries. The first entry stays where it is, the number and the actions stand where the filters were, and **Clear selection** gives the focus back to the check box in the head of the table. Run an action on two entries of which one is refused, then load the list again: the first entry still does not move.

### Chart colours and usage figures (#2615)

1. `design/tokens.json` needs no change. The colour roles `chart-1` and `chart-2` are optional; without them the build
   uses the starter's values, the secondary and the primary palette. If the two brand colours of your project look alike,
   state one of the roles with another palette or tone, in `roles.light` and `roles.dark`.
2. The release checks two more contrast pairs, both series on the card of the admin area, each in light and dark. Run
   `corepack yarn tokens:build` in `frontend/` and commit `design/tokens.report.md` if it changed. A check of your own
   that compares the number of pairs needs the new number.
3. `GET /api/admin/insights/summary` only gains fields and the range `90d`. In PHP, `UsageCounts::between()` is gone:
   `perDay()`, `totals()` and `top()` return sums instead of every stored row.
4. In the admin area the card `AdminUsageCard` (`bx-admin-usage-card`) is replaced by the page `StatisticsPage` and the
   tile `StatisticsTile`, which is no longer one big link. Its texts moved from `admin.dashboard.kpi.usage.*` to
   `admin.statistics.*`. Browser tests of your own that name the card or its texts need the new names.

Verify with `corepack yarn tokens:check` in `frontend/`.

### One quiet pause sign per page (#2616)

This concerns build-outs with `bx-motion` scenes. Until now every scene without a page control had a framed pause button in a strip of 48 px below it. Now the scenes of a page share one small sign without a box. It stands in the lower end corner of a scene, and no room is reserved. When that corner leaves the screen or goes behind the header, the next scene with its corner in sight takes the sign.

Without a change the pages lose the strips, so the content below each scene moves up by 48 px. Look at every page with a scene:

- Keep the lower end corner of the scene clear. Where text fills the scene to that corner, such as in a ticker, write `control="strip"`, or place `<bx-motion-pause />` beside the scene.
- The target of the sign is 44 px wide and high. It lies over links and buttons in the lower end corner of the scene, so they cannot be clicked there. In a scene lower than 44 px it reaches over the content above or beside it. `control="strip"` helps in both cases; the ticker of the demo block uses it now.
- To keep the look of before on a scene, write `control="strip" look="boxed"`. The value `default` of `control` is gone; the build names every place that still uses it.
- `<bx-motion-pause />` shows the quiet sign as well. `<bx-motion-pause look="boxed" />` keeps the framed button.
- Styles or tests of the project that look for `bx-motion bx-icon-button` need `bx-motion [data-motion-control] button`.

A pause now lasts for the whole visit and no longer ends with the next page. Reduced motion, forced colours and print show the still frame without a sign, as before.

- A page with a bar of its own below the header sets `--bx-page-clear` to the height of both, so that no sign waits behind the bar.

To verify: open a page with several scenes and scroll through it. One sign is visible at a time, apart from scenes with a strip or an overlay of their own; there is none only while the corner of every moving scene is above or below the visible part of the page. Tab and Space pause all scenes, and with reduced motion switched on there is none.

### Contact reply recovery (#2617)

Sites using Contact should plan a maintenance window. The contact form can fail while the new code is running and the backup and migration have yet to finish. Back up the database and apply migration 20261223161700. Verify that the form accepts a request and that the [import status](docs/api/topics/contact-requests.md) reports a recent successful scan for a verified mailbox. Leave the live cursor in place during recovery. Custom clients should use the unresolved request count and echo the displayed reply timestamp when acknowledging warnings.

### Adopt E-mail › Settings (#2618)

This concerns build-outs that link to the sender account, override its texts or test the sidebar. The database, the API and the rights do not change.

- The page `/email/sender-account` is now `/email/settings`. The old address redirects and keeps its anchor. Point your own links at the new address.
- The section "Sending and reply policy" keeps replies and pausing. The Sent copy has a section of its own with the anchor `mail-copy`.
- The text key `admin.nav.mailAccount` is gone. Use `admin.nav.settings` for the entry, `admin.moduleSettings.email` for the page title and `admin.communication.sender` for the section.
- A module descriptor no longer has `settings.navTitle`. Every settings entry is called "Settings", Content › Settings (the blog) included.
- `BUDGETS` in `security-codec.ts` is now `FORM_BUDGETS` and leaves out `mailsPerHour`.

To verify it, open `/admin/email/sender-account` as an administrator: the page E-mail settings opens. Change **Sent mails per hour** there, then save a value under Settings › Form protection. The limit in E-mail stays as you set it.

### No persons in the page addresses of Statistics (#2654)

The migration `Version20261223180000` replaces every part of a stored page address that holds an e-mail address or a
telephone number by `:token` and adds the counts of the same day together, which cannot be undone.

No action is needed. A list of **Statistics › Overview** may show fewer lines and a line with `:token` afterwards. A
database backup from before the upgrade still holds the addresses; delete it when your own rule for backups allows it.

### Align section screenshots to whole pixels (#2655)

Build-outs with their own visual references should run `bin/e2e-visual.sh --update-snapshots` once.
Review the image differences for changes beyond pixel rounding, then commit the reviewed references.

### Check v3 post placement and closed listings (#2661)

Build-outs that create posts through the API should create their Structure page first or let publication create it. Remove any second placement step. To choose a Blog or News listing, send its listingId when publishing or scheduling. Draft saves reject this field. A post that has appeared on the website can only move through Structure.

Saving a live post leaves it unplaced if an administrator removed its page. This also applies when correcting the publication date to another past date, which requires `blog.publish`. Scheduling a future publication or making an expired post live again gives it a place.

For an existing hidden page under a listing, the page name follows the post title. Without `blog.publish`, a save updates only languages already on the page. Other translations are saved without adding page addresses. Until a language first appears on the website, its address follows the post slug. Publishing can therefore replace an address entered by hand in Structure. After publication the address stays fixed.

Closing a listing needs no address confirmation. Its hidden child posts that belong to the listing now return 404 until it reopens. Review links to those posts before closing it. In Content, filter older published posts by Without placement and use Show in the blog. Check older schedules when they run and republish expired posts when needed.

If a project supplies its own TreeStore, add the optional destination tree to run(). A transfer must lock both trees in key order before opening the transaction and check both revisions before commit. Nested calls may only use those trees.

Publish a test post and check that it has one page, appears once in the intended listing and opens from there. Close the listing and check that the hidden post address returns 404. Reopen it and verify that the same address works.

### IMAP no longer accepts STARTTLS (#2663)

**Affected installations.** Every installation whose mail account is configured with **STARTTLS** under **E-mail › Settings › Incoming mail (IMAP)**. Those mailboxes could never be read, because the PHP IMAP library only offers TLS 1.0 after STARTTLS and OpenSSL refuses it. Sending mail (**Outgoing mail (SMTP)**) uses a different library and keeps STARTTLS unchanged.

**Action.** Open **E-mail › Settings**, go to **Incoming mail (IMAP)**, change **Connection security** to **TLS** and **Port** to `993`, and choose **Save**. Existing accounts with IMAP STARTTLS can still save other fields until switched; once changed away from STARTTLS, only **TLS** and **NONE** remain selectable for IMAP.

To verify, choose **Verify IMAP** under **Verify IMAP and folders** and confirm that authentication and the folder list succeed.

### Keep version posts out of existing build-outs (#2677)

An older updater rejects the new presentation path `fixtures/demo/starter/**`. On the first update from a version without that path, fetch and verify the target starter tag. On the clean update branch, take `bin/lib/starter.sh` and `bin/starter-update.sh` from that tag and commit those two files together. Then run `bin/starter-update.sh <tag>` as usual. The scripts must match the target tag.

Check that `fixtures/demo/starter` is absent or, if your project already had a set there, that its files are unchanged. Keep your own content sets under `fixtures/project/`. New build-outs need no action.

## [3.7.0] - 2026-12-23

Update a site that has visitors at a quiet time, or behind a maintenance page of your own. `bin/deploy-host.sh` starts
the new containers before it makes the backup and runs the migration. Until the migration has created the table
`module_settings`, `/api/site` answers 500 and visitors see an error page. If you deploy with a script of your own, run
the backup and the migration before the new version receives requests. A later release corrects the order in
`bin/deploy-host.sh` (#2602).

### Write the public origin exactly before upgrading (#2063)

Set `APP_PUBLIC_BASE_URL` to the browser's serialized origin, for example
`https://example.org` or `https://192.168.1.25:10210`. LAN IPv4 still works.
Use lowercase HTTP or HTTPS and an ASCII host, with a decimal port only when
non-default. Remove credentials, surrounding spaces, paths (even a final slash),
queries and fragments. IPv6 is unsupported. Run `bin/env-check.sh --sync` and
rebuild nginx. Change custom HTTP publications from container port 80 to 8088.

In staging and production the published HTTP port now sends a 308 to the HTTPS
origin with the original path and query. If an outer TLS proxy needs plain HTTP
upstream, set `NGINX_HTTP_REDIRECT=off` to avoid a loop. This does not disable
backend validation. Local Docker development and HTTP origins keep serving HTTP.

Compose rejects an empty address. In automatic mode nginx refuses to start for
an unknown scheme or unsafe HTTPS characters (including uppercase and slashes
after the scheme). Check nginx logs for the key. Even if nginx starts, an
address the browser would rewrite, such as `https://192.000.002.010`, makes
`/api/health` return 503 with `configurationError` set to `APP_PUBLIC_BASE_URL`.
Mutations are refused. Correct the key and recreate the stack before retrying.

#### Render the nginx files without our image

This concerns you if your installation does not use our nginx image and a script of your own turns
`docker/nginx/default.conf` into the configuration of your server. Until the script supplies two more
files, nginx stops with `open() "/tmp/http-redirect.inc" failed`.

1. Supply the included files that do not come with `docker/nginx/`. An empty file is valid, a missing
   one is not. If your script copies the content of included files into the template, put nothing in
   place of an empty one. The simplest case below is a server in front of nginx that does TLS and the
   redirect to HTTPS and forwards to nginx on port 8080 of the same machine.

   | Included file | Purpose | Written in our image by | Content in the simplest case |
   | --- | --- | --- | --- |
   | `/tmp/http-redirect.inc` (new) | A server on port 8088 that redirects plain HTTP to the HTTPS address | `docker/nginx/entrypoint-http-redirect.sh` | empty |
   | `/tmp/http-listen.inc` (new) | `listen 8088;` when port 8088 serves the site without a redirect | `docker/nginx/entrypoint-http-redirect.sh` | empty |
   | `/tmp/edge-trust.inc` | The one address whose `X-Forwarded-For` names the visitor | `docker/nginx/edge-trust.inc.template` | `geo $trusted_edge { default 0; 127.0.0.1 1; }` |
   | `/tmp/admin-csp.inc` | The content security policy of the admin | `docker/nginx/entrypoint-public-csp.sh` | the output of that script; `CSP_ADMIN_INC` and `CSP_PUBLIC_INC` name the target files |
   | `public-mode.inc`, `admin-mode.inc`, `mcr-mode.inc` in `/etc/nginx/conf.d/` | How the website and the admin are served | the image build | `public-ssr.inc`, `admin-static.inc`, `mcr-off.inc` |
   | `fastcgi_params` | Standard parameters for PHP | nginx itself | the file of your nginx, usually `/etc/nginx/fastcgi_params` |

   With `127.0.0.1` in `/tmp/edge-trust.inc`, nginx answers the rendering server on the same machine with 403,
   because its calls to the ports 8081 and 8082 come from the same address. Let both ports listen on
   `127.0.0.1` only and leave out `if ($trusted_edge) { return 403; }` from `ssr-api.inc` and `ssr-media.inc`.
   v3.6.1 already needed this.

   Port 8080 must be reachable by your front server alone. nginx believes `X-Forwarded-Proto` and
   `X-Forwarded-Port` there without checking who sends them. In our Docker setup the port is not
   published; without Docker `listen 8080;` opens it on every network interface. With the front server on
   the same machine write `listen 127.0.0.1:8080;`. With the front server on another machine let nginx
   listen on the private address and let the firewall admit only that machine. In that case its address
   belongs into `/tmp/edge-trust.inc`, and the `if` of the paragraph above stays.

   The front server passes on `Host` and sets `X-Forwarded-For`, `X-Forwarded-Proto` and `X-Forwarded-Port`
   itself, replacing what the visitor sent. In nginx: `proxy_set_header X-Forwarded-For $remote_addr;`, not
   `$proxy_add_x_forwarded_for`. A list of addresses does not count: all visitors then share the address of
   the front server and its rate limits.

   If nginx itself should redirect plain HTTP, let the starter write both new files:
   `HTTP_LISTENER_DIR=<folder> APP_PUBLIC_BASE_URL=https://www.example.org sh docker/nginx/entrypoint-http-redirect.sh`.
   Treat the written `http-redirect.inc` like the template: it includes
   `/etc/nginx/conf.d/security-headers.inc` and logs to `/dev/stdout`. It answers on port 8088, so the
   public port 80 has to lead there.
2. Decide whether you need port 8088. Compose publishes it on the host (`NGINX_PORT`) for browsers and
   proxies that use plain HTTP; nothing inside the installation talks to it. With both new files empty
   nobody listens on 8088, and in the simplest case nobody misses it. Your front server belongs on port
   8080, the only listener that accepts `X-Forwarded-For`, `X-Forwarded-Proto` and `X-Forwarded-Port`.
   On 8088 nginx ignores them: the application sees `http`, and all visitors share the address of the
   front server and its rate limits. If you still use 8088 and the front server runs on the same
   machine, `listen 127.0.0.1:8088;` in `/tmp/http-listen.inc` is enough. Keep the port numbers: the
   `map` blocks at the top of `default.conf` compare `$server_port` with 8080 and 8088.
3. Adjust the lines your script looks for. These changed since v3.6.1:

   | v3.6.1 | v3.7.0 |
   | --- | --- |
   | `log_format safe '$remote_addr $request_method $log_path $status $body_bytes_sent';` | `log_format safe '- $request_method $log_path $status $body_bytes_sent upstream_status=$upstream_status upstream_addr=$upstream_addr request_time=$request_time';` |
   | no such line outside of a location | `error_log /dev/null;` before the log formats |
   | no such line | `log_format redirect '- $request_method redirected $status $body_bytes_sent';` |
   | no such line | `include /tmp/http-redirect.inc;` before `log_format safe` |
   | no such line | `include /tmp/http-listen.inc;` as the first line of the public server |
   | `default $server_port;` in `map $http_host $host_port` | `default $direct_port;`, with a new block `map $server_port $direct_port` above it |

   `listen 80;`, `listen 8080;`, `access_log /dev/stdout safe;`, `resolver`, `php:9000`, `node:4000`
   and the `root` paths are unchanged. Without root leave out `listen 80;`: only the health check of our container uses it.
   [docker/nginx-adapter-lines.txt](docker/nginx-adapter-lines.txt) lists every line that depends
   on our image. Before each later update run
   `git diff <old tag> <new tag> -- docker/nginx docker/nginx-adapter-lines.txt`.
4. Expect no visitor address in the log. Each line starts with a dash where the address was, and no
   variable replaces it: the starter keeps visitor addresses out of its logs
   ([R-94-01](docs/operations.md#binding-rules)). Rate limits and PHP still receive the address. nginx
   also drops the details of failed requests, because that format always contains the address. Find such
   requests in the access log by the status and `upstream_status`. If a configuration of your own has an
   `error_log` inside `http`, remove it there: nginx writes failed requests with the address of the
   connection into that file as well. An `error_log` outside of `http` receives only messages about nginx itself.

   We advise against putting the address back. A project that does so in its own script takes over what
   comes with it: a reason, a retention period, a job that deletes the lines when it ends, and the
   matching entry under "Hosting and server logs" in its privacy text. The variable is then
   `$client_addr`; behind a front server `$remote_addr` contains only the address of that server.
5. Check the result as the user that runs nginx. If nginx listens on a private address instead of
   `127.0.0.1`, use that address:

   ```sh
   nginx -t -c <your nginx.conf>
   curl -i http://127.0.0.1:8080/nginx-health
   curl -i -H 'Host: www.example.org' -H 'X-Forwarded-Proto: https' -H 'X-Forwarded-Port: 443' \
     http://127.0.0.1:8080/api/health
   ```

   The first command reports `test is successful`, the second answers 200 with `ok`, the third 200
   without `configurationError`. The log line of the third request starts with `- GET /api/health 200`.

   Then check from another machine that ports 8080, 8081 and 8082 are closed. Each of these must fail to
   connect: `curl -m 5 http://<public address of the server>:8080/`, and the same with 8081 and 8082.

### My account (#2065)

Update build-out links using the localized page IDs. Use `account/profile`
for the root and former details page, adding `#email` or `#password`
for those subjects. Devices moved to `account/security` and export and
closure to `account/privacy`. Old localized URLs redirect permanently.
Neutral `/login` and `/account` links now always enter the website.
Use `/admin/login` and `/admin/profile` for staff-only links.
Keep registration closed in account settings if self-registration is
unwanted. Switching off Customers no longer closes the account area.

### Customer address books (#2066)

Run the Core migrations before deploying the account pages. Include
`frontend/libs/core/contexts/customers/countries.json` in the frontend build context and the PHP runtime at the same relative path.
Keep position 4 and the localized `account/addresses` paths free for the Customers entry.
Update any project privacy overrides to explain permanent address removal on closure.

### Admin navigation from module descriptors (#2070)

The admin sidebar is built from module descriptors (`frontend/libs/core/features/admin-layout/admin-modules.ts`), no
longer from `nav` in the route data.

1. Your own admin modules (`frontend/libs/project/admin/index.ts`) need no change. Each one becomes a home in the work
   slot after the starter's optional homes, in list order.
2. Routes of your own that set `nav: { ... }` in `adminPage()` fail to compile: delete the `nav` key. A page that
   needs a menu entry belongs in a module (a descriptor), never in the route data.
3. `design/tokens.json` needs no change. Keep `layout.admin` with the three sizes it already has, `formWidth`,
   `workspaceWidth` and `insetMax`: the build requires them, as in v3.6.1. New and optional are the other sizes of
   `layout.admin`, the dense styles `title`, `section`, `table`, `label`, `meta` and `figure`, and the seven `admin-*`
   colour roles. The build and the inherited tests use the starter's values for what your file does not state. State a
   part only to change it. The admin area has a gutter of its own now (`layout.admin.gutter`, 16 px on phones and 24 px
   from `md`); it no longer follows a wider `layout.gutter` of your website. State it if you want the wider one there
   too. A test or script of your own that reads the new values from `design/tokens.json` gets
   `undefined` for them: pass the file through `withAdminDefaults` from `frontend/libs/core/basics/admin-defaults.ts`.
4. The release checks 13 more contrast pairs, each in light and dark, so every theme has 26 more results (160 instead of
   134 with the starter's tokens). Run `corepack yarn tokens:build` in `frontend/` and commit
   `design/tokens.report.md` if it changed. A check of your own that compares the number of pairs needs the new number;
   testing that no pair fails survives the next release.
5. Project tests that read the sidebar by the retired labels (Communication, Contact requests, Mail account, Mail
   delivery, Media library, Contents) or by the selectors `.folder-toggle`, `.folder-links` and `.badge` need the new
   names; `expectNavigation` and `navigateIn` of `frontend/e2e/helpers/real-admin.ts` open homes and flyouts.

Verify with `corepack yarn tokens:check` and `node --test tools/tokens/project-tokens.test.mjs` in `frontend/`.

### Admin addresses follow the module homes (#2072)

Existing bookmarks, links in sent mail and links from build-outs redirect automatically.
Build-outs need no changes. For new links, use these paths under `/admin`.
Record IDs, query parameters and fragments survive the redirect.

| Previous path | Current path |
| --- | --- |
| `communication/contact-requests`, `contact`, `contact-requests` | `contact/inbox` |
| `communication/outbox`, `outbox` | `email/outbox` |
| `communication/deliverability` | `email/delivery` |
| `settings/mail-account`, `settings/communication` | `email/sender-account` |
| `communication/newsletter`, `communication/newsletter/subscribers/:id` | `newsletter/subscribers`, `newsletter/subscribers/:id` |
| `communication/newsletter/lists`, `communication/newsletter?view=lists` | `newsletter/lists` |
| `communication/campaigns` | `newsletter/campaigns` |
| `content?kind=page`, `editorial/pages` | `content/pages` |
| `content?kind=post` | `content/posts` |
| `editorial/contents` | `content/blocks` (v4) |
| `pages` | `content/structure` |
| `settings/modules` | `modules` |

The old `communication` start page opens the first readable entry in Contact,
Newsletter or E-mail, in sidebar order. Accounts without access see the forbidden page.

### Declare module dependencies and jobs (#2073)

In the starter manifest, `kind: platform` or `kind: optional` replaces `core`.
The loader accepts the old boolean spelling for one minor release. E-mail
now appears as the platform module `email`. Existing choices need no migration.

Build-out modules in `backend/config/project/modules.yaml` are optional.
Declare services they use with `requires`, for example `requires: [email, blog]`.
List scheduled service classes under `scheduler_tasks` and Messenger message
classes (including polling messages) under `messages` in the owning module.
Workers skip jobs while the module or a requirement is off. Skipped messages
are acknowledged and will not replay when the module returns.

An undeclared build-out task or message runs ungated. `ModuleJobsTest` reports
missing owners in CI. For example, add these keys to `modules.project_services`
in `backend/config/project/modules.yaml` using your own classes.

```yaml
scheduler_tasks: ['App\Project\Services\Infrastructure\Scheduler\RefreshServices']
messages: ['App\Project\Services\Application\RefreshService']
```

Build-outs cannot add jobs to starter modules. A project module can be switched
off, so its jobs cannot guarantee uninterrupted retention.

Clients switching a module off must handle a 409 `module_active_dependants`.
Show the `dependants` ids and obtain consent before repeating the PUT with
`active: false`, `confirmed: true` and `cascade: true`. This also saves all
active dependants as off, including indirect ones. Re-enable them individually.

### Module settings (#2074)

`make migrate` copies existing Contact, Comments, Blog, Customers and Statistics
preferences into `module_settings`, even for inactive modules. The old Site
columns remain unchanged. Repeating the copy preserves newer module values.

The migration stores Contact and Statistics retention periods above 3,650 days
as 3,650 days and logs the module, key, original value and stored value in a warning.
This causes no earlier deletion at upgrade because no record predates its
installation and all existing installations are younger than 3,650 days.
The migration skips other invalid values with a warning naming the module, key
and original value, and silently skips unset Statistics values, leaving the
module default or Statistics installation configuration in effect.

### Admin settings API (#2078)

Under `/api/admin/settings/`, use `GET` to read a page and `PATCH`
(`application/merge-patch+json`) to send only the fields you change.
The following legacy routes remain available through the current minor release.

| Deprecated area or fields | Replacement |
| --- | --- |
| `identity` website and appearance | `website` and `design` |
| `identity.registration`, `identity.accountHeaderLink` | `/api/admin/modules/customers/settings` |
| `content.contact`, `content.legal.retentionDays` | `/api/admin/modules/contact/settings` |
| `content.comments` | `/api/admin/modules/comments/settings` |
| `content.blog` | `/api/admin/modules/blog/settings` |
| `security.usage` retention and privacy signals | `/api/admin/modules/statistics/settings` |
| `content` legal settings and cookie notice | `legal` |
| `security` spam controls and budgets | `form-protection` |

Module endpoints use `GET` and complete-object `PUT` with last-writer-wins.
Send the module fields without the legacy group name. Activation stays on
`PUT /api/admin/modules/{id}`. The [API guide](docs/api/README.md) lists the required fields.

Existing `GET` and `PUT` clients continue to work. Remember days stay at
`security`. Operator and legal documents retain their own endpoints and permissions.

### Contact routes (#2086)

Every project is affected. The starter now registers the contact page and the page after a sent message itself, with the
same addresses in every language. A project created before v3.7.0 usually has its own copies in
`frontend/libs/project/pages/contact/` and its own two routes in `frontend/libs/project/pages/routes.ts`, because
`bin/starter-init.sh` used to create them.

Do this in every project:

1. `frontend/libs/project/pages/contact.ts` must exist and `pages/index.ts` must contain `export * from './contact';`,
   otherwise the website does not build. The update brings the file, and the line too if you never changed `index.ts`.
   The file you get is enough for now:

   ```ts
   import { type Provider } from '@angular/core';

   export const contactProviders: Provider[] = [];
   ```

2. Import the Contact APIs, the form and its settings (`CONTACT_FORM_FIELDS`, `CONTACT_FORM_OPTIONS`,
   `CONTACT_ATTACHMENTS`) from `@basic/contexts/contact`.
3. The texts `contact.page.*` and `contact.summary.*` moved from `core.json` into
   `frontend/libs/core/contexts/contact/i18n/<lang>/contact.json`; update any project tests that import them directly.

Then decide between the two ways below. `contactProviders` reaches only the starter's contact page. A contact route of
your own gets only what stands in its own `providers`.

#### Use the starter's contact pages

Choose this if you changed nothing in the copies, or only texts. It is also the way for a route that loads `ContactPage`
or `ContactThanksPage` from `@basic/pages-default`, which no longer exports them.

1. Compare your copies with `frontend/libs/core/contexts/contact/public/`. If you changed the markup, the styles or the
   behaviour, keep your own pages.
2. Move everything in `providers` of your contact route (form fields, options, attachments, sidebar) into
   `contactProviders` in `contact.ts`. Import `CONTACT_SIDEBAR` from `@basic/contexts/contact` there. A sidebar provided
   with the token of your copy does not appear, and nothing reports it.
3. Keep changed texts in `frontend/libs/project/i18n/<lang>/pages.json`; they still override the starter's. The page
   title and description come from `seo.contact.title` and `seo.contact.description`. If your route named other keys in
   `data.seo`, put those texts under these two.
4. Remove the `localizedRoutes` entries for `contact` and `contact/thanks` from `routes.ts`, their unused imports and
   their expectations in `routes.spec.ts`. Then delete the copies.

#### Keep your own contact pages

1. Leave both routes in `pageRoutes`. They come before the starter's, so yours answer. Keep
   `canMatch: [publicModuleActive('contact')]` on each, and keep the `providers` of the contact route where they are.
   Leave `contactProviders` empty. If your page has a `contact-sidebar.ts` of its own, the provider and the page must
   both import `CONTACT_SIDEBAR` from that file.
2. The texts `contact.page.*` and `contact.summary.*` moved from `core.json` into
   `frontend/libs/core/contexts/contact/i18n/<lang>/contact.json`. Your pages show the bare
   keys until each of the two routes loads the texts. Add one line to both:

   ```ts
   import { CONTACT_FORM_FIELDS, resolveContactTexts } from '@basic/contexts/contact';

   ...localizedRoutes('contact', {
     canMatch: [publicModuleActive('contact')],
     providers: [{ provide: CONTACT_FORM_FIELDS, useValue: contactFields }], // yours, unchanged
     resolve: { contactTexts: resolveContactTexts }, // new
     // data and loadComponent as before
   }),
   ...localizedRoutes('contact/thanks', {
     canMatch: [publicModuleActive('contact')],
     resolve: { contactTexts: resolveContactTexts }, // new
     // data and loadComponent as before
   }),
   ```

   The keys in your templates and your overrides in `pages.json` stay as they are.
3. A copy of the page after a sent message may still list the consent in its summary. The starter shows no such line
   since v3.6.0 (#2107), and the inherited contact test expects none. Remove the line from your copy.
4. A component that shows these texts on another page has no such route. Import `CONTACT_TEXTS` from
   `@basic/contexts/contact` and add it to the `providers` of the component. The same goes for a test that renders your
   page without its route.

Verify with the type check, the tests and the build. Then open the contact page and send a message in each of your
languages. No text on the two pages may start with `contact.`, and your own fields, options, attachments and sidebar must
be there: a provider in the wrong place causes no error, the part is only missing.

### Stored credentials (#2134)

Administrators can now read and copy stored SMTP and IMAP passwords. Review who holds the administrator role and change stored credentials when removing that role.

### Visitor addresses in logs (#2149)

If you override nginx, Caddy or PHP-FPM logging, apply the [logging rules](docs/operations.md) to those overrides. Adjust parsers for a dash in the first nginx access field and method and status only in PHP-FPM. The nginx access log now includes upstream status, upstream address and request time in seconds except on redirect lines. Caddy now omits the free-text fields `msg` and `error` from request error logs. Replace alerts based on nginx request error text with checks on access statuses and external probes. Check retention on existing logs and forwarded copies. The update only affects new records.

If a script of your own renders `docker/nginx/default.conf`, the changed log lines and what a project takes on when it
logs addresses are in the section "Render the nginx files without our image" of the note for #2063.

### Project mail logo (#2282)

A project logo without a mail PNG now fails the brand build if the PNG cannot
be generated. Install vips (including `vipsheader`) for an SVG `logo.full.light`
or supply `frontend/libs/project/brand/assets/mail/logo.png`. PNG and WebP
logos always require the mail PNG.

### Statistics on a second origin (#2287)

Only the canonical origin sends telemetry. Visits on a second trusted origin
no longer appear in statistics. Serve the site at its canonical origin to
count those visits. The plain-HTTP port already redirects there in the usual case.

### Keep the build-out start page (#2343)

`bin/starter-init.sh` sets `STARTER_PRESENTATION` to `false` in
`frontend/libs/project/site.ts` so new build-outs keep the copied start page
on v3 or the managed home page on v4. In an existing build-out, add
`export const STARTER_PRESENTATION = false;` to that file.
`bin/starter-check.sh` warns when the export is missing.

### Frontend imports move to module contexts (#2397)

Affected: every derived project that imports from `@basic/features/`, `@basic/pages-default/newsletter` or
`@basic/pages-default/blog/routes` in `frontend/libs/project/`, its admin or public app files, or its own tests.
`bin/starter-update.sh` brings the new `frontend/tsconfig.json`; the imports in your own files are yours to change.

1. Replace each import path on the left with the path on the right.

   | Old import | New import |
   | --- | --- |
   | `@basic/features/auth` | `@basic/contexts/accounts/shared` |
   | `@basic/features/admin-auth` | `@basic/contexts/accounts/admin/auth` |
   | `@basic/features/admin-auth/forgot-password` | `@basic/contexts/accounts/admin/auth/forgot-password` |
   | `@basic/features/admin-profile` | `@basic/contexts/accounts/admin/profile` |
   | `@basic/features/admin-users` | `@basic/contexts/accounts/admin/users` |
   | `@basic/features/admin-content` | `@basic/contexts/content/admin/content` |
   | `@basic/features/admin-content-editor` | `@basic/contexts/content/admin/content-editor` |
   | `@basic/features/admin-page-list` | `@basic/contexts/content/admin/page-list` |
   | `@basic/features/admin-navigation` | `@basic/contexts/content/admin/navigation` |
   | `@basic/features/admin-structure` | `@basic/contexts/content/admin/structure` |
   | `@basic/features/admin-blog` | `@basic/contexts/blog/admin/blog` |
   | `@basic/features/admin-operator` | `@basic/contexts/website/admin/operator` |
   | `@basic/features/admin-site` | `@basic/contexts/website/admin/site` |
   | `@basic/features/admin-legal` | `@basic/contexts/website/admin/legal` |
   | `@basic/features/admin-media` (`MediaPicker`) | `@basic/contexts/media` |
   | `@basic/features/admin-settings` (website settings and theme preview) | `@basic/contexts/website/admin/settings` |
   | `@basic/features/contact` | `@basic/contexts/contact` |
   | `@basic/features/newsletter` | `@basic/contexts/newsletter` |
   | `@basic/features/customer-account` (`customerAccountRoutes`) | `@basic/contexts/customers` |
   | `@basic/pages-default/newsletter` (`newsletterRoutes`) | `@basic/contexts/newsletter/public` |
   | `@basic/pages-default/blog/routes` | `@basic/contexts/blog` |

2. Remove imports of names that are no longer published. Core registers these screens through the module descriptors:
   the admin screens of Contact, Comments, Customers, E-mail and Newsletter, `AdminMedia`, the newsletter preference and
   token pages, and `customersActive` (use `publicModuleActive('customers')` from `@basic/api`).
3. `@basic/features/admin-comments`, `admin-contact`, `admin-customers` and `admin-communication` no longer exist.
   Use `@basic/contexts/comments`, `contact`, `customers`, `email` or `newsletter` for what they still export.
4. If your project references the translation keys `admin.module.content`, `admin.module.contact`,
   `admin.module.comments`, `admin.module.mail` or `admin.modules.name`, use `admin.moduleNames.<manifest id>` (`pages`,
   `contact`, `comments`, `email`, `statistics`). The names of your own modules stay under `project.<name>.name` in
   `frontend/libs/project/i18n/<lang>/admin.json`.

`@basic/pages-default/blog` and `@basic/pages-default/legal` stay. `@basic/pages-default/blog/routes` still works for one
release. Verify with the type check, lint and build of your project.

### Check starter permission prefixes (#2431)

Build-outs that add grants in `backend/config/project/permissions.yaml` should check each action against the `actionPrefixes` in the starter module definitions. The container rejects both copies of starter actions and new names under those prefixes, even when the module is active.

Remove duplicate grants. Move custom actions such as `newsletter.custom` to the owning project module’s `project.<name>.` namespace and update its manifest, grants and authorization checks together. Rebuild the container and verify that the custom action appears in `GET /api/me` for the intended profile only while its project module is active.

### Statistics activation in Modules (#2432)

If you switched Statistics off in **Security**, the migration carries that choice over automatically. An existing choice in **Modules** always takes precedence. With no module choice and no saved opt-out, Statistics keeps its configured default.

Remove the deprecated `app.insights.enabled` parameter from project configuration and rebuild the container. The parameter has no effect. Retention and browser privacy preferences are unchanged.

If your build-out kept counting off **only** through `app.insights.enabled: false`, the migration has no saved preference to copy. Take these steps once during the upgrade.

1. Pause public traffic before deploying the upgrade.
2. After running the migrations, sign in as an administrator and open **Modules**.
3. Switch **Statistics** off and confirm.
4. Check that the Statistics card shows off and `GET /api/site` reports `insights.enabled` as `false` before resuming traffic.

With Statistics off, telemetry returns 404 and adds no counts.

### Newsletter data of a content set (#2470)

This concerns PHP code or tests of your project that read a content set with `App\Core\Fixtures\DemoSet::read()` and
look at its newsletter data. The JSON files of the set do not change.

`DemoSet::$lists` and `DemoSet::$campaigns` no longer exist, and `$activity` contains only `contacts` and `mails`. The
newsletter module now owns the rest:

| v3.6.1 | v3.7.0 |
| --- | --- |
| `$set->lists` | `$newsletter->lists` |
| `$set->campaigns` | `$newsletter->campaigns` |
| `$set->activity['lists']` | `$newsletter->activityLists` |
| `$set->activity['subscribers']` | `$newsletter->subscribers` |
| `$set->activity['segments']` | `$newsletter->segments` |

```php
use App\Core\Fixtures\DemoSet;
use App\Core\Newsletter\Infrastructure\ContentSet\SetActivity;

$set = DemoSet::read($fixtures, 'your-set');
$newsletter = $set->parts['newsletter'];
\assert($newsletter instanceof SetActivity); // in a test: self::assertInstanceOf(SetActivity::class, $newsletter);
```

The entries keep their shape. Do not wait for a red test: `$set->activity['lists'] ?? []` is now simply empty, and
outside of the tests PHP reports `$set->lists` only as a warning. Find the places with
`rg -- "->(lists|campaigns)\b|activity\['(lists|subscribers|segments)'\]" backend/src/Project backend/tests/Project`, then run your
reader test.

### Custom block types move to Content (#2482)

Build-outs with custom PHP block types should replace the following imports in their project classes and tests before v4.0. The four Blog names remain deprecated aliases throughout v3.

```php
use App\Core\Content\Application\Blocks\AbstractBlockType;
use App\Core\Content\Application\Blocks\BlockType;
use App\Core\Content\Domain\BlockField;
use App\Core\Content\Domain\BlockFieldKind;
```

Keep only the imports each class uses. Keep the existing block names, versions and field schemas. No data migration is needed.

Verify that the custom type appears in `GET /api/admin/block-types` and that an existing Page using it still opens in the editor and renders on the website. See [Block types](docs/extension-points/block-types.md).

### API clients move to their modules (#2490)

Affected: derived projects that import API clients, types or fakes of Blog, Comments, Contact, Customers, Newsletter or
Statistics from `@basic/api` or `@basic/api/fake` in `frontend/libs/project/`, app files or tests (see also
issues #2465, #2466 and #2488). Change the import path of each name listed below. Verify with the type check of your project.

- From `@basic/api` to `@basic/contexts/blog/api`: `AdminBlogCategory`, `AdminBlogPage`, `AdminBlogPost`, `AdminBlogQuery`, `AdminBlogTerm`, `AdminBlogTermDetail`, `AdminBlogTermPage`, `AdminBlogTerms`, `BlogAdminApi`, `BlogAtomFeed`, `BlogDetail`, `BlogFeedResult`, `BlogPost`, `BlogPostChange`, `BlogRoot`, `BlogRootCatalog`, `BlogRootRemoval`, `BlogSlugChange`, `BlogTaxonomyApi`, `BlogTaxonomyKind`, `BlogTaxonomyPageQuery`, `BlogTermChange`, `BlogTermDeletion`, `BlogTermTranslation`, `BlogTranslation`, `PublicPostTag`, `PublicTeaserMedia`, `TaxonomyConflict`, `serverBlogFeed`, `taxonomyConflict`.
- From `@basic/api` to `@basic/contexts/comments/api`: `AdminComment`, `AdminCommentDetail`, `AdminCommentPage`, `AdminCommentsApi`, `COMMENT_LIMITS`, `CommentAction`, `CommentActionResult`, `CommentPage`, `CommentReceipt`, `CommentReplyRequest`, `CommentStatus`, `CommentView`, `CommentsApi`, `GuestCommentRequest`, `PublicComment`.
- From `@basic/api/fake` to `@basic/contexts/comments/api/fake`: `FakeCommentsApi`.
- From `@basic/api` to `@basic/contexts/contact/api`: `CONTACT_CONVERSATION_BATCH_SIZE`, `CONTACT_CSRF_FIELD`, `CONTACT_LIMITS`, `CONTACT_REQUESTS_MAX_LIMIT`, `CONTACT_REQUEST_STATUSES`, `ContactActivity`, `ContactActivityPage`, `ContactApi`, `ContactAssignmentFilter`, `ContactAttachment`, `ContactAttachmentEvent`, `ContactAttachmentReceipt`, `ContactConversationItem`, `ContactConversationPage`, `ContactImportStatus`, `ContactReceipt`, `ContactRepliesApi`, `ContactReply`, `ContactReplyInput`, `ContactReplyPage`, `ContactReplyPreview`, `ContactReplyStatus`, `ContactRequest`, `ContactRequestCounts`, `ContactRequestDetail`, `ContactRequestPage`, `ContactRequestQuery`, `ContactRequestStatus`, `ContactRequestSummary`, `ContactRequestWorkStatus`, `ContactRequestsApi`, `ContactStaff`, `HttpContactRequestsApi`, `contactTopic`.
- From `@basic/api/fake` to `@basic/contexts/contact/api/fake`: `FakeContactRequestsApi`.
- From `@basic/api` to `@basic/contexts/customers/api`: `CustomerAccount`, `CustomerAccountApi`, `CustomerAction`, `CustomerInvite`, `CustomerPage`, `CustomerQuery`, `CustomerResult`, `CustomerRevision`, `CustomersApi`, `HttpCustomersApi`, `RegisterAccountRequest`.
- From `@basic/api/fake` to `@basic/contexts/customers/api/fake`: `FakeCustomersApi`.
- From `@basic/api` to `@basic/contexts/newsletter/api`: `AddedSubscriber`, `AdminCampaignRecipientsApi`, `CAMPAIGN_RECIPIENT_SESSION`, `CAMPAIGN_STATUSES`, `CampaignAudience`, `CampaignContent`, `CampaignCounters`, `CampaignDetail`, `CampaignDraft`, `CampaignNameVariant`, `CampaignPage`, `CampaignPreview`, `CampaignRecipient`, `CampaignRecipientAccess`, `CampaignRecipientEntry`, `CampaignRecipientPage`, `CampaignRecipientQuery`, `CampaignRecipientRead`, `CampaignRecipientReport`, `CampaignRecipientRetry`, `CampaignRecipientSending`, `CampaignRecipientSession`, `CampaignRecipientsApi`, `CampaignStatus`, `CampaignSummary`, `CampaignTarget`, `CampaignTestMail`, `CampaignVersion`, `ConsentEntry`, `HttpNewsletterCampaignsApi`, `HttpNewsletterListsApi`, `HttpNewsletterSignupProtectionApi`, `HttpNewsletterSubscribersApi`, `ImportReport`, `ImportRequest`, `ListDraft`, `ListsOverview`, `NEWSLETTER_LIMITS`, `NewsletterApi`, `NewsletterCampaignsApi`, `NewsletterListRow`, `NewsletterListsApi`, `NewsletterPreferences`, `NewsletterSegmentRow`, `NewsletterSignupProtectionApi`, `NewsletterSubscribersApi`, `NewsletterSubscription`, `PublicNewsletterList`, `SUBSCRIBER_BULK_CAP`, `SUBSCRIBER_STATUSES`, `SegmentCriteria`, `SegmentDraft`, `SignupProtection`, `SubscriberBulkRequest`, `SubscriberBulkResult`, `SubscriberBulkRow`, `SubscriberDetail`, `SubscriberPage`, `SubscriberQuery`, `SubscriberRow`, `SubscriberStatus`, `campaignLimit`, `recipientBlob`, `recipientParams`, `subscriberFilterParams`, `subscriberLimit`, `subscriberParams`.
- From `@basic/api/fake` to `@basic/contexts/newsletter/api/fake`: `FakeNewsletterCampaignsApi`, `FakeNewsletterListsApi`, `FakeNewsletterSignupProtectionApi`, `FakeNewsletterSubscribersApi`.
- From `@basic/api` to `@basic/contexts/statistics/api`: `TelemetryApi`, `UsageMessage`.

`BlogPreviewApi` is replaced by `ContentPreviewApi` and `ContentPublicationApi` from `@basic/api`. `serverCustomersActive` is no
longer published.

## Contact privacy notice by default (#2107)

Contact forms now show a neutral privacy notice before Send and accept requests without a checkbox,
with JavaScript and without it. To keep a required acknowledgement, set
`app.contact.require_acknowledgement: true` under `parameters` in
`backend/config/project/services.yaml`. The website reads the server's public
`contact.requireAcknowledgement` policy; older servers without that group still require the checkbox.

The wire field `consent` remains compatible with older clients: it is optional and ignored when
acknowledgement is disabled, and must be exactly boolean `true` when enabled. Nothing about
acknowledgement is stored or included in the thank-you summary. Review project overrides of
`contact.form.consent`, `contact.form.privacy` and `contact.error.consent`, add
`contact.form.privacyNotice` in all supported project languages, and align any project no-script
contact templates. See [the build-out guide](docs/build-out-guide.md#contact-privacy-notice-and-acknowledgement-2107).

## Create a customer project

Follow the [build-out guide's creation chapter](docs/build-out-guide.md#create-the-build-out) for initialization, the first push, site identity, repository access and CI setup.

## Review privacy storage disclosures (#2106)

Compare project privacy overrides in all published languages with the shipped storage table and
[implementation inventory](docs/legal-templates.md#browser-storage-inventory-2106).
Review the remembered-device cookie `__Host-bx_remember` (operator lifetime, default 14 days),
the development session alias `bx_session`, public `bx_listing_view` and every admin account/list
preference family. Each row now names storage type, trigger, audience, purpose and lifetime.
Retain conditional notice and legal-section markers for features your project uses.

Review overridden `consent.necessaryText`: it now says session cookies support sign-in and
appearance/language cookies follow a deliberate choice, without claiming a blanket consent exemption.
Standard copy version 2 changes the public content-addressed notice version, so saved old choices
are reconsidered. Project-specific copy still participates in the same hash.
Preference cookies now carry `Secure` on HTTPS, including expiry of `bx_scheme` for system mode;
ordinary HTTP development remains usable. Storage keys and authentication protocols are unchanged.

## Newsletter offer refusal (#2108)

`POST /api/newsletter/subscribe` and `GET`/`HEAD /api/newsletter/lists` now return the module-off 404 response unless sending is ready and at least one public list exists. Discovery previously returned 200 with `available: false` and an empty list; clients must treat 404 as an unavailable offer. The shared frontend offer already does this. Signup is refused before body parsing and stores no personal data or mail. Existing subscribers' confirmation, preferences and unsubscribe (including one-click) keep their usual authorization and effects when the offer or module is unavailable. Module defaults and stored choices remain unchanged. Projects without a newsletter set `newsletter: { available: false }` under `modules` in `backend/config/project/modules.yaml`.

## Deploy jobs need a socket-free runner (#2094)

`cd.yml` and `release.yml` now request the runner label `deploy` (override: repository variable `DEPLOY_RUNS_ON`) instead of a Docker-socket label. Before adopting this version, ask DevOps for a repository-scoped runner with the label `deploy` whose jobs get no Docker socket, run in containers (not on the host), without privileged mode and without host volumes. The jobs need only `ssh`, `git`, `curl` and `jq`; images are built on the target host. In an act_runner configuration these are `docker_host: "-"`, `privileged: false` and `valid_volumes: []` under `container:` and a label `deploy:docker://<image>`; these names belong to the runner version the starter uses, so check them against the version DevOps runs. Ask also that no runner with a Docker socket or host access stays registered for the repository: a workflow on a pushed branch can request any label. Never set `DEPLOY_RUNS_ON` to a socket runner to make a waiting deploy run. If the runner is missing, the deploy job waits in the queue until Gitea abandons it and nothing is deployed: the run stays "waiting" in the repository's Actions list. Leave the workflows unchanged; see [CI](docs/ci.md#runner-scopes-and-the-build-out-boundary-1059).

## Bind the deployment key to a forced command (#2069)

The deployment job now speaks to a host-side entry point (`bin/deploy-receive.sh`) with three requests (`hello`,
`receive`, `deploy`) instead of a general shell. A host without the entry point keeps working in this release, with a
visible warning in the job output; **in the next release (v3.8.0) the general-shell path is removed**. Before then the
host's administrator follows [the host set-up](docs/deploy-host-setup.md): deployment account without administrator
rights and with a root-owned home, the four files installed as root outside the releases, a root-owned configuration
that binds the key to the stack, a key line with `restrict`, `from=` and `command=`. Adopt this starter release first,
then harden the host: an older starter cannot deploy to a hardened host (it fails closed). Afterwards set the
repository variable `DEPLOY_REQUIRE_FORCED_COMMAND=true` (the job then never falls back; any value other than
true or false stops the job). A host whose shell start-up files print output answers the probe with output and is
stopped, not treated as an old host. The key can no longer get a shell, but it can still make the host deploy an
archive of its own; the guide says what that means for your Docker set-up, and issue #2095 closes it. Operator tools (`bin/demo.sh`,
`bin/ensure-role-accounts.sh`, `bin/mail-accounts.sh`, `DOCKER_HOST=ssh://`) are unchanged and keep using the
operator's own access, never the deployment key. Build-outs add `bin/deploy-receive.sh`, `bin/lib/deploy-alphabets.sh`,
`bin/lib/deploy-receive-config.sh`, `bin/lib/deploy-remote.sh` and the new docs with the Core update.

## Guard existing Contact routes (#1488)

The updater preserves `frontend/libs/project/pages/routes.ts`. If your build-out provides Contact or
its Thanks page, import `publicModuleActive` from `@basic/api` and add
`publicModuleActive('contact')` to each route's existing `canMatch` array. Keep other guards and
their composition, custom paths, SEO data, providers and component loaders. For example:

```ts
canMatch: [existingGuard, publicModuleActive('contact')],
```

Apply this to both the form and acknowledgement routes, including localized variants. Omitted Contact
routes need no addition. The guard denies missing, failed or off public module state before loading
the component and sets the SSR response to 404. Defaults and stored module choices need no manual rewrite.
See [public module guards](docs/extension-points.md#public-module-guards-1488).

## Full run without the content-v4 job (#2136)

`Frontend · E2E content-v4` is a proof of the starter's own content model. In every repository it now runs only with the
repository variable `CI_E2E_CONTENT_V4=true`; the starter sets it, a derived project, a fork or a renamed starter sets it
only if it wants the proof. Unset, the job is skipped and the E2E report counts it as not run. A project that enables only some of
the languages `en`, `de` and `fr` no longer stops in `app:content:fixture`: the command loads the records of the enabled
languages and names the skipped ones. Set `CI_E2E_CONTENT_V4=true` only if the project switches to the v4 content model
and wants the job. See [E2E content-v4](docs/ci.md#e2e-content-v4-1889).

## Remove the starter example block (#2004)

New projects no longer include `x-demo`. In an existing build-out that does not use it, remove its registration from
`frontend/libs/project/blocks/index.ts` and delete:

- `backend/src/Project/Content/DemoBlock.php`
- `frontend/libs/project/blocks/demo-block.ts`, `demo-block.scss` and `demo-block.spec.ts`
- `frontend/libs/project/blocks/demo-block/` if the example already uses the component directory
- `frontend/libs/project/blocks/block-samples.spec.ts` (the starter's example sample tests)

Keep the registration file and your own types. The starter-owned component-layout exception list needs no local edit:
absent files under the manifest's `buildOutPaths` are not applicable. The starter itself no longer needs the example's
exception. Remove this example only if no stored content uses it; this update does not delete or rewrite stored blocks.

## Keep the boundary intact

[`.starter.json`](.starter.json) defines ownership. Project paths include backend
Project source, configuration, templates, migrations and tests; frontend Project
libraries; Project content and fixtures; `design/tokens.json`, `design/tokens.report.md`, `design/tokens.email.json`,
`design/principles.md`, `docs/project/**`, `README.md`, `.starter.lock` and
`.gitattributes`. Everything else is Core, including `.env.dist`; `ai-log/**` is
additive and excluded from boundary violations and the update byte comparison.
Never broaden the manifest locally to bypass a failure. Use the
[extension points](docs/extension-points.md), and request missing ones in the
starter with label `step:starter`.

Do not start an interim workaround without the starter PO's written approval on that issue. Follow [R-41-12 to R-41-20](plan/40-starter/41-build-out.md#merge-without-conflict): build-out paths only, no copied starter code, named environments, a backup before data changes and an ending release. Record it in `docs/project/` and remove it in the PR that adopts that release. Manual SQL is limited to local/dev after a backup; without approval, wait for the starter feature.

`bin/starter-check.sh` compares committed, staged, unstaged and untracked
non-ignored paths with the starter commit `upstreamCommit` in `.starter.lock`, which
the merge of the tag keeps in the build-out's own history. It reads the manifest from
that commit, not the editable local copy. A Core change fails with its path (exit 1);
invalid lock or base data fails with exit 2. Without `.starter.lock`, it skips
because this is not a build-out. `--root <dir>` selects another project root.
It needs no tag, no `upstream` remote, no `STARTER_UPSTREAM_URL` and no credential, so
the starter repository may stay private. It does need the full history: in a shallow
clone, or when the commit is not an ancestor of `HEAD`, it fails with exit 2 and says so;
it never skips silently.

A lock from before `upstreamCommit` (a build-out on v2.0.2 or earlier) keeps working:
the guard uses a local tag, else the merge commit that adopted the tag
(`chore(starter): adopt starter vX.Y.Z` or `Merge tag 'vX.Y.Z'`), else the initialization
commit, else `upstream`; a commit that is a build-out commit (it contains `.starter.lock`) is
never accepted as the base. `bin/starter-update.sh` writes the field with the next update. Do not
record it by hand ahead of an update: an update by an older script leaves it behind, and the
guard then lists the release's own starter files. If the error asks for it, or after any update
that an older `bin/starter-update.sh` did, set it to the commit of the current `upstreamTag`
(the error message prints the line for your tag) and commit `.starter.lock`:

```sh
git fetch upstream tag vX.Y.Z --no-tags && jq --arg c "$(git rev-parse 'vX.Y.Z^{commit}')" '.upstreamCommit = $c' .starter.lock >.starter.lock.new && mv .starter.lock.new .starter.lock
```

The CI `starter-guard` is the **Starter guard** PR step in
[`.gitea/workflows/ci.yml`](.gitea/workflows/ci.yml); it runs the same script.
The build-out CI needs a full clone (the CI checkout is one) and nothing else; do not set
`STARTER_UPSTREAM_URL` in a build-out.

## Templates and override reports

Twig searches `backend/templates/project` before `backend/templates/core`.
Register a template copy before customizing it:

```sh
bin/starter-override.sh backend/templates/core/mail/contact/contact-confirmation.en.html.twig
```

`bin/starter-override.sh <core-path>` replaces the first `/core/` segment with
`/project/`, copies the file and records `{project, core, checkedAt}` in
`.starter.lock`, with `checkedAt` identifying the adopted starter tag. In this
example edit `backend/templates/project/mail/contact/contact-confirmation.en.html.twig`;
leave the Core file unchanged.

The folder inside `mail/` is the lowercase name of the owning context. Existing
flat project leaves still take precedence for the same locale and format.
Keep their lock entries. The override report follows the Core file into its
context folder at each tag. Do not keep both project paths for one leaf.

The mail style partial `backend/templates/core/mail/_partials/styles.css` became
`styles.twig` (it renders the e-mail tokens). A build-out that overrides or
includes the old partial renames its copy to
`backend/templates/project/mail/_partials/styles.twig` and updates every
`{% include %}` of it; the file `styles.css` is no longer read. An override
registered with `bin/starter-override.sh` for the old path is registered again
with `bin/starter-override.sh backend/templates/core/mail/_partials/styles.twig`,
so that `--overrides` follows the new file.

After adopting a release, run `bin/starter-check.sh --overrides`. For every mapping,
it reports whether the Core file changed between `checkedAt` and `upstreamTag` and
shows the diff. A changed override is a notice, not a failed boundary check.
Review the Core diff, adapt the Project copy as needed and confirm on a terminal
to advance `checkedAt`. `bin/starter-check.sh --overrides --yes` records the review
without a prompt. Without a terminal and without `--yes`, changed overrides stay
unconfirmed; unchanged overrides always advance.
Commit any confirmed lock changes and template adaptations before CI.

## Read the release notes

Read [CHANGELOG.md](CHANGELOG.md) for every release after the current `upstreamTag`
through the target tag, including intermediate releases when skipping versions.
`Added`, `Changed` and `Fixed` describe the changes (the existing Keep a Changelog
style). `Breaking` identifies incompatible contracts or behavior a build-out must
adapt to; `Migration` gives the required operator or developer steps. Existing
releases also use `Upgrade notes` for these instructions; read them too. Check
configuration additions, migrations and overridden contracts before updating.
No listed breaking change means no known incompatibility for that release, not
that local override review or CI can be skipped.

## PHPUnit memory limit (#1968)

The starter raises PHPUnit's `memory_limit` to `512M` in
`backend/phpunit.dist.xml` to accommodate growth of the serial Functional suite.
Build-outs using this file receive the change with the starter update. If your
build-out has its own `backend/phpunit.xml` (which takes precedence over the
distribution file) or pins the PHPUnit memory limit elsewhere, raise that test
limit to at least `512M` too.

## Complete operator records in content sets (#2002)

**Breaking — what changed.** In both content models, a content set's `operator`
object now replaces the operator completely and is validated by the same strict
rule as an admin save. Missing or empty required fields refuse the load before
any set data is written. Omitted optional fields are cleared on replacement,
including previous demo values; they no longer inherit stored values.

**Who is affected.** Build-outs with an `operator` record in any
`fixtures/project/<set>/set.json`, including sets used for E2E. Omitting the
entire `operator` member preserves the stored record; `{}` refuses the load.

**Migration.** Before loading after the update, supply every required key with
your build-out's own valid values. The source of truth is
[`backend/config/operator-rules.yaml`](backend/config/operator-rules.yaml):
`required` lists the unconditional keys; applicable `rules[].require` adds duties
for the declared legal form, country and offering. Validation uses
[`OperatorRecord::check`](backend/src/Core/Site/Application/OperatorRecord.php)
with `complete: true`. Include internal mail recipients, sender, bounce and reply
addresses, hosting details and required people as well as public legal data.
Keep every intended optional value in the record too. The
[complete fictional demo](fixtures/demo/web-agency/set.json) shows the shape.

For example, the old conformance record is refused with:

```text
Demo set not imported: Set "acme-shop" operator missing required keys: offering, contactPerson, contactRecipients, systemRecipients, fromAddress, bounceAddress, publicReplyAddress, hostingProvider, hostingCountry; nothing was changed.
```

Nothing is changed when a load is refused. Complete the listed fields and retry.
A first load replaces a missing or seeded-demo operator; replacing an edited
operator requires explicit `--overwrite` under the existing
[confirmation and backup procedure](docs/operations.md#load-a-demo-set).

## Project Gitea token (#1989)

Rename `GITEA_ADMIN_TOKEN` to `GITEA_BOT_TOKEN` in `.env`, keeping its position between
`GITEA_USER` and `GITEA_TOKEN_CLAUDE`. Use the project's own `basic-bot` token supplied by
DevOps, with repository admin rights on this repository only. The instance admin token
is retired; renaming its key does not make that credential a project token. Instance
administration belongs to DevOps. Never print or commit either token value.

For one release, the environment check accepts the old key in the same position and
warns to rename it; `--sync` leaves that key and its value untouched. Do not keep both
names: the environment check treats them as a duplicate. Security audit and bootstrap
prefer `GITEA_BOT_TOKEN`, accepting a value under `GITEA_ADMIN_TOKEN` only as a temporary
fallback with a warning. The audit can read the key from `.env`; bootstrap still
requires the operator to export it explicitly. Status masks both names and warns when
only the old name is exported; its CI requests keep using the ordinary read token.
The PO session or human may use the project token for repository settings; Codex and sub-agents MUST NOT receive or use it.

## v3.5.2: remove the persistent merge driver (#2006)

Every build-out that ran `bin/starter-update.sh` before v3.5.2 has a persistent
`merge.ours.driver=true` setting in the repository configuration, shared by its
worktrees. It can silently discard the other branch's project changes during a
later rebase, merge or cherry-pick, even when Git reports success. Remove it now:

```sh
git config --unset merge.ours.driver
```

Compare project files changed by rebases since the starter update with the
branches' own versions before those rebases, and recover missing changes from
those versions (use the reflog to find the original commits). Review merges and
cherry-picks since the update too. Removing the setting prevents further loss;
it does not restore changes already discarded.

From v3.5.2 the updater scopes the driver to its own merge and removes a leftover
repository value of exactly `true`, reporting the removal. Other values stay
untouched. `bin/starter-check.sh` and `make doctor` warn whenever the repository
setting exists outside an update. The first update still runs the old checkout's
script, so check and remove the setting again after adopting v3.5.2.
For the first update onto v3.5.2 or later, run the review from the update branch's worktree and verify that `git diff vX.Y.Z HEAD -- bin/ .gitea/` is empty: an older `develop` checkout's guard refuses inherited starter commits by author.

## Project modules (#1965)

A build-out can now bring modules of its own: [Project modules](docs/extension-points.md#project-modules). The release
adds three files to build-out paths: `frontend/libs/project/admin/index.ts`, `frontend/libs/project/admin/index.spec.ts`
and `frontend/libs/project/i18n/en/admin.json`. The admin app imports the first one, so it must exist in every build-out.

1. `bin/starter-update.sh <tag>` adds the three files, because your build-out has none yet, and lists them under "the
   release version was taken (review them)". Keep them as they are; a build-out without a module changes nothing else.
2. If they are missing afterwards (the update was merged by hand, or the files were removed in review), the admin build
   stops at the import of `@project/admin`. Take them from the release and commit them:
   `git checkout <tag> -- frontend/libs/project/admin/index.ts frontend/libs/project/admin/index.spec.ts frontend/libs/project/i18n/en/admin.json`
3. From then on the files are yours. A later update leaves your descriptor, your module's code, its texts, its manifest
   entry and the operator's choice (on or off) as they are (`bin/tests/build-out-simulation.test.sh`).

Admin operations a build-out adds outside a module still change the starter's `docs/permissions.md` and turn
`PermissionMatrixTest` red: move them into a module, under `/api/admin/project/<name>`.

## Switching a starter module off (#2111)

You may switch a starter module off in `backend/config/project/modules.yaml` (`newsletter: { available: false }`,
`statistics: { default: false }`); the inherited backend (PHPUnit) tests stay green. In the `test` environment the starter's modules
keep the starter manifest's `available` and `default`, in both directions; your own `project_*` modules stay as declared
and `APP_MODULES_OVERRIDE` still applies last. `dev` and `prod` honour your file as before. The starter's Playwright journeys
under `frontend/e2e` are not covered: those that need a module you made unavailable fail until issue #2116 is done.

What to do: nothing, unless tests of your own boot the kernel and rely on a starter module in the state your file configures
(a starter module you switched off, or one the starter ships as not available that you made available, for example
`comments`). They now find the starter's state. Give such a test the state it needs: `ModuleStates::save()` switches an
available module on or off; for the state of your module file build the gate from `StarterModules::configured()`
(`$container->set(ModuleGate::class, new ModuleGate(StarterModules::configured(), $states, new NullLogger()))`). The
conformance example has one such test.

## Pages and posts by type (#1369)

Pages and posts share the `Post` model, with editorial `kind: page|post`.
Choose the kind before the first save; it is immutable afterwards. The server
rejects a saved kind change with HTTP 422. Create a new item of the correct kind
instead; there is no automatic conversion.

Adapt `fixtures/project/<set>/set.json` before rebuilding:

- Classify every editorial record explicitly as `kind: page` or `kind: post`.
- Pages carry content, translations, structure references and optional blocks;
  block fixtures are for pages only.
- Posts carry Markdown translations, slugs, excerpts and an explicit
  `listing: blog|news`. Use existing supported category/tag fixture mechanisms;
  do not invent `categoryIds`, `tagIds` or author keys in `DemoSet` input.
- Keep stable fixture identifiers and references. Reuse one content record for
  multiple placements instead of duplicating it.
- Keep `ManagedPage.kind: page|listing` as the separate route-owner distinction;
  do not replace it mechanically with editorial `Post.kind`.

There is no data migration for #1369. Coordinate the target environment and reset
with its owners, then rebuild the fixture-backed environment through the existing
[fixture procedure](docs/operations.md#load-a-demo-set). Review its `--fresh` plan
before confirming; its verified backup, environment checks and restore rules
apply. Keep synthetic account registries private. This rebuild instruction is
scoped to #1369. Existing `make content-upgrade`, `bin/content-upgrade.sh` and
`app:content:upgrade` commands remain available with their
[dry-run, backup, commit and rollback safety rules](docs/operations.md#upgrade-the-content-model-markdown-pages-to-blocks-appcontentupgrade-1238).

Admin addresses change as follows; update bookmarks and custom admin links:

| Old address | Redirect destination |
|---|---|
| `/blog` | `/content?kind=post` |
| `/blog/new` | `/content/new?kind=post` |
| `/blog/:id` | `/content/:id` |
| `/blog/taxonomies` | `/content/categories` |
| `/structure/categories` | `/content/categories` |
| `/structure/tags` | `/content/tags` |
| `/pages/contents` | `/content?kind=page` |
| `/pages/content/new` | `/content/new?kind=page` |
| `/pages/content/:id` | `/content/:id` |

Content at `/content` lists both kinds. Its **Manage** menu opens **Blog
categories** at `/content/categories` and **Blog tags** at `/content/tags`.
Structure stays at `/pages`. No public URL or API endpoint is renamed.

## Adopt a starter release

In the build-out, create `starter/update-vX.Y.Z` from `origin/develop` in a worktree
(or `starter/update-vX.Y.Z-test.N` for test pre-tags), and target its PR at `develop`.
If an update PR is already open, adopt the next tag on its existing branch. Commit all local work first:
the script requires an empty `git status --porcelain`, including untracked files,
and refuses a running merge, rebase or cherry-pick. The `upstream` remote must
point to the starter.

Before adopting a release with a changed job-image pin, have DevOps build and verify that tag on every eligible runner host ([Job image](docs/ci.md#job-image)); the current workflow relies on local tags, with registry publication following in #1994.

Run `bin/starter-update.sh vX.Y.Z`, optionally with `--issue <n>` for a commit
footer. It records the initial HEAD in `.git/starter-update-initial-head`, fetches
upstream tags and merges the release with the `ours` driver for build-out paths.
It reads the boundary from the release tag's `.starter.json` and checks that all
build-out paths remain byte-identical, excluding additive paths such as `ai-log/**`.
Only then does it advance `.starter.lock`, preserving overrides and recording
`upstreamTag`, `upstreamCommit` and `initialHead`, and amend the lock into the merge commit.

A release may change build-out paths itself (placeholders such as `frontend/libs/project/site.ts`,
the Project specs and READMEs); `CHANGELOG.md` says so with "This release changes build-out
paths". The update compares each such path with the previously adopted starter commit: a
path you never modified takes the release version and the report lists it (review the
list); a path you modified as well is a conflict, except the files `starter-init` seeds (`seededPaths` in `.starter.json`: the README header, `.gitattributes`, the default pages and similar), which stay yours: the update reports the release's change with its diff and you apply it by hand if you want it. The script prints the paths and rolls
back. Merge those by hand (`git merge --no-ff vX.Y.Z`), or rerun with
`bin/starter-update.sh vX.Y.Z --keep-build-out` to keep your version of exactly these
paths and ignore the release change; the report names them for review.

The first update to a release that contains this behaviour still runs the `bin/starter-update.sh`
of your current checkout (the old one). If that release's notes say "This release changes build-out
paths", the old script rolls back as before: merge the tag by hand (`git merge --no-ff vX.Y.Z`),
set `upstreamTag` and `upstreamCommit` in `.starter.lock` to the tag and its commit, commit, then run
the post steps below in the appropriate environment. Later updates use the new script.
An update by the old script does not touch `upstreamCommit`: if your lock has it, set it to the new tag's commit
(see above); without the field nothing is needed.

**After a merge by hand, remove the presentation of the starter.** `git merge` brings back the articles, pictures and version posts that `bin/starter-init.sh` had removed; only the script keeps them out. The version posts below `fixtures/demo/starter` also come into a project that is older than this folder. `bin/starter-check.sh` names these files. Remove them in the same merge with `git rm -r <path>`, else the next update stops with "starter paths changed". The folders are the `presentationPaths` in `.starter.json`.

Keep `frontend/libs/project/i18n/<locale>/pages.json` for disabled languages in the repository to avoid update conflicts; those texts are not offered to visitors. Current `bin/starter-update.sh` preserves a deleted seeded file automatically. For a deleted, non-seeded build-out file that the release changes, it rolls back unless `--keep-build-out` confirms keeping the deletion (#1913). Older updaters may fail on either modify/delete conflict: restore the file and retry, or merge the tag by hand, resolve the deletion with `git rm`, set `upstreamTag` and `upstreamCommit` in `.starter.lock` to the tag and its commit, then complete the post steps and boundary check below. Do not edit the lock ahead of a successful merge.

Usage: `bin/starter-update.sh vX.Y.Z[-test.N] [--issue <n>] [--keep-build-out]`. The optional issue
number adds `Refs #<n>` to `chore(starter): adopt starter vX.Y.Z`.
With a running stack of its own, the script runs `make migrate`, a content-upgrade summary, the token build in `frontend/` (host Yarn, then Corepack, then the running node container), and `bin/starter-check.sh --overrides`. Review the report as described above. Confirmed override lock changes are amended into the merge commit.

For update-worktree stack selection and post steps, follow [Migration safety](docs/build-out-guide.md#migration-safety-and-post-steps); `STARTER_UPDATE_SKIP_POST` remains tests-only, and the current updater has no `--no-migrate` option.

The `ours` driver alone protects only files changed on both sides; the additional
byte comparison catches every other change to a Project file that is not an accepted
release change.

For generated token-file conflicts and review of kept project paths, follow [Update preparation](docs/build-out-guide.md#prepare-the-update-branch). Read the token report for newly added contrast pairs and fix failing pairs in project tokens before merge; if regeneration leaves the final clean-worktree check red, inspect and commit that output, then run the boundary check. When the API changed, refresh and commit `docs/project/api/openapi.json` from `backend/` with `php -d memory_limit=512M bin/console api:openapi:export --env=test --output=../docs/project/api/openapi.json` ([API contract](docs/extension-points/legal-texts-and-the-api-contract.md)).

## Rollback and recovery

Before migration begins, failures after the merge starts abort an active merge
and reset Git to the initial HEAD; the error names that SHA and any build-out
deviations. A conflict or byte deviation is a starter defect or boundary violation:
record a `type:lesson` issue and fix the starter before retrying. The script never
stashes automatically; rejected pre-checks leave content, index and HEAD unchanged.

Once `make migrate` starts, failure keeps the merge commit and reports that the
database may have changed, even if the migration itself failed. There is no
automatic code rollback at that stage: recover from the backup or apply a forward
fix. `make migrate` calls `bin/db-migrate.sh`, which takes a backup first. Also
take a verified backup before updating; Git cannot undo migrations or external
post-step effects. See [operations.md](docs/operations.md) for
`bin/restore.sh <archive> --target <project>`, which restores into an empty,
isolated stack rather than overwriting the source stack.

For crash recovery, locate the saved initial SHA with
`git rev-parse --git-path starter-update-initial-head` (normally
`.git/starter-update-initial-head`; linked worktrees use their own Git directory).
Before resetting, determine whether migrations or post steps ran and preserve
any work created since the interruption. If recovery requires code rollback,
abort an active merge, reset to the recorded SHA and remove the recovery file
only after successful recovery. A hard reset discards tracked work and never
restores the database. The script removes the recovery file on ordinary exit,
except when automatic rollback fails; it also reports the SHA, and successful
updates retain it as `.starter.lock.initialHead`.

## Finish the update PR

Follow [Approval and merge of an update](docs/build-out-guide.md#approval-and-merge-of-an-update) for the versioned reviewer route, PR report, exact-head gates and merge-commit command.

Run `bin/starter-check.sh`, the build-out's CI and open the update PR against `develop` as the normal author bot, never the settings bot. Its body records per path what was taken, kept or merged by hand, the upgrade notes of every adopted release marked applicable or inapplicable with reasons, migrations, post-deploy steps, skipped local steps and visible changes. Enable Gitea's **merge commit** style
exclusively for `starter/update-vX.Y.Z` update PRs (including test pre-tags), so
upstream ancestry survives. Ordinary feature/fix PRs are squashed; verified back-merges also use merge commits. The reviewer checks build-out changes (`git diff <tag>..<head> -- <build-out-paths>`), the update report and the clean tag merge (`git merge-tree`), rather than re-reviewing the starter's history. Hand resolutions and project fixes must be explicit; they are not automatically a verified clean merge. Reviewer selection follows [Review independence and routing](docs/runbooks/agent-operations.md#review-independence-and-routing).
After exact-head approval and green CI, use `bin/pr-merge.sh <pr> <head-sha>` for a verified stable update; until the checkout contains the #2010 helper, merge through the Gitea API with `Do=merge`, because `pr-automerge` does not accept `starter/` branches. From v3.8.1 or older the script of the old version cannot merge the update: it cannot read 50 or more status messages and stops with "no list of statuses". Start the one from the worktree of the update branch. It reads the logs from the main checkout.

After moving a package branch onto an update branch, compare the project's route and export files with the package's own version (`git diff <old package head> -- <files>`): a rebase can drop a hunk without a conflict when the update branch changed the same lines.

For a stable release update into `develop`, use the ordinary bot review commands:
`bin/ai-claude-review.sh review-pr <pr> <head-sha> APPROVED <body-file>` for
Codex-written build-out work, or `bin/ai-codex.sh review-pr <pr>` for Claude-written
work. The reviewer must be an independent session. The trusted review checkout
needs an `upstream` remote configured with the build-out's trusted starter source;
the guard resolves its tag with `git ls-remote`, dereferencing annotated tags,
then fetches upstream `main` and requires the tag commit to be reachable from it.
Local tags never establish trust, and a missing or unreachable source refuses review.
The guard verifies the `starter/update-vX.Y.Z` branch, the head's `.starter.lock`
version (and `upstreamCommit` when present), and a two-parent update merge with the
exact tag commit as its second parent. Only PR commits not reachable from that tag
count for reviewer selection, including the update merge, conflict resolutions
and build-out work before or after it. Inherited starter commits by both bots do
not make the update mixed-author. Keep resolved paths and semantic edits listed
in the PR body; the reviewer also receives the verified resolution diff.
Missing or inconsistent evidence fails closed. Mixed authors among the new work
still require the existing independent review route. Exact-head approval and CI
remain required; this exception never applies to `main` or test pre-tags.

### A required check is red

Read the failing log and reproduce the same check in isolated pristine-tag trees, first without `.starter.lock`, then with a valid build-out lock for that tag, under the same test conditions. A reproducible failure on the tag, or introduced solely by the valid lock, establishes a starter defect; a project-only failure still needs its cause established. Report the job, test, source line and both results on a starter issue labelled `step:starter`. Do not change project code or disable checks to hide a starter failure. A released-tag defect that blocks required checks or the updater qualifies for a patch under the [hotfix rule](plan/00-way-of-working.md#git-flow).

Wait for the fixing release and lift the open update PR to its tag. The only exception is the build-out human owner's explicit decision for this PR, recorded in a comment naming the job, cause and starter issue. The starter PO cannot waive another project's gate; an agent never bypasses it or changes protection to make the merge. Any human override is performed by that owner. The exception ends with the named PR.

If the same starter defect keeps build-out `develop` or its nightly run red, keep a project issue open linking the starter issue and naming the known job/cases. Each affected PR names those same cases. Other PRs wait unless their own run has no additional failures and the human owner explicitly extends the exception to each PR by name; the previous update's exception never carries over. The fixing adoption closes that record only after the checks pass. See [Merge](plan/00-way-of-working.md#merge).

For untagged compatibility trials and branch checks after adoption, see [When a required check is red](docs/build-out-guide.md#when-a-required-check-is-red).
