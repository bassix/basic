# Changelog

All notable changes to this project are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Only changes a visitor, an operator or a developer of the starter can notice are listed; the pull requests carry the detail.

## [Unreleased]

## [3.12.1] - 2026-12-31

### Fixed

- E-mail: **Verify IMAP**, filing in Sent and reading returned mail work on servers whose web server has no `pcntl` and whose `posix` is a loadable module. Before, no mailbox opened there. If something is missing, the page says in plain words what to ask the hosting provider for, and `app:mail:check` names it as well. (#3124)
- E-mail: **Verify IMAP** recognises the folder for sent mail under its usual names in seven languages. When it finds none, the page says so and offers the list of folders, and after a failed check it no longer shows the earlier success beside it. (#3124)

### Upgrade notes

- Nothing to do on most servers. Without Docker, set `PHP_CLI_PATH` if the command line program of PHP lies in another folder than the one of the web server. (#3124)
- Projects with a pipeline of their own: set `CI_JOB_IMAGE=true` and `CI_IMAGE_REGISTRY` together. The note of v3.12.0 said that the jobs only take longer without them; in fact `Tooling · Tests` turns red. (#3124)

## [3.12.0] - 2026-12-31

This release changes build-out paths: `frontend/libs/project/e2e/home.spec.ts`. bin/starter-update.sh takes them over where the build-out did not modify them and lists a conflict where it did.
This release changes seeded build-out paths: `README.md`, `backend/src/Project/Content/DemoBlock.php`, `frontend/libs/project/blocks/demo-block/demo-block.scss`, `frontend/libs/project/pages/routes.spec.ts`, `frontend/libs/project/pages/routes.ts`. bin/starter-update.sh updates a seeded file the build-out never modified, keeps a file the build-out changed (merge the starter change by hand if the starter changed it too, no conflict stop) and creates a new seeded file once.

### Added

- Staff can answer a request from one contact person of a company: **Export data** in the row of the person saves a file about this person alone. Before the export and before **Remove contact person** the dialog lists the other entries that name the person. (#3050)
- The handbook has a quick start with ten steps from the first sign-in to the first published page, a chapter with eleven common tasks and a chapter on what to do when a person asks for their data or wants it deleted. All three are there in seven languages. (#3030)
- The dashboard shows whether the scheduled jobs run and lists each one with its last run, the late, missing and failed ones first. A page or post whose planned time has passed without a publication says so in the list and in the editor, and such a post counts as scheduled, no longer as published. (#3055)
- Text, gallery, text with image and the sample project block have a **Width**: `Wide` puts a block into the wide column of a managed page. Existing pages look as before. (#3007)
- basic can be published: `bin/public-export.sh` writes the public tree of a release without our history and stops when a private name, address, file or secret is still in it. The public repository will be <https://github.com/bassix/basic>, with one commit and one tag for each release. (#1997)
- The starter blog has a post on version 3.12, in seven languages. (#3104)

### Changed

- The languages of a site appear in the order of `SITE_LOCALES`: in the language switch, the tabs and filters of the admin and the `hreflang` links. An editor opens in the first language of the site, unless its address names another; `languageOrder` still decides the language switch where it is set. (#3053)
- The older chapters of the handbook use one name for each thing and say what has to exist before a step works, for example a verified sender account before a reply. They also name what only the administration can do and what a switched-off module takes away. (#3030, #3058)
- Labels that read oddly are corrected in Dutch, Polish, Spanish, French and Italian, above all in the e-mail settings and the outbox. Dutch also says "verzenden" instead of "versturen" on the public website, so projects whose tests or texts quote these labels follow them. (#3030, #3058, #3063)
- The administration sees the link **Open the structure** in the editor of a page. (#3058)
- The demo agency presents its services, customers, projects and blog on a new start page, and its services page says what a small company gets and what it costs. A site that has already loaded the set `web-agency` keeps its pages until you load it again with `--overwrite`. (#3007)
- The start page no longer says that customers can sign in, because accounts for customers are still being built. (#1997)
- Scripts, pipeline and documents no longer contain the address of our Git server. `bin/starter-init.sh` takes the starter from the repository of your checkout, and without `origin/develop` the checks compare with `origin/main`. (#1997)
- Projects can put a component into the header (`SITE_HEADER.claim`), change the confirmation box of the contact form and add menu entries without turning tests of the starter red. `bin/starter-init.sh` gives the nightly run a minute of its own, `bin/starter-check.sh` names articles and pictures of the starter that a merge brought back, and `yarn tokens:build` warns about a missing mail logo. (#3037)
- `composer test` runs the functional tests in one process for each folder and stays below the memory limit, and the backend checks of `make check` no longer depend on the memory limit of the PHP on your computer. (#3037)
- Pipeline: longer time limits keep a healthy run from turning red, and the jobs that fail most often start earlier. The optional variable `CI_CLOSING_RUNS_ON` gives the ten closing jobs a runner label of their own. (#3068)
- A complete run also counts for another commit with exactly the same files, for a release and for a hotfix. A hotfix goes into `main` only with the proof of a complete run. `bin/pr-merge.sh` no longer tidies worktrees after a merge into `main`. (#3068)
- `bin/pr-merge.sh` and `bin/pr-automerge.sh` no longer wait for `Pipeline · Budget` and `Nightly · Notify`, which only report about a run. If one of them is red, the merge still stops. (#3068)
- The go-live guide begins with what any hosting has to provide, then describes the way with Docker and the way without it, up to updates, backups and the first installation. (#3035, #3069)

### Fixed

- The attachments of a contact request stay on the page when you read, answer, assign or move it, and a conversation shows every entry once. The contact form lists exactly the files that go out and keeps the text of the visitor without JavaScript too when it cannot be sent for the moment. (#3012)
- The button of the media library that takes pictures and documents is called **Upload files**. (#3012)
- After staff save their profile, the chosen language and what they have typed stay. The profile offers all seven languages, also where the website has fewer. The language switch in the header is off beside unsaved changes; that follows with #3129. (#3014)
- An invitation that runs out while the list of users is open is shown as expired everywhere at once, and the list keeps your filters, page and selection. (#3014)
- When two people save at the same moment, or the database is away for a moment, the server asks to try again shortly and no longer reports a general error: 503 with `Retry-After`, under `/api` with the code `store_unavailable`. With MariaDB a worker also recovers by itself after such a conflict. (#3082, #3100)
- The customer list shows full contact details and also finds telephone numbers with a country code, slashes or dots. Quick selections count every row, and enlarged text fits better in the header, the customer cards, the profile, the user list and the dashboard. (#3041)
- In the contact list, labels and values stand on one line from a width of 640 px, also with several lines and with text at 200 %. (#3072)
- **Comments › Settings** says when the choice "Signed-in customers" has no effect, and what to switch on. (#3063)
- The Message-ID of an e-mail ends in the domain of your sender address, which spam filters expect. If the sender has no public domain, it ends in the host of the website, and a site without any public name keeps `basic.invalid`. Answers and delivery reports still find older e-mails. (#3057)
- Every page of the website has one address, and other spellings lead there in one redirect: `/de/` to `/de`, `/contact` to the contact form in the language of the visitor. A page whose data cannot be loaded for a moment stays in the search engines. (#3036)
- The address of a page stays when its script cannot be loaded, and without JavaScript the entries of a crowded header no longer cover each other. (#3036)
- The table of contents of a legal page and of the style guide marks the last section at the end of the page. (#3037)
- A comment in a legal text without its closing `-->` no longer hides the text below it, and the preview says that it is damaged. (#3091)
- `make setup` alone starts a fresh clone: it creates a local environment, says at once when memory or disk space is short and ends with the addresses and the next step. An existing `.env` stays as it is, and the template keeps `prod` for servers. (#1997)
- The first start of a project needs up to 18 MiB less memory and stays below the 128 MiB that PHP allows on many shared hosts. (#3066)
- Backup, migration and deployment are more reliable. (#2980, #2982, #2983)
- Under `make dev` a file change no longer stops a project that has page addresses of its own. Two owners of one address are still refused. (#3072)
- The style guide waits for the check of the session and answers 503 with `Retry-After` when the check fails, no longer 404. (#3053)
- The admin no longer writes an error to the browser console when the text gets larger than 125 percent while a page is open. (#3086)
- The description of the API says correctly when a password is asked for again: for the module switch, the settings of a module, the erasure of a newsletter subscriber and the deletion of a contact request only in a session restored by "Stay signed in". (#3069)
- The control room reads long lists from Gitea again and keeps the other lists current when one cannot be read. (#3039)
- More tests cover backup and migration, and their slowest parts run in jobs of their own. (#2978)

### Security

- Security holes are closed. Install this version soon. (#2981, #3036)

## [3.11.2] - 2026-12-30

### Fixed

- The text font shows all its weights in Safari, on iPhone and iPad. The font file lacked the table `STAT`, so WebKit drew regular, semi-bold and bold text thin. Letter shapes and widths in other browsers stay the same. (#3065)

### Upgrade notes

- Projects with a font of their own: `yarn tokens:build` now stops at a variable font without the table `STAT`, because Safari, iPhone and iPad draw all its weights thin. (#3065)

## [3.11.1] - 2026-12-30

### Fixed

- The browser of the E2E journeys speaks the first language of the site. A project that offers English without beginning with it no longer fails the admin journeys. (#3051)
- A project can name single files in `frontend/libs/project/motion-exceptions.json` that may use `new KeyframeEffect()` and `new Animation()`, each with a ticket and a reason, until the starter can play such frames itself. (#3051)
- A page that the server delivered keeps its content, canonical link and place in search engines when requests of the browser fail. The browser starts with the answer the server rendered with and no longer asks for the page a second time. This applies to pages, groups, listings, posts and topics (#3054).

### Upgrade notes

- Projects whose first language is not English: check E2E specs of your own that relied on an English browser. Projects with scenes that no score can express: list their files. (#3051)

## [3.11.0] - 2026-12-30

### Added

- Build-out modules can add sidebar entries, keyed settings, a dashboard tile, an attention count and a public availability response. The conformance profile generates an Opening hours example (#2091).
- The admin contract check accepts both service name lists and full service declarations in a project module manifest (#2091).
- Modules can declare services and report missing or invalid address keys. Build-outs can attach external services to starter modules (#2119).
- Project modules can supply a privacy section in each site language. Administrators review the text and provider hosts before activation. Adding a fragment to an active module requires fresh activation. Warmup rejects translations without visible text. The section stays visible while records remain (#2130).
- The development media worker can read project privacy fragments when it starts (#2130).
- Modules can record their id on image imports and receive ready or failed results on the ordinary worker. Image details in the media library show which module imported the image. Private records retain the module id and the worker retries failed result dispatch twice (#2133).
- Run `node bin/check/license-inventory.mjs --write` after dependency updates to rebuild the licence inventory for both lock files, including optional platform packages (#2584).
- The version 4 page API can copy a page into an unpublished draft with its own addresses. Shared content stays linked and other content can be edited independently. Choose a source under New page or use Duplicate in the Pages list to review which contents stay shared before creating the draft.
- Editors can choose a document beside a block or menu address. The link stores the document id. A warning names private or trashed documents before saving. If you withdraw the document, the website keeps the button label as plain text and hides the menu entry. Document links in raw HTML follow renames and lose their destination after withdrawal, including in newsletters. The library lists where these documents are used.
- Administrators can restore a verified deployment backup and its previous release with one command after checking the loss counts. A pending module confirmation cleanup no longer blocks restore. The note stays until the restored release passes health checks and takes over. Deployments save loss counts before a listed migration can remove a table. Restoring a database ends staff and customer sessions and clears remembered devices. The command requires independent confirmation of newsletter and account erasures through the stop of writes, keeps a copy of the current state and can resume after interruption (#2648).
- Editors can replace a document in the media library. Existing links deliver the previous file until the new file is released. The storage check covers both files while the replacement waits (#2715).
- After an interrupted restore, `app:restore:finish` joins erasure lists and repeats deletions. Retrying after interrupted cleanup recovers the moved files. Backup and deployment stay blocked until the operator confirms reconciliation of each source list and staged source contact deletions have recorded outcomes (#2822).
- The Blog and Pages APIs now accept a lead picture caption for each language of a post. Public post details and structured data use only the post’s own caption and only when the picture is public. Media library captions stay private. Both editors let authors write a caption or explicitly copy it from the library. It appears below the picture on the post only.
- Staff can find existing customers and new customer records in one directory and maintain records without enabling the customer area (#2905).
- Directory searches match both forms of the German sharp S (`ß` and `ẞ`) on MariaDB, PostgreSQL and SQLite (#2905).
- SQLite directory searches also find names with titlecase letters such as `ǅ` (#2905).
- Staff can enter a private customer with just a last name and find or correct customer numbers for both sources. A deleted number stays reserved (#2905).
- Staff can keep up to 50 contact persons per company and 100 contact details across the customer and its people. They can choose a main contact and record each person's function. Registration never joins a company (#2905).
- Existing website customers keep their sign-in. Registration directs active holders there. A request to change to a reserved e-mail address replaces the previous link without revealing who holds the address (#2905).
- Staff can apply bulk actions across both customer sources and see each result. Customer links in comments open the existing website customer (#2905).
- Staff can open related enquiries and subscriptions without the customer area. Website registration checks the same limits for new addresses and addresses already entered by staff (#2905).
- The starter blog has a tenth post: what version 3.11 brings to the owner of a website, in seven languages and with a picture (#3019).
- A build-out registers the writing routes and tables of its modules for the check of the languages in `backend/tests/Project/localized-writers.txt` (#3021)

### Changed

- Motion scores now draw hops on a round arc and can pause travel at named points on an SVG path (#2113).
- Control room statistics and issue retrospectives reuse parsed headers for finished days. Both commands accept `--fresh` to read the log again (#2712).
- The record commands use the same storage path checks as the rest of Core (#2734).
- The shell split test reports the slowest part and checks the time available for the full and critical suites against measured pipeline times (#2765).
- Help now separates customer records from customer area accounts and invitations in all seven languages (#2884).
- Menus skip unused fallback titles and topic pages reuse one set of archive counts for all languages (#2889).
- An independent agy approval can now qualify a feature or fix attributed solely to Codex or solely to Claude for auto-merge into `develop` after green checks. Gemini and Antigravity co-author trailers rule out agy review. Sensitive changes, including environment files and CI checks, also need Codex or Claude approval on the same head (#2994).
- A link of a crowded website header that is reached with the keyboard comes into view completely (#3021)

### Fixed

- Crowded website navigation now scrolls within the header without JavaScript, keeping root links reachable without widening the page (#2055).
- Visual tests now wait for hydration and layout before measuring the long dialog on a phone (#2103).
- Visitors can still read the text sent by the server and reload the page if its script fails to load (#2639).
- Concurrent agent hooks now log a message once and can retry immediately after an interrupted write. When session state is unavailable, hooks preserve prompts and answers without IDs. Claude and Codex now keep distinct subagent prompts and replies even when they inherit the same prompt or turn ID. Interrupting a child prompt or replaying an older one no longer hides the next reply. Codex keeps identical replies to different prompts even when both the session and shared keys directories are read-only. Long descriptions no longer cause duplicate entries. Git also ignores a linked `ai-log` folder (#2721).
- Isolated CI browser tests restore changed menu entries, pages and content after a timeout. Local runs without a snapshot keep their usual cleanup and report that no snapshot was used. Shared media evidence runs clean up by creation ID, preserve other editors' changes and keep images used by other posts. A folder conflict no longer prevents restoration of the QA account language. The nginx recreate check explains when to rebuild the PHP image (#2735).
- Visitors see the maintenance page until the new release passes its health checks. If a check fails, the page stays up while the previous release returns (#2757).
- Production setup skips persona mailboxes and requires explicit first contact and system recipients for deployment. Set `MAIL_INITIAL_CONTACT_RECIPIENT` and `MAIL_INITIAL_SYSTEM_RECIPIENT` on first install. For upgrades check both lists in Website owner. Saving the website owner with empty sender, bounce and reply addresses keeps the server settings. Production workers report stored address problems at startup and continue. The Outbox explains why a notification to a missing or reserved operator recipient failed. Reseeding rechecks the locked operator before replacing legacy data. Production deployments check mail addresses before backup and name fields with reserved domains without exposing addresses (#2759).
- Control room tests distinguish same size Git edits, retry confirmed port collisions, reap reader children at shutdown and check health within the recovery window (#2763).
- Workers paused for backup start again after a power cut and stay stopped during a breaking migration. Users with Docker access can still back up and deploy without read access to Docker's data directory. A failed deployment with a maintenance note resets the restart policy even for exited workers. Its watcher also attempts this when Caddy is down. Health reports mail or media waiting over five minutes, including custom mail queue and table names. Recovery instructions explain when to restore a MariaDB backup (#2769).
- Local and deployment builds check the sources copied by the selected images and show a safe repair for checkouts made under a strict umask (#2774).
- The media release inventory checks the report path before scanning and explains why it cannot create the file (#2778).
- Backups made by `make demo` and `make fixtures` keep all archives while a migration keeps the site closed. On deployed stacks, native imports, Docker imports, fresh volume resets and container backups started by `make migrate` leave pruning to regular backups even when the site is open (#2780). On these stacks, fixture imports and all fresh resets wait until `make migrate` finishes its backup, migration and queue setup. A refused Docker import or a failure before import starts no longer blocks the next backup or deployment. After a failed migration, interrupted Docker import or failed Docker reset, check for unfinished work before clearing `.fixture-running` as described in `docs/operations.md`.
- A restore from the archive alone lists the enquiry IDs for aborted deletions and explains how to delete them again. Version 1 archives with open deletions are refused before import (#2781).
- `make migrate` now stops before changing the database when its backup reports a damaged list of erasures. Both deployment and `make migrate` show the repair command (#2782).
- Use `bin/demo.sh` with `--no-activity --no-accounts` on a fresh installation to load starter content before importing the records of a live site (#2784). A v4 overwrite with `--no-activity` refuses to remove posts with comments but clears stale receipts for permanently deleted posts. A native fresh load now requires a backup even when only mail remains.
- Running setup again preserves the recovery file named after a failed write to `.env` (#2795).
- Frontend quality now checks the types of Jest specs and fails the pipeline on errors (#2805).
- Bulk customer and account actions now keep earlier results when a database operation or commit fails. The failed row and all remaining rows report `store_unavailable` (#2809).
- Backend tests no longer report a skip when a Mac file system rejects a name with invalid UTF-8 (#2817).
- Concurrent Git fetches no longer interrupt verification of the pull request head during a review (#2819).
- Polish retry messages now say “za 1 minutę”. Media retry countdowns use the correct unit forms in all seven languages (#2821).
- Keyboard focus moves to Reload when it replaces the confirm button in a customer or user dialog (#2824).
- Account and newsletter routes now reject JSON objects supplied in place of lists, just as person routes do (#2838).
- When a block cannot be saved because a document is not released, the field asks for a released document (#2843).
- Customer links open the counted contact requests, guest comments and newsletter subscriptions without putting the email address in the URL. Each record identifies its customer in one query (#2845).
- Percent encoding a letter in a URL no longer turns an email check into confirmation, prevents ending other sessions or sends an archive retry to the resend handler (#2846).
- The staff area now clears the browser's remember cookie when staff change their password or confirm a new email address while signed in to that account (#2850).
- Staff no longer receive a queued reactivation notice after their account is deactivated again or its security version changes (#2863).
- When you add a newsletter subscriber or import confirmed subscribers, a field error now replaces the previous waiting time (#2864).
- The website stops sending new API requests when the eight seconds for rendering a page have elapsed (#2865).
- Local checks run the backup retention test once when both the backup script and its retention test change (#2870).
- Long numbers and media sizes wrap inside admin dashboard tiles at 200% text size so the page fits the window (#2875).
- Replaying newsletter erasures after a restore leaves the erasure log unchanged and retries pending mail deletions (#2876).
- Customer and staff downloads now keep long comment and mail histories in a temporary file so the export can finish within the PHP memory limit (#2877). Two downloads can hold up to 128 MiB each. The server checks free space before each write. Both downloads stream through nginx without a second temporary file.
- If a deployment cannot write its first line to `progress`, it now names the file and confirms that nothing changed (#2878).
- Lists and the command palette on MariaDB now find newly saved names, titles and labels even when an accent arrives as a separate character (#2880).
- The control room and supervisor check every page of commit statuses so a failed or pending job after the first fifty cannot leave a pull request looking green (#2885).
- Sorting customers by name places Åberg under A, including when the list spans several pages (#2892)
- Customer searches match both ẞ and ß in company and contact names (#2892)
- Customer lists show the matching contact, customer pages use the customer name and settings appear only with the customer area (#2892)
- Customer searches load matching colleagues and contact details only for the current page (#2892)
- The customer area handbook explains why registration sends no email for an address staff already entered and how to invite the person (#2892)
- Customer searches keep the main contact when the same search also finds a colleague (#2892)
- Customers help explains how to turn on the customer area even when it is off (#2884)
- Customer forms return focus to changed rows and guarded dialogs handle Escape when focus falls back to the page (#2892)
- The module switch explains that saved data becomes available again (#2892)
- Content sets reject malformed files and misspelled fields in import records before replacing records. Site settings, mail, newsletter data, comments and visit counts now trigger a backup even when the database holds nothing else (#2894).
- The journal releases the event for retry if it cannot read or mask an entry. Claude and Codex withhold verdicts without masked review text (#2898).
- Complete and nightly CI runs and pull requests that change the customer area now fail when a customer browser journey fails or skips (#2899).
- Staff can keep and edit customers without sending invitations that the website cannot open. Invitations for the customer area become available with its website pages (#2906).
- Turning off Blog now prevents changes to posts and listings selected in an open tab, including permanent deletion from the trash. Ordinary pages remain available. (#2984)
- An old removal confirmation leaves a newly published page online, even when another language was published. Other selected pages can still move to the trash (#2985).
- Editors can save document links before release and see document names in blocks and Structure. Only public documents have working links on the website. Page copies get localized titles and readable addresses. Menus follow published title changes unless an editor sets a label.
- Demo imports name pages with inherited menu labels when they block Home replacement or move up after their parent is removed.
- Searching for media or documents no longer saves the surrounding form. Duplicate in the page list keeps the original parent when available.
- Previous image originals stay private until retention expires and an operator runs `app:media:prune`, even when release, withdrawal or trash activates the replacement (#2986).
- Retrying an interrupted image replacement after five minutes now uses the submitted file and reports a failure if it is missing. (#2987)
- Media keys in use or required by the website can no longer be renamed or cleared. This keeps the default share image on pages without their own image (#2988).
- The contact form now keeps a corrected answer or a forgotten attachment when a visitor sends the same message again within a minute. Identical retries still produce one request and one notification per recipient (#2989).
- Opening a contact request no longer reopens it if a colleague marks it as done while it loads (#2990).
- Contact keeps customer replies unread until the conversation displays the matching reply, even after a loading error or an interrupted visit (#2991).
- The customer directory and command palette avoid repeated full index scans on PostgreSQL after a large import. PostgreSQL and MariaDB refresh table statistics after bulk loads and restores.
- The header stays in place as navigation loads. Long menu links fit the scrollable row without JavaScript (#2999).
- API exports get enough memory to encode the full schema in starter and project builds (#2999).
- Crowded header links keep their focus outline and a native scroll bar before the menu takes over. Scrolling without JavaScript no longer snaps back to the focused link (#3001).
- Staff see an image processing failure when the worker exhausts both retries to save the result (#3001).
- Hourly erasure exports check free space on the share. The timer still checks the archive when a failed migration has closed the site (#3001).
- Customer forms put keyboard focus on the first field when the dialog opens (#3001).
- Statistics cleanup bounds each page by day. The media inventory recognises retained image originals and `app:media:prune` starts a new retention period when a reused original is replaced again (#3001).
- Contact forms explain how to attach files again. Earlier replies show an unread hint. Customers open after invitation and registration search has a visible label (#3001).
- A deployment to a site that is reached by its IP address passes the health check behind the maintenance page (#3009)
- On MariaDB the search with Ctrl K also finds names with rare capital letters such as Ⱥ, Ƀ, Ɏ or ẞ (#3021)
- On PostgreSQL the search in the customer list stays quick right after many customers were added at once (#3021)

### Upgrade notes

- Delivery groups mail types by module for readers of the outbox. Mail templates now live in context folders. Existing project overrides still work. Update custom mail status grants for service and editorial staff (#2088).
- Update installed deployment wrappers and libraries. Retire removed services and one-off containers before deploying. Custom deployments must clear obsolete module confirmations after a healthy switch in either direction. Review any active project module that gains a privacy fragment before switching it on again (#2130).
- Replace project animation code with timed `keyframes` in a `bx-motion` score. Use `registerMotionScene` for custom playback. The motion rule now also rejects direct animation constructors (#2678).
- Add `--erasures` to the hourly backup check to send encrypted contact, newsletter and account erasures for recovery after host loss (#2754). The timer refuses to replace a verified export if a list loses or changes earlier entries.
- Check that both releases support nginx redirects, update the installed deployment scripts and forward visitor traffic to Caddy over HTTPS before deploying (#2757).
- Sync the environment keys and correct production mail routing in Website owner before deploying. Only a first installation needs initial recipients (#2759).
- Dev and Stage now keep separate sign-ins on the same host. Staff and customers must sign in once again on each. Production keeps its cookie names by default (#2802).
- Existing rows stay unchanged. Save affected names again to make them searchable on MariaDB (#2880).
- Records import refuses names that exceed the column limit after composition and preserves unrelated JSON values (#2880).
- Customer sets now reject first and last names with leading or trailing nonbreaking spaces (#2880).
- Pause writes and back up the database before migrating the customer directory. The migration refuses rollback once numbers have been issued. Restore the backup for recovery. Verify number assignments and existing sign-ins before reopening (#2905).
- Remove custom fields from content set records before loading them (#3001).
- Leave at least 194 MiB free on the backup share before each hourly erasure export (#3001).
- Register the writing routes and `project_*` tables of project modules in `backend/tests/Project/localized-writers.txt` (#3021).

## [3.10.1] - 2026-12-29

### Fixed

- When a subscriber changes their topics, a newsletter waiting in the queue is sent only if the subscriber still belongs to the campaign’s audience. The campaign counts a cancelled delivery once as skipped (#2979)

### Security

- API Platform 4.4.13, league/commonmark 2.12.1, egulias/email-validator 4.0.7 and nette/utils 4.1.7 replace versions with published security advisories (#2964)
- Visitor statistics count visits to newsletter confirmation, unsubscribe and preference pages without keeping the personal link. Earlier counts are combined for the same day and page. See [the newsletter guide](docs/newsletter.md) for what to check on an existing site (#2972)
- Restoring a backup signs out staff and customers and forgets remembered devices. Everyone signs in again (#2975)
- When an editor releases an image while its replacement is being prepared, the reviewed image stays public until an editor releases the replacement. Retrying an interrupted replacement keeps the submitted file and its approval status. Once the replacement takes its place, the old private original is removed (#2976)
- Scheduled posts keep their images private while Blog is switched off. When Blog is switched on again, the usual publication checks apply (#2977)

### Upgrade notes

- Switch off **Statistics** under **Modules** before updating or going back to v3.10.0. Pause writes and workers, verify a backup and run the migration on update. It preserves daily totals even after rollback. Switch Statistics back on only after migration with all instances on v3.10.1. Before reopening a restored site, check the backup, accounts and newsletter preferences. See [the upgrade notes](UPGRADING.md) (#2996)

## [3.10.0] - 2026-12-26

This release changes build-out paths: `fixtures/project/README.md`. bin/starter-update.sh takes them over where the build-out did not modify them and lists a conflict where it did.

### Added

- Where the module `customer_account` is made available, staff create, edit, trash, restore and delete customers of the new person model under `/api/admin/customers`; a customer needs no sign-in. The starter keeps the customer accounts of today and the module stays unavailable until the area for customers exists (#2506)
- Where the module `customer_account` is made available, Customers in the administration lists people with and without an account, with the tabs All, Without account, With account and Trash, and staff add a customer without a sign-in. Invitation, deactivation, data export and the address book belong to it (#2506, #2507, #2511, #2513)
- Where the module `customer_account` is made available, staff keep an address book for every customer of the new person model. A customer can have up to 50 addresses of their own; staff can add one while the book holds fewer than 50. Each book has a default for billing and one for shipping. Staff mark what they entered as shared; the customer sees it once the area where customers sign in is there (#2507)
- In the administration the page of such a customer lists the addresses and marks what the customer does not see yet. Staff add, change and remove addresses there, set the defaults for billing and shipping and share what is marked (#2507)
- Where the module `customer_account` is made available, customers sign in under `/api/customer/**` with their own cookie `__Host-bx_customer` and their own session table; a staff session and a customer session never open each other's area. The starter keeps the sign-in of today (#2508)
- `bin/console app:customer:grant-account` gives a customer whom staff added a sign-in for the customer area on a development or stage host; the password is read from standard input (#2508)
- Where the module `customer_account` is made available, customers can stay signed in (cookie `__Host-bx_customer_remember`), see the devices they are signed in on and end one or all others; a session restored by "Stay signed in" confirms the password once before it ends a device (#2509)
- Staff end all sessions of a person from the page of the customer with "End all sessions": the person is signed out on every device, also where "Stay signed in" was chosen, and signs in again with the same password. Open links for a new password and for confirming a new e-mail address stop working and have to be asked for again. Data, password and addresses stay, and other persons of the customer stay signed in. For a client of your own: `POST /api/admin/customers/{id}/persons/{personId}/end-sessions`, permission `customers.write` (#2509)
- Where the module `customer_account` is made available, customers read and change their own name and language under `/api/customer/me`, keep telephone numbers as contact details, and set a new password with the current one; a new password ends every other session and device (#2510, #2860)
- A customer changes the e-mail address of the account through a link sent to the new address; the mail to the new address names nobody, the address moves only when the link is confirmed in a session of that account, and a staff account with the same address is never touched. Another customer who holds the address gets a neutral notice, at most once a day (#2510)
- A mail with the link for a new address that waits in the queue is not sent any more when the link can no longer be confirmed, for example after a new password or after staff ended all sessions (#2510)
- The `version` of `GET` and `PATCH /api/customer/me` is a number over what the customer sees, not the revision staff name: a change by staff that the customer cannot see no longer refuses the customer's next own change with 409 `version_conflict` (#2510)
- Where the module `customer_account` is made available, a signed-in customer downloads their data (`GET /api/customer/export`), closes the account with the password (`POST /api/customer/close`) and comments under the name shown in their account (`POST /api/customer/comments`). The website uses these calls with v4.0.0 (#2511)
- On a website with the customer area, staff export the data of a customer with **Export data** too: also for a customer without an account, from the trash and while the customer area is switched off (#2511)
- Deleting such a customer for good also removes the devices, open links and password resets, empties the stored mails and replaces the name on the customer's comments with "Former customer". After a backup is restored, `app:account:replay-erasures` repeats the deletion, and an older record file does not bring the customer back (#2511)
- `app:records:export` and `app:records:import` move the accounts of the customer area with their password (#2511)
- A project that keeps records under the id of a person of a customer takes part in the data export and the erasure with `App\Core\Customers\Application\Person\CustomerRecords` (#2511)
- The data export of a customer says under which name each comment was written, also for the accounts of today (#2511)
- Where the module `customer_account` is made available, visitors register for a customer account under `/api/customer/register` while registration is open. Until the link in the mail is used, the registration is a record of its own, and no customer is created or changed. The answer is the same for every address. Whoever confirms decides the name and the language, whatever the request said (#2512)
- The customer list of the administration then leads to **Registrations**: who registered and has not confirmed yet, since when, and when the link in the mail expires. Staff with the right to delete customers move a registration to the trash, restore it or delete it for good. A registration expires after 14 days without confirmation (#2512)
- **Delete data…** of the module Customer area on the Modules page deletes all registrations nobody has confirmed, those in the trash too, also while the module is off. Customer accounts stay (#2512)
- Where the module `customer_account` is made available, staff invite a customer to an account: somebody new, or a customer they have already entered. The dialog shows the name and contact details the customer would see, and staff decide whether to share them. An invitation can be sent again, and the list and the customer's page show whether its mail went out (#2513)
- Staff deactivate and reactivate the account of a customer, one by one or for a selection. Deactivating an account or moving the customer to the trash signs the customer out everywhere, ends "Stay signed in" and makes open links stop working. None of this comes back when the account is reactivated or restored (#2513)
- Customers of the customer area can set a new password through a link sent by mail (`/api/customer/password/*`). The answer and the time it takes are the same for every address, so nobody can find out this way whether an address has an account. The pages of the website for these links and for the link of an invitation follow with v4.0.0. Until then a customer cannot use them, so do not invite anybody on a live website yet (#2513)
- Staff can correct a mistyped e-mail address as long as the customer has been invited and has not chosen a password yet. The invitation sent to the old address stops working, and the next one can go out at once (#2513)
- Where the module `customer_account` is made available, the page of a customer lists the newsletter subscription, the contact requests and the comments with the same e-mail address, each as a link to its list; a subscriber, a contact request and a comment show the customer with that address as a link. Staff see only what they may read. Nothing is merged or stored: the address is compared when the page is read (#2517)
- The starter blog has an eighth post: how to try going live on a throwaway server first, and what our own trial before version 3.9 found, in seven languages and with its own picture (#2746).
- Customer area (where the module is available): a signed-in customer reads, adds, changes and removes their own
  addresses and chooses the defaults for billing and shipping under `/api/customer/addresses`. Addresses that staff
  entered and did not share do not exist there, and a change to them never refuses the customer's next write. The
  website has no page for it yet.
- Where the module `customer_account` is made available, a customer is a private person or a company with company name and VAT id, and the person who signs in is a record of its own. Staff create and change both through `/api/admin/customers`, find a customer by every person and contact detail, and erase one person of a company; the company stays (#2860)
- The data export of such a customer names the customer, its persons, contact details and addresses; a person of a company downloads nothing about colleagues or the company's address book (#2860)
- `app:records:import` still reads the files of v3.9: each customer arrives as a private customer with one person. A build-out translates rows of its own older files with `earlier` of `RecordTable` (#2860)
- When staff give a person an address, a new or a corrected one, the mailbox may belong to somebody else: the customer area then hides what was entered before until staff share it, and the own export leaves out older comments, registrations and mails (#2860)
- A customer who closes the account erases the addresses they see; an address that staff entered and did not share stays for staff until the permanent deletion (#2860)
- `app:records:import` leaves a company as it is when an old customer account has the address of one of its persons: a blocked account becomes a deactivated one of this person, and private addresses arrive hidden and never as a default (#2860)
- Customers have contact details (e-mail, telephone, mobile, fax), a company or private customer can be created with them, and the administration shows both kinds of customer; a contact person of a company can be without an e-mail address (#2860)
- `GET /api/admin/customers/{id}/related` answers one group for each address, and the share action takes `contactIds`; both areas have routes for contact details (#2860)
- A content set can bring customers: `customers.json` beside `set.json` names customers with their persons, contact details and addresses, the accounts of the persons and registrations. The demo set `web-agency` has 64 invented customers of a small agency in every state, for the look at the customer administration with real-looking data. No account of them can sign in, and loading sends nothing (#2868)
- The QA volume brings 2,000 generated customers for the customer list, its search and its order; none of them has an account. A tester gives the first two a sign-in with `bin/console app:customer:grant-account` where the customer area is available (#2868)
- The starter blog has a ninth post: what version 3.10 brings to the owner of a website, in seven languages and with a picture (#2887).

### Changed

- `app:account:replay-erasures` logs `user_deleted` with `not_found` for an id that has no account, where it logged `success` before; a restored account that it erases is still `success` (#2506)
- The 429 that nginx answers itself on the sign-in, password and upload paths carries `Retry-After: 6`, as the 429 of the application carries its own (#2508)
- The daily scheduler run deletes the expired session rows of staff and customers; before, a table was only collected on requests of its own area (#2508)
- What nginx answers itself under `/api` (the 413 of a body limit, the 429 of a zone, the 404 of a `*.php` or dot address) and the 502 or 504 of an unavailable PHP upstream carry `Cache-Control: private, no-store`, on every path and in every spelling of it; until now only media paths and the sign-in did (#2508)
- The mail that answers a registration which cannot go on, because the customer is in the trash or deactivated, now says that somebody entered this address and that the request could not be completed with it. It no longer speaks of a closed account. This also applies to the registration of today. The administration calls this kind of mail **Account not available** (#2512)

### Fixed

- The merge scripts read every page of commit statuses so that a pending or failed check beyond the first page still blocks a merge (#2882, #2886)
- Everywhere in the administration a question for your password opens only while you are still on the page that asked, in the same visit. When you move to another page, an open question ends, and nothing is sent again (#2506)
- A confirmation such as "Move to trash" or "Deactivate" stays open while it runs, so nothing typed behind it is lost (#2506)
- While a form is being sent, its fields are locked, so nothing you type or choose meanwhile is lost. After an error they are open again and keep your input (#2506)
- Leaving a page while a customer is being added or invited asks first, and an action whose page or question is gone still reports what happened, failures included (#2506)
- Leaving Users with an open invitation or a choice of profiles that is not saved asks first, as closing the browser tab does, and what became of a request that was still running is reported. "Reload" and "Try again" on a customer's page and "Reload" in the profile ask before they replace what you typed, and changing the language of the administration keeps it (#2506)
- What a form says about an address that has an account already, and the step to that account, is gone as soon as you correct the address; "Assign staff profiles to this account" asks before it discards what else you typed. A message that arrives after you left the page names what was really done (#2506)
- Ticking a staff profile while the module Customers is off keeps the profile Customer of that account. It was removed without a word before, and with it the saved addresses (#2506)
- A replayed "Stay signed in" token ends the remembered devices of the entry it belongs to (the administration or "My account") and no longer those of the other entry of the same account (#2509)
- Ending the device of the browser in use, in the list of devices an account is signed in on, also removes its "Stay signed in" cookie from that browser; before, the cookie stayed until its next use (#2509)
- When the data export of a customer fails, the administration says so instead of "The change could not be saved" (#2511)
- A record file that is imported a second time no longer removes the customer of a person whose staff account was deleted after the first import. Stored mails of an old account, the ones about a password among them, now belong to the customer that it became. A deletion empties them, whether it happened after the export or later on the new installation (#2511)
- A member of staff whose account is deactivated or who loses the right while a data export of a customer waits gets no file any more, also for the customer accounts of today (#2511)
- The menu of the website and the category picker in Structure stay fast when many posts share categories and when there are many listings. With 1,000 posts in seven languages the categories take less than a tenth of a second; before, it was between a third of a second and a whole one (#2723).
- The page of a group no longer becomes slow because of the posts elsewhere on the website. On MariaDB such a page took up to two seconds with 1,000 posts (#2687).
- Media library: the list no longer jumps while an uploaded picture is processed. The state stands in the place of the picture (#2736).
- CI now checks every Jest shard, SQLite suite group and visual library part separately so a skipped part fails the result. Release proof checks both conformance profiles and the nightly report also checks all three German groups. (#2742)
- A short environment value no longer stops journal redaction when it comes last. Invalid UTF-8 bytes no longer interrupt selection and a failed selector withholds output. (#2744)
- Review accepts a starter update branch named for the first release after the same branch adopts a later release. Reviewers see conflict resolutions and manual edits from every adoption. (#2747)
- Media library: the dialog for a duplicate PDF speaks of a document and offers "Replace" only where it is possible. An upload of images and documents together ends with "Files uploaded". A block field for a document says why a document without a key cannot be used (#2749).
- Deployments check free space before building, keep the host cache on success and reclaim new cache records after a failed build (#2767).
- Editors: while a backup runs or the server names another known cause, a failed save shows one message with this cause. After too many requests every form of the administration says only how long to wait, the settings, customers and staff included. If "Save and publish" saves but cannot publish, one message on the page names the languages and the reason. The heading "Not sent" no longer stands above a save (#2783).
- Backup copies get their final name only after the host reads and verifies the entire encrypted file (#2785).
- Website: the heading of the blog, of a topic and of a group begins at the same edge as the cards or rows below. The caption field of the media library says that visitors do not see the text (#2789).
- Host setup stops before replacing existing credentials or stack settings (#2791).
- After a change in the lists of categories, tags, contents, comments and customers, a menu or a field that you open before the list has loaded again keeps the focus, and a search that you begin among the categories or tags is not cleared (#2794).
- After an action on several selected entries the focus stays where you have put it in the meantime, in the lists of users, categories, tags, contents, sent mails, newsletter lists and subscribers. Before, a menu that you had opened closed by itself (#2798).
- Media library: when you close the image viewer after a change and go on at once, the page no longer takes the focus or scrolls back (#2798).
- When the server refuses an action while you type in the search of a list, the report stands at the lower edge of the screen. Before, it covered the search (#2798).
- After a comment has left the list, the focus stands on the next one (#2798).
- Media library: when you change an image in the viewer and release it, no red box "Error" appears any more. The viewer reads the results again after every save, and only when the image no longer fits your search and filters does it say so calmly. When the results cannot be loaded, it says that and offers to try again (#2800).
- Contact: the numbers on the tabs follow the search and the filters, as in the outbox. The badge in the sidebar and the dashboard still count all requests (#2800).
- API: `counts` in the answer of `GET /api/admin/contact-requests` holds the number of requests per status that match the other filters. Until now it held all requests, regardless of the filter. A project that reads these numbers and needs the totals asks without filters (#2800).
- In a message box with a button there is a gap between the text and the button (#2800).
- After an update, an old tab loads the wanted page anew by itself without using browser storage. When the server cannot be reached, the page stays and a notice offers to load the page again (#2807).
- Lists: a click that comes within 0.3 seconds after an entry has moved does nothing. Before, it could hit "Approve" or "Move to trash" of the entry that had just taken this place. The keyboard is not affected (#2810).
- Lists: when a new search or filter takes the entry away that had the keyboard focus, the focus goes on to the next entry and is no longer lost (#2810).
- Tabs: when Back leads to another tab, the keyboard focus goes to that tab and is no longer lost (#2810).
- Pages, posts and contents: "Make a copy" and "Restore" leave the focus where you have put it in the meantime (#2810).
- Media library: when a new name moves an image to another page of the list, the viewer goes along and "Next image" keeps working. Before, it said that the results had changed (#2810).
- The erasure replay after a restore also removes the records that belong to an account: the address book of a deleted customer on SQLite and the records of a build-out's own `AccountRecords` provider on every database. Before, they came back with the backup and stayed (#2811).
- Menus of a row: an entry that is not available looks like a disabled button in every list, and the pointer shows that nothing happens (#2812).
- Lists without entries: "Clear filters" appears only when a search or a filter is set. An empty customer list offers "Invite customer" to those who may. When a search finds nothing in the trash or in the comments to check, the list says so instead of "The trash is empty" or "Nothing to check" (#2812).
- Pages, posts, contents and newsletter subscribers: the numbers on the tabs follow the search and the filters, as in the other lists. The key figures of the newsletter still count all subscribers (#2812).
- A second click on "change e-mail address" no longer ends the only link that was mailed. While the waiting time of the mail runs, a repeated request for the same address stores nothing and the link goes on working; a request for another address replaces it at once. Staff accounts and customer accounts (#2823).
- Lists: checkbox, text, status and the buttons of a row stand on one line, the first line of the name. Before, the button with the three dots stood 8 pixels higher than the text (#2825).
- No mail, queue or block list names a person any more who was erased. The notice to the editors about a comment is emptied together with the comment or its author, and it is not sent if it was still waiting; the outbox keeps the entry with recipient, time and state. The answer of a mail server goes into the log and the queue of failed messages without any address. A block names its address only as long as somebody has it or the outbox holds a mail to it, and goes on working without it. Notices and queue entries from before the update lose the names through a daily task (#2827).
- The server no longer erases the customer data of an account because the profile Customer is missing in a change of profiles. `PATCH /api/admin/users/{id}/profiles` refuses that with 409 `customer_access_removal` unless the request carries `removeCustomerAccess: true`, and with 409 `customers_module_off` while the module Customers is off. The profile dialog asks before it sends that word, and says what is lost and what stays; no "Retry save" ever repeats it. A dialog that is closed after a request without an answer has the list read again. The admin area now calls the result unknown after a dropped connection and after a 502, 503 or 504 of the edge as well, no longer only after a time-out; forms offer "Retry save" and "Reload saved details" there too (#2828).
- A change of the own password, address or profiles no longer signs a browser in again that signed out, or whose session was ended, while the change was on its way. The session goes on only for the security version the change wrote and with the device it had; the change itself counts. Staff accounts and customer accounts (#2829).
- Lists: there is a space between the status of a customer and the word behind it. The page numbers of the comments no longer touch the list; as in the other lists they say which entries are shown and appear only with a second page. Where a list shows cards, the label and the value of an entry stand on one line (#2831).
- When a mail server reports that an address does not exist, the website now recognises the report for every mail it sends. Before, it did so only for mails that were sent again by hand. The outbox shows such a mail as undeliverable, the second report within seven days blocks the address, and many of them stop the newsletter. An invented report still changes nothing: every mail carries a mark that only the website can make. Reports that match no mail are counted in the log (#2835).
- When a contact request is deleted for good, the notice to the colleague it was assigned to no longer names the visitor, and it is not sent if it was still waiting. The outbox keeps the entry with recipient, time and state. A daily task does the same for notices from before the update (#2836).
- Customers: on a wide screen the page of a customer shows its facts in two or three columns, so the form is in sight without scrolling (#2839).
- On the page of a customer in the administration the fields are as wide as in the other forms: the whole width on a phone, two columns on a wider screen. Before, an ordinary e-mail address was cut off (#2847)
- Deleting one record for good leaves the name of a blocked address alone as long as somebody still has the address. Before, the block of a staff member read **Erased address** once a contact request they had taken was deleted, and the block of a subscriber once staff deleted a customer registration with the same address. When nobody has the address any more, a deleted contact request or comment takes the name out at once and no longer only the next day (#2848)
- The same holds when an e-mail address changes and when an account, a customer or a subscriber is deleted: the name of a blocked address stays as long as somebody else has the address. Before, correcting a mistyped address could take the name out of the block of the person it really belongs to (#2848)
- `make dev-native` starts again on a computer whose PHP has no settings of its own: every PHP process of the native start now has the memory limit of production, 512 MB (#2854).
- A website that offers a language but has no texts of its own in it no longer shows the whole page in the default language: visitors now read the texts of the starter in the language they chose, and only the project's own texts without a translation appear in the default language (#2855).
- When the server cannot render a page, the answer is a temporary error (503) and no longer "not found" (404), so search engines keep the address (#2855).
- The dev server of the website in the local Docker stack no longer runs out of memory when a pull changes many files: it now has 2,560 MB instead of 1,536 MB (#2857).
- When the API accepts a request and never answers, a page of the website no longer keeps the visitor waiting for five minutes: it answers within ten seconds, without the missing part or with a temporary error (503) (#2858).
- The command palette of an installation on SQLite finds names with every Latin letter, for example "São", "Åberg" or "Dvořák", in every area (#2860)
- `make fixtures` and the QA volume take the backup before an import also when the database holds nothing but customers or registrations of customers; until now they called it empty (#2868)
- Customers: the list and the command palette find a telephone number however it is written, with or without spaces and separators, with (0) or with a leading 0 or 00. The form of a customer shows the type first, and a new address starts with the country of the website owner. Escape, the X and Cancel in "Add customer" and "Invite customer" ask before they throw away what was typed. At a company, the dialogs name the contact person whose account is deactivated or reactivated, and the trash dialog names what goes with the company. Sharing with a customer who has no account yet says that the customer sees it once they have one. Languages are named in the language of the administration (#2891)

### Security

- The mail to the new address of an account names nobody: no display name in the greeting or next to the address, because that address is not proven and the name is a text of the sender. Its first lines say what the mail is, that it confirms no registration and that nothing happens when it is ignored. It has mail windows of its own, so a change of address and a registration for the same address no longer keep each other's mail back (#2832).

### Upgrade notes

- Use `App\Core\Shared\Domain\EmailAddress` and `InvalidEmailAddress` in place of the names under `Identity\Domain`; the old names stay as aliases until v4.0.0 (#2506)
- Add the cookie `__Host-bx_customer` to a privacy text of your own before you switch the customer area on; the shipped templates name it (#2508)
- A build-out with a `composer.lock` of its own needs `symfony/http-foundation` 8.1.15 or later; `composer.json` now refuses older versions, on which a late request could write a signed-out session back (#2508)
- Add the cookie `__Host-bx_customer_remember` to a privacy text of your own before you switch the customer area on; the shipped templates name it (#2509)
- Update the host scripts for deployment wait messages and recovery instructions after an interruption (#2768).
- Import `LoadFailure` from `@basic/features/load-failure`, and give every page of the project that uses `confirmLeave` a `beforeunload` handler (#2807)
- Type the rows of a table of your own as `TableEntryRow` when a row has a button, a menu or a selection (#2810)
- If you have restored a backup since v3.7.0, on SQLite or with an `AccountRecords` provider of your own, run `app:account:replay-erasures` once after the update, with every list of deleted accounts you have (#2811).
- The numbers in the answers of the lists of pages, contents and newsletter subscribers follow the filters, and each answer has a new field (#2812)
- If you ran v3.7.0 to v3.9.1 with the module Customers switched off and gave a further staff profile to an account that was a customer as well, look into the security log for `profiles_changed`; and send `removeCustomerAccess: true` if a client of yours takes the profile Customer away (#2828)
- From this update on, addresses that do not exist are blocked after two reports, and a newsletter with many of them stops. Look at **E-mail › Delivery** after the first days (#2835).
- Local dev stacks: raise `DEV_PUBLIC_HEAP_MB` to 2560 in an existing `.env` (#2857).

## [3.9.1] - 2026-12-25

### Fixed

- Lists of the admin area: an open row menu and a button with the focus stay with their entry when the list changes. Before, they could belong to the entry below: right after a comment had been approved, "Spam" from the menu of another comment reached the one below it, without a question, and "Make a copy" copied the neighbouring content (#2797).
- When an entry leaves a list while the focus is in its row, the focus goes to the selection or the link of the entry that stands there then, and not to a button that could act on it. An open menu closes when its entry leaves the list or changes its place in it (#2797).

### Upgrade notes

- A project with a list of its own that has buttons, a menu or a selection in its rows names the entry of each row: in a `bx-table` with its id as `selectionId`, which stands only once in the table, and in a loop of its own with `track entry.id` instead of `track $index`. Without it the list works as before, and so does the fault. When an entry leaves a table with ids, the focus goes to the selection or the link of the next entry; a table with neither of them sets the focus itself (#2797).

## [3.9.0] - 2026-12-25

### Added

- While a release is switched visitors get a small page with status 503 and `Retry-After` instead of a 502. Caddy goes on running meanwhile, so no request stays without an answer; it is replaced only when its own configuration has changed, which takes about two seconds. A release names the migrations that remove, rename or narrow something, and a check finds one that nobody named. The page then stands from before the migration until a release that knows it has passed its check; a failure starts nothing old, and the log names the two ways out. If the running Caddy knows the page and it cannot be switched on, the migration does not start (#2095).
- `bin/deploy-admin.sh` for the administrator of a host: shows the state of a stack, repeats a deployment, goes back to a former release from a list, and moves a stack of an older set-up to its new place. Before root changes such a directory the script looks at everything in it: a link, a pipe or a file with a second name elsewhere stops it, with a list and without a change (#2095).
- Production target for build-outs, off until the repository enables it: a project tag `site-vX.Y.Z` on `main`, started by a person who may approve, on a host of the project's own, with a backup before the migration and a rollback after a failed health check (#2142).
- A build-out has its own place for operations scripts: `bin/project/`. The boundary check accepts it and a starter update leaves it alone (#2285).
- The post editor of content model v3 has the section for search engines that the page editor has: title, description and "Keep this page out of search results", in every language. An empty title uses the title of the post, and for a post the hint now says that the site name is added by itself. A new language with entries but without a title is no longer left out of the save without a word: both editors ask for the title (#2575).
- Media: a text and a newsletter link a document of the library by its id, `[label](media:<id>)`. The link follows a rename and a later release, and it disappears while the document is not public; the words stay. The post editor, the text blocks and the newsletter editor have "Link document", the detail view of a document has "Copy link for texts", and the detail view names the posts and contents that link a document, and the trash asks. A place behind the id (`#page=2`) stays with the link (#2598).
- Content sets: `{{document:<name>}}` as the target of a Markdown link is stored as a link by id, so a loaded page shows the name the document has now (#2598).
- Newsletter: a `media:` link or image that cannot be read, for example a link text over 500 characters, is refused when the campaign is saved, instead of being sent without it (#2598).
- Media: the release inventory releases no image without an alt text; its report lists it as `alt_missing` (#2598).
- Records of a live site survive the rebuild of v4.0.0: `app:records:export` writes enquiries, subscriptions with consent, accounts, comments, statistics, settings and former addresses into one encrypted file, `app:records:import` brings them into the new installation (#2600).
- `bin/demo.sh --fresh --ask` shows what a rebuild deletes and goes on only when the name of the project is typed (#2600).
- An encrypted copy of the backup can go to a directory on another machine: a deployment copies its own backup, and `bin/backup-copy.sh copy` copies the newest one when you or a timer call it. The host cannot read its own copies. The host keeps a record of its own of the copies that it has made, so nothing that somebody puts on the other machine can pass for a good one. `check` reports when the newest one is too old, gone or has lost its end, `check --read` reads all of it, `copy` writes a new one beside a damaged one, and one command restores from a copy. It wants the checksum from the log of the host (`--sha256`), so that an exchanged copy ends before anything is restored. If the server is lost, `--deletion-log archive-only` restores without the export that only the old server could have made. In production a copy that fails stops the deployment before the migration. A backup warns when a list of erasures is damaged, `copy` and `check` then fail, and `mail-lock.php --repair-list` repairs it. The manifest of a backup names the content model and the available modules, and the restore prints them (#2626).
- The starter blog has a seventh post: what version 3.9 brings to the owner of a website, in seven languages and with a picture (#2738).
- A guide for people who have never set up a virtual machine: an empty Linux server on your own computer to practise going live. It leads through the host set-up, the first deployment, new releases, faults on purpose, backups and the way back from them, stage and production, with snapshots to return to and the way to remove everything again. The guides for the host, the deployments, going live and operation say what the rehearsal of 2026-12-24 has shown, for example memory and free space for a build, and the operator data that have to be entered before the first visitor. See [docs/setup/trial-server.md](docs/setup/trial-server.md) (#2745).

### Changed

- The workers pause during a backup and start again afterwards. Saving something with pictures or pages during a backup is answered after five seconds with a clear sentence in the language of the user instead of a request that hangs; a contact mail that meets a backup waits and is never marked as failed for it (#2095).
- Production never removes a backup of the last 14 days. Dev and stage keep the newest five instead of 14. `BACKUP_KEEP` and `BACKUP_KEEP_DAYS` change both. A backup lists what the next one will remove, and only what was listed goes. A backup also warns when the next one will not fit (#2095).
- Deploying a commit that already runs does nothing (#2095).
- The output of a deployment is written to a file on the host first, and the newest 20 stay. A cancelled job or a lost connection no longer stops a deployment halfway or closes the site (#2095).
- `deploy-admin.sh ... adopt` also moves a stack to another file system and can be repeated after a stop at any point (#2095).
- A deployment that needs the maintenance page stops before the migration when Caddy does not serve the address that switches the page off again (#2095).
- The media and the mail storage may sit behind a link, as release layouts with `current` and a shared folder need it. The paths are resolved once at the start. Every reader, writer and clean-up then refuses a link in the storage before it touches a file (#2284).
- `app:media:storage-check` also lists links, special files and names with control characters, with their path (#2284).
- Media: no alt text is written from a file name any more. The upload and every release leave the alt text alone; the detail view offers the title or the words of the file name as a suggestion with a button. An image without an alt text is not released, on any way (`alt_missing`). Alt texts that exist stay as they are (#2598).
- Media: the address of an older preview profile of a released picture redirects to the released one (301) and no longer answers 404 after new previews were released (#2598).
- On a phone the lists of the admin area show their entries first. The search stays, all filters wait behind one button that names how many are set, and what is set stands above the entries as chips that can be removed one by one. This holds for Pages, Posts, Content blocks, Contact, Outbox, Media, Comments, Subscribers, Customers, Users and the recipients of a campaign. Sign-up numbers and the area for dropping files follow below the list. From 768 px up the lists look as before (#2640).
- The agent log lies in one folder per day, `ai-log/YYYY/MM/DD/`. File names and references such as `AI-Log: ai-log/<name>` stay the same, and older entries at the top of `ai-log/` are still read. A symbolic link in `ai-log/` is no entry, and the job `ai-log` asks for sender and recipient in every name (#2704).
- The six older version posts of the starter blog read like texts of their own language in all seven languages, use the words of the interface, and three statements in the posts on 3.2 and 3.6 that were not true are corrected (#2751).

### Fixed

- A database password that needs URL encoding (`%`, `@`, `:`, `/`) works: percent signs in the derived address no longer count as parameter names, and no part of the password reaches an error message (#2283).
- A backup and the first upload on a new storage could run side by side on a folder that Docker Desktop mounts from a Mac, because the lock did not count there (#2284).
- A backup followed links inside the media and the mail storage, so a foreign file could get into a verified archive. Backup and restore now refuse links and special files there, at the start and after each wait, and publish no archive (#2284).
- The image workers check the converted files again when they have waited for the lock, and publish nothing that is not a file of the conversion. A FIFO in the storage no longer blocks a worker for ever (#2284).
- An image whose processing cannot start because of the storage ends as failed and can be processed again. Before, it stayed in processing (#2284).
- A link that appeared in the work folder during a conversion was written through, so a file outside the storage could be lost. The converter gets no path any more, and the worker writes its images only under names that do not exist yet (#2284).
- A link whose name holds a line break or only control characters stayed unnoticed in a backup, together with the entries after it. Names no longer play a part in finding such an entry, and a name the archive cannot hold is refused with a message (#2284).
- A file whose name holds a backslash made an archive that could not be restored (#2284).
- An image whose publication was interrupted could stay failed for ever when the image library had been updated meanwhile (#2284).
- Between the check of the storage and the archive a backup waited for the database, and a link that appeared then was followed. A restore could enter a folder that had become a link during the unpacking. Neither follows anything in the storage any more: a backup reads it once without following a link, and a restore unpacks and compares in a folder of its own before it moves the files to their place (#2284).
- A backup made while a file had two names, as the application needs it for a moment when it publishes one, gave an archive that the restore refused. Every name is a file of its own in the archive now (#2284).
- A restore compared the newsletter journal with the archive and read it again later, so an erasure could be lost when the journal changed in between. The restore now works with its own copy of all three journals, and ends with a message when a journal changed meanwhile (#2284).
- Some failures during a backup or a restore counted as "nothing there". A restore could end without the media, or without repeating the deletions, and still report success. Every failed read now stops the run with a message (#2284).
- A link that lay in the storage only while a backup copied it got into the archive, and a restore refused that archive. The copy is checked at every level now, and no archive is published that a restore would refuse (#2284).
- When the set-up could not write `.env`, for example on a full disk, the secrets of the stack were lost. The whole content now stays in a file beside it, and the message names that file. A `.env` without a change is not written at all (#2284).
- A file of the storage that was removed, replaced or moved in while a backup ran could be missing or old in the archive without a word. The backup ends with a message now and names the file (#2284).
- A cut backup counted like a whole one and could push out a good one. The size and the checksum now lie beside each archive. One that does not have its size, is damaged or dated in the future is named, does not count and is never removed (#2284).
- A PostgreSQL dump that was cut in the middle passed the check of the backup, because only its beginning was read (#2284).
- With a clock that ran behind, a backup could remove the archive it had just made (#2284).
- On the host a wrong path to the media or the mail storage gave a backup without them or with other files. It ends with a message now (#2284).
- A restore could end with "the sign-out of the throwaway account failed" although it had succeeded (#2284).
- The content conversion took the newest backup for good by its beginning. It compares the checksum of the whole file now, and asks for a fresh backup when there is none (#2284).
- A content set of a project no longer gets invented comments on its posts under the new content model; only a demo set brings them (#2600).
- A deployment makes the backup and runs the migration while the previous release still serves, and starts the new release afterwards. Visitors no longer get an error page when the new code reads a table that does not exist yet (#2602).
- When a deployment could not search for the migrations, it started the new code without a backup and without the migration, and reported success. A look-up that fails now stops the deployment before the switch, and the former release keeps serving (#2602).
- A backup that was killed left a copy of the data in the backup directory, and the next one could fail for lack of room. The next one removes it now (#2602).
- A failed first production deployment no longer makes the script take a stack that somebody then set up by hand for its remains, and a release that is live is no longer reported as stopped because an old one could not be removed (#2602).
- The dump of a MariaDB or PostgreSQL database could fill the disk during a backup, because its size was not known before. It is now written only as far as 256 MiB stay free; what does not fit ends the backup with the size of the dump (#2602).
- A backup can be put back on a site where no contact enquiry was ever deleted: `mail-lock.php --export-deletions` writes an empty list and says so, instead of asking for a journal that does not exist yet. It says how many deletions it exported and from which folder, and it refuses a path with a link and a folder that was never used as a mail storage (#2626).
- `bin/restore.sh` and `bin/backup.sh --container` no longer swallow the lines that were pasted after the call (#2626).
- `bin/restore.sh` names only the mails that would still be sent, no longer every mail that was ever queued (#2626).
- A deployment stops before the migration when a list of erasures is damaged, because its backup could not be put back. The repair is one command, and `BACKUP_LISTS_REQUIRED=0` lets a deployment go on with a warning. An archive with such a list no longer takes the place of an older one that can be restored (#2626).
- After a restore that was not finished a backup and a deployment refuse, because erased persons may be back in the database (#2626).
- V4 listings and feeds exclude unavailable sublistings. Editors can prepare category links before publishing posts. Articles and category archives show category breadcrumbs. Page and post searches find slugs in active lists and trash. Published pages and posts in the trash return 410 Gone except at the start address of each language, which returns 404. (#2647)
- A long button in the header no longer takes the room of the menu: when not even the shortest form of the navigation fits beside the tools, the wide bar shows the menu button instead. With the navigation in the middle, a long button no longer runs over the right edge of the page (#2683).
- `bin/ensure-role-accounts.sh` prints why the application refuses an account and offers `--repair` only where a repair can help. For a stack in production mode it says where role accounts work and which command creates the first administrator (#2690).
- A page of a module such as Contact answers "not available at the moment" (503) and no longer "not found" while the server cannot read the site settings for a moment (#2698).
- The Blog tile of the start page leads to the Blog listing in the language of the page, wherever that listing is. Without a published listing in this language, or with Blog off, the page shows no such tile and the other two share the row; before, the tile led to "page not found" when the listing was not at `/<language>/blog`. `GET /api/site` names the addresses in `blog.paths` (#2710).
- `bin/starter-update.sh` and `bin/starter-init.sh` start no automatic clean-up of Git in the background. It could hold `HEAD.lock` for a moment and stop the update or the next command with "cannot lock ref 'HEAD'" (#2727).
- On a phone "Retry" and "Cancel" in the upload window of the media library can be tapped. With a long error text or file name the next entry covered them (#2729).
- The self-tests of the scripts run in six parallel parts and no longer in one long job that ran into its time limit. When two parts share a slow machine, one can still reach its limit of 15 minutes; then it is started again (#2793). The required check keeps its name, and a build-out has nothing to change (#2740).
- The window "Choose a document" lists documents only, also in its search, its count, its pages and its empty state, and an upload there takes PDF documents only. The pickers for pictures list and take pictures only. `GET /api/admin/media` has the parameter `kind` for it (#2743).
- A block with a field for a document opens the picker with documents, so one can be chosen there (#2743).
- When the folder of an upload cannot be loaded, the message speaks of the folder (#2743).
- **Pages** and **Posts** no longer count their own kind as a filter: no chip "Page" or "Post", no "Filters (1)", and **Clear filters** keeps the list on its kind. An empty list says that there are no pages or posts yet and offers **New** (#2743).
- A chip above a list says which filter it is, for example "Assigned to: Me", and its button to remove it has the same name. It wraps on a phone instead of being cut (#2743).
- The detail view of a document speaks of a document and no longer of an image (#2743).
- "Close" in the head of the upload window stays whole on a phone (#2743).
- The import of the records names the address of a post once in its report instead of twice (#2743).

### Security

- The host fetches the commit of a deployment from the Git server itself and checks where it comes from before anything of it runs. The deployment key can only name a commit: it sends no files, and its account needs neither Docker access nor general `sudo` rights (#2095).
- A deployment key that could not be removed from the runner left the job of dev or stage green. The job is red now, as for production (#2095).
- In production every HTTPS answer carries `Strict-Transport-Security` for one year with subdomains, from one place. `HSTS_POLICY` limits it to the host, switches it off or makes browsers forget it (#2142).
- Production accepts only an annotated project tag (`git tag -a`), which names its author and date. The job and the host both check it (#2142).

### Upgrade notes

- Deployment hosts: set up the new entry point. Hosts of dev and stage that still take an archive or open a general shell go on working with a warning until v4.0.0. That release removes the old way (#2095).
- Production installations: decide the transport security policy before you deploy. The new default binds browsers for a year to HTTPS on the host and all its subdomains (#2142).
- Only if you set `DATABASE_URL` or `LOCK_DSN` yourself and doubled the percent signs: write them once again (#2283).
- A link, a special file or a name with control characters inside the media or the mail storage now stops the backup, and with it the deployment. Look for one before the update (#2284).
- Build-outs: move your own scripts from `bin/` to `bin/project/` and add the path to `.gitattributes` (#2285).
- Media: scripts and content sets that upload an image and release it must set an alt text first; without one the release answers 422 `alt_missing`. [UPGRADING.md](UPGRADING.md#no-alt-text-from-a-file-name-documents-linked-by-id-2598) has the details and the way to list pictures whose alt text is their file name (#2598).
- Media: before the update, describe the pictures that a scheduled publication uses. A picture without an alt text is no longer released, so such a publication goes back to draft at its due time. `docs/media.md` has a query for each database (#2598).
- A live site moves its records to v4.0.0 with two commands; tables of the project have to be declared first, and columns that it added to tables of the starter do not travel (#2600).
- Project migrations: the previous release now runs on the new schema until the switch. Add columns with a default and remove something only one release after its last use (#2602).
- Production: set up the copy of the backup outside the host. It is optional for the update and a condition for the go-live of a new site (#2626).
- An existing `ai-log/` keeps working; `bin/ai-log-sort.sh` moves it into day folders when you choose to.
- A build-out whose start page is still the copy made at its creation keeps the fixed Blog address in that copy. If your Blog listing is not at `/<language>/blog` in every language, take over the tiles of the starter. See [UPGRADING.md](UPGRADING.md#the-blog-tile-of-your-own-start-page-2710) (#2710).

## [3.8.1] - 2026-12-24

### Fixed

- The inherited browser tests follow a project that sets `replacesEntry` on its header button and gives its Blog another name and address. They find the way to Contact by its target and read from the running site which listing takes a new post and where it is (#2716).
- A browser test that fails half-way removes the post it published, its place in the listing and the pictures it uploaded, so the next test starts clean (#2716).
- `yarn tokens:build` accepts a `design/tokens.json` without the roles `diagram-line`, `diagram-accent`, `diagram-step` and `on-diagram-step`. It takes the starter's palette and tone for them, in the colours of the project, checks their contrast and names them in one line with the upgrade note (#2716).
- `bin/starter-update.sh` in a checkout without `.env` skips the migration, says that no database was touched and names the commands for later. An exported `DOCKER_ENV_FILE` no longer leads it to the stack of another checkout (#2716).

### Upgrade notes

- A project with its own `design/tokens.json` needs no new roles for the diagrams of v3.8.0. For an update in a worktree without `.env`, take the update script of the new release first (#2716).

## [3.8.0] - 2026-12-23

This release changes build-out paths: `design/tokens.report.md`, `frontend/libs/project/site.spec.ts`. bin/starter-update.sh takes them over where the build-out did not modify them and lists a conflict where it did.
This release changes seeded build-out paths: `README.md`, `design/tokens.json`, `frontend/libs/project/blocks/demo-block/demo-block.spec.ts`, `frontend/libs/project/blocks/demo-block/demo-block.ts`, `frontend/libs/project/pages/page-slugs.ts`, `frontend/libs/project/pages/routes.spec.ts`, `frontend/libs/project/pages/routes.ts`. bin/starter-update.sh updates a seeded file the build-out never modified, keeps a file the build-out changed (merge the starter change by hand if the starter changed it too, no conflict stop) and creates a new seeded file once.

### Added

- The project has a complete description. The README says what basic is, for whom and how to start. Eight chapters in `docs/description/` explain the software factory, the public website, the admin area, the modules, the backend, the design system, operation and your own project, each with the places where you extend that part. Nine pictures are drawn by `frontend/tools/description-pictures.mjs` with the code and colours of the website diagrams and adapt to a light or dark reader (#2335)
- Media library: the field "Public file name" shows the name a file has in its public address and lets an editor change it; typed text is converted when the field is left, and the address is previewed. Every way to release shows the name first: the detail view, the picker, the publish dialog and the confirmation of a bulk release. "Assign names" names the selected files that have none, also files that are public already. A renamed file keeps its old addresses as redirects, the library search finds a file by its name, and a content set can give the name (`metadata.fileName` in an image sidecar, `fileName` of an archive) (#2596).
- The usage statistics answer for 90 days as well, with the totals of the period before, the number of pages that were not found, the first counted day and a hint when a visited website suddenly counts nothing (#2615).
- `bx-trend-chart` shows one or two values per day as an area and a line with guide lines, a comparison line, values on pointing, tapping and with the arrow keys, and the same days as a table; it brings the colour roles `chart-1` and `chart-2` (#2615).
- `bx-rank-list` shows the largest few of many names with their number, a thin bar and, on request, their share of the total (#2615).
- The start page of the starter explains the six numbers of its factory picture, the way back and what is special about the factory, and the topic about the factory shows eight agent patterns, each with its safeguard (#2671).
- Development setup loads illustrated version posts only when it seeds an empty starter database. If the import stops, setup reports the cause and how to finish it. Later starts leave the blog alone (#2677).
- Set `SITE_HEADER.cta.replacesEntry` to `true` to replace a matching navigation link with the header button in the bar and phone menu. The button marks the current page (#2679).

### Changed

- The pipeline is shorter with every check kept: both build-out profiles run at the same time, the tests on MariaDB and PostgreSQL and the critical backend tests use one worker per CPU with a database of their own, the longest jobs start first, and the style guide screenshots of an ordinary pull request run in four parts without waiting for a heavy runner (#1955).
- The starter declares MIT in its package manifests and documents third-party licences, contributions, security reporting and conduct. Projects can override the general CI runner with `CI_RUNS_ON` and the prebuilt image registry with `CI_IMAGE_REGISTRY`. Existing defaults remain unchanged (#1997).
- The scope step of the pipeline answers a pull request of any size in seconds: above 300 changed files it compares two commits instead of paging the Gitea API. A change to a file that a backend test reads (legal templates, admin texts, mail tokens) runs the backend tests, and `.env.dist` or a Compose file no longer runs the whole backend suite (#2317).
- A production build or a web server that fails in front of an end-to-end run shows its last lines in the job log, and the admin dev server restarts after three seconds again once it has run for ten minutes (#2317).
- A pull request that touches what a build-out is made from or builds creates and customises a sample build-out before the merge (job `Build-out · Profile`, #2317).
- Existing address books now use legacy tables alongside empty tables for customers, addresses and accounts. Customer and staff workflows stay the same (#2506)
- The admin loads sign-in forms by route and offers a reload action if a form or the origin notice fails to load. The website loads appearance options and cookie settings when opened. Footer links, text and images remain available immediately (#2593).
- Public images and documents can have a speaking file name in their address: a saved picture is called `team-2024-1600.webp` and not `1600.webp`, a downloaded document `preisuebersicht.pdf`. The admin area proposes the name from the title, the alt text or the key of a medium, never from an e-mail address or a telephone number in them, shows it before a release and sends it with the release. A release whose request carries no name names nothing, and a schedule gives the names that were shown when it was set. Media that are public already keep their address: the upgrade names nothing. Once a medium has a name, the address without it and every old or other name redirect to the current address (#2596).
- The start page and the five topic pages of the plain starter explain themselves with six diagrams and three illustrations. The diagrams are drawn from their labels in the colours of the theme, already on the server. They carry their labels in the language of the page and change to one column on a phone or with enlarged text. The content of each diagram also opens as text below it. Diagrams and illustrations replace the picture of the factory with its English labels and the abstract shapes. The texts of these pages are written anew in all seven languages. Four colour roles for diagrams are new: `diagram-line`, `diagram-accent`, `diagram-step` and `on-diagram-step`; an older token file gets their defaults (#2609)
- A release takes about one hour from the cut to the tag. The release branch starts at the newest commit that a full run has tested, `bin/release-prepare.sh` prepares it in one command, and the pull request into `main` names that run instead of repeating it. With a changed product file or without a green full run everything runs as before (#2611).
- `bin/pr-merge.sh` writes the title of a merge into `main` from the head branch and accepts only `release/vX.Y.Z` and `hotfix/<issue>-<short-name>` there. The review of a back-merge also accepts a merge on `main` that carries the release tag of the server (#2611).
- Contact now lists form submissions under Contact requests. Existing bookmarks and notification links keep the selected request and filters (#2612).
- The page Statistics is new: key figures with their change against the period before, a chart that shows the values of each day, 7, 30 or 90 days, and rankings of the most read pages, the origin of visitors and the addresses that were not found. It says when a website has not been visited yet, when a visited website suddenly counts nothing and when a comparison is missing because Statistics was switched off for a while (#2615).
- The dashboard shows the website usage itself, with figures, chart and the first entry of each ranking, instead of a link to it (#2615).
- Storing the state a module already has no longer changes the time of its last switch (#2615).
- French dates write the first day of a month as "1er" (#2615).
- The pause button of continuous motion is now a small sign without a box, and a page shows one for all of its scenes instead of one below each; the framed button stays available with `look="boxed"` (#2616).
- A visitor who paused the motion does not have to pause again on the next page (#2616).
- E-mail has **Settings** as its last entry, like every other module, with the sections Sender account, Incoming mail and Sending limit. Old addresses of the sender account lead there (#2618).
- The limit "Sent mails per hour" moved from Form protection to E-mail › Settings. Form protection links to it; the stored value and the right to change it stay the same (#2618).
- "Blog settings" in Content is called **Settings** as well (#2618).

### Fixed

- The image release inventory follows published v4 pages, posts and shared contents. Switching Blog off keeps page evidence in both models and preserves the images (#2541).
- The v4 Posts list combines category and tag filters. Term counts link to matching posts (#2578).
- Editors can publish selected page and post drafts in one language, review all affected live pages, confirm image releases and see future dates and skipped entries (#2581).
- Dashboard tiles reserve space for their translated statistics while loading (#2561).
- In v4, open Posts to search, filter and manage posts and their trash. New post opens the listing picker from Posts, the dashboard or Ctrl K. Dashboard counts match the filtered Posts list (#2577).
- In v4, link to an existing page from any menu or the footer. The link follows each published translation’s title and address unless you set a custom label.
- A v4 post with no date follows its earliest schedule until publication. Cancelling the last plan clears the automatic date. Publishing early makes the post available immediately. Saving other edits preserves the server date (#2580).
- A rebuild with `--fresh` works on a site that has permanently deleted an account, and the three erasure logs on the mail volume survive it (#2601).
- `frontend/libs/project/pages/page-slugs.ts` now registers `PROJECT_PAGE_SLUGS` when loaded and `routes.ts` imports it first, so adding a build-out page with `localizedRoutes` no longer breaks the Jest suites (#2604).
- `bin/release-assign.sh` counts from the cut of the last release instead of its tag. An issue that was closed between a cut and its tag, or before the tag of a hotfix, was in no release (#2611).
- `bin/pr-merge.sh`, `bin/pr-automerge.sh` and the Codex review read up to 50 commit statuses. Before, the server sent the first 30, and a pull request into `main` has more. An empty or malformed list from the server is now an error in every script that reads lists, never "nothing found" (#2611).
- Lists with bulk actions no longer keep an empty strip above the entries and no longer jump when entries are selected: the bulk bar takes the place of the search and filters, actions that do not fit go into the menu "More", and on a phone the bar stands at the lower edge of the screen. "Select all on this page" is now the check box in the head of the table and above the cards (#2614).
- "Move to trash" looks the same in the bulk bar of every list and stands last; the fields of a filter row share one height (#2614).
- The media library shows the search and filters directly above the files, below the upload area (#2614).
- The result of a bulk action no longer pushes the list down. It is a short message when everything was changed. Otherwise a line in the place of the bulk bar says how many entries were not, and "Show details" names each of them with the reason (#2614).
- The message after a bulk action says what happened, such as "3 moved to the trash" or "2 deactivated", instead of "3 changed" (#2614).
- From tablet width the bulk bar stays below the header while a long list is scrolled (#2614).
- A list keeps its entries on the screen while it loads again, also with another filter, page or order. The grey placeholders are left for the first load. "Refresh" in the list of contact requests keeps the selection (#2614).
- The spinner and the grey placeholders move in the admin as they do on the website (#2614).
- "Cancel" after an action from the menu of one comment leaves no comment selected (#2614).
- The heading "Publication date" of the posts list no longer runs into the next column in German (#2614).
- The lists of blocked addresses, posts, pages, contents, newsletter lists and segments say how many entries there are only once the number is known (#2614).
- The date fields above the contact requests and the outbox always show the whole date. When the line about the mailbox is long, it moves below the filters instead of making them narrower (#2614, #2651).
- When a permission is taken away or another person signs in, the entries of every admin list leave the screen at once and the list asks the server again (#2614).
- Contact checks new mail first and recovers replies of any size from the last 90 days in the background. Long delivery headers and a disconnect during a header read no longer hide replies. Repeated interruptions on one message no longer block later replies. The inbox shows when mail checks fall behind and lets staff filter requests that need a sender check. Unread answers stay visible on requests marked done and in dashboard activity. The conversation lists files that remain in the mailbox. Marking a request as read or done leaves newer replies marked. The conversation keeps partial and unreadable replies, and warnings identify unresolved inbox requests (#2617).
- A settings page that fits on the screen marks its first section in the section navigation, not its last one, and the marked section keeps its text size (#2618).
- On settings pages with large text the section navigation scrolls inside the window, so every entry can be seen and reached with the keyboard. Asking for the same section a second time opens it again (#2618).
- The dashboard line "Newsletter sign-up" leads to the page that can remove the reason: Modules, Delivery, the lists or the settings of E-mail (#2618).
- `bin/starter-update.sh` now regenerates and commits `design/tokens.report.md` without a conflict stop, lists the remaining commands when `make migrate` fails, and reminds you to refresh `docs/project/api/openapi.json` when the API changed (#2620).
- Structure names pages in the trash, marks their entries as Trash and omits them from the menu preview. Listings keep their type when Blog is off (#2621).
- Content model v4 removes discarded page and content snapshots older than 30 days even in disabled languages, protects shared content, records publication changes, restores repeated menu links, respects hidden entries in Groups and redirects former Group and listing feed addresses. Saving a page can no longer remove a published or scheduled language.
- A mail server that accepts the connection and then stays silent no longer stops the background worker, and with it all sending. Opening the mailbox is given up after 5 seconds, then the server is left alone for 30 seconds. A copy for the Sent folder waits until the server answers, and Contact and E-mail say that it does not (#2630).
- A server on which PHP cannot limit that wait (no extension `pcntl`, or `proc_open`, `proc_terminate` or `proc_close` switched off) no longer opens mailboxes. The log and **Verify IMAP** name the reason; `make doctor` checks the extension (#2630).
- Help keeps showing translated chapters when separate wording changes merge. A missing translation update now fails the pull request check.
- Editors can select posts for listings that show the newest posts first, see saved visibility periods and check image availability and release status. Articles show translated categories alongside tags and link to public category pages. The editor identifies missing titles in published or scheduled languages and refreshes unavailable post selections. Content set overwrites record language removals in the security log.
- Unsent search text stays in Pages, Posts and Contents when a tab, filter or page changes (#2651).
- The System status tile keeps its height while loading (#2651).
- The dashboard reference now describes the status value and its labels separately (#2651).
- Mailbox messages use the correct wording for checks on earlier dates (#2651).
- Both contact date filters show the full date beside a long mailbox message (#2651).
- The contact API guide explains the activity view and how to sort import warnings (#2651).
- The contact inbox shows requests without a reply time last in the activity view on every database (#2651).
- Screen readers announce loading once outside the appearance menu (#2651).
- Pressed buttons stand out in high contrast mode (#2651).
- Long words in the E-mail tile wrap when text is enlarged (#2651).
- The guide to handbook checks explains when a translation exemption takes effect (#2651).
- Comments inside lists and quotations no longer mark complete handbook translations as outdated (#2651).
- Confirmations and results in Posts name posts and distinguish one post from several (#2651).
- If posts fail to load in a listing, retry that section or save other changes without losing the selection (#2651).
- The content handbook highlights the buttons for withdrawing or cancelling a scheduled language (#2651).
- The navigation check allows the flyout to settle before measuring its alignment (#2651).
- Scheduling a draft with pictures reserves its place in the listing before it goes public (#2651).
- Visitor emails explain how to reply without assuming a team runs the website and use formal wording in Polish and Italian (#2651).
- Publishing or scheduling a v3 post places it in a Blog or News listing. Saving a live post leaves a removed page unplaced even when correcting a past date. Adding a page address for a new language requires publication rights. Editors can place older published posts individually or together. Open listings take priority.
- Privacy explains which account details staff can restore, which sessions end and what happens to saved addresses, newsletter subscriptions and comments (#2662).
- Staff can reach the administration in their language from the header and start pages. With Customers on, the header opens customer sign-in with a separate link for staff. With Customers off, the header and /login go straight to staff sign-in (#2662).
- The starter footer shows Demo Studio and a fictional contact address. Seeding preserves edited operator records (#2662).
- The handbook omits unavailable chapters from Contents and follows the same order in the sidebar (#2662).
- Escape closes admin search on the first press even after typing a query (#2662).
- IMAP with STARTTLS now fails immediately with `mail_starttls_unsupported` instead of negotiating TLS 1.0, and E-mail › Settings offers TLS and NONE for IMAP with guidance to choose TLS and port 993; SMTP STARTTLS is unchanged (#2663).
- Numbered steps show the step number inside each circle (#2675).
- Only paragraphs that open with bold text get a side rule in posts and pages. The Appearance menu gives its loading message the same spacing and text style as a menu entry (#2676).
- Footer contact labels and values align in two columns even on phones. From 72rem, the brand row keeps numbers on one line. In other layouts, all text labels move above their values together when the columns no longer fit. The WhatsApp sign sits next to its number with the same gap as the label (#2679).
- A long button label on the start page breaks into two lines on a narrow screen with enlarged text; in Italian it made the page wider than the screen (#2692).
- The test suite of a project based on this starter stays green: the tests of the starter's version posts are no longer skipped there, they check that the setup loads none of them (#2692).
- The trend chart of the dashboard and of Statistics never reaches beyond its card, also in the moment in which the window changes its width (#2696).
- E-mail › Settings says below the encryption of the incoming mail that STARTTLS does not work for reading a mailbox and what to choose, also for a new account (#2699).

### Security

- Statistics stores no e-mail address and no telephone number that stands in the address of a page. Such a part is stored as `:token`, also when it is encoded twice, and the upgrade replaces the ones already stored (#2654).

### Upgrade notes

- The style guide screenshots of an ordinary pull request now run in four jobs on the general runners (`CI_RUNS_ON`), and `Frontend · Visual` runs in full runs only. Check the capacity of these runners and the required contexts of `develop` (#1955).
- Check the build-out report for named skips when newsletter, statistics, contact or blog is unavailable. Issue #2568 tracks the remaining German nightly failures. Keep customers available for the native account journey (#2116).
- Local dev stacks: raise `DEV_ADMIN_HEAP_MB` to 2048 in an existing `.env` (#2317).
- Restore the migration backup when rolling back to the previous release after the customer table rename (#2506)
- Build-outs should check the 700 kB admin limit with `yarn build:admin` and check website blocks with `yarn check:public-initial` in `frontend/` (#2593).
- Public media addresses can carry a name: the upgrade names nothing and changes no address; check own address patterns, own calls of `DocumentProfile::path()`, own constructions of the media services and own proxy rules, and deploy in a quiet hour, because pages with pictures fail between the start of the new containers and the migration (#2596).
- Media records on the volume are schema 3 and carry the public name: run `php bin/console app:media:storage-check --repair` once after the update, otherwise the check reports every record as `record_stale` (#2596).
- Account addresses now use `/en/account`, `/de/konto`, `/pl/konto`, `/fr/compte`, `/es/cuenta`, `/it/account` and `/nl/account`. Before upgrading, check current and former page addresses and update incoming links. Page redirects from the new account roots and paths below them stop working at the upgrade, including redirects from earlier renames. Existing mail links redirect and the download is now `account.json` (#2597).
- A project without the articles of the starter presentation takes the new update script before this update; every project rebuilds its tokens, because three contrast pairs are new, and copies `factory-light` and `factory-dark` first if one of its pages shows them (#2609)
- Start a new full run of `develop` before your next release: only a run with the job `Release · Proof` counts as evidence (#2611).
- Replace `bx-list-selection-bar` and the `selection` mode of `bx-action-bar` with `bx-list-toolbar` in project lists (#2614).
- Two optional colour roles, `chart-1` and `chart-2`, colour the charts of the admin area. A `design/tokens.json` without them keeps building with the starter's values; the token report gains two contrast pairs. See [UPGRADING.md](UPGRADING.md#chart-colours-and-usage-figures-2615) (#2615).
- Scenes of `bx-motion` share one quiet pause sign and reserve no strip any more; write `control="strip"` and `look="boxed"` where a scene should keep the framed button below it (#2616).
- The contact form can fail during deployment while the new code waits for the backup and database migration to finish (#2617).
- Change links and tests that open `/email/sender-account`, use the text key `admin.nav.mailAccount` or read `navTitle` of a module descriptor (#2618).
- The upgrade replaces e-mail addresses and telephone numbers in the stored page addresses of Statistics by `:token` and adds their counts together; this cannot be undone. See [UPGRADING.md](UPGRADING.md#no-persons-in-the-page-addresses-of-statistics-2654) (#2654).
- Build-outs with visual references should renew and review them once after section alignment (#2655).
- Check v3 scripts that place posts after publication and review hidden post addresses before closing a listing.
- Use the updated starter scripts for the first update that includes version posts (#2677).

## [3.7.1] - 2026-12-23

### Fixed

- The site E2E job checks contact mail with visitor confirmation on and off, runs admin layout checks even after contact failures and allows 60 minutes for build-out tests (#2641).

## [3.7.0] - 2026-12-23

This release changes build-out paths: `design/tokens.report.md`, `frontend/libs/project/admin/index.spec.ts`, `frontend/libs/project/pages/index.ts`. bin/starter-update.sh takes them over where the build-out did not modify them and lists a conflict where it did.
This release changes seeded build-out paths: `README.md`, `backend/config/project/services.yaml`, `backend/src/Project/Content/DemoBlock.php`, `design/tokens.json`, `frontend/libs/project/pages/contact.ts`, `frontend/libs/project/pages/routes.spec.ts`, `frontend/libs/project/pages/routes.ts`, `frontend/libs/project/site.ts`. bin/starter-update.sh updates a seeded file the build-out never modified, keeps a file the build-out changed (merge the starter change by hand if the starter changed it too, no conflict stop) and creates a new seeded file once.

### Added

- Customers can manage saved addresses and choose a default in My account. Administrators can view the address book on customer detail. Account downloads include addresses and closing the account permanently removes them (#2066).
- Search admin screens, settings and records or start an action with Ctrl K or ⌘K (#2083).
- Administrators can permanently delete retained Contact, Newsletter, Customers, Comments and Statistics data from Modules, even while the module stays on (#2084).
- The XML sitemap lists each public, indexable start page once at its canonical address, even without a Home link, and includes the available localized contact and legal pages (#2138).
- Operators can pause new factory work and model calls across linked worktrees while approved green pull requests can still merge (#2294).
- Main Control Room: count `agy` (Gemini) as a third agent in the 14-day token chart and Tokens & costs view, reading `~/.gemini/antigravity-cli/conversations/*.db` (including WAL) read-only via private copies and a dependency-free protobuf wire decoder (#2298).
- A release pull request into `main` is reviewed and merged with the project's own tools: `bin/ai-codex.sh review-pr` and `bin/ai-claude-review.sh review-pr` accept a release branch that adds only release documents to `develop`, and `bin/pr-merge.sh` merges the approved head (#2308).
- The starter links to five localized reading pages, including a live overview of module availability (#2334).
- Main Control Room: Tokens & costs shows charts over the full width, a price estimate for every agent, and the local model as an energy cost (#2382).
- Main Control Room: a table in Tokens & costs adds up tokens and estimated costs per day, per week or for the whole project (#2400).
- Operators can open Help from the admin toolbar, search chapter titles and jump to a module’s handbook chapter from its page header (#2408).

### Changed

- The start page of the plain starter now explains the project in seven languages: the AI software factory, the website foundation and the outlook, with a flow picture. `bin/starter-init.sh` sets `STARTER_PRESENTATION` in `frontend/libs/project/site.ts` to `false`, so a build-out keeps its own start page (#1998).
- Release cuts assemble upgrade notes and the extension point and API indexes from individual files. Build-outs can still follow the old reference links (#2037).
- In staging and production the published HTTP port redirects to the configured HTTPS origin with 308 (#2063).
- My account opens Profile directly, with signed-in devices under Security and data export and closure under Privacy. Accounts remain accessible when Customers is off. Staff edit their profile with the same independent steps (#2065).
- The admin sidebar has one home per module, built from module descriptors: Dashboard, Content, Media, Contact, Comments, Newsletter, Customers, Statistics, E-mail, Users, Settings and Modules. The home of an optional module appears only while the module is on, and the build-out's own modules follow the optional starter homes. A home opens its entries in place (only the current one opens by itself), Users, Settings and Modules sit at the foot after a rule, counts appear as number pills (a closed home shows the sum, the rail a bubble with a flyout) and the breadcrumb reads Home › entry. The group headings, the "Communication" section and the labels Contact requests, Mail account, Mail delivery, Media library and Contents are retired; Users is the label of the account list. The admin design tokens (`layout.admin`, dense type scale, admin surface roles with contrast pairs) and the icons notifications, bar_chart and reply are added (#2070)
- Admin pages show their actions beside the heading and keep language and colour scheme in the account menu. Sidebar preferences follow each account, and list tabs survive reloads (#2071).
- Align admin addresses with the module homes and redirect existing bookmarks and mail links (#2072).
- Project modules can declare service dependencies with `requires`. The Modules API lists each module’s kind, requirements and direct dependants. E-mail is now a platform module. Starter manifests still accept `core` for one minor release (#2073).
- Contact, Comments, Blog, Customers and Statistics keep their settings independently. Existing values migrate automatically and the current Site settings pages continue to work (#2074).
- Modules now lists dependencies, settings and activation state in searchable rows. Switching off Blog names affected Comments and offers to restore them separately when Blog returns (#2077).
- Admin settings now open with All settings. Website, Design, Legal and privacy, Form protection and Security have separate addresses and independently saved sections (#2078).
- Contact, Comments, Customers, Statistics and Blog now open their settings from their own admin homes. The dashboard links to the Statistics overview. Contact includes the e-mail preview, and Sender account saves each section separately (#2079).
- Each starter module now declares itself in its own context folder. The module registry takes permissions, mail kinds and privacy rules from these declarations; installation defaults stay in `modules.yaml` (#2085).
- Newsletter owns its admin library and bounce safety stop. Its read-only module settings report sending availability and held mail without exposing suppression addresses (#2087).
- Administrators can read and copy stored SMTP and IMAP passwords under E-mail → Sender account (#2134).
- The review guard accepts single-author PRs from `agy-bot` for Codex or Claude review. The new `GITEA_TOKEN_AGY` setting is for opening PRs and commenting only (#2298).
- Check frontend Node.js tooling with the shared Biome formatter and ESLint rules, and publish a standalone code style kit (#2304).
- Auto-merge now requires a story point estimate on the linked issue for feature and fix PRs unless the Product Owner applies the `no-estimate` label (#2402).
- Admin Help checks project chapter references, follows chapter links in place and shows only available modules (#2419).
- Import the block editor and its helpers from `@basic/contexts/content/blocks` instead of `@basic/contexts/blog/editor` (#2422).
- Import publication controls and slug helpers from `@basic/contexts/content/publication` instead of `@basic/contexts/blog/editor` (#2423).
- Build-outs can import shared page, preview and navigation types from `@basic/contexts/content/api` while existing Blog imports continue to work (#2424).
- Frontend lint now checks that imports between core contexts use published aliases and symbols (#2425).
- Build-outs can import the media picker, asset type, display helpers and detail tool from `@basic/contexts/media` instead of the former admin/media, data and tools aliases (#2426).
- First-party backend modules now register through their own definitions without a central registry edit (#2427).
- The frontend build now discovers starter admin modules from their context descriptors without a central registration list (#2428).
- Each starter module now declares its own privacy text, and the privacy policy is composed from these declarations. The published wording and its order stay the same (#2430).
- Starter modules now withdraw extra permission grants under their action prefixes when switched off (#2431).
- Statistics now uses only the module state for counting (#2432).
- In content model v4, Ctrl K now lists posts under Posts and keeps pages and listings under Pages (#2442).
- The admin dashboard now shows scheduled and expired counts for both pages and posts (#2443).
- Public navigation uses the published page or listing title when a translation has no entry label (#2444).
- PostgreSQL restores now refresh table statistics with `ANALYZE` immediately after import (#2445).
- The hint on Active languages in Settings says where the languages appear, what switching one changes and what is set when the website is built (#2446).
- Custom content-set sections now accept typed data and use named phases, and sets can load without an optional section (#2450).
- Import `BlogBodyEditor` from `@basic/contexts/content/blocks` instead of `@basic/contexts/blog/body-editor` (#2453).
- Module definitions now state whether and where the website sees a module, whether switching it on needs a privacy confirmation, and which content models it supports (#2462).
- Build-outs now import Newsletter clients from `@basic/contexts/newsletter/api` and their fakes from `@basic/contexts/newsletter/api/fake` (#2465).
- Build-outs now import Comments and Statistics clients from `@basic/contexts/comments/api` and `@basic/contexts/statistics/api`, and Comments and Contact fakes from their respective `api/fake` entries (#2466).
- Build-out developers can declare a typed content-set section on their module definition and keep its demo and QA data in the module (#2470).
- Admin Help now moves keyboard focus to linked headings and uses consistent forms of address across the handbook and admin messages (#2481).
- Content now owns the backend block model shared by Pages and Blog (#2482).
- Build-outs can provide public image uses for the release inventory through Media’s PublicMediaUses interface instead of Blog’s PublicImageEvidence interface (#2483).
- Build-outs can contribute account data through Identity’s AccountRecords port and use AccountScope for locked address access. `AddressAccess` now locks through `app.limiter_lock_factory`, using the same store as the erasure paths. With a non-database `LOCK_DSN`, address writes now wait for account deletion to finish. Previously they could proceed during deletion (#2484).
- Modules can use Identity to find eligible staff and queue notices without receiving account addresses (#2485).
- Import `AccountDetails`, `STAFF_PROFILE`, `AccountPassword` and `AccountConfirm` (formerly `CustomerConfirm`) from `@basic/contexts/accounts/shared` (#2487).
- Build-outs now import Customers clients from `@basic/contexts/customers/api` and the fake from `@basic/contexts/customers/api/fake` (#2488).
- Optional modules now register lazy admin dashboard tiles through the `dashboardTile` descriptor field (#2489).
- Build-outs now import Blog clients from `@basic/contexts/blog/api` and use `ContentPreviewApi` and `ContentPublicationApi` from `@basic/api` for preview and publication checks (#2490).
- French, Italian, Spanish, Dutch and Polish admin labels and handbook instructions now use consistent terms for blog posts and scheduling (#2533).
- The handbook check now uses the same heading rules as admin Help to detect broken links in translated chapters (#2534).
- Switching between page editors now loads the selected page after any unsaved changes are confirmed (#2549).

### Fixed

- Account tools now save environment backups in a private `.archive/` directory on Dev, Stage and local Docker and print the saved path (#2060).
- Inherited browser tests report disabled modules in derived sites and fail if a required module is missing from the starter test installation (#2116).
- Inherited browser tests use the enabled languages of a build-out for site, layout and admin journeys, including contact forms and sign-in without English. The report builds generated project files before listing tests. The starter checks discovery and runs all three groups nightly in a German-only build-out (#2156).
- Since v2.0.1, build-outs that switch off languages could lose translations when editors saved other languages. Saves now keep disabled text, slugs, block and gallery data, publication states, navigation and taxonomy labels, media titles, alternative text and captions, newsletter list names and mail signatures. Root labels may come back in storage order. Read them by language key. This update cannot recover earlier losses. Restore missing data from a backup (#2274).
- A 422 on a translation edit means the editor must switch the language on before changing it. Omitted, empty and unchanged values keep the stored text. A 409 naming a disabled language and entry means a move, merge or other structural change would alter its address. Resolve the address with the language enabled, then retry. Confirmation cannot bypass this check. Trash and restore retain disabled translations. Permanent deletion removes every language of the object. Scheduled publication waits until the language is enabled again and may then run late (#2274).
- Back up before an explicit content-set overwrite, seed or upgrade. These operator actions can replace data in all languages of the records they own, including languages currently switched off (#2274).
- Content-set overwrites keep omitted translations in disabled languages and report which content languages were replaced or kept. Explicitly supplied languages can still be replaced by the importer. Trusted fixture imports still accept all seven languages (#2274, #2277).
- Saving newsletter campaigns and cookie notices preserves disabled translations. An empty notice in an enabled language still selects the built-in text. The admin area explains how to resolve refused translation and address changes (#2277).
- The brand build stops when a project logo lacks a usable mail PNG and generation fails or is unavailable. Inherited mail tests respect `app.mail_logo_version` (#2282).
- Forms now explain when the site refuses a request from the current address. A refused contact attachment stays visible and blocks sending until removed. Pages away from the configured public origin send no usage statistics. (#2287)
- Main Control Room dashboard and K-08 daily series now show both fresh tokens and processed tokens (with cache) per agent, keeping cached input `null` where a source does not report it (#2297).
- Keep the cumulative Codex cached-input baseline unchanged when a rollout record omits `cached_input_tokens`, so the next reported total contributes only its increase to the daily cached figure rather than the full cumulative counter, while fresh token counts, cost and per-issue figures stay unchanged (#2311).
- The dev stack detects lost Angular listeners, allows 2 GiB for admin rebuilds and reports unhealthy Node containers during `make sync` (#2317).
- The Main Control Room starts after a container recreate and credential change by clearing stale writer leases (#2340).
- The start page gate now checks the copied tiles on v3 and the managed home page on v4 when a build-out disables the starter presentation (#2343).
- Admin settings use consistent module names and clearer Contact copy, remove duplicate labels and show your signed-in devices under Security (#2356).
- Staff e-mail changes now use admin sign-in. Language controls explain unsaved edits to keyboard users, the hint clears during saves and the profile save bar matches the admin card (#2372).
- Admin hints and the operator docs now name the current places of settings: customer registration under Customers › Settings, test recipients under Website owner in Settings › Website, and statistics in Modules and Statistics › Settings. The Reactivate dialog no longer claims that no mail is sent (#2410).
- Main Control Room: merged pull requests per day match Gitea for the days before 2026-12-10 (#2498).
- The public site now calls blog posts “entradas” in Spanish and “artikelen” in Dutch, and Italian buttons use the imperative (#2557).
- During page loading, menus, tabs, the skip link, gallery, image carousel and file drop now handle replayed input without errors, and loading buttons still block clicks (#2560).
- The nightly German build-out step now checks the canonical home page and uses the translated labels of the admin and consent controls (#2563).
- A project with German as its only language passes the end-to-end and conformance checks again: they use the configured language, prepare the public blog themselves and report a stalled page test instead of hanging (#2568).
- A page title that already ends in the site name no longer names it twice in the browser title and in social previews (#2574).
- The inherited tests of a build-out stay green with a token file without the admin layer, with own pages and with own contact routes (#2599).
- An own contact page of a build-out uses the starter's contact texts through `resolveContactTexts` and `CONTACT_TEXTS` from `@basic/contexts/contact` (#2599).
- Adopting a release no longer stops because the build-out removed the starter's example block (#2599).
- On small screens the cookie notice scrolls the focused external media switch fully into view (#2599).
- A build-out with a wider public gutter passes the inherited admin measurement, which now uses the gutter of the admin area (#2624).

### Security

- Omit visitor addresses from proxy and PHP access records, protect error and worker logs and document how operators handle personal data and deletion requests (#2149).
- The control room's workbench routes are now switched off by default (answering `404` without starting the workbench) and require `MCR_WORKBENCH=1` to enable (#2302).
- Profile, language preference and address changes share a limit of 60 attempts per account every ten minutes. The address book displays the cap supplied by the server (#2378).
- twig/twig moves to 3.32.1 and league/commonmark to 2.11.1. Both close advisories of 21 and 22 December 2026 that turn the Audit job red in every project derived from an earlier release. The starter itself does not use the Twig sandbox or the `autoescape` tag; the CommonMark flaw could be triggered only by staff who may edit Markdown content (#2567).

### Upgrade notes

- Set `APP_PUBLIC_BASE_URL` to the exact origin the browser uses before you upgrade, and check custom HTTP publications and outer TLS proxies (#2063).
- Supply two more included files and adjust the log line if a script of your own renders `docker/nginx/default.conf`. See [UPGRADING.md](UPGRADING.md#render-the-nginx-files-without-our-image) (#2063).
- Update links to the account area; devices, export and closure have their own pages (#2065).
- Run the Core migrations and include the country list in the frontend build and the PHP runtime (#2066).
- Admin navigation now comes from module descriptors: `nav` is gone from `adminPage()` and `ADMIN_NAV_SECTIONS` is retired. A build-out's own admin modules (`PROJECT_ADMIN_MODULES`) need no change; they appear as one home each in the work slot after the starter's optional homes. The new admin design tokens are optional in `design/tokens.json`: a token file without them builds and passes the inherited tests with the starter's values. Every theme has 26 more contrast results, so checks that count them need the new number; project tests that name the old sidebar labels or the `.folder-toggle` and `.badge` selectors need the new names. See [UPGRADING.md](UPGRADING.md#admin-navigation-from-module-descriptors-2070) (#2070).
- Switching off a module with active dependants requires explicit `cascade: true`. Declare scheduled tasks and Messenger messages in the module manifest so workers skip them while the module or a requirement is off. An undeclared build-out job runs ungated and `ModuleJobsTest` reports it. In the owning project module, set e.g. `scheduler_tasks: ['App\Project\Services\Infrastructure\Scheduler\RefreshServices']` and `messages: ['App\Project\Services\Application\RefreshService']` (#2073).
- Move settings clients to the new routes under `/api/admin/settings/`; the old routes remain through the current minor release (#2078).
- Contact now supplies its own localized form and confirmation routes. A project that keeps its own contact pages loads the moved texts with `resolveContactTexts`. See [Contact routes](UPGRADING.md#contact-routes-2086) (#2086).
- Review who holds the administrator role, which can now read stored mail passwords (#2134).
- Apply the logging rules to your own nginx, Caddy or PHP-FPM overrides and adjust log parsers and alerts (#2149).
- A project logo needs a mail PNG: install vips or supply the file, or the brand build fails (#2282).
- Serve the site at its canonical origin; visits on a second origin are no longer counted (#2287).
- Add `export const STARTER_PRESENTATION = false;` to `frontend/libs/project/site.ts` to keep your start page (#2343).
- Change frontend imports from the `@basic/features/` aliases to the `@basic/contexts/` entry points. See [UPGRADING.md](UPGRADING.md#frontend-imports-move-to-module-contexts-2397) (#2397).
- Check `config/project/permissions.yaml` for actions under reserved starter prefixes and move custom actions into a project namespace (#2431).
- Save the desired Statistics state in Modules before upgrading and remove `app.insights.enabled` from build-out configuration (#2432).
- Read the newsletter lists, campaigns, subscribers and segments of a content set from `$set->parts['newsletter']`; `DemoSet::$lists` and `DemoSet::$campaigns` are gone (#2470).
- Update custom block imports from Blog to Content before v4.0 (#2482).
- Change imports of module API clients and fakes from `@basic/api` to the module entry points (#2490).

## [3.6.1] - 2026-12-16

### Security

- Symfony is updated to 8.1.15, closing 68 security advisories of December 2026 in 18 Symfony packages (among them remembered devices on sign-in, e-mail header parsing, the serializer and XML handling). Update to v3.6.1 is the remedy for every build-out running v3.6.0 or older; `composer audit` in `backend/` reports nothing afterwards (#2321).

### Fixed

- Build-outs using Tailwind's radial, linear or conic mask utilities (for example, `@apply mask-radial-from-30% mask-radial-to-70%`) failed the inline CSS check introduced in v3.6.0 because it expected global registration for variables Tailwind sets locally. Update to v3.6.1 (#2319).

## [3.6.0] - 2026-12-16

This release changes build-out paths: `backend/config/project/modules.yaml`, `backend/src/Project/Content/DemoBlock.php`, `design/principles.md`, `design/tokens.report.md`, `fixtures/project/README.md`, `frontend/libs/project/blocks/demo-block.scss`, `frontend/libs/project/blocks/demo-block.spec.ts`, `frontend/libs/project/blocks/demo-block.ts`, `frontend/libs/project/blocks/demo-block/demo-block.scss`, `frontend/libs/project/blocks/demo-block/demo-block.spec.ts`, `frontend/libs/project/blocks/demo-block/demo-block.ts`, `frontend/libs/project/blocks/demo-category.ts`, `frontend/libs/project/i18n/de/admin.json`, `frontend/libs/project/i18n/de/pages.json`, `frontend/libs/project/i18n/en/admin.json`, `frontend/libs/project/i18n/en/pages.json`, `frontend/libs/project/i18n/es/admin.json`, `frontend/libs/project/i18n/es/pages.json`, `frontend/libs/project/i18n/fr/admin.json`, `frontend/libs/project/i18n/fr/pages.json`, `frontend/libs/project/i18n/it/admin.json`, `frontend/libs/project/i18n/it/pages.json`, `frontend/libs/project/i18n/nl/admin.json`, `frontend/libs/project/i18n/nl/pages.json`, `frontend/libs/project/i18n/pl/admin.json`, `frontend/libs/project/i18n/pl/pages.json`. bin/starter-update.sh takes them over where the build-out did not modify them and lists a conflict where it did.
This release changes seeded build-out paths: `README.md`, `frontend/libs/project/blocks/index.ts`, `frontend/libs/project/pages/routes.spec.ts`, `frontend/libs/project/pages/routes.ts`. bin/starter-update.sh updates a seeded file the build-out never modified, keeps a file the build-out changed (merge the starter change by hand if the starter changed it too, no conflict stop) and creates a new seeded file once.

### Added

- Customer accounts are available and remain off by default. Administrators can read, invite, edit, deactivate,
reactivate, trash, restore and permanently erase customers through the API, including per-row bulk results.
Mixed accounts require the matching staff permission. Reactivation can optionally notify by e-mail.
Erasure includes account mail metadata and a private ledger replayed on restore; restores now require
`--account-ledger <live ledger|archive-only>`. Switching customer accounts requires explicit API confirmation.
Reset-mail erasure keeps private ID-only evidence across trash and deactivation, including for ledger replay.
Permanent erasure and replay retain address locks and anonymize current-address mail suppressions while retaining delivery blocks.
The worker and ledger replay erase privately associated notices admitted after account deletion before any delivery.
The same private erasure also covers repeated-reset operator notices and neutral registration/address-change notices.
Upgrades recover legacy associations only where reset credentials still prove ownership.
Operators can manage customers through a lazy-loaded Customers area and confirm the customer-module switch in Identity settings. Users stays staff-only and supports adding Customer or assigning staff access to an existing account. Reactivation offers an optional e-mail notice in both lists.
Settings › Modules links customer accounts to their switch in Settings › Identity, using the same module list as project modules.
Anonymous pages avoid an unauthenticated account probe. Device lists put this device first, omit single-page pagination and restore focus after ending a device. Occupied-address notices now fit both registration and e-mail changes.
Customer detail actions follow the saved account state. Customer rows keep names and addresses together,
localize language and invitation facts, and retain staff reading and erasure with Customer accounts off.
With the module off, customer details keep feature actions disabled beside the settings link after permissions refresh.
Drawer navigation focuses the page heading, website sign-in preserves the language, and adding Customer
to one's own staff profiles keeps a renewed current session while ending other sessions.
The module-off notice identifies its Settings › Identity link with the established underlined link style
and localized destination wording.
Fresh installations bound migration schema snapshots and query profiling history within the default CLI memory limit.
Demo mail history includes customer invitations, account reactivation and staff access grants as inert records.
Public site reads retain their bounded query count; customer drawer navigation focuses the new heading after closing.
- An unavailable, disabled-by-default comments module for content model v4 adds approved public threads, guest admission, independent abuse budgets, moderation states and an hourly task that moves old spam to trash. Guest addresses remain until the operator deletes the comment.
The post page now shows approved threads and a guest reply form in seven languages, with paging, accessible status messages and a placeholder until hydration. Form data stays in memory and never enters server HTML or transfer state.
Staff can review blog comments in the admin, approve or classify them in bulk, publish team replies, and restore or permanently delete comments from the trash. Comment permissions and pending navigation counts follow the module state.
Reply validation preserves the display-name requirement through the typed API client and shows the existing seven-language profile guidance.
Operators can confirm activation in Content settings, choose comment defaults and notification preferences, close individual posts through the editor Save, and review pending/approved counts on the dashboard. Seven-language privacy sections and moderation notifications accompany loader-only demo conversations. The starter module remains unavailable and off until its remaining privacy tools are complete; isolated demos may opt in through the project manifest.
Comment notifications share queue admission with account and contact mail producers; an exhausted queue keeps the comment without sending mail.
Customers can comment with their account name or a comment-only nickname, without an e-mail field. Customers-only mode offers sign-in, personal-data exports include owned comments, and permanent account deletion retains comment text under Former customer. Customer labels link only when the detail route and read permission are present.
- Raise PHPUnit memory_limit to 512M: develop pipelines 5310 and 5318 ended the serial Functional suite at 374 MB on MariaDB and 369 MB on PostgreSQL for 1,855 tests; this branch adds 73 tests (1,928 total), exhausting the previous limit (#1968).
- Build-outs can opt in to fixed secondary-text, card and line colours; dark-band accent, line, translucent fill and deeper
surface roles; checked heading accents, band texture and glass; numbered elevation levels, coloured/filter shadows and
a blur scale. The existing style guide shows the configured values. Display styles accept their own line height and
optional reading, quote, band-heading and mono-mark definitions. With these additions absent, generated starter CSS
stays byte-identical. The regular page-head lead now follows its configured phone step below the medium breakpoint.
The closing band can use the page head's checked dark gradient. The stylesheet guard accepts parenthesis references
to token variables and refuses literal values in both parenthesis and bracket notation.
- Connect optional reading, quote, closing-heading and mark typography to core consumers; share the public band surface contract with the footer.
- Add contact-form field spacing and identity-row options, and centralize Tailwind property registrations in each application's global CSS.
- Build-outs can replace the whole public header and footer with standalone project components, compose exported shell building blocks, and check their rendered accessibility and legal-link obligations with the shell conformance step.
Replacement headers can import the mobile navigation overlay and customize the appearance trigger's label and icon slots. The extension guide lists the shell parts, their inputs and the public-contact masking contract.
- Added a staff-only Build-outs style guide with live extension examples, plus motion, categorical service labels and cookie consent for a video on the Services page in the web-agency demo. Tickers clip their moving content and wrap in still frames; the examples show the enabled module’s website effect and a one-language shell with navigation and legal links. Scoped texts wait for their lazy catalogue on the first load, the one-language footer includes the example operator, and service filters retain their selections across language changes.
- Content model v4 image, text-image and gallery blocks accept an optional dark-scheme image beside the light image, sharing its alt text and reserved size and following both system and manual scheme changes. Shared rich-text figures and gallery records accept an optional `darkId` media reference through the existing Markdown renderer and media picker, including the compatible v3 body path; v3 JSON blocks remain unchanged. Listing content sets accept `seoTitle` and `metaDescription` in seven languages through the existing Page SEO fields. No migration is required.
CMS style-guide picture specimens use distinct dark artwork and follow their declared local scheme.
- Build-outs may declare optional `project.colors` roles with light and dark values,
  an optional on-colour and a ground or graphic use. Generated colour utilities,
  the style guide and the token report include them; contrast checks enforce
  declared text colours and standalone graphics.
- The stylesheet guard rejects `dark:` after an ordinary pseudo-element, where
  Tailwind generates a selector that cannot match. Use a project role or place
  `dark:before:` / `dark:after:` on the element rule. Plain `dark:` remains allowed,
  including on `details` elements.
- The guard respects Sass `@at-root` selectors and checks pseudo-element names
  without regard to case.
- `bx-contact-link` accepts `linkStyle="plain"` for standalone contact ways in bands or footers: no underline at rest, an underline on hover and focus, and the existing visible focus ring and surface colours. Keep the default style for links in running text.
- Build-outs can set `pageFrame.closing.padding: 'none'` to let a project component own the closing band's vertical spacing on every supported page type. Omitting it or choosing `'default'` keeps the existing padding.
- `bin/ensure-role-accounts.sh --rotate` gives the QA role accounts of one non-production environment new application-generated passwords on the same users and stores them in the registry in the same step; `bin/mail-accounts.sh --operation provision --rotate` does the same for the persona mailboxes (Dev and Stage: redeploy, then run it again). Passwords are never printed.
- An environment can make a starter module available through the host key `APP_MODULES_AVAILABLE` (comma-separated module ids, empty by default), for example `comments` on Dev; the key is passed to the php, worker and media-worker services, allowed in production, and refuses unknown ids, malformed ids and project modules when the container is built. It never switches a module on. Loading a demo set now works in the read-only production container: its media work directory lies in the media volume. The comments guide shows the confirmed switch body, the customer registration setting and a walk for a deployed environment.
- The deployment key is bound on the host to one forced command (`bin/deploy-receive.sh`: `hello`, `receive`, `deploy` with strict validation, archive defences, stack bound by a root-owned configuration); `bin/deploy.sh` speaks to it and keeps the general-shell path for one release with a warning (`DEPLOY_REQUIRE_FORCED_COMMAND` forbids it); the least-privilege host set-up is documented in `docs/deploy-host-setup.md`.
- Add a tested column projection helper for the Users, Categories and Tags list-frame rollout (#2076).
- Add internal matching and keyboard selection helpers for the planned admin command palette (#2083).
- Add a default social share image, selectable in site settings and content sets, while preserving each page's own image (#2139).
- A build-out can add its public project routes and language alternates to the site sitemap (#2163).
- Review Codex-authored pull requests into `develop` in a fresh native Codex session with `bin/review-independent.sh <pr> fallback codex-session policy-1639`, using the trusted publisher and exact-head merge gates (#2178).
- A local GPU reviewer can independently compare a pull request with its work issue and report its findings alongside the primary review (#2229).

### Changed

- Centralize optional module activation in Settings → Modules, preserve statistics choices and retained-data disclosures, and enforce module state across navigation, public contact forms and kind-aware Blog operations while keeping core Pages and authorized privacy duties available.
- Build-outs can reuse the public post card, including optional filled surface, spacious padding and secondary excerpt text.
- Tabs offer label badges and pills, show every panel when JavaScript is disabled, and share the script-only control pattern with buttons.
- Content sets accept term names in fewer languages and absolute publication dates; v4 sets also accept structured post blocks and listing excerpts.
- Added optional v4 page eyebrows, chip/view-switch/pagination and page-head variants, aligned legal prose, and configurable closing bands across framed public page types. Fixed public metadata, hidden-blog redirects, footer overview keys and the dark editorial lead-in bar.
- Pill tabs show clipped-edge fades and keep the selected tab visible; script-free tabs hide their controls. The 404 head defaults to the closing band's content edge, and the web-agency demo showcases page eyebrows in seven languages.
- Listings and topic archives keep their bottom spacing when excluded from the configured closing band.
- Added translated descriptions to public 404 responses and kept the build-out conformance hero import compatible with shared page-frame options.
- Separated public post-card examples from admin cards, kept demo cards at their natural height, ensured the callout bar meets 3:1 contrast in every theme and scheme and replaced the repeated Home eyebrow with the translated service topic.
- Linked the public post-card examples from the style guide sidebar and gave 404 metadata its own description in all seven languages while keeping the visible sentence short.
- SSR and E2E 404 metadata checks respect project translation overrides.
- Limit CI database services to one CPU and 1 GiB of memory and E2E smtp4dev services to half a CPU and 512 MiB to bound load on shared runners (#1987).
- Allow build-out conformance and MariaDB/PostgreSQL test jobs to select a host's exclusive heavy slot through `CI_EXCLUSIVE_RUNS_ON`, defaulting to `ubuntu-latest`; SQLite stays on general runners (#1987).
- Publish the content-hash CI job image to the public Gitea container registry with `bin/ci-image.sh push`, so new runner hosts pull it anonymously; stop the active Docker child and remove temporary credentials when the script receives HUP/INT/TERM, clean up on failure, and keep `build-hosts` as the local fallback. (#1994)
- The build-out guide follows a project's life from setup through CI, content, deployment and starter updates, with current limits, safe interim steps and a map of the gap lists of two build-outs (#2000).
- AdminPageLabel carries a meta line and an actions template while preserving its existing title API (#2071).
- Store the row density and the hidden columns of an admin list per account and list (#2075).
- Deploy jobs (`deploy-dev`, `release`) request the socket-free runner label `deploy` (variable `DEPLOY_RUNS_ON`) instead of a Docker-socket label; no job of the starter needs a socket, and the jobs holding the deployment secret never run on one (#2094).
- Show a privacy notice on contact forms by default, with optional project-required acknowledgement and compatibility for older clients (#2107).

### Fixed

- Preserve edits to server-rendered public form controls when the page becomes active, keep remembered operators signed in after a permission refusal, and refuse stack refreshes belonging to another checkout.
- Hold form submissions made before activation and send them once with the restored values, keeping credentials out of URLs; let contact and footer headings reflow with enlarged text.
- Give every network attempt of an API mutation a 30-second deadline, excluding password confirmation time. Retain drafts throughout admin editors with one shared unknown-outcome message and explicit retry or reload controls. Mark dialog content hidden below with a scroll cue above the actions.
- Capture unknown Save outcomes at each admin draft request, including the page editor and customer invitations; enforce the shared mutation boundary across admin features so nested error handlers cannot bypass recovery.
- Show unknown-outcome recovery inside the newsletter CSV import dialog, retaining the chosen file, mode and consent attestation for explicit retry (#1956).
- Collapse the public header menu by the space available at the current root text size and reflow footer columns and short contact values at 200% text.
- Keep muted two-row header navigation and roomy header claims visible, reset footer legal-column spans at enlarged text sizes, and preserve explicit footer list semantics (#1978).
- Permanent deletion from a customer detail returns to the customer trash and announces the deletion
in the administration language, without requesting the deleted record again, even if its confirmation
was dismissed or replaced while the request was pending. Customer account journeys reuse the running
mail worker and wait for any worker they started to exit before a retry.
- Activated comments now appear on the website. Closed submissions retain their draft and immediately show
the closed state; paging restores heading focus and offers a route back from an empty page. Replies have
a visible thread border, staff attribution requires a display name, private author addresses use a secondary
line, and Polish selection counts use the catalogue's plural forms. SQLite moderation contention returns
a retryable response, while meaningful emoji and Persian joiners survive normalization.
Explicit demo imports provide topic-specific conversations for every published post in seven languages,
with dates across each post's lifetime and moderation examples. The Blog demo also loads alongside the
content-v4 development fixture, and import query backtraces no longer exhaust debug-mode memory.
Comment attribution retains complete account names up to 100 characters at submission, including staff
replies. Guest names remain limited to 60 characters; long author names wrap in the thread and moderation list.
Comments use the customer account's current export and erasure boundaries. The comments switch lives in
Settings › Modules with the shared confirmation dialog; Content settings retain the post defaults.
Comment submission shares the database account lock with erasure, and spam retention acquires SQLite's
write lease before reading. Contact and comment forms share the `FORM_CHALLENGE` build-out integration
point for fresh proofs. Comment API pages beyond the last return 404, matching public v4 post listings;
the website retains its link back to the first comment page.
Reply actions remain available after submissions, and a new reply starts with an empty draft. Staff see
the admin reply link without reserved form space. Module-switch conflicts show a translated refusal
instead of reporting an unconfirmed change.
Module-switch refusals identify core modules, the required content model or Blog being off through
stable API codes and the shared dialog's seven-language messages; unknown codes retain a general refusal.
Comments pages in a v3 installation open the existing unavailable notice without requesting comment data.
The activity demo includes an inert comment-notification mail, and the permission matrix reflects the starter's
configured customer module state. Comment submissions use the contact form's edge budget; public reads stay
on the SSR allowlist.
- Apply the shared dark-band surface contract to dark and gradient page heads, keeping projected post dates,
  metadata and controls readable in both schemes (#1977).
- Check translucent dark-band fills and borders across gradient endpoints and intermediate steps in both schemes.
- Build-out CI can list the style guide E2E cases before generating project tokens; executing them loads
  the generated data with Node's JSON import attribute.
- Keep the developer credit prefix in the footer text colour on bands; only the agency name takes the link colour.
- Inline the complete Tailwind property registry before critical and component CSS, keeping rich-text table borders
  stable while the deferred global stylesheet loads; guard the production HTML of start, legal, post and contact pages.
- Public contact lists now share masked, linked phone, mobile and e-mail rows across the footer, contact page and legal tables. Matching mobile and WhatsApp numbers appear once with a trailing WhatsApp icon; German mobile labels consistently read “Handy”. Build-outs can reuse the exported contact list and row model.
Legal contact tables preserve the operator's own mobile labels and keep WhatsApp rows with qualified labels, even when their numbers match. Only plain default mobile labels are normalized and plain “WhatsApp” rows can merge.
Contact-card values share the footer grid and row height. Equal mobile/WhatsApp legal rows merge before SSR, retaining masking and operator labels.
Server-side phone matching accepts the same Unicode spaces as the browser, including non-breaking and narrow non-breaking spaces.
Server-rendered style guide actions wait for both translation catalogues, so button labels and the initial press count are present before hydration. Legal contact placeholders use CSS sizing without invisible text.
The operator contact card shares the contact list's WhatsApp spacing, icon alignment and compact row height.
Shared WhatsApp contact icons retain their 20 px size in footer examples and contact lists without flex compression.
- Fixed compilation of the Build-outs service examples for standard and narrowed-language sites, including label updates when switching between languages with identical service column headings. (#1996)
- Fixed duplicate landmarks in the Build-outs previews and retained server-rendered action labels for early interaction. (#1996)
- Preserved the project demo block's heading and intro spacing when adding optional motion. (#1996)
- Kept the shared motion page control and ticker clipping after rebuilding the Build-outs guide on develop. (#1996)
- Correct build-out documentation for project-scoped settings tokens, PO-triggered reviews, runner image preparation, content sets, Markdown, stylesheet limits and versioned starter-update approval (#1999).
- Add the build-out guide's first-day checklist for authorship, stylesheet utilities, updates, repository setup and content-set pitfalls, linked from the repository entry points (#1999).
- Reconcile the findings of a build-out: release notices, hotfix eligibility, independent review routing, same-head CI reruns, DevOps-owned runner setup, private environment backups, disabled-language files, stack-free updates, generated tokens and explicit interim/red-check exceptions (#1999).
- Keep build-out project translation specs out of the starter's simulated German-only legal profile (#2001).
- **Breaking: build-out content sets must supply a complete operator record.** Content-set operator records now replace the previous record completely in both content models. Missing required fields refuse the load with a field list before any set writes; nothing is changed on refusal. Omitted optional fields are cleared and named in the load report. Before loading after the update, existing sets must declare their own required routing, hosting and legal details according to `backend/config/operator-rules.yaml` instead of inheriting demo values; see `UPGRADING.md` (#2002).
Media overwrites also clear omitted metadata translations and folder placement, naming the cleared keys in the report. Operator and media reports name only keys that held a value before the load; first-time record creation reports none.
Both content-model loaders now fully validate set media before writing. A corrupt gallery image no longer leaves content removed or metadata partly replaced.
Validation failures now precede every set write, including navigation seeding and the importer's storage-reserve and capacity checks for images and documents. A missing media directory uses its nearest existing ancestor for the capacity check; an unmeasurable location refuses with the storage path instead of an invalid-media error. Replacement failures name the current and completed parts and leave no completion receipt. They can still leave previous pages removed; rerunning the same set with `--overwrite` converges where the current removal order permits it. Recovery of existing page references and foreign-child placements is tracked in #2017.
Page placeholders must resolve to pages the set will actually create. The v4 set writer can import these preflighted references before creating its structure; editor writes still require existing pages. Shared media folders use normalized names consistently on first load and retry.
- Project blocks have translated type labels and public preview texts in the admin. Contents preview requires content.write, Pages preview requires page.write, and the shared endpoint requires content.read plus either write permission. New build-outs omit the starter demo block, and deleting project examples no longer leaves a failing component-layout exception in identified build-outs.
- The Contents workspace style guide keeps the preview action one admin field gap above the form, matching the editor. (#2004)
- Core block tests use a test-only schema after the project example is removed; build-out conformance merges complete module texts into its offered languages.
- Doctrine mapping now preserves the delivery-report deduplication and lookup indexes and the suppression lookup index. A forward migration aligns SQLite's attachment MIME declaration with the mapping. Backend CI checks migrated SQLite, MariaDB and PostgreSQL schemas for drift, with documented exceptions for engine features Doctrine cannot round-trip. MariaDB collation exceptions also verify the live column definition so they cannot hide length, nullability or default drift. A forward migration restores device-series uniqueness lost by historical SQLite table rebuilds, preserving existing device records. PHPStan now has a 1 GiB worker memory limit in both quality entry points.
- Custom block sample photos without optional dark variants keep their own artwork in both colour schemes (#2009).
- Require trusted starter update tags to be reachable from upstream `main`; let `bin/pr-merge.sh` verify the same update evidence as the review guard and preserve update ancestry with a merge commit. Document the first review from the update branch's worktree. (#2010)
- Refuse merges when the PR head, target or source branch changes after verification; recheck starter update evidence immediately before merging. (#2010)
- Read PR metadata after evidence verification with no network call before the merge POST; report a concurrent retarget after merging with an urgent revert message naming the PR, target and merge commit. (#2010)
- Motion scenes can share one `bx-motion-pause` page control or use `control="overlay"` without a reserved strip; the existing per-scene control remains the default. Nested movers are refused and logged without crashing server rendering. Measured origins refresh on resize, scene re-entry and part revelation; unchanged geometry keeps existing animations, and replacements preserve playback time and state.
Stagger now follows document order: later parts start later, including `even`. An explicit `offset` still advances the entry by that many seconds in its cycle. Build-outs that compensated with `stagger: period - step` must remove that compensation and use the intended step. Curves apply between individual keyframes, so `step` holds each frame.
Category colours default to labelled grounds (`"use": "ground"`), with surface contrast reported as information. Standalone graphics (`"use": "graphic"` on the group or entry) require 3:1 against the page surface in both schemes of every theme; on-colour text always requires 4.5:1. Declare other graphic surfaces in `design/contrast-pairs.json`; explicit pairs stay strict. The token report lists category names and uses, and fill, stroke, border and text utilities are covered alongside background utilities.
This ships with v3.6.0. The project or page template places its page pause control next to the first scene or in its own control area and loads it with the scenes; pause support stays out of the initial bundle. A page with `control="none"` scenes needs exactly one page control; without it those scenes remain still in every build.
The motion style guide now demonstrates page, overlay, decorative-backdrop and four-part stagger options in seven languages. Default scenes reserve their own control strip from the first paint, with CSS removing it under reduced motion, forced colours and print; active overlays retain a control-sized box even when their artwork is hidden. Zero-sized parts pause without rebuilding, then rebuild on reveal at their saved playback time and state. All pause controls use the outlined icon-button treatment with a surface backing and the standard focus ring.
- Content-set replacement now writes and publishes its target before pruning obsolete records.
Matching page identities, stored page links and operator-child placements survive interrupted loads;
an explicit retry converges through durable ownership checkpoints. Changed media is prepared before
its key switches, and unused superseded media moves to trash after content updates.
Set loads refuse foreign use of set content before writing, preserve operator-child address redirects
through parent changes and retries, and keep a live predecessor until its replacement is public.
Legacy pruning rechecks foreign content use inside each fenced write transaction and holds the shared
route scope through pruning, preserving editor associations attached after the initial preflight.
Both writers durably retain unavailable replacements' live predecessors through repeated loads. Legacy taxonomy
pruning excludes concurrent editorial assignments, and trusted v4 reloads can replace retained release schedules.
- Optional `typography.smoothing: "antialiased"` applies font smoothing consistently across the website and admin;
the default preserves browser rendering. Legal indexes and explicitly marked navigation lists suppress automatic
hyphenation; prose links keep inherited hyphenation. Table labels wrap at word boundaries without automatic
hyphenation, with a break-word fallback that preserves intrinsic widths and scrolling inside wide tables.
This pull request covers points 1 and 2 of the issue; point 3 (banding) stays open in the issue
for a browser measurement by the lead. No banding repair is claimed.
- Build-out journeys under `frontend/libs/project/e2e/` now receive the same strict type checking as shared journeys
  in `yarn typecheck:e2e` and frontend quality checks. (#2027)
- Customer invitation and sign-in paths stay on the website when staff is already signed in. My account explains the shared browser identity and offers Sign out before customer sign-in; the admin sign-in accepts fresh staff credentials while a customer session is active.
Every successful sign-in revokes the previous device and clears all previous session state, including build-out attributes and CSRF state. Other open tabs discard the previous identity's personal views and controls through the existing session broadcast.
- Reset section visibility after resizing so the current section follows the new viewport (#2078).
- Category navigation roots load from the active content model, with retry after a failed load. Rejected or failed navigation retains unsaved category edits, and pending navigation never approves a competing departure. (#2105)
- Complete browser-storage disclosures in all seven languages and secure preference cookies on HTTPS (#2106).
- Public newsletter signup and list discovery are unavailable unless sending is ready and a public list exists; existing subscriber privacy actions remain available. (#2108)
- Make dashboard post counts match the admin Posts list with both content models (#2109).
- A build-out that switches a starter module off in `backend/config/project/modules.yaml` (for example `newsletter: { available: false }`) no longer turns the starter's backend tests red: the test environment pins the starter modules to the starter manifest, like languages. The starter's Playwright journeys are not covered; see [UPGRADING.md](UPGRADING.md#switching-a-starter-module-off-2111). (#2111)
- The nightly full run of a derived project with one language no longer stops in `app:content:fixture`: the command loads
the records of the enabled languages and names the skipped ones, and its summary line lists only the paths of the languages it loaded. The `E2E content-v4` job runs only
with the repository variable `CI_E2E_CONTENT_V4=true`; the E2E report counts a skipped job as not run.
- The inherited browser journeys follow the languages a project enables in `SITE_LOCALES`: the layout web server is probed at the first enabled language instead of `/en`, the style guide, content security policy, skip link, anonymous access and reflow journeys open the first enabled language, the dialog language matrix runs the enabled languages, and journeys that need the starter's demo content carry `@starter-demo`. The E2E report job builds the generated project files before it lists the suite. The starter's own run with seven languages is unchanged.
- Keep posts in publication-date and descending-ID order across public listings, feeds and default admin post views on both content models (#2161).
- The note for visitors without JavaScript links the contact page with the address of the page's own language, such as `/de/kontakt` on a German page (#2162).
- Make the content-v4 development fixture and browser journeys follow enabled project languages, including single-language build-outs, while preserving the seven-language starter fixture.
- The control room accounts for local GPU development through the existing AI journal and links agent activity to its requests and issues.
- An independent Codex review can use a fresh `gpt-6.2-astra` session for a pull request jointly written by that model and the existing review class (#2232).
- The local Docker development Node container has a 10 GiB limit and restarts an exited admin watcher while the public dev server keeps serving (#2259).
- Preserve stored navigation labels and address slugs for all configured languages, including those disabled in a customer build-out, when editing in Structure (#2267).
- The Blog browser journey checks server-rendered share tags without processing the response's styles, and the website's preference journey opens the appearance menu reliably between choices.

### Security

- Use the restricted project token for repository administration and security audits, redact every `*_TOKEN` value in status output, and leave instance checks to DevOps (#1989).
- Server-rendered pages now carry the baseline security headers (#2137).
- API Platform is updated to 4.4.11, closing two advisories of December 2026 (#2170).
- Update league/commonmark to 2.10.9 to close three security advisories affecting Markdown rendering (#2211).

### Upgrade notes

- Rename `GITEA_ADMIN_TOKEN` to `GITEA_BOT_TOKEN` in `.env` at the same position, using the project’s own `basic-bot` repository admin token from DevOps. The instance admin token is retired; instance administration belongs to DevOps. For one release, the environment check, security audit and bootstrap accept the old key with a warning; the new key wins in scripts, while the environment check rejects both names together. Bootstrap still requires an explicit export; Codex and sub-agents never use the project token. See [UPGRADING.md](UPGRADING.md#project-gitea-token-1989).

## [3.5.4] - 2026-12-10

### Security

- API Platform is updated to 4.4.11, closing seven security advisories in three of its packages (#2170).

## [3.5.3] - 2026-12-03

### Fixed

- Style guide checks pass for build-outs that declare categorical colours; a six-colour fixture guards every style guide spec (#2023).

## [3.5.2] - 2026-12-02

### Fixed

- Starter updates scope the `ours` merge driver to the update merge and remove the old persistent `true` setting; starter-check and doctor warn about repository drivers that can silently discard later project changes. Build-outs must remove the setting and audit project rebases since their update (#2006).
- Starter update PRs into `develop` can receive an independent bot review after verifying the adopted tag, merge parent and head lock. Reviewer selection counts new build-out work and conflict resolutions, excluding inherited starter history by both bots; exact-head review and CI requirements remain unchanged. Starter tag verification always queries the trusted starter source, refusing spoofed local tags and unavailable sources. Fallback reviewers receive the starter update's conflict paths, semantic edits and adoption resolution diff.
- Token tool tests compile starter contract assertions against isolated starter tokens and check project output against its own values, so build-outs can customize typography steps, section, statement and footer gaps, radii, colours and breakpoints without failing default-value assertions; a fixture covers these changes together and style guide assertions follow the project measures (#2003).

## [3.5.1] - 2026-12-02

### Fixed

- Install the frontend tool tests' system dependencies in stock-image CI jobs so build-outs also run the German legal profile test successfully (#1991).
- Read the German legal profile's language configuration without executing project component imports in the starter test (#1991).
- Let the admin translation-loader spec accept a missing project catalogue for the site's default language, matching the loader's empty-catalogue fallback (#1991).

## [3.5.0] - 2026-12-02

Build-outs gain their own modules, continuous motion, a categorical palette and support for a single public language with independent legal texts. A mere anonymous visit sets no cookie. Cookie notices, external-video consent and usage counting are controlled in settings; customer account slices 2 and 3 ship off by default.

This release changes build-out paths: `backend/config/project/README.md`, `backend/config/project/modules.yaml`, `backend/src/Project/README.md`, `design/principles.md`, `frontend/libs/project/admin/index.spec.ts`, `frontend/libs/project/admin/index.ts`, `frontend/libs/project/e2e/home.spec.ts`, `frontend/libs/project/i18n/en/admin.json`, `frontend/libs/project/i18n/pages.spec.ts`. bin/starter-update.sh takes them over where the build-out did not modify them and lists a conflict where it did.

### Added

- Administrators can switch cookieless usage statistics on and off in Settings › Security, choose retention and confirm privacy consequences. Saved choices take effect on the next request; switching off preserves counts. Shipped privacy templates follow the choice in seven languages; custom policies stay unchanged. Privacy proposals are plain text, and the dashboard distinguishes an unavailable statistics module from counting switched off (#1367).
- The Security API requires explicit acknowledgement before enabling usage counting or ignoring privacy signals. All admin settings saves share a lock and recheck stored values, so overlapping requests cannot bypass confirmation. Privacy-signal hints follow the saved choice; fresh native databases reset visitor deduplication (#1367).
- My account offers details with conflict-safe saves, confirmed e-mail changes, passwords, signed-in devices and opt-in remembered sign-in. Responsive navigation uses compact overview cards and one header account control at each width; forms and devices stay in lazy route chunks, and the mobile drawer loads only when opened (#1945).
- Customers and staff can confirm e-mail address changes through 48-hour single-use links, with old-address notices and session revocation. Staff use their profile even while Customers is off; customer-only change links are unavailable while the module is off. Checks use POST with the token in the body, and password actions use the sign-in entry's attempt budget (#1945).
- Free and occupied destination addresses spend the same request and mail windows and invalidate earlier links, including when cooldown or a full queue suppresses mail. The requesting entry selects the confirmation page after an access-right check; migration rollback preserves address-change rows and the wider purpose column (#1945).
- Existing staff sessions leave sign-in even with an e-mail-change notice. Late profile replies cannot restore a signed-out session or continue password changes after leaving. Accounts without customer access are directed to contact us; formal account copy, style-guide entries, outbox labels and demo mail examples include address changes (#1945).
- Your data offers an allowlisted JSON download and password-confirmed account closing without erasure. Customer-only accounts move to the reversible account trash; staff keep administration access when ending customer access. Cards name the same actions as the page, downloads have readable ordered JSON and mail labels in the account language, and customer-access notices have distinct subjects. Polish account copy uses the formal Państwo register (#1953).
- Account mail exports follow proven ownership across address changes. Neutral recovery and registration notices carry no account marker in their mail context; recovery history uses retained reset records. Export audits report success only after the stream completes and record lazy-read failures. A sign-in overtaken by closing is refused and provisional authentication is cleared (#1953).
- Admin sign-in keeps shared account forms and the password dialog in lazy chunks; the build check identifies accidental eager imports through the auth barrel (#1953).
- Build-outs can illustrate public sections with six bounded `bx-motion` kinds, shared page pause, complete still frames even for scenes entering while paused, reduced-motion and off-screen handling, focus preservation, lint guards and style guide examples. Tickers rebuild only after their own size changes; invalid playback keeps the authored frame and reports the score entries in development. Existing project routes keep working through the core style guide's lazy catalogue. (#1958)
- Build-outs can declare up to eight category colours with light/dark values, generated AA text pairs and style guide swatches. (#1958)
- Fresh build-outs seed their project name, document staff browser preferences in all seven privacy templates, and serve web manifests with the correct MIME type. Build-out changelog entries belong in `docs/project/changelog.md`; appearance checks support the header menu. (#1958)
- Contact and legal settings can enable an optional cookie notice (off by default). Visitors can reject, accept or choose external media, reopen their choice from the footer and withdraw it. YouTube and Vimeo frames stay blocked until allowed, with a working text link and a one-video option. An explicit choice saves the first-party `bx_consent` cookie for 180 days; the application keeps no visitor consent record (#1964).
- Consent versions identify the published copy and categories even across overlapping saves; changing copy asks visitors again. From the server render, the notice stays fixed and reserves footer clearance without JavaScript. Mobile choices and video controls remain keyboard reachable, browser enhancement adjusts clearance without a layout shift and restores focus, and the style guide excludes the live notice. Copy fields have multiple lines and character counters (#1964).
- A build-out can bring modules of its own: an entry `project_<name>` in `backend/config/project/modules.yaml`, its code in `backend/src/Project/<Context>/`, its admin pages through a descriptor in `frontend/libs/project/admin/index.ts`, its texts in `frontend/libs/project/i18n/<lang>/admin.json`. A project module is off until an administrator switches it on and obeys the module contract of the starter; `docs/extension-points.md` ("Project modules") has the contract and a complete example (#1965).
- Settings › Modules lists every optional module with its state; an administrator switches a module of the build-out on and off there after a confirmation that names what changes (#1965).

### Changed

- The public root enables incremental hydration before event replay. Deferred style-guide Actions and Navigation examples hydrate on interaction, avoiding Angular 22.2.7's viewport hydration race that loses early clicks. Buttons and tabs retain a single early click both unthrottled and under a slow connection. Newsletter blocks keep viewport hydration so client-rendered forms can appear; build-out guidance documents the remaining early-control limitation for viewport-triggered blocks (#1982).

### Fixed

- Keep usage-statistics demo data inside the frontend package so isolated frontend image builds succeed; reject imports outside the shipped frontend and design trees during linting (#1367).
- Render project blocks in content model v4 editor previews while keeping their components out of the admin's initial bundle (#1846).
- Build-out self-tests isolate starter E2E smoke validation and the simulated Visual container from the build-out marker (#1945).
- Build-outs with one public language and their own legal texts pass the starter's template and SSR checks without changing starter files. Public language controls disappear while hreflang metadata remains; translation checks work without English files. Seeded pages and conformance contact customizations pass the ordinary layout, import, formatting and ESLint rules, and initialization seeds the exported project API contract (#1958).
- Conformance checks the multilingual sample and a German-only legal override profile, including affected tooling suites. Customer privacy-marker tests keep using starter templates while the German profile proves its own legal pages. The update fixture supplies the complete page seed. Each profile runs sequentially in its own optional full-run CI job, with a 45-minute limit and no fail-fast cancellation (#1958).
- A mere anonymous visit sets no cookie: protected account and admin API refusals start no session. The website checks the public session before requesting account permissions, avoiding an unauthorized request in a signed-out visitor's console (#1958).
- Dates in dark page heads use the dark band's secondary text colour in both schemes (#1958).
- The permission matrix (`app:permissions:dump`, `docs/permissions.md`) no longer refuses an action that a switched-off module withholds: the row names the profiles that hold it once the module is on (#1965).
- Admin operations of a build-out's own modules no longer change the starter's `docs/permissions.md`: they are written to `docs/project/permissions.md` (#1965).

### Upgrade notes

- Customer account slices 2 and 3 remain unavailable and off by default until slice 4. An ordinary upgrade needs no activation; opt-in build-outs follow `docs/customer-account.md` (#1945, #1953).
- Run the new settings migration before deploying. Review custom privacy documents before enabling the cookie notice; only starter templates gain its conditional cookie row automatically. Consent versions now use letters only, so previous encodings require a new explicit choice (#1964).
- This release adds `frontend/libs/project/admin/index.ts`, `frontend/libs/project/admin/index.spec.ts` and `frontend/libs/project/i18n/en/admin.json` to the build-out paths; a build-out without modules needs no change. See `UPGRADING.md`, "Project modules" (#1965).

## [3.4.0] - 2026-12-01

Newsletter subscribers and spam contact requests now go to a reversible trash; only the operator empties it permanently. Content model v4 and customer account slice 1 are in the code but off by default. Before adopting this release, build-outs must set `CI_E2E_CONTENT_SET`, and every installation must sync the new `.env.dist` keys. Development stacks must also recreate the PHP and worker services together for the shared Linux media lock volume (see Upgrade notes).

This release changes build-out paths: `design/tokens.report.md`. bin/starter-update.sh takes them over where the build-out did not modify them and lists a conflict where it did.
This release changes seeded build-out paths: `README.md`. bin/starter-update.sh updates a seeded file the build-out never modified, keeps a file the build-out changed (merge the starter change by hand if the starter changed it too, no conflict stop) and creates a new seeded file once.

### Added

- Demo and project sets may declare allowlisted content settings in `set.json`. The first load and `--overwrite` apply them in both content models; ordinary reloads preserve edits. Invalid keys or values refuse the set before any records change (#1544).
- Add the opt-in v4 page and reusable content domain, stored public paths, server-rendered read and development fixture alongside v3. Keep v4 boolean and nullable DBAL writes explicitly typed across SQLite, MariaDB and PostgreSQL (#1855).
- Add the opt-in v4 Page editor with one transactional working-copy Save, reusable content search and copy/share, private preview, neutral permissions, and existing Structure integration (#1858).
- Optional supervisor service (`docker-compose.supervisor.yml`, `make supervisor`): a deterministic watcher outside the steering session that reports unanswered hand-offs, unmerged approved pull requests, red pipelines, a red `develop` and failing environments, wakes the session and escalates to a Nextcloud Talk message; set-up guide `docs/setup/supervisor.md` (#1885).
- With the opt-in v4 content model, publish or schedule each page language and its content snapshots, confirm shared-content and media changes, and keep saved drafts private; public page, group and navigation reads use bounded queries (#1888).
- Add v4 post pages and paged listings with listing-specific topics, language-specific publication, existing public feed addresses, sitemap discovery and blog module gating (#1899).
- Add the v4 Pages list, per-language filters, page trash and bulk actions, atomic restore and permanent deletion, and former-address redirects (#1907).
- Add the v4 Contents API with shared text search, standalone editing, copies, usage-aware trash, draft restoration and per-item bulk deletion. Keep creation deep links after session reload, refresh holding page drafts on content trash, restore and permanent deletion, and explain lifecycle refusals and permanent bulk deletion consistently in both lists. Keep page status reads aligned after deleting a middle content and refresh lists when an item no longer exists (#1910).
- The opt-in content model v4 loads the base seed, existing content sets (including project blocks and build-out languages), the blog demo and the hidden QA Pages through its writers. Repeat/overwrite keeps stable block identities and preserves unrelated operator data. The default remains v3: existing data stays on v3. Before Docker startup, older environment files still need the usual `bin/env-check.sh --sync` to add new template keys. To try v4, set `APP_CONTENT_MODEL=v4` on a disposable environment and follow `docs/operations.md`, “Bring an environment to the content model v4”, for backup, rebuild, reload and rollback. A second placement of one Page is reported and omitted because v4 has one Structure entry per Page (#1915).
- Prepare customer registration, confirmation, website sign-in and password recovery in seven languages, with a name-only header menu and Customer registration in Settings › Identity. Unconfirmed registrations move to the trash after 14 days; restoration starts a new 14-day period and nothing is erased automatically. No operator action is needed: the customers module remains unavailable until customer administration ships in slice 4. Build-outs and isolated test stacks can opt in as described in docs/customer-account.md (#1925).

### Changed

- The pipeline costs the Git host far fewer fetches (#1883): the scope steps and the changelog check read the changed paths of a pull request from the Gitea API instead of fetching and deepening the base branch in every job (an ordinary pull request pipeline drops from at least 35 git operations to 20, and from far more than that when the base moved), the checkout retries wait 10 s per attempt plus random jitter, `docs/ci.md` names the budget per pipeline kind and `bin/tests/ci-git-budget.test.sh` fails when a pipeline kind exceeds it.
- The complete CI run (pull requests labelled `ci:full`, the nightly, the release run) has a fourth end-to-end job, `Frontend · E2E content-v4`, that runs the cases of the opt-in v4 content model against a native stack switched to `v4` with the development fixture; it is not a required context (#1889).
- Newsletter subscribers now have a reversible trash with single and bulk restore and permanent deletion. Expired unconfirmed sign-ups move to trash after the existing 14/7/56-day periods; only the operator deletes them permanently. Trashed subscribers receive no newsletter mail and are excluded from normal lists, exports and audiences. Fresh sign-ups leave trash without the revoked link's cooldown after normal admission. Exhausted client or address limits leave no subscriber changes; the global public budget and waiting-row cap apply to trashed addresses too. Restoration mails previously unmailed sign-ups through the waiting task. Confirmation and staff trash actions share the subscriber lock. Subscriber controls follow the module state, and action feedback names each address. Internal campaign tests also send on native HTTP stacks; payload failures log only the exception class. Single-subscriber trash dialogs show the address once in the title and only the specific action explanation below it. Shared dialog titles wrap long addresses using the existing automatic hyphenation (#1927).
- Spam contact requests now move to Trash after 30 days instead of being deleted automatically. Restoring Spam restarts the 30 days. Replies, files and history remain available; only staff permanently delete requests from Trash. Operators should empty the contact request trash from time to time (#1928).

### Fixed

- Full build-out E2E jobs load `CI_E2E_CONTENT_SET`, retain project journeys and content-agnostic starter journeys, and visibly name the tagged starter-demo journeys they exclude. Build-out conformance checks the actual Playwright selection and rejects an empty selection. Build-outs set the repository variable `CI_E2E_CONTENT_SET` before adopting this release; without it the full end-to-end run refuses to start (#1625).
- Media workers and backups refuse storage that cannot prove exclusive file locking; development containers share Linux-volume media locks without moving uploaded files (#1693).
- Encoded website paths stay on the development server instead of looping through the backend proxy; malformed path encoding returns 400 (#1845).
- Renamed tags retain their former addresses in each language, redirecting permanently to their current address while the tag is public (#1853).
- Remove v4 pages' Structure entries on rollback and renumber affected trees while preserving legacy rows and surviving children (#1855).
- Rebuild inherited Page addresses in batches under the existing route/tree fence, preserve reserved access on writes, and protect assets referenced by shared or unused v4 contents with useful Page links or plain labels (#1858).
- Shared confirmation dialogs keep their actions visible with large text on small screens, while long titles and content scroll together (#1872).
- Media folder deletion shows its counts before asking a remembered session to confirm its password. The folder preview uses its own loading message (#1877).
- Local stack refreshes show the cause of failed steps and skip dependency installation when recorded contents match. Before stopping Node for repair, the installer inherits its tmpfs mounts and checks writable temporary storage, writable dependencies and Yarn availability. Refresh starts Node again even after a failed install or token build, checks its health and shows startup logs on failure. Existing dependency volumes establish their content record on the first refresh (#1884).
- The legacy page editor shows the staged-upgrade notice only until the server commits the upgrade. The dry-run summary prints “would be converted” once (#1887).
- Tests and tools remove the temporary directories they create when they end, also when a case fails, and Playwright's compiled-spec cache has a fixed ignored place (`frontend/tmp/e2e/transform-cache`). The root `.gitignore` covers the stray test directories as a second net, and `bin/check/tree-shape.sh` fails a change that adds a top-level entry that is not on the allow-list `bin/check/tree-shape.allow`; the merge gate reads the same check for the pull request's head (#1895).
- The Caddy container no longer dies after about a day: its health check left one zombie `[ssl_client]` per run (BusyBox `wget` over HTTPS), which filled the 128 MiB memory limit; Caddy now runs with an init process that reaps them, and `bin/tests/compose-stack.test.sh` fails when a service with an HTTPS health check runs without one (#1904).
- The development Node container starts again within its memory limit: the two dev servers peaked at 5.8 GiB (measured, on the commits before and after the last frontend change alike) against a 4 GiB limit, so the kernel killed it 15 s after every start. `start-dev` now limits each Angular build to one TypeScript compilation thread and two transformer workers (peak 4.2-4.5 GiB, same rebuild times), and the limit is 5 GiB; `bin/tests/compose-stack.test.sh` fails when the limit is lower (#1906).
- `bin/tests/resource-wrappers.test.sh` passes in a build-out too: `bin/e2e-visual.sh` reads the build-out marker `.starter.lock` and the baselines under `BASIC_ROOT` (the checkout itself in real use), and the test covers the skip of a build-out without baselines and `--update-snapshots`. `bin/starter-update.sh` treats a build-out path that the build-out deleted and the release changed as a both-changed path: without `--keep-build-out` it stops with the both-changed message and rolls back, with it the deletion stays and the path is reported with the other kept paths; a deleted path outside the build-out boundary stays a failure (#1913).
- Match v4 public page breadcrumbs, child cards, page dates and listing tag order to v3; count v4 pages, posts and unused contents on the admin dashboard. Link dashboard counts and recent entries to the active model, count expired pages, and use the admin language for recent titles. Keep page child-card selection bounded above large post listings. Match v3 dashboard state precedence and list indexable listing tag archives in the v4 sitemap; keep small tag archives out of search indexes. Preserve archive language switches independently of search alternates, navigation labels on breadcrumbs and child cards, tag-only post topics, and managed homes in all public languages. Count future-dated posts as scheduled and bind nested listing members once per listing in sitemap topic reads. Fall back to published page titles for breadcrumbs and child cards when a translated entry has no label, and describe archive switch alternates and nullable canonical paths in the public v4 schema (#1918).
- PostgreSQL demo and QA volume loaders refresh table statistics immediately, preventing slow content actions just after a bulk import (#1920).
- Keep the public home page and its standard header reachable during server rendering when customer account routes are registered, including installations without the customers module. Preserve the existing unavailable-API response and anonymous sign-in link (#1925).
- Run sequential backend test tiers in one process per suite, keeping compiled classes within each process's unchanged memory limit while still running every selected suite after a failure (#1929).
- Newsletter retention uses the injected clock for its run budget, so backlog boundary tests are independent of machine speed (#1936).
- Unsubscribe pages without a token ask visitors to use the mail link. Completion survives a language switch only after a successful send during the same visit (#1938).
- Campaign planning, waiting newsletter confirmations and failed-recipient retries release mail admission between campaign chunks or subscribers, so public forms can enter between them. Each admission rechecks the current queue room and eligibility (#1940).

### Security

- Newsletter link pages omit path tokens from server-rendered links and transfer state. A language switch keeps the token only in memory; reloading the clean address shows the existing dead-link state. Newsletter and account token redirects keep tokens only in Location, with empty response bodies. Late answers from departed link pages cannot clear another task's token or redirect the visitor away from it (#1938).

### Upgrade notes

- The privacy templates in all seven languages now describe newsletter subscriber and spam contact request retention in trash instead of automatic deletion. Build-outs with their own privacy text under `content/project/legal` must adapt it (#1927, #1928).
- `GET /api/session` and its `Session` type no longer include `email`; signed-in answers contain only `authenticated` and `displayName`. Update consumers that read the removed field (#1925).
- `@basic/features/admin-auth` no longer exports `auth-form-token`, `auth-form-trap`, `password-error` or `return-to`. Import these helpers from `@basic/features/auth` instead (#1925).
- Build-outs implementing `PageContent::tagAlias` must now return `?array{id: string, locale?: string}` instead of `?string`, preserving the fixed locale of renamed tag addresses (#1853).
- Nothing changes in behaviour while `app.content_model` remains `v3` (the switch is off). Build-outs must account for three integration changes: `PublicBlocks` resolves images through `MediaReferences::publicImages`. A build-out test that stubs only `publicImage` loses its images; stub the batch method too. A build-out that overrides Doctrine's `schema_filter` must exclude the new DBAL-owned tables from ORM schema management: `page`, `page_translation`, `page_path`, `page_content`, `page_language_state`, `page_snapshot`, `page_category`, `page_tag` and `content`. The table names `page` and `content` are now taken by Core; build-out tables must use different names (#1855).
- The ESLint rule `basic/component-layout` (v3.3.0, #1655) applies to the build-out's own components: every production component lives in its own directory of the same name with its template and styles beside it (`libs/project/<area>/<name>/<name>.ts`, `.html`, `.scss`, `.spec.ts`), one component per file. Only the starter's own legacy names are exempt. List the affected components with `cd frontend && corepack yarn eslint -f json "libs/project/**/*.ts" "apps/**/*.ts" | node -e 'for (const f of JSON.parse(require("fs").readFileSync(0, "utf8"))) if (f.messages.some((m) => m.ruleId === "basic/component-layout")) console.log(f.filePath);'`, move each file with `git mv` into `<name>/`, fix the relative imports and barrels, and rerun until the rule is silent (#1913).
- Prettier now formats Angular templates (`libs/**/*.html`, `apps/**/app/**/*.html`) with the Angular parser and `backend/templates/**/*.html.twig` with the Twig plugin, and `composer lint` runs `lint:twig templates` (v3.3.0, #1655). A build-out with its own templates or Twig files runs `cd frontend && corepack yarn format` once and commits the result; `corepack yarn format:check` lists the files that still differ (#1913).
- Build-outs must set the repository variable `CI_E2E_CONTENT_SET` before adopting this release; otherwise the full end-to-end run refuses to start (#1625).
- Before starting any existing installation, run `bin/env-check.sh --sync` to add new `.env.dist` keys; startup checks require them in every mode. For development stacks, after existing media work drains, rebuild the PHP images and recreate PHP, the ordinary worker and the media worker together: they share `MEDIA_LOCK_DIR=/var/www/html/backend/var/media-locks` on the Linux `media_locks` volume. Uploads stay in place; never remove a live lock volume. Production and staging retain media-volume locks when `MEDIA_LOCK_DIR` is empty. See [media lock exclusion](docs/docker.md#media-lock-exclusion-in-development-1693) (#1693, #1915).

## [3.3.1] - 2026-11-28

### Fixed

- Remove 79 temporary directories of the test tooling with 1,054 files (23 MB: fixture logos, fonts, fake `node_modules` manifests and Playwright's compiled spec cache) that came into the repository root with v3.3.0, and two compiled Python cache files under `bin/__pycache__/` that had been tracked since v2.0.0. They held no secret and nothing of the product used them (#1895).

### Upgrade notes

- A build-out that adopted v3.3.0 deletes the directories `brand-*`, `fonts-*`, `delivery-check-*`, `license-check-*`, `tokens-*` and `tokens-check-*` (names with a six-character random suffix) and `playwright-transform-cache-*` (the name ends in a number) from its root if its update brought them in, and `bin/__pycache__/` if it is tracked there. An update by Git merge removes them by itself. No other action is needed (#1895).

## [3.3.0] - 2026-11-27

This release makes the admin area consistent and safer to work in: every list remembers its page size, and content, media, users, contact requests, tags and categories share one reversible trash with bulk actions. Admins can stay signed in with a device list, the mail account works against real mailboxes, renamed pages keep their former addresses, and an image carousel component with a thumbnail strip is available (style guide: Components, Media) while the image viewer got its corrections.

This release changes build-out paths: `design/tokens.report.md`, `frontend/libs/project/i18n/de/pages.json`, `frontend/libs/project/i18n/en/pages.json`, `frontend/libs/project/i18n/es/pages.json`, `frontend/libs/project/i18n/fr/pages.json`, `frontend/libs/project/i18n/it/pages.json`, `frontend/libs/project/i18n/nl/pages.json`, `frontend/libs/project/i18n/pl/pages.json`. bin/starter-update.sh takes them over where the build-out did not modify them and lists a conflict where it did.
This release changes seeded build-out paths: `frontend/libs/project/pages/routes.spec.ts`, `frontend/libs/project/pages/routes.ts`. bin/starter-update.sh updates a seeded file the build-out never modified, keeps a file the build-out changed (merge the starter change by hand if the starter changed it too, no conflict stop) and creates a new seeded file once.

### Added

- Build-outs can use a released media key for the closing-band background through the shared picture component, without briefly showing the static fallback image. URL-only backgrounds remain compatible.
- Block link fields can require HTTPS destinations with `external: true`, validated consistently by the editor, admin API and content-set loader.
- Build-outs can supply a project component inside the closing band and place the footer claim after its columns on phones. Existing rendering remains the default.
- Added a newsletter Gate journey that follows the delivered confirmation link and verifies consent requires explicit confirmation.
- Add shared page-size and result-range pagination with interactive style-guide examples. (#1665)
- Add the deterministic foundation for safe, repeatable QA volumes on explicitly selected local/Dev acceptance targets. (#1667)
- Add explicit protocol checks for development persona mailbox readiness and isolated routing. (#1668)
- Development installations give Admin, Editorial and Contact their own authenticated SMTP/IMAP mailbox (INBOX and Sent) in the mail catcher, in Docker, native development and CI, and a step-by-step mail account guide for operators. (#1668)
- Inspect and export the displayed campaign-recipient page from Outbox and campaigns, with delivery evidence, privacy controls and Thunderbird import guidance (#1675).
- Newsletter subscribers can optionally provide a name, manage it in their preferences, and see it included in authorised subscriber and recipient views and exports.
- Campaign subjects and messages support an escaped personal salutation with `{{name}}`, a fallback for unnamed recipients, and named or unnamed preview and test mail (#1706).
- Pages and posts can be moved to Trash, restored as drafts, and deleted permanently only from Trash; media are retained. (#1770)
- Add shared page-scoped checkbox selection and guarded bulk-action execution for admin lists.
- Structure hides entries whose entire subtree is in the trash by default, with a counted Show trash control saved in the address.
- Images and documents can be moved to a recoverable trash, restored without publication, and permanently deleted only from the trash. (#1816)
- Media folders can be deleted recursively after one confirmation, moving their files to the trash and retaining former folder names for restoration into the root. Leaving the trash returns to the previous folder and browsing settings, with a surviving-parent fallback. Restore confirmations explain when a removed folder sends a file to the root.
- Tags and categories gain reversible Trash with retained assignments and a separate permanent-deletion action. Public reads and normal choices exclude hidden terms; the editor marks retained trashed assignments and allows deliberate removal. Restore leaves publication unchanged. Root clear keeps the default category and its ancestor path; other categories move to Trash. Root deletion requires an empty root. A tag merge remains an explicit irreversible transfer to its target. (#1820)
- User accounts can be moved to the trash, restored to their prior state and role without reviving access links or sessions, and permanently deleted only from the trash; shared trash actions and vocabulary are reused by Content and Users in all seven languages. (#1821) Administrators can also explicitly reactivate deactivated accounts without reviving old access links or sessions.
- Contact requests can be moved to Trash and restored with their previous state and conversation. Permanent deletion is available only from Trash; attachments and reply actions remain protected while trashed. Pending customer replies are cancelled transactionally and remain cancelled after restore; incoming visitor replies are retained in trashed history. (#1822)
- Users, Tags and flat Categories now share the admin page-size choice, remember it per account and carry page and size in the address. Changing the size clears the selection and returns to page one; category trees remain unpaged. Optional, validated API windows preserve existing catalogue reads.
- Users filters and orders before the database page window, with stable IDs and invitation details for returned accounts only; existing unpaged responses keep their exact shape.
- Optional stay-signed-in for the admin, private signed-in-device management, and password confirmation before sensitive remembered-session actions.
- Add a square image carousel with thumbnail navigation and style guide fixtures, and improve image viewer loading, keys and announcements.

### Changed

- Align release planning with the stakeholder review, clarify independent reviewer sessions and correct v3.2.0 release documentation (#1639).
- Angular and HTML Twig templates are formatted by their appropriate Prettier parsers, with native Twig syntax checks and preserved whitespace-sensitive mail content. Public-shell components have dedicated directories, and new components must follow the checked ownership convention.
- Assign agents and effort by task, support optional Codex reasoning effort through `AI_CODEX_EFFORT`, and keep child cleanup from deleting the wrapper test fixtures (#1658).
- Add shared toolbar examples and give Newsletter Lists and Segments full-width help beneath their primary action and count. (#1666)
- After set-up or the persona opt-in, a development installation's one mail account is the Admin persona's mailbox, with SMTP and IMAP verified by the product's own checks; an account an operator created or changed (or one that is not this environment's starter account) is kept as it is and the set-up says so in one line. The Sent copy stays the operator's choice. (#1668)
- Unify Structure and Media drag handles, add folder-local actions, and remember folder page size across browsing and destination controls. (#1670)
- Add the shared side-panel style-guide reference and fixed-size pagination with range text for admin browsing. (#1671)
- Contact conversations load earlier entries in explicit, bounded batches while retaining chronological order (#1672).
- Mail suppression history gains bounded pages with complete authorized totals. (#1673)
- Allow Frontend · Visual to select dedicated four-core runners through CI_VISUAL_RUNS_ON while preserving its existing runner fallback (#1713).
- Run frontend CI tests in four parallel Jest shards with one support job and the unchanged required Frontend · Tests check; each part logs its setup and test time.
- CI: every job fetches the one commit of its run (`git fetch --depth 1`) instead of cloning the whole repository; jobs that need the base branch or history get exactly that from `.gitea/scripts/fetch-base.sh` (#1741).
- The per-case CPU time of the Jest suite is measured and reported and no longer enforced by default; `JEST_CPU_BUDGET_MS` enforces a budget for one run.
- Run the full end-to-end suite as three jobs by project group instead of one job of two shards (#1838): the serial admin project runs once in its own job, so no job reruns another project's cases and the longest job drops from 36.7 to 19.2 minutes of the unchanged 40 minute limit.

### Fixed

- Docker development health reports the checkout commit resolved at startup, falling back to `dev` when Git metadata is unavailable (#1152).
- Contact and legal pages have independent, project-overridable SEO titles and descriptions with the site name; legal headings no longer overwrite metadata.
- Image pickers disable document tiles, and uploaded image selection buttons include the file name for assistive technology.
- Fresh demo plans honor `--no-accounts`, deployment targets are distinguished from Symfony runtime diagnostics, and production deprecations remain in a rotating diagnostic log without flooding CLI output (#1542).
- Dashboard statistics give complete words enough room and wrap labels between words in every language.
- Newsletter confirmation and unsubscribe pages follow project page heads. The footer credit wraps more compactly, newsletter headings match mobile cards and their anchors respect two-row sticky headers, and legal notices keep provider details ahead of a quieter developer section.
- Keep Codex worktrees exclusive through worker exit, gate heavy bin/make wrappers with an emergency environment switch and independent probe limits, leave container startup ungated, report host reservations and swap waits in make status, and support ci:full workflow selection.
- Keep media-worker deprecation diagnostics across container replacement in a dedicated volume without exposing shared audit logs (#1647).
- Allow resource-gated commands on macOS with warning memory pressure and ample available memory, and include measured memory in wait diagnostics (#1660).
- Root `/sitemap.xml` serves the existing public PageDiscovery sitemap without a language redirect. Root `/robots.txt` references it using the configured public origin and preserves the development/staging noindex policy. Native proxy routing supports both documents too.
- Stack refresh validates persistent development Node dependencies even on an unchanged sync, rebuilds tokens after repair, and reports the exact command to restart watchers or retry a failed repair.
- SMTP verification of the mail account reports an accepted login as passed; before, every server that required SMTP AUTH was reported as `auth_failed`. (#1668)
- The native launcher waits for the persona mailboxes to become ready instead of checking once, so a stack start in CI no longer fails while the mail catcher applies its users. (#1668)
- Fix newsletter subscriber and campaign display limits while keeping exports and bulk selections independent of pagination. (#1674)
- Keep newsletter list and segment creation buttons above the count and full-width hint panel.
- The macOS resource gate uses the kernel's admission-headroom estimate, matching `memory_pressure`, with a validated VM-counter fallback. Parallel Codex starts no longer stall on an incomplete free-page estimate; critical pressure and growing swap still block.
- Newsletter list and segment confirmed counts now match the subscriber filters, including demo members, without changing campaign recipients.
- Skip developer resource admission in CI unless explicitly enabled for tests, and isolate admission tests from inherited emergency bypasses.
- Derive CI worker ceilings from the container CPU quota to prevent oversubscribed test, build and quality pools.
- Fix duplicate search landmark names in action bar examples and target the intended footer claim row in reflow checks.
- Fix full CI isolation after concurrent contact release and resource-gated build-out token generation.
- The newsletter campaign journey addresses its preview frame by test id, because the frame-fitting probe is a second hidden iframe, and the Pages journey has the explicit 90 s budget of its sibling journeys (#1734).
- The media journey expects the upload dock summary of the new behaviour ("0 of 4 finished, 1 failed": a refused file is failed, never finished), and `bin/tests/ci-checkout.test.sh` clears the scope variables of a `ci:full` job so it no longer depends on the job's label (#1734).
- Distinguish rejected image and document uploads from logged server failures in responses and audits, allow regeneration after processing server failures, prevent SQLite import lock upgrades, and show failed uploads separately in the dock.
- The admin app builds again: the outbox list id is part of the closed set of list ids that store a page size.
- The blocked-addresses table keeps the unblock action on one line in every language by giving the action column a fixed width (#1759).
- Split Content list tests into focused flows with fewer rendered rows to avoid CI timeouts without increasing test budgets.
- Keep the admin frame and Media upload features behind the lazy route boundary to restore initial bundle headroom without raising budgets.
- Correct eleven end-to-end expectations that a red project had hidden in the full run on develop, among them the newsletter sign-up case, clean-ups that deleted content without the trash, and stale list addresses.
- End-to-end layout rules follow the approved pagination row and the Media navigator column, and the calendar case waits until the calendar has opened.
- Keep shared admin list filter groups from shrinking below a text-relative minimum (#1784).
- Four end-to-end cases follow the bulk-action table of the Content list, its canonical address, the content language parameter and the row menu focus.
- Reduce rendering and real timer waits in the heaviest frontend Jest suites while preserving behaviour coverage and timeouts.
- Operator text such as a campaign subject with `{{name}}` is shown as text in every translated sentence instead of being substituted again, so the recipient dialog no longer freezes the tab from the Outbox, and a campaign whose last recipients used up the hourly quota is marked sent instead of staying "Sending" (#1795).
- The campaign editor reports a test mail as tested only after the mail server accepted it and shows the reason when it failed; Structure shows the state of placed blog posts instead of "Content unknown"; the filter bar of the Media library fits its column at 200 % text (#1796).
- Show concise localized bulk results, translate and wrap blocked-address reasons, and disable debug in QA volume commands.
- Media folder tree: after choosing a page size in a nested branch, focus returns to that size select even when the branch reloads before the root of the tree (#1798).
- Admin lists for Users and Content no longer scroll sideways at 200 % text: card headings and selection labels wrap and the Content search field takes a basis instead of a minimum width (#1801).
- Uncertain Sent copies can be retried without duplicate filing, and IMAP verification always returns nullable capability and error fields.
- Separate Jest's CI hang detector from the per-case CPU speed budget and report shard CPU and cgroup diagnostics.
- Show the stored Sent folder immediately after IMAP verification when it is among the verified folders (#1810).
- At 200 % text the tags list wraps its rows instead of squeezing the tag name to nothing and pushing the actions menu out of the viewport. (#1811)
- The Contact inbox no longer scrolls horizontally at 200 % text when a request is assigned: the spoken row detail of the shared table stays inside its cell. (#1811)
- Fix blank tiles in the admin Media grid and "Too many requests" on the other calls of the same page: the thumbnails of a page now use the media connection and pace limits instead of the general limit of 20 connections per address (#1816).
- The interface texts of this release were reviewed in all seven languages: translation errors and misreadable labels are corrected, running text addresses the reader formally in every language (as the mail templates do now in Italian and Polish), and the selection texts read the same in every list.
- Align robots fallbacks, warn before irreversible bulk actions, clarify trash feedback and empty states, and remove retired release leftovers. (#1823)
- Renamed public pages and posts retain their former localized addresses, resolve rename chains in one hop and return Gone for formerly public content in the trash or permanently deleted. Current address owners take precedence. (#1824)
- The filter controls of the admin lists keep their full width on a phone with 200 % text (Users showed them squeezed to 60 px).
- Reflow defects of the admin found by a sweep of every page are fixed in the shared components (table, dialog, badge, accordion, header, operator preview, media gallery): no sideways scrolling, cut or overlapping content at 390 to 1440 px with 100 % and 200 % text.
- Deployment extracts readable source files and traversable release directories even when the SSH host uses umask 077, without changing private host credentials. Operations documentation links the existing rebuild procedure and explains the conditional persona-settings redeploy.
- MCR remembers failed pull-request details, stops retrying unchanged closed requests and backs off open requests for 15 minutes while keeping missing sizes unknown (#1832).
- Stop CI, CD and release checkouts immediately when Gitea refuses the job token, while retaining transport retries.
- Fixed visible editor conflict feedback, campaign totals after erasure of sent recipients, unnamed recipient CSV cells, and consistent media bulk release wording.

### Security

- Retain keyed suppression hashes when newsletter subscribers are erased, preserve public admission capacity on waiting retries, and show the actual form backlog. Audit safety-stop resumes, report invalid DKIM selectors clearly, and cap nonterminal bounce-report noise without losing later hard failures. Keep translated newsletter status cards and mail-delivery pages within the screen. Remove an erased address’s keyed identity immediately when its block is lifted, retaining the actor/id audit.
- Update Twig from 3.30.0 to 3.31.1 to close nine upstream security advisories while retaining the existing template and escaping contracts (#1591).
- Update the Symfony 8.1 components from 8.1.10 and 8.1.11 to 8.1.12 (patch release, lock file only) to close 18 upstream security advisories in framework-bundle, http-client, http-kernel, mailer, routing, security-core, security-http, serializer, doctrine-bridge and html-sanitizer (#1787).

### Upgrade notes

- Replacement project start and contact pages must import `NewsletterSection` from `@basic/features/newsletter` and embed `<bx-newsletter-section />` to retain newsletter sign-up sections; Core placements do not insert sections into project templates (#1542).
- An existing installation that adopts this release changes nothing until it opts in: `bin/env-check.sh --sync` adds the new persona keys with `MAIL_PERSONAS=0`, so the mail catcher stays anonymous and the mail account stays as it is. To opt in, run `bin/mail-accounts.sh --operation provision --opt-in` as described in `docs/docker.md` (Persona mailboxes); an untouched starter mail account then becomes the Admin mailbox, an operator's account is kept. A new Dev host is prepared with `PERSONA_ENVIRONMENT=dev bin/setup.sh --secrets-only` (`docs/cd.md`, Set up a Dev environment from scratch). (#1668)
- Media deletion now requires trash first: DELETE, `bulk-delete` and the legacy `/bulk` delete return 409 `state_conflict` for active files. Update build-out scripts and tests to call the versioned trash action before purging.
- The TypeScript `MediaAsset` type gains `trashed`; `originalUrl` is now `string | null`. Guard original download links.
- `MediaAdminApi` implementations must provide the new abstract `trash`, `restore` and `trashCount` methods.
- The PHP `MediaAdmin::read` signature gains `trashed`; `change` gains `action` and `actor` (pass the signed-in operator for trash decisions). `summary` now returns `trashed`, and a recent limit of zero skips the recent-upload query.
- Update build-out implementations, decorators and test doubles.
- Storage `record.json` uses schema 2. Existing records are reported as `record_stale` by `app:media:storage-check` until `app:media:storage-check --repair` rewrites them.
- Build-outs using taxonomy APIs must move a live tag/category to Trash before DELETE (a live DELETE now returns 409), handle the additive `trashed` state and `trash=1` selector, and adopt the root semantics: clear retains identities/assignments in Trash while keeping the default category and its ancestor path; root deletion requires no live or trashed categories, and root removal no longer accepts `reassignTo`. No retention or automatic emptying is introduced. (#1820)
- DELETE /api/admin/users/{id} now returns 409 unless the account is in the trash. Move it first with POST /api/admin/users/{id}/trash; POST /api/admin/users/{id}/restore returns its prior pending, active or deactivated state without new sessions, tokens or mail. All three actions use users.delete. Normal GET /api/admin/users excludes trashed accounts; includeTrash=1 includes them explicitly, and status=trash selects the trash. Build-out scripts and E2E cleanup must follow the new flow. Rolling back the additive prior_status migration requires restoring or permanently deleting trashed accounts first. (#1821)
- Shared trash action/view texts use admin.trash; legacy admin.blog.trash texts stay for compatibility with the separate Media lane. (#1821)
- `POST /api/admin/users/{id}/reactivate` uses `users.deactivate`; the role and password are unchanged and no mail is sent. Old sessions and links stay invalid. A deactivated account without a password returns to pending and requires an explicit new invitation.
- Changing the own account’s profiles or deactivating it now returns 409 `own_account`; use another administrator account for those access changes.
- Contact requests now have a Trash state. DELETE on a live request returns 409; POST /api/admin/contact-requests/{id}/trash is required before permanent deletion. Restore uses the corresponding /restore action and the stored prior state. Scripts that erase a contact must move it to Trash first. ContactRequestStatus::Trash is excluded from isInbox(); ContactInbox::delete() requires the actor ID, and ContactRequests implementations must provide getForMutation() and purgeTrashed(). ContactReplies implementations cancelQueuedForContact() through MailDispatcher::cancelQueued() in the trash transaction; MailHistory::deliveryReasonsOf() supplies bounded conversation diagnostics. No retention policy is added to Trash. Before rolling back the Trash migrations, restore or permanently delete every trashed request, otherwise its prior state would be lost.
- DELETE /api/admin/blog/posts/{id} (including pages) now returns 409 unless the content is already in the trash. Build-out scripts and project end-to-end tests must move content to the trash before permanently deleting it. (#1823)
- GET /api/admin/newsletter/campaigns/{id}/failures has been removed. Use the campaign recipients endpoint with its filters instead. (#1823)
- The ROBOTS_NOINDEX fallback is now 0 in the application, PHP Compose and Caddy Compose when starting without the supported helpers. The supported start paths still derive 1 for dev and staging and 0 for production; an explicit value wins. The application now serves /robots.txt and /sitemap.xml, shadowing project nginx or SSR files at those paths. (#1823)
- The public newsletter sign-up form now shows an optional name field on every site. CSV import reads the name column and skips rows whose names fail validation with invalid_name, so older exports containing names may skip rows that were previously imported. (#1823)
- Translation parameters containing {{ }} are now inserted literally by LiteralParamsTranspiler without a second interpolation. Build-out translations that relied on nested parameter interpolation behave differently. (#1823)
- Production deprecations now go to var/log/prod.deprecations.log through the rotating file handler, producing dated prod.deprecations-YYYY-MM-DD.log files with 30 daily files retained, instead of container stderr. (#1823)
- GET /api/pages/{locale}/{path} may return redirectTo for a formerly public address; website resolvers must answer 301 to that site-relative address. GET /api/blog/posts/{locale}/{slug} may answer 301 with a Location pointing to the current API address. Both endpoints may answer 410 for addresses whose formerly public content is trashed or permanently deleted, even if it was withdrawn before being trashed; draft-only content and withdrawn placements remain 404. Preserve 410 rather than treating every non-404 as an outage, including feed renderers. Project resolvers and acceptance tests that expect only 200/404 need updating. History starts with this deployment; already lost addresses cannot be reconstructed. (#1824)
- The PageContentLifecycle port now includes remember(string $contentId): void; build-outs implementing this port must implement the new capture hook before their content writes.
- Run the additive device/duration migration. Existing accounts and rights stay unchanged; sessions created before device tracking need a fresh sign-in. The default remembered lifetime is 14 days, adjustable from 1 to 365 in Security. Rolling this feature back signs out all sessions before removing the device revocation store.
- A build-out that carries its own nginx configuration takes over the new location for the admin media previews and its limits from `docker/nginx/default.conf` and `limits.inc`, so the thumbnails of the media grid no longer count against the general connection cap. (#1881)

## [3.2.1] - 2026-11-22

### Fixed

- Keep the build-out conformance self-test on pristine starter seed sources: skip with a visible reason in build-outs identified by `.starter.lock`, where the project files are customised and separate pristine seeds are unavailable. All profile anchor checks remain active in the starter (#1636).

### Upgrade notes

- Build-outs with their own `frontend/libs/project/i18n/<locale>/pages.json` must add both `seo.styleguide.pages.cms` and `seo.styleguide.pages.formatting` under `seo.styleguide.pages` in every configured language. Copy the translated values from the starter catalogue for the `/:lang/styleguide/components/cms` and `/:lang/styleguide/content-formatting` page titles; both keys are required by `seo-routes.spec` (#1636, #1629).

## [3.2.0] - 2026-11-22

This release changes build-out paths: `backend/config/project/README.md`, `backend/config/project/modules.yaml`, `backend/config/project/permissions.yaml`, `design/tokens.report.md`, `fixtures/project/README.md`, `frontend/libs/project/blocks/block-samples.spec.ts`, `frontend/libs/project/i18n/de/pages.json`, `frontend/libs/project/i18n/en/pages.json`, `frontend/libs/project/i18n/es/pages.json`, `frontend/libs/project/i18n/fr/pages.json`, `frontend/libs/project/i18n/it/pages.json`, `frontend/libs/project/i18n/nl/pages.json`, `frontend/libs/project/i18n/pl/pages.json`. bin/starter-update.sh takes them over where the build-out did not modify them and lists a conflict where it did.
This release changes seeded build-out paths: `frontend/libs/project/pages/routes.spec.ts`, `frontend/libs/project/pages/routes.ts`. bin/starter-update.sh updates a seeded file the build-out never modified, keeps a file the build-out changed (merge the starter change by hand if the starter changed it too, no conflict stop) and creates a new seeded file once.

### Added

- Demo sets can include fictional contact enquiries, quoted replies, historical mail outcomes and newsletter audiences. The web-agency set covers all subscriber states and a campaign with partial failures, with no mail sent or queued on load and demo subscribers excluded from real campaigns.
  Every web-agency image has German and English library titles, alternative texts and captions. Password reset and invitation outbox examples cover accepted and failed outcomes without tokens or deliverable payloads. Consent source `demo` excludes subscribers from campaign counts and estimates, list and segment reachable counts, scheduling, scheduler selection, retries, final delivery checks and test sends, including internal test recipient choices.
  Overwrite restores re-added demo list memberships without unique-key conflicts and refuses stale deliveries after a demo campaign returns to draft. Fictional assignments use the system as author, and every campaign has distinct texts in all seven languages.
- Public listing tag views with local post counts, pagination, translated tag links and indexability from three visible posts. (#1017)
- Show linked topics on public articles and teasers, listing topic filters and localized tag views with safe redirects and search metadata; reuse the chip component and remove the unwired blog renderer (#1017).
- The web-agency demo shows left and right text-image blocks, a central image block and a three-image gallery on its story, team and web-design Pages, with localized text, alt text and captions in all seven languages using existing media. Existing Markdown copy is preserved in the blocks; three blog posts also show two inline images each in the existing Markdown editor syntax, with explicit alt text in all seven languages and unchanged article copy. Structured blocks remain pages-only. Demo sets also accept relative visibility days resolved against the application clock on import, demonstrated on a post and a page text block. (#1015, #1371)
- Inactive newsletter, statistics and contact modules no longer expose admin navigation or dashboard requests. Newsletter embeds and usage counting follow the transferred module state. Old admin addresses show an availability notice, while accounts with the retained data-protection permissions can still look up records, read individual details, export personal data and erase records.
  The existing insights flag suppresses statistics only in the public module snapshot, keeping telemetry off without changing admin permissions or summary access. The usage card distinguishes an inactive module from the server statistics flag and has no link to the future Modules page. Dashboard tiles fill the space of an inactive contact module.
  The style guide keeps its newsletter examples visible independently of the live site's module state.
  Newsletter embeds share the server's sign-up offer and public lists during SSR and in the browser, loading a form token only near the viewport. The dashboard uses the admin module snapshot to suppress the public-list request while newsletter is inactive.
- Newsletter starter defaults now include one public list in seven languages, preserving operator lists and deliberate deletions. Setup seeds missing defaults after migrations; development, staging and native E2E seed or demo runs provision and verify only a local smtp4dev account, with retries after connection failures. Doctor explains when newsletter sign-up stays hidden and points to mail settings. (#1508)
- The dashboard mail tile shows whether newsletter sign-up is visible on the website, with a link to mail account settings. (#1508)
- Upgrade: a receipt seeds the default public newsletter list only once; existing lists are preserved and a deleted default is never recreated. Development, staging and native E2E receive a local smtp4dev sink mail account; production never does. (#1508)
- Newsletter availability follows the module gate before mail-account readiness; a disabled module hides public sign-up while starter defaults remain seeded for later activation. (#1508)
- Production seeding skips sink verification without loading mail credentials; the dashboard keeps known newsletter blocking reasons when public lists cannot be checked. (#1508)
- Editors can publish content with referenced images in one atomic request. Scheduled publications release images at publication time and report failed promotions on the language state. A read-only publication check lists unresolved image references; drafts accept ready unreleased block images (#1527).
- Promotion re-checks image readiness for every scheduled language, including schedules created before this release: if an image has since been revoked, the language returns to draft instead of publishing without it. Deferred releases re-check the scheduling account's content publish permission; media publish permission is required only for planned, still-referenced images that are not already released.
- Support GFM strikethrough, read-only task lists and URL autolinks in both public Markdown renderers, with masked e-mail autolinks and restricted task checkbox attributes.
- Add a CMS components page to the style guide and account-scoped block examples below the page and post editor, sharing a localised sample catalogue. Style-guide specimens default to the narrowest preview and retain exact-width previews at 390, 1024 and 1440 pixels; editor examples fill the available width with a height determined by their content. The style guide supplies local placeholder media when no project sample assets are configured. Preserve the established flex layout of shared style-guide examples so non-CMS specimens keep their existing dimensions.
- Offer signed-in editors a permission-checked link from public content, listing sections and legal pages to the corresponding admin editor after hydration.
- Added a seven-language content formatting reference to the style guide and starter drafts, plus an agency editor guide and a developer corner with three downloadable source examples in the web-agency demo.
- Rich-text code blocks use lazy syntax highlighting with accessible theme colours and language captions, rendered during SSR and preserved on hydration. Shared code styles keep the component within its production stylesheet budget.
- Admin uploads continue across navigation with a shared queue, unload protection and duplicate choices: Skip or Keep both. Style-guide upload demos keep their queues isolated and leave the embedded admin layout unchanged. Replacement, revision-qualified renditions, atomic activation and replacement audit are follow-up work; Replace is disabled with an explanation.
- Newsletter administrators can select subscribers on the current page or across a filter and add them to or remove them from a list in one action. Assignments require an explicit consent confirmation and record the administrator and date in consent history. Ineligible subscribers are skipped; batches are capped at 500 people.
- Choose and remember the media library and picker page size per operator, with shared library filters and pagination in the URL.
  Keep the existing page-position status alongside the page-size control and numbered pagination.
  Keep pagination aligned to the collection edge and preserve library filters when opening a finished upload.
  Keep library URL page-size choices in sync with picker preferences.

### Changed

- Deprecate legacy public tag term and list fields for removal in v4.0.0 while preserving their types and non-null links; tag addresses use the first nonempty addressable listing with the legacy blog tag URL as fallback. (#1017)
- The starter and web-agency demo use Dormagen (Meßweg 7, 41542; register court Amtsgericht Neuss), with demo phone numbers from the Bundesnetzagentur drama-number block for Köln. (#1507)
- Allow Frontend Tests and Visual CI jobs to use stronger runners through `CI_HEAVY_RUNS_ON`, defaulting to `ubuntu-latest` (#1513).
- Load the admin site-theme resolver and build tokens only for a stored custom theme or the identity settings preview, reducing the initial bundle without changing its budgets (#1523).
- Publish, schedule or save live content together with its unreleased images in one confirmation. Image checks announce one summary with correction reasons, and confirmations stay open while saving. Media badges now say “Not released” and “Released”; image corrections and release actions are available in the picker (#1527).
- The publish confirmation demo waits for its style guide translations in both color schemes.
- Require CI and an immediate mechanical bot approval without a review round for mechanically verified back-merges of main into develop; keep current change requests blocking, clarify the release and hotfix flow, and assign completed issues to release milestones at branch cut instead of planning a fixed release sequence (#1554).
- Group dashboard tiles by topic, keep content language filters compact, and explain page descriptions and images in all seven languages.
- Update Angular to the patch releases 22.2.7 (framework, Material, CDK, compiler) and 22.2.8 (CLI, build, SSR) and Symfony polyfill-php85 to 1.44; no advisory is open for the locked versions. (#1591)
- Use formal public copy across project catalogues, visitor mail, the no-JavaScript contact form and drop-zone statements, guarded in all seven languages (#1603).

### Fixed

- Make post tag input handle fast typing and pasted lists, suggest multilingual tags by usage, announce changes, and preserve tag names through loading and failed reads. Keep long chip labels on one line. (#1009)
- Add tag search, usage sorting, unused view and pagination; explain destructive actions and duplicate names in the inspector. Rename the contact and legal settings in all seven languages. (#1009)
- Link tag usage to filtered Content and redirect merged tag addresses to the target in the same language, falling back to English or its first available language. Deleting a tag still removes its public page. (#1009)
- Preserve missing translations when merging tags, distinguish missing tags from combined-filter empty results, and include the visible post count in accessible link names. (#1009)
- Replace the content count with the missing-tag notice and link the tag deletion explanation without repeating its post count. (#1009)
- Keep newsletter privacy duties available while the module is off: lookup, individual access export, erasure and restore replay, retention, unsubscribe (including HEAD and one-click), preferences and confirmation. Hold queued newsletter sends with delayed retries until reactivation or the 90-day content retention and preserve contact/system queue capacity; continue filing already-sent mail and track project module and permission data edits in the container cache. Make contact and blog optional with defaults on; gate contact features and reply import while preserving contact lookup, access, erasure, retention and queued mail. Restrict exempt staff operations to holders of the module's erasure permission, including read-only contact conversations and attachment downloads; edits, replies and uploads stay gated. Keep shared Pages/Blog routes and permissions available until kind-aware blog gating in #1488 PR 1b.
- Use consistent formal address in public German, French, Spanish, Italian, Dutch and Polish text catalogues, with a locale-specific regression guard that preserves conventional UI labels (#1526).
- Point CD-host demo reloads to role-account setup on the operator machine so the private registry stays outside pruned release folders (#1535).
- Limit automatic hyphenation in page-head and newsletter headings to viewports below the medium breakpoint (#1537).
- Preserve server-rendered lazy blocks through hydration and reserve compact page-header images and responsive header logos before loading. Size rounded compact teasers from their rendition dimensions and height cap independently of lazy responsive source selection. Limit the bootstrap barrier to pages with SSR block chunks and register event replay once. Hydrate the contact page's newsletter with the page so it reuses SSR availability before the transfer cache expires and cannot reflow the footer on scrolling. Keep build-out font preloads opt-in. Extend production CLS checks to managed pages with header and block images and the contact page, including delayed font and image responses. Give the newsletter address field a distinct accessible name in all seven languages while preserving its visible label, and scope contact journeys to their form.
- Fix contact reply import cursor persistence on MariaDB and PostgreSQL by explicitly typing boolean parameters and selecting the latest active cursor deterministically (#1547).
- Place the contact reply editor directly below the conversation with its preview underneath, use neutral admin contact copy, and add a New inbox view with its count (#1552).
- Link demo contact invitations to the contact form in all seven languages and align contact-option labels and values in one row from the small breakpoint (#1563).
- Keep page and post slugs in sync with the title until manually edited, and preserve Markdown table alignment through rendering and sanitization (#1563).
- Prefill media alt text from the title or file name and use formal address in missing-alt teaser messages (#1563).
- Published content can be saved and published together, with accurate website status, per-language pending badges and a separate draft save.
- Keep the opt-in responsive blog image policy restricted to width descriptors while preserving raw editorial image candidates; fix the backend quality check's nullable node guard (#1565).
- Keep public header styles within the production build budget by sharing link styles without changing their appearance (#1566).
- Let public text and footer contact values reflow at 320 px with enlarged text while preserving table and demo widths at normal text size (#1573).
- Fix blank local admin pages over Caddy by giving all admin dev-server proxy locations their own development connection limit (#1580).
- Keep newsletter re-subscription requests waiting for confirmation mail capacity, require a fresh double opt-in with renewed consent evidence, and explain personal re-subscription in the admin area in all seven languages. Restore campaign editor field spacing and the compact list and segment information buttons. (#1588)
- The admin outbox shows known recipient names, opens paginated campaign recipients, and uses the shared opt-in striped table and card rows in light and dark mode.
  The outbox navigation, page title, and breadcrumb use the short localized name in all seven languages (#1592).
  Custom table cell templates declare the compact-card context flag for strict frontend template checking (#1592).
  Shared table typography and selectors are deduplicated to keep production styles within the existing component budget.
- Keep core component stylesheets below 7 kB with starter tokens, leaving headroom for build-out tokens under the unchanged 8 kB production budget (#1601).
- Sets declaring newsletter lists replace the unused seeded default on fresh loads while preserving operator lists, edits, deletions and existing newsletter activity.
- Accept clean back-merges when develop already contains part of main's changes while retaining automatic merge tree verification (#1608).
- Insert missing environment keys with their template comments and values in template order during `bin/env-check.sh --sync`, preserving existing lines and protected backups (#1610).
- Restore narrow contact reflow, preserve technical rich-text wrapping at every width, and fill dashboard rows at tablet widths while keeping Content and media separate from Communication; target contact consent independently of newsletter signup.
- Keep media picker uploads working with a locally provided API outside the admin shell while preserving the shared upload queue across navigation (#1612).
- Accept identical media uploads as new assets by default; the admin queue explicitly opts into duplicate detection and retains permission-filtered candidates and replay-safe keep-both choices.
- Read project page slugs through their dedicated entry point in SSR, keeping the Node listener independent of lazy project routes.
- Bound the public listing controls to a shrinking grid track and wrap the view switch at narrow widths; check topic reflow with enlarged text applied before navigation.
- Keep build-out conformance contact imports compatible with lazy home routes and fail visibly when the import anchor is missing.
- Keep the contact reply composer directly below its conversation with intrinsic rows independent of the metadata column height.
- Clear the requested media ID when closing the viewer so a reload leaves folders accessible, and keep generated PNG upload fixtures compact at every requested size.
- Render CMS embed specimens and editor examples as local placeholders with video links, avoiding third-party frame requests under the configured CSP (#1612).
- Isolate reflow measurements from earlier operator, identity and contact-module settings, restore Pages journey navigation, and wrap long operator navigation labels in the phone menu. Keep strict overflow failures diagnosable with element selectors and computed wrapping styles.
- Diagnose the deepest overflowing box and conversation child, use complete operator fixtures with scoped restoration, and keep long conversation tokens beside an immediately following composer. Reset media phase limits and remove the long-filename fixture before the next journey.
- Bound operator address and contact lists, wrap long public values in cards and legal prose, and report unfiltered overflow candidates with pseudo-element widths. Exercise full long-value operator fixtures and wait for exact SSR credit URLs before measuring or restoring them.
- Wrap long public headings and running text below sm independently of the configured typeface or page language, preserving technical rich-text wrapping. Restore the admin typeface journey's site languages and verify the reflow suite's default-font baseline.
- Starter token and block-sample tests remain compatible with build-out fonts and custom blocks; the managed home page renderer and its listing components load lazily, keeping the public initial bundle below the unchanged warning budget. (#1615)
- Fixed starter block examples, manual slugs in page placements, published-page save wording and content preview links.
- Enable duplicate image replacement while preserving asset references and metadata, enforcing permissions and version conflicts, and keeping public previews available during regeneration.
- Fix formal contact headings and publish the starter formatting reference in all seven languages with a hidden routing placement that adds no rendered menu link, including repair of earlier seeds.
- Keep public navigation fallback tests compatible with project menus and make media viewer close tests deterministic with fake timers (#1623).
- Provide a dedicated Markdown style guide with the supported demo elements, matching source and rendered content in all seven languages, and a bundled sample image. Retire duplicate HTML, gallery and contact examples while preserving untouched seeded-reference cleanup and natural formatting in demo content.
  Match default ordered lists to unordered list spacing and preserve the explicitly requested `bx-content-steps` variant through the backend sanitizer.

### Security

- Mask inline e-mail addresses and phone numbers in public Markdown with the existing contact encoding; decode links after hydration and omit contacts from plain-text publication fields, including titles, navigation labels, breadcrumbs, cards and feeds. Allow safe raw editorial HTML through the shared allowlist gate, mask contacts in HTML text and contact links, and drop contact-bearing attributes. Bound contact matching to 16 KiB chunks without dropping long prose; mask invalid address tokens, padded phone-like runs and oversized contact-bearing tokens whole, and omit nodes on PCRE failure. Restrict editorial classes to `content-*` and documented rich-text media classes so source cannot claim contact decoding or positioning utilities.

### Upgrade notes

- Build-outs with their own `frontend/libs/project/i18n/<locale>/pages.json` must add `seo.styleguide.pages.cms` under `seo.styleguide.pages` in every configured language for the `/:lang/styleguide/components/cms` page title; copy the translated value from the starter catalogue. (#1615)

## [3.1.8] - 2026-11-20

### Security

- Update the runtime images to the patched releases of November 2026: PHP 8.5.13 (session handling, PHP-FPM and timezone fixes), Node.js 24.22.3 (HTTP/2 and TLS fixes), nginx 1.30.7 (nine fixes in alias, HTTP/2, HTTP/3 and resolver handling), PostgreSQL 17.12, Caddy 2.11.9, refreshed MariaDB and phpMyAdmin digests and the Alpine database client pins. Rebuild and redeploy the images. (#1591)

### Upgrade notes

- Rebuild the `php`, `node` and `nginx` images and pull the refreshed database and proxy images to receive the November 2026 security fixes; no configuration change is needed. (#1591)

## [3.1.7] - 2026-11-20

### Fixed

- Legal pages keep their server-rendered text during hydration, so the footer no longer flashes into view while the browser loads the same page again (#1551).
- The newsletter placeholder reserves the height of the translated consent text at its actual container width, including the longer German text (#1551).
- Long operator and developer e-mail addresses, website links and phone values wrap on narrow pages with enlarged text; phone values up to 16 characters stay together (#1551).
- Wide image logos shrink inside the header at 320 px and 200 % text, keeping the menu button on the page (#1551).
- Newsletter headings wrap on narrow start pages with enlarged text without horizontal scrolling (#1551).

### Upgrade notes

- None. No migration, no configuration change.

## [3.1.6] - 2026-11-20

### Fixed

- The contact reply import saves its mailbox cursor on MariaDB and PostgreSQL again. The `active` flag of `contact_import_cursor` was bound without a type, so PDO sent `false` as an empty string; PostgreSQL rejected it (22P02) and MariaDB in strict mode rejected it, so the import recorded a failure and resumed from the old cursor on every run. The flag is now bound as a boolean, and the latest-cursor lookup is ordered so it no longer depends on exactly one active row (#1547). SQLite was not affected.

### Upgrade notes

- None. No migration; an install that hit the error resumes from its stored cursor after the update.

## [3.1.5] - 2026-11-20

### Fixed

- The demo import (`make demo`, `make fixtures`) no longer fails with `Demo set not imported: store_unavailable` while the worker writes to the native SQLite database. Releasing an imported image (and the release inventory) read first and wrote later in a deferred transaction, which SQLite refuses at once with `database is locked` instead of waiting for the busy timeout; both now take the write lock from their first statement and wait for the other writer. Tested with a real second process holding the write lock (#1537).
- A refused demo set import names its cause from a fixed allowlist (`Cause: the database was busy: another process ... held its write lock ...`); it never prints exception text, paths or credentials (#1537).
- The public imprint reflows at 320 px and 200 % text when the size applies from the first paint, as a browser setting does: headings, the section index, the template notice and alert texts hyphenate in the language of the page (`<html lang>` is set per language) and break anywhere when a word has no hyphenation point. The reflow test now sets the size before the first paint, opens the index and fails on text wider than its box; the 3.1.4 test set the size after the load and missed this (#1537, #1423).

- The newsletter section no longer pushes the page below it down when its form appears (start page, managed pages, contact page): the placeholder of the server render mirrors the form (label and field, consent, the topic picker from two public lists, button) and reserves its height, instead of four skeleton lines. At 390 px and 1440 px the section keeps its height through hydration within a pixel or two; a native Playwright check on the start page asserts a difference of at most 8 px for one and for two lists. The section also stays as the server drew it while a section that hydrates later asks the API again (it used to disappear until the answer arrived), the topic rows stay reserved until the lists have loaded or failed, and the wait is shown in the submit button instead of an extra row; the native check also measures the height while the lists request is held back. The `Skeleton` component takes a `height` for blocks (`control`, `action`) (#1537).

### Upgrade notes

- None. No migration, no configuration change.

## [3.1.4] - 2026-11-20

### Fixed

- The demo import's backup (`make fixtures`, `make demo`, `--fresh`) no longer fails intermittently on the native SQLite stack: the online backup waits up to 30 s for a committing writer instead of failing at once with `source database is busy`; it is tested with a writer committing during the backup (#1532).
- A failed demo backup now names its cause (`Backup failed; no demo data was imported. Cause: the sqlite dump failed: database busy or locked (exit code 1).`) from a fixed allowlist; hosts, users, passwords and paths are never printed (#1532).
- The public imprint, legal pages and header reflow at 320 px and at 200 % text without horizontal scrolling, long German section names and the template notice included; the developer credit of 3.1.2 stays (#1509, #1423).
- The style guide e-mail test that steps through all twelve occasions has an explicit 20 s budget; it timed out on loaded CI runners (#1503, #1531).

### Changed

- `docs/operations.md` documents that the MariaDB (`--single-transaction`), PostgreSQL (`pg_dump` snapshot) and SQLite (online backup) dumps are consistent while the application writes (#1532).

### Upgrade notes

- None. No migration, no configuration change.

## [3.1.3] - 2026-11-19

### Added

- Lazy block registration through `loadComponent` (or a bare promise loader), with the exported `BlockRegistration` type. Concurrent renderers share one load per type; SSR waits for the block and hydration reuses its server DOM. Failed loaders log once and can retry in a new renderer.
- Opt-in `yarn check:public-initial` identifies project block components in the public initial chunks and explains how to register them lazily. It builds separately into `dist/public-initial/`; nothing fails a build automatically because of this check, and `build:public` stays unchanged.

### Changed

- The starter public Initial total shrinks from 882.18 kB to 857.42 kB, below the 860 kB warning budget and 97.58 kB under the unchanged 955 kB error budget. Core blocks `gallery`, `textImage`, `quote`, `cta`, `embed` and the `x-demo` example load on demand.
- Ordinary toast content is lazy in both public and admin apps, with idle prefetch after bootstrap so the first message normally needs no chunk request. Its live region stays in the DOM from the start.
- Managed page navigation waits for its lazy block components, so the previous page stays visible until the target head and blocks can appear together.

### Fixed

- Block previews keep existing content while new types load, with loading and error states per block and no repeated failed requests while editing. If the toast chunk fails, queued and later messages remain visible and dismissible in its live region.
- The flaky ai-codex stale-slot test (#1516).

### Upgrade notes

- For every build-out block, change `provideBlockComponents({ 'x-hero': HeroBlock })` to `provideBlockComponents({ 'x-hero': { loadComponent: () => import('./hero-block').then(m => m.HeroBlock) } })`. This is optional (eager registration still works), and keeps `ng build public` within the initial bundle budget that the build-out cannot change. Keep component imports inside the loader; an above-the-fold block still renders into the server HTML.

## [3.1.2] - 2026-11-19

### Added

- Optional operator group "website developer" (company, street, postcode, city, country, phone, e-mail, https URL): editable in the admin operator settings (eighth section, formal "Sie"), seedable through `set.json` → `operator` (`developerCompany`, ...), public only when the company is filled. The imprint shows it as the last section "Website-Entwicklung und Agentur" (seven languages), the footer as the line "Entwickelt von `<company>`" (`rel="nofollow noopener"`); phone and e-mail travel masked like the operator contacts (#1509).
- A project or demo set can declare newsletter lists in an optional `lists.json` (`id`, `names` per language, `public`, optional `key`): a `--fresh` load creates the public list reproducibly, never duplicates and never changes an existing list, also not with `--overwrite` (#1509).

### Changed

- With exactly one public newsletter list the sign-up form shows no topic picker and subscribes to that list; with two or more the picker stays (#1509).
- The public newsletter texts use the formal register consistently in Spanish, Italian and Polish (#1509).

### Fixed

- The Content list's publish confirmation keeps Confirm disabled until the lookup of blocks that start later has returned or failed (#1364).

### Upgrade notes

- Build-outs: run `make migrate` (core migration `Version20261119120000`, eight nullable `developer_*` columns; existing operators stay empty and show no credit). To show a credit, fill the new section in Settings, Operator, or seed it with `developer*` keys in the `operator` object of `set.json`. A set with newsletter lists adds `lists.json` next to `set.json` (see `fixtures/project/README.md`). Build-outs with their own overrides of `newsletter.*` texts check the Spanish, Italian and Polish keys (#1509).

## [3.1.1] - 2026-11-19

### Fixed

- A build-out whose brand has only an SVG logo (`logo.full` in `brand.json`, no `assets/mail/logo.png`) now gets its mail logo: `yarn tokens:build` renders the PNG from `logo.full` (light variant) with vips, 96 px high (64 px artwork with 16 px white padding, at most 576 px wide), opaque on the white plate, and `logoWidth` in `design/tokens.email.json` follows its width. Before, the mail header showed the starter's logo or the build-out had to draw the PNG by hand. A `assets/mail/logo.png` of the build-out still wins; a brand without any logo keeps the starter's file. No sender falls back to the favicon: the mail header uses the snapshot logo or `/assets/brand/mail/logo.png`.
- The plaintext part of every mail no longer starts with the site name: the first line is the heading or the salutation (the brand stays in the sender name, the subject and the footer).
- The admin sidebar logo is a link to the dashboard with the accessible name "Dashboard – {site}" (and its translation in all seven languages). On the rail (below `xl` or collapsed) the sidebar shows the logo mark alone as the same link, so the link stays reachable.
- The publish confirmation names blocks that start later: in the content editor (top button and language strip) and in the Content list status cell, "The website shows block "Text" from {time}." for one block and a count with the first start for several, in all seven languages (#1364).
- The language strip no longer answers 409 `version_conflict` on a page whose status was only changed through the old all-languages actions (Publish and Unpublish in the Content list): a page without stored language states reads at version 0, and the first strip change now accepts that version instead of comparing it with the freshly materialised version 1.
- The save snackbar sits at the bottom centre at one constant offset (96 px) on every admin page, with or without a sticky action bar and while scrolling. It was lifted by a value measured from the position of the visible action bar and jumped between pages. The offset clears the standard action bar; the floating upload dock (`--bx-dock-inset`) raises it above the dock when both show, at every width.
- The newsletter sign-up sections (home, contact) and the newsletter paragraph of the privacy notice show only when the newsletter can really send and at least one public list exists (`NewsletterAvailability` is now answered by `NewsletterOffer`; `GET /api/newsletter/lists` returns `available: false` without a public list; the section also hides on an empty `lists`). Before, working contact mail alone offered a sign-up with no list behind it (#1361).

### Upgrade notes

- A site without public newsletter lists shows no sign-up section and no newsletter privacy paragraph after this release, even when contact mail works; `placements: []` still hides the sections explicitly, and a public list (Communication, Newsletter, Lists) brings them back.
- `yarn tokens:build` now runs the brand build before the token build (`tokens:build`, `tokens:check`), and the token build reads the mail logo the brand build wrote. A build-out that calls `tools/tokens/build.mjs` directly runs `tools/brand/build.mjs` first.
- Generating the mail logo needs the image tool vips (`vips`, `vipsheader`) on the machine or in the image that runs `yarn tokens:build`. `docker/node/Dockerfile` installs `vips-tools` in the build and dev stages; a build-out that has its own frontend Dockerfile or CI image and an SVG-only brand adds it, or provides `assets/mail/logo.png` itself. Without vips installed the build warns and keeps the starter's mail logo (so the CI image of a build-out without vips stays green, but its mails then show the starter logo); a failing conversion stops the build with a message naming the file.

## [3.1.0] - 2026-11-19

This release changes build-out paths: `backend/src/Project/Content/DemoBlock.php`, `design/principles.md`, `design/tokens.email.json`, `frontend/libs/project/blocks/demo-block.scss`, `frontend/libs/project/blocks/demo-block.spec.ts`, `frontend/libs/project/blocks/demo-block.ts`. bin/starter-update.sh takes them over where the build-out did not modify them and lists a conflict where it did.
This release changes seeded build-out paths: `frontend/libs/project/blocks/index.ts`. bin/starter-update.sh updates a seeded file the build-out never modified, keeps a file the build-out changed (merge the starter change by hand if the starter changed it too, no conflict stop) and creates a new seeded file once.

### Added

- The content editor for Pages builds a page from blocks: add from the catalog (core and `x-` project types), remove, reorder with buttons, one shared structure with per-language fields and `omittedIn`, forms generated from the field kinds of `GET /api/admin/block-types`, errors at the field, save and publish through the existing language states.
  The remaining block types of a Page: gallery, text with image, quote, call to action and video (embed). The editor generates their forms from the catalog; the public site and the style guide render them. A video is accepted only as a YouTube (nocookie) or Vimeo player address and needs the origin in `CSP_FRAME_SRC`; links follow the `/path` or `https://` rule.
  The block editor has a preview: it renders the unsaved blocks of the selected language through the public renderer at 390, 1024 and 1440 px (`POST /api/admin/blog/blocks-preview`, same validation as a save, stores nothing). A gallery holds two to 24 images, each with its own alt text and caption per language; the destination of a call to action is per language. `x-demo` is a real example of a project block type (`backend/src/Project/Content/DemoBlock.php`, `frontend/libs/project/blocks/`) and appears in the style guide.
  The preview endpoint of the block editor spends a rate budget per staff account first (30 a minute, `blocks_preview` in `config/packages/rate_limiter.yaml`, 429 with `Retry-After`, fail closed), and the width buttons of the preview lay the blocks out for the width of the frame, not of the window (container `blocks-preview`).
  The images of a gallery are chosen once for every language and keep one order; alt text and caption are per language and image. Gallery images open in the existing lightbox (a link to the largest rendition without scripts). The preview frame shows the blocks at the selected width (390, 1024 or 1440 px) and scrolls sideways in a narrower window.
- Newsletter sign-up sections on the home and contact pages, configurable placements, and conditional privacy notices in all seven languages while newsletter sending is available (#1361, #1459).

### Changed

- The operator form gets a section navigation (sticky beside the form from xl), and a failed save shows an error summary at the top that lists every invalid field with a link: the focus moves to the summary and a link moves it to the field.
- The admin users list switches between status views (all, active, invited, deactivated) with a count per view, like the inbox, and the invitation warning ages with time: it names the minutes or hours left once an invitation is about to expire and the hours or days since it expired.
- Static test in `yarn test:tools` checks the admin routes against the A10 sweep, the A8b navigation lists per role and the layout parameter samples, so a new route or nav entry fails in the PR, not in the release run.
- The admin layout check measures the save bar of the operator form against the form beside its section navigation, not against the page column (#1345).
- The newsletter section of the home, start and contact pages is deferred (hydrate on viewport) and stays in the server-rendered HTML; the initial bundle shrinks by about 97 kB.
- Admin and style guide text fills its block; mail delivery uses the form width. Optional hints start folded and remember their open or closed state per account. Media details show preview access as a badge with optional explanations below usage. Status badges are filled pills, and contact messages have a dedicated card. (#1363)
- The dashboard groups equal-height key figures, shows contact requests in Recent activity, and uses a full-width system status row. Accounts without dashboard permissions see an empty state. Reading pages use the full admin column, and usage chart series have distinct theme colours.
  Media library: clearer file facts, folder actions, detail toggles and a shared upload field with direct access to completed uploads.
- Media gallery and list styles have their own stylesheet to stay within the component style budget without changing the layout.
- Content list: confirm publishing, unpublishing and canceling scheduled publication directly from each status cell, with permission checks and accessible feedback (#1364).
- Content items and blocks support optional visibility periods, with scheduled and expired admin states and time-aware public projections (#1364).
- Taxonomy counts and sitemap entries respect visibility periods; existing block snapshot digests remain stable, copies clear publication periods, and publish confirmations explain a future visibility start (#1364).
- Campaigns use the shared editor shell with language tabs, state-specific actions and confirmation dialogs. Sending follows the installation’s test requirement and offers now or later. Authors see live previews of unsaved text, can switch mail colours and preview sizes, and insert images from the media library.
  Campaign dates show their phase and timestamp on separate lines. Recipient and segment filter columns share the available table width. List and segment row actions use matching tertiary buttons, and tall default dialogs keep their actions visible while the body scrolls.
  Newsletter subscribers now use query-backed tabs and filters, modal add and CSV import flows, and a separate detail page with consent history and permission-aware actions. Failed campaign mails link to subscribers when permitted.
  Subscriber searches have visible labels, dates stay on one line, and detail breadcrumbs include Communication and Newsletter. Dialogs use consistent spacing, action alignment and translated wording; field errors appear once, block reasons use a bounded single line, and import reports show skipped rows only when present.
  The Subscribers tab shows the current sign-up budget, budget refusals and imported addresses waiting for confirmation. A warning names the reset time while the limit is reached; the read-only admin endpoint exposes aggregate numbers only.
- Use a shared mail heading, neutral underlined links, dark palette overrides and a validated opaque brand logo with a versioned fallback URL.
- Mail leaves share styled partials, text alternatives show headings and separated footer groups, and protected previews cover all twelve occasions in both formats (#1366).
- Saved content types are immutable: attempted Page/Post conversions return a field-level HTTP 422 error before changing content, tags, blocks, snapshots or placements; omitted category and tag memberships remain preserved (#1369).
- Admin Content lists Pages and Posts together with a persistent Type filter and a permission-controlled New dialog for choosing the content type.
- Blog categories and tags open from Content's Manage menu; legacy content and taxonomy addresses redirect to Content while retaining query state and fragments.
- The public post and Page content of `GET /api/blog/posts/{locale}/{slug}` and `GET /api/pages/{locale}/{path}` name their type in a new `kind` field (`page` or `post`), so the website no longer has to infer it from `publishedAt` (issue 1424).
- Codex development runs now share a pool of four slots (no cap of two) and reviews use one separate lane, `codex-review.lock` (#1438).
- Contact requests now share an Open worklist with assignment, reply state, compact cards, labelled filters and partial-result bulk actions.
  Contact requests expose a permission-filtered conversation with assignment history. Reply mail preserves typed line breaks, adds an optional original-message quote below the answer, and keeps the request language in previews and sent mail.
  The request page presents one conversation with an inline reply/note composer, a manual mail preview, delivery warnings, and an Undo action after marking a request as done.
  Conversation entries retain server insertion order, copied replies reuse only the answer and quote choice, quoted requests include localized attribution, deleted assignees retain their assignment history, and sending with completion shows one Undo toast.
  The mail outbox offers scoped views and counts, delivery reports, private routing recipient roles and guarded resend details.
  Admin date filters share a locale-aware calendar field with ISO date values (#1462).
  Segment dialogs use the same date field, block invalid date ranges, and clear date errors when reopened. Content-sized dialogs fit the dynamic viewport.
  Message details show the saved content beside the complete delivery history, explain failures and guard sending again with the current source.
  Outbox campaign failures use a warning state and localized recipient counts. Internal routing addresses are excluded from recipient search, and date filters report invalid ranges before requesting data.

### Fixed

- Jest suites media-browser and styleguide-forms no longer wait on real debounce timers or re-render a static page per test; same assertions (issue 1317).
- Nightly visual check: the page head edge spec waits for the app to be hydrated before it sets the head options, so it no longer races the hydration (issue 1345).
  Nightly CI, second part: the nonce is escaped in the CSP end-to-end spec, the admin security sweep no longer registers the violation hook twice, the Pages journeys add a Text block (block editor), and the nightly notifier finds the open issue (Gitea sends `pull_request: null` on issues) so it comments instead of opening a new one.
  Nightly CI, third part: the A12 mail preview journey captures the delivered mail in its own blank page with a sandboxed frame instead of loading its inline-styled HTML raw into the admin page, where the nonce policy rejected the inline styles. The admin policy is unchanged.
  Mail worker: MariaDB now reports matched rows for conditional UPDATEs (PDO found-rows option), so a fenced write that rewrites identical values is no longer read as a lost claim (red nightly on MariaDB).
  Nightly CI, fourth part: the native admin e2e server derives the admin content security policy from the container's generator script (`docker/nginx/entrypoint-public-csp.sh`), so the admin Playwright project starts again after the CSP move (issue 1345).
- Contact requests: the responsible-staff list names real accounts only (an account without a display name appears by the part of its address before the @), a stored assignee that no longer exists is shown as unavailable and can be replaced, and assigning a request to another person sends that person a notification mail with a link to the request.
- The admin mail outbox records subjects for mail without saved content and labels missing subjects in all seven languages. It reuses the shared pagination component and includes newsletter campaigns in the ordered page limit and totals.
- Newsletter scheduling validates dates and retains specific API errors, including incomplete translations and audience errors. Test sends close with a success toast and are protected against repeated submissions. Demo sets load draft, future scheduled and sent campaigns without schema changes. Sent demo counters use recipient records and completed outbox deliveries; demo subscribers are blocked, with no pending or retryable mail and no queued jobs.
- The Insights gallery on the website opens the image viewer on a click: the demo content opts in to the lightbox, so the gallery images are links again (issue 1360).
- Store readable media titles at upload, make the full upload box accept drops, select finished uploads directly in media pickers, and reuse standard buttons for media details.
- Return 404 for managed Page slugs at the public blog detail endpoint (#1393).
- Let newsletter campaign creation and duplication reach the saved campaign through the leave guard, and lock form fields while saving to prevent lost edits (issue 1395).
- Newsletter retries now reach eligible failures beyond the first 200 entries, respect the available quota and report the full failure count. Campaign target assignment and list deletion now serialize their list checks so a campaign cannot save a missing target list.
- Retry failed media conversions through regeneration and wait for the conversion result without uploading the original again. (#1397)
- Preserve newsletter subscriber violation codes and show specific messages for known, erased and suppressed addresses in all seven languages. (#1397)
- Managed Pages can no longer claim newsletter token routes. Reserved Page slugs, Group addresses and moves are rejected with a clear route-collision validation error, without saving partial changes.
  The route-collision error of the structure editor now names the conflicting address (and the API violation carries its `path` and `id`), so a new reservation is easy to repair.
- Every Playwright spec file under `frontend/e2e` now belongs to exactly one project: `native/media-quality.spec.ts` and `native/media-viewer.spec.ts` were in none and never ran. `tools/e2e-projects.test.mjs` (part of `test:tools`) lists the projects with every optional group enabled and fails, naming the file, when a spec matches no project or several.
  Both turned out red when run (issue 1439) and sit in the visible opt-in project `media-pending` (`E2E_MEDIA_PENDING=1`) until fixed.
- Test helper `assert_contains_text` now lives in `bin/tests/lib.sh`, so the newsletter rate-limit assertion of `nginx-edge.test.sh` actually runs. `bin/tests/run.sh` now fails a suite that writes "command not found" to its stderr (an undefined helper), on Bash 3.2 and newer.
- Correct superscript and subscript alignment and spacing in the style guide; clarify in all seven languages that body text fills its container and only blog and news article bodies use a reading measure (#1434).
- The native media journey names the post slug, which a post (unlike a page) needs since pages and posts share one editor; a unit test pins that rule.
- The native e2e journeys use the content editor as it is since pages and posts became one model: the New dialog, the Clear filters and Back to Content labels, the post slug and publish text, and a Page for the placement removal journey.
- The hero picture of a managed Page now asks for the right image size on very large screens: above 2560 px the root font grows to 20 px, but browsers resolve `rem` in `sizes` against 16 px, so a 4K display at DPR 2 loaded a 2560 px variant for a 1360 px wide picture. The media quality and media viewer end-to-end specs run again in the `admin` project (issue 1439).
- Clarify in all seven style guide languages that WhatsApp is a brand glyph and may remain filled (#1443).
- The lock and article icons use the outlined weight 300 paths like the rest of the catalogue (#1443).
- Automatically merge verified release/hotfix back-merges after independent conflict-resolution review and green exact-head CI.
  A hand-resolved back-merge may also edit files that main or develop changed (semantic resolution edits, shown to the reviewer); other files and new files are still refused.
  The back-merge resolution diff handed to the reviewer is text only; binary files (regenerated references) are named, not inlined.
- The mail button and the address fallback below it also render for a link of the site's own `APP_PUBLIC_BASE_URL` origin when that is plain http (the native development stack), not only for https links; links to any other origin are still left out, and the HTML and text parts carry the same link. `make doctor` flags a non-https `APP_PUBLIC_BASE_URL` except on a loopback host (`localhost`, `127.0.0.1`, `[::1]`) (#1366).
- The media upload dock minimises itself four seconds after every upload succeeded, so it no longer covers the gallery; a failed upload, a focus inside its list or a person's own expand keeps it open, and a new upload opens it again. While it floats, the admin page gets bottom padding equal to its height (`--bx-dock-inset`), so no card button is unreachable (#1362).

### Security

- The public website sends a strict Content-Security-Policy (R-95-33): scripts and styles run only with a nonce that the SSR server generates per request (no `unsafe-inline` for scripts or element styles), every public HTML answer is `private, no-store`, and third-party embeds need their origin in `CSP_FRAME_SRC`.
- The admin policy (nginx, static admin) now carries the same closed `frame-src` as the public policy, taken from `CSP_FRAME_SRC` (explicit https origins only, `'none'` by default), so the embed preview in the block editor can show a provider frame; nothing else is widened. A link with a mixed-case scheme such as `HTTPS://` now also gets `rel="noopener noreferrer"` in the call to action, the quote and `x-demo`.
- The static public mode (`NGINX_PUBLIC_MODE=static`) now sends the same strict nonce Content-Security-Policy as the SSR mode for every HTML file nginx serves itself (`index.csr.html`, prerendered pages): nginx replaces `__CSP_NONCE__` with the request id and takes `frame-src` from `CSP_FRAME_SRC`. Such pages are `private, no-store`.

### Upgrade notes

- Upgrade note (#982): public HTML answers are now `Cache-Control: private, no-store`, because every answer carries a one-time nonce in the page and in the `Content-Security-Policy` header. A CDN or reverse proxy in front of the site can no longer cache pages (they already varied on `Cookie`), and the browser back/forward cache may not keep them. Static files (hashed assets, fonts, media) keep their cache headers. Build-outs: no inline script, style or event handler; third-party embeds need their origin in `CSP_FRAME_SRC` (explicit https origins, no wildcard hosts).
- Build-outs: explicitly classify editorial fixtures as `Post.kind: page|post`, immutable after the first save (server rejects changes with HTTP 422), and rebuild the fixture-backed environment through the coordinated fixture procedure; no data migration is introduced. Keep stable IDs and the separate `ManagedPage.kind: page|listing` distinction. Existing content-upgrade commands and safety rules remain. See `UPGRADING.md` for fixture fields and admin redirects, including the Content Manage menu and `/content/categories` and `/content/tags`; public URLs and API endpoints are unchanged (#1369).
- Build-outs must list every frontend project route's first segment (including localized variants, without the language prefix) in `app.pages.reserved_paths` in `backend/config/project/services.yaml`, for example `app.pages.reserved_paths: ['shop', 'boutique']`. The default is an empty list; Core reservations always apply. Existing Pages on newly reserved paths are not rewritten or deleted and remain readable by the API and editor, though frontend routes may shadow them. The next structure save is rejected with `slugs: route_collision` until the resulting structure has no reserved paths; rename or remove conflicting entries and confirm published address changes. Other Page paths keep resolving.

## [3.0.8] - 2026-11-19

### Fixed

- Media renditions (`/media/`) have a connection zone of their own, `per_ip_media`, with 64 concurrent requests per client address (PHP-FPM runs 5 workers; surplus requests queue in its backlog). They no longer share the 20 of `per_ip` with the API, so a page with many images loads from several browsers behind one office address without 429. Renditions stay PHP-bound with a fresh authorization per request and keep `public, no-cache, must-revalidate` with an ETag: no long browser cache, because a max-age would keep serving a withdrawn or unpublished rendition (#1465).
- In ssr mode, unhashed files served from disk (fonts, images, favicon, manifest) count against `per_ip_static` (128) instead of `per_ip` 20; a missing one is the uncacheable 404 of the static mode, never an SSR render (#1465).
- `/media/` is paced per client address by a new zone `media_rate` (100 requests a second, burst 256, the first 48 undelayed): a page load of about 40 images from several browsers behind one address is never answered 429, a sustained flood above the rate is, so the PHP-FPM queue stays bounded (#1465).
- Unhashed files served from disk carry `Cache-Control: no-cache` (revalidation, as node's static handler sent them), so a logo, font or manifest replaced under the same name does not stay stale in the browser (#1465).
- `bx-page-head.mediaFrame: 'rounded'` on a stacked, capped picture (`mediaStackedHeight: 'compact'`, `contain`) now draws the radius and shadow around the visible picture, which shrinks to its content, not around the letterboxed slot, at every width. Uncapped and beside-the-text pictures keep the frame on the slot. Reference images `content-page-compact-light.png` and `content-page-compact-dark.png` change; the head example with a projected `img[hero]` is on a dark head (#1465).

### Upgrade notes

- `limits.inc` declares the new zones `per_ip_media` and `media_rate`, and `default.conf` uses them in `location ^~ /media/` (`limit_conn per_ip_media 64;`, `limit_req zone=media_rate burst=256 delay=48;`). A build-out that overrides `limits.inc` must declare both, or nginx does not start (`limit_conn` and `limit_req` name an undeclared zone); one that overrides `default.conf` takes the two lines. `ssr-assets.inc` gains a second location for unhashed files and `public-static.inc` a `Cache-Control: no-cache` line; a build-out that overrides them takes both.
- A build-out that overrides the global partial `libs/core/basics/_page-head.scss` or `page-head-media.scss` takes the new rules for `mediaFrame: 'rounded'` on a capped stacked picture.
- References: `content-page-compact-light.png` and `content-page-compact-dark.png` change; a build-out regenerates its own after adopting 3.0.8.
- Texts: no new translation key. No migration or configuration is needed otherwise.

## [3.0.7] - 2026-11-18

### Added

- `bx-page-head.mediaStackedHeight: 'compact'` caps any stacked hero picture (a projected `img[hero]`, a `picture[hero]` or a `bx-blog-teaser[hero]`), complete and uncropped, within `layout.pageHeadMediaStackedMaxHeight`; `bx-page-head.mediaFrame: 'rounded'` draws the large radius and the medium shadow around the hero slot. Both default to today's look. The managed Page hands `pageFrame.head.mediaStackedHeight` to the head and sets the frame, so managed Pages look the same (#1429).
- `pageFrame.closing.secondLineSpan: 3 | 4`: from lg the accent claim takes 3 or 4 of 12 parts of the closing band and the statement takes the rest (default `'equal'`; no effect below lg or with a plain second line). `pageFrame.closing.leadSize: 'small'` sets the lead in the body-2 style (default `'default'`) (#1429).
- Style guide, `#content-page-compact`: the head examples set the new inputs, a fourth head projects a plain `img[hero]`, and a second closing band shows the claim column and the small lead. Reference images `content-page-compact-light.png` and `content-page-compact-dark.png` change.

### Fixed

- Hashed assets with mixed-case or `-`/`_` hashes are served from disk in ssr mode, and the SSR server sends them its immutable cache header (#1441 follow-up).
- Head picture `sizes` above 2560 px (#1439): the root font grows to 20 px at 3840 px, but a browser resolves `rem` in `sizes` against 16 px, so a 1360 px hero loaded the 2560 variant instead of 3840. `headPictureSizes` now adds clauses in px for the widths above 2560 px; the clauses below are unchanged.

### Deprecated

- `bx-blog-teaser.stackedHeight` and `bx-blog-teaser.besideBreakpoint`. Inside a `bx-page-head`, `stackedHeight` forwards to the head and `besideBreakpoint` has no effect, because the head knows its own `mediaBreakpoint`; outside a head both work exactly as in 3.0.5. Both are removed in the next minor release.

### Upgrade notes

- No breaking change. Use `bx-page-head.mediaStackedHeight` instead of the teaser inputs.
- A build-out that overrides `page-head.scss`, `blog-teaser.scss` or `contact-cta.scss` takes the new rules; the page head has a second stylesheet, `page-head-media.scss`. The new global partial `libs/core/basics/_page-head.scss` (only the rules for projected pictures) is loaded in `apps/public/src/styles.scss` and `apps/admin/src/styles.scss`; a build-out with its own `styles.scss` adds the same `load-css` line.
- Texts: no new translation key.

## [3.0.6] - 2026-11-18

### Fixed

- Static build assets no longer answer 429 on a normal page load, in both public modes. The server-level `limit_conn per_ip 20` of `docker/nginx/default.conf` also covered the hashed stylesheet and scripts, so a visitor behind an HTTP/2 outer proxy (30+ requests in flight per page) occasionally got an unstyled or dead page. The hashed build assets now have their own cap of 128 per client address in a separate zone `per_ip_static`: in `public-static.inc` and `admin-static.inc` (files nginx serves from disk) and, for the default `NGINX_PUBLIC_MODE=ssr`, in the new include `ssr-assets.inc` (emptied by the development overlay with `ssr-assets-dev.inc`, so the Angular dev server keeps serving its own hashed names) that serves the hashed `.js`, `.css` and font files from the browser build the nginx image already carries (GET and HEAD only, a miss is the cheap no-store 404, never an SSR render; immutable cache header). Everything else that reaches PHP or node (API, forms, auth, admin API, SSR pages) keeps `per_ip 20`, and every `limit_req` zone is unchanged. `/media/*` renditions are served through PHP (a fresh authorization per request), so they keep the PHP limit (#1441).

- Pilot options, part 1 (#1429). `pageFrame.head.breadcrumbTone: 'muted'` (`bx-page-head.breadcrumbTone`, `bx-breadcrumbs.linkTone`) draws the ancestor links of the breadcrumb in a quiet colour without underline and in regular weight, also on the dark band; `SITE_FOOTER.brand: 'row'` (only with `columns: 'row'`, from a footer width of 72rem) puts logo, columns and claim in one row; `SITE_FOOTER.linkStyle: 'muted'` sets smaller column headings and contact links like the legal links. The brand row is sized by content (the free space becomes gaps; a deviation from equal column shares), and phone, mobile and fax numbers in the footer contact column never wrap inside; a contact cell narrower than 16rem stacks the label over its value so nothing overflows. The defaults render exactly as before. The style guide shows the muted trail in its own section after the Skip link and a third footer example (#1451: the example's claim and navigation labels come from the style guide i18n in all seven languages).

### Upgrade notes

- References: `site-footer-options` changes, `site-footer-brand-row` and `navigation-breadcrumbs-muted` are new, each in light and dark. A build-out regenerates its own references after adopting 3.0.6.
- `limits.inc` declares the new zone `per_ip_static`. A build-out that overrides `limits.inc`, `public-static.inc`, `public-ssr.inc`, `ssr-assets.inc` or `admin-static.inc` takes the zone and the `limit_conn per_ip_static 128;` line. No configuration or migration is needed otherwise; the Caddy edge has no per-client connection or rate limit on assets.

## [3.0.5] - 2026-11-18

### Fixed

- `SITE_FOOTER.contactLabels: 'icons'` draws WhatsApp once per row: a phone number that carries the trailing WhatsApp chat link shows the phone glyph in front, so the chat glyph is the only WhatsApp glyph and the chat link keeps its accessible name. All contact icons use one style: the `call` glyph is now the outlined weight-300 catalogue glyph, like mail and WhatsApp (#1428).
- Lightbox on phones: below `md` (768 px) the picture uses the full width, the previous/next buttons (48 px) overlay the middle of its left and right edges on a translucent surface, and a "View original" link under the caption opens the largest rendition in the same tab (a plain link, no script). From `md` the layout is unchanged. New text `lightbox.original` in all seven languages. The style guide gets a Lightbox section on the Overlays page (#1420).
- Style guide text width (#1427): the "When to use" lines, section notes and example text fill their container instead of wrapping at the old reading measure. Style guide tables wrap inside their container (no `min-w-max`, colour values stay on one line, contrast cells wrap), show every row without a maximum height, and identifiers no longer break in the middle of a word. The visual suite now fails when a style guide block overflows or clips its content or breaks an identifier mid-word. The style guide references are regenerated (192 files, 96 light/dark pairs).

### Upgrade notes

- New text key `lightbox.original` ("View original") in `core.json` in all seven languages; a build-out that overrides the core texts adds it.
- Below `md` the lightbox arrows overlay the picture edges on a translucent surface (48 px) instead of standing beside it. A build-out that overrides `lightbox.scss` takes the new rules.
- References: 14 style guide references change besides the 192 of the text width fix (`actions-icons`, `site-footer-options`, `components-library`, `navigation-menu`, `overlays-tooltip`, and the new `overlays-lightbox` and `overlays-lightbox-open-phone`, each in light and dark). A build-out regenerates its own references after adopting 3.0.5.

## [3.0.4] - 2026-11-18

### Added

- Public shell options (all opt-in, defaults render today's pages): `SITE_FOOTER.surface` (`'surface'`, `'band-dark'`), `columns: 'row'` (one compact row of the present columns from lg), `barDensity: 'compact'`, `logoCompact` (a compact brand variant below sm), `contactLabels: 'icons'` (icons with text alternatives instead of the visible kind labels) and `languagePlacement: 'brand'` (the language switch after logo and claim); `SITE_HEADER.phoneHeight: 'compact'` (shorter header below sm, with bar, anchor and sticky offsets following). Optional token `layout.headerHeightPhoneCompact` (default 4 rem).
- `CONTACT_FORM_OPTIONS.radioLayout` and `bx-radio-group.layout` (`'auto'`, `'column'`, `'row'`): choices in a row or a column independent of the density; the legend keeps its own row.
- `pageFrame.head.breadcrumbDensity: 'compact'` (small, muted breadcrumbs that keep every level) and `pageFrame.head.mediaStackedHeight: 'compact'` (caps a stacked head picture, shown complete). Optional token `layout.pageHeadMediaStackedMaxHeight` (default 18 rem). Style guide examples and `docs/extension-points.md` cover every option (#1415).

### Changed

- Closing titles (`bx-contact-cta`, including the fallback) are balanced across lines. The footer claim, the page-head lead and the closing band statement and second line no longer have their own text width cap; they fill their container (page frame and grid widths, and the Blog/News article-body measure, are unchanged), so long texts can wrap differently. Footer contact values (addresses, e-mail, phone numbers) no longer break in the middle of a word (`overflow-wrap: break-word` instead of `break-all`), and the WhatsApp icon stays on the line of its number. With `SITE_FOOTER.columns: 'row'` the columns follow the footer's own width (one column below 40 rem, two from 40 rem, all present columns from 56 rem) instead of the viewport (#1415). The lead of a blog or news post (content kind post) keeps its reading measure (`bx-page-head` input `articleMeasure`); the lead of a Page, a Group or any other page fills its column.

### Fixed

- A missing build asset (script, stylesheet, font, image, source map) answers `404` with `Cache-Control: no-store` instead of the language-prefix redirect, in both public modes: nginx does it in `NGINX_PUBLIC_MODE=static`, and the SSR server (`NGINX_PUBLIC_MODE=ssr`, the default) does it for every asset extension that is not a page. A missing hashed admin bundle is the same uncacheable 404 instead of a one-year `immutable` entry. Existing files, `/api`, `/admin` and `/mcr` are not affected, and pages keep their redirects. So an outer proxy that caches regardless of headers cannot keep a redirect in place of a chunk after a deploy. `docs/operations.md` states that the outer proxy must not cache or override caching (Nginx Proxy Manager: "Cache Assets" off) and records the rollout-order evaluation (#1417).

### Upgrade notes

No migration and no new environment key. New options and tokens are optional. The starter's visual references change only for the icon catalogue (three new icons, two columns, names never broken mid-word; `actions-icons`) and the one-pixel shift this causes in the two sections below it (`basics-layers`, `basics-quotes`); ten new references cover the new style guide examples. Two default changes need a look: the anchor and sticky offsets of a two-row header now include the second row (anchors no longer hide under it), and the closing band heading id is now `bx-contact-cta-title-N` (unique per instance; a build-out that targets `#bx-contact-cta-title` in CSS, tests or links must change that). The icon catalogue of the style guide lists the new `call`, `smartphone` and `fax` icons. A build-out whose texts now wrap differently (footer claim, page-head lead, closing band) should check its own references. Turn "Cache Assets" off on the outer proxy and rebuild the nginx image (`docker/nginx/public-static.inc`).

## [3.0.3] - 2026-11-18

### Fixed

- With `CONTACT_FORM_OPTIONS.surface: 'outlined'` a select is outlined in every density, like the inputs and textareas; in the comfortable density it stayed filled because the density fill outranked the outlined surface. Without a surface option, and with `'filled'`, nothing changes (#1412).
- `bin/starter-update.sh` finishes the post-merge steps on a host without yarn and corepack: `tokens:build` runs in the stack's running node container (`<APP_NAME>_node`), or the script stops after the merge and the migration with a message that the merge is done and which commands remain (`tokens:build`, `bin/starter-check.sh --overrides`) (#1413).

### Upgrade notes

No migration, no new option or environment key. Visual references do not change. A build-out that worked around the filled select with its own override can drop it.

## [3.0.2] - 2026-11-17

### Added

- Public shell options (all opt-in, project-wide, defaults render today's pages): `SITE_FOOTER.logo` (a brand row with the logo above the columns), `claimAlign: 'end'`, `density: 'compact'` and `bar: 'band-dark'` (the bottom bar on the brand's `band-dark` role); `pageFrame.closing.layout: 'stacked'` and `secondLineStyle: 'accent' | 'accent-tilted'` (the second line in the accent face); `pageFrame.head.tone: 'dark-gradient'` (a gradient from `band-dark` to the new role `band-dark-end`) and `head.mediaBreakpoint: 'lg'`; `SITE_HEADER.logoCompact` (a short logo below 640 px) (#1380).
- Contact form options `CONTACT_FORM_OPTIONS` (`@basic/features/contact`): `order` of the fields, `subject: false`, `surface: 'outlined'`, `density: 'compact'`, and `initial` on a choice field (#1381).
- New component `bx-file-drop`, the shared upload box (button, drop line, hint), with a style guide entry `forms#forms-upload` (#1381).

### Changed

- The contact form shows the styled upload box instead of the browser's file control; types, sizes, count and checks of the attachments are unchanged, and the box and its texts are translated in seven languages. With `surface` or `density` set, a select in the form takes the height and surface of the inputs; without them the form looks as before (#1381).
- The head title of managed Pages and legal pages wraps in balanced lines; the 404 page follows `pageFrame.head` and `pageFrame.closing` when a project sets them; the focus ring on dark bands is `on-band-dark` (3:1 contrast) (#1380).

### Fixed

- The public blog list, search, category and tag listings and counts, related posts, feed and sitemap show posts only, no longer managed Pages (#1391).
- The footer keeps its columns in two or three per row with `columnOrder` or `hideColumns` instead of stacking them, and renders them in the set order so Tab follows the screen (#1380).
- The head picture `sizes` follow all layout tokens (breakpoints, grid gap, gutter minimum, maximum and fluid part); the starter output is unchanged (#1386).

### Security

- The log redactor also removes the bearer token of the public newsletter links (`/newsletter/unsubscribe/<token>`, `/<lang>/newsletter/confirm|preferences|unsubscribe/<token>`) from the message, context and extra of every record, so a failing request no longer flushes it through the buffered `request_uri` of the production log. The routes, the link builders and the redactor share one list of prefixes (#1394).

### Upgrade notes

No migration, no new environment key. Every new option is opt-in and its default renders today's page:

- `SITE_FOOTER.logo` `null`, `claimAlign` `'start'`, `density` `'default'`, `bar` `'default'` (new value `'band-dark'`).
- `pageFrame.closing.layout` `'split'`, `secondLineStyle` `'plain'`; `pageFrame.head.tone` `'default'` (new value `'dark-gradient'`), `mediaBreakpoint` `'md'`.
- `SITE_HEADER.logoCompact` `null`.
- `CONTACT_FORM_OPTIONS`: `order` none, `subject` `true`, `surface` `'filled'`, `density` `'comfortable'`; `ContactFormField.initial` none.
- New colour role `band-dark-end`: a token file without it uses its own `band-dark` (a flat band); the starter sets it in `design/tokens.json`. The utility `font-accent` always exists and falls back to the heading face.
- `HeadSizesTokens` (the layout tokens read by `headPictureSizes`, also `STYLEGUIDE_DATA.layout`) gained the required fields `breakpoints` (`md`, `lg`) and `gap`, generated into `layout-tokens.json`; a build-out that builds its own `HeadSizesTokens` object adds them.
- Visual references of a build-out change in four places: head titles of two or more lines wrap in balanced lines, and a build-out's own footer at 768 to 1279 px with `columnOrder` or `hideColumns` keeps its columns. A build-out that sets the contact form attachments sees the upload box instead of the native control.

## [3.0.1] - 2026-11-17

### Fixed

- Accessibility: with `FooterOptions.bar: 'dark'` the copyright, the extra content and the languages sit inside the same `<footer>` landmark as the columns (they were outside it and every page got an axe `region` violation). The look is unchanged (#1373).
- The head picture of a managed Page declares its real slot in `sizes`: with `head.media: 'beside'` and `head.mediaSpan` 4, 5 or 6 the browser no longer fetches the 1600w rendition for a picture of about 21 to 33 rem; below the text the value is unchanged (#1373).
- The closing band picture (`pageFrame.closing.imageUrl`) loads lazily, and takes the optional `imageWidth`, `imageHeight` and `imageSrcset` (`url width` candidates, each address checked by the link rule) so the project can give it a size and responsive candidates (#1373).
- The second line of the closing band takes `secondLineLang` (a BCP 47 tag such as `en`) and sets `lang` on it, so a text that is not in the page language is announced correctly; without the option nothing changes (#1373).
- The two-row header publishes `--bx-header-extra` in rem (from the root font size) instead of px (#1373).

### Upgrade

- Optional new fields of `pageFrame.closing`: `secondLineLang`, `imageWidth`, `imageHeight`, `imageSrcset`. Nothing to change without them. A build-out that styled `footer` directly (a selector like `bx-public-footer > bx-page-frame`) finds the page frame one level deeper now: `bx-public-footer > footer > bx-page-frame`; the columns sit in `footer .main`.

## [3.0.0] - 2026-11-15

### Added

- Newsletter sign-up with mandatory double opt-in: a public form protected by the contact form's honeypot, signed token and limits, a confirmation mail in seven languages, a confirmation that only a POST can complete, one-click unsubscribe (RFC 8058) without login, consent records with the text version and IP-free evidence, erasure and a 14-day retention of unconfirmed sign-ups (#1247).
- Newsletter subscriber management for administrators: a filterable list with counts per status and the consent timeline, a CSV import (pending subscribers with a report of every skipped row; a confirmed import only with an attestation and per-row evidence), a CSV export with neutralised formula cells, the access export and the erasure of one person that keeps only the hash of the address. Editorial staff and the contact service get 403 without data (#1248).
- Admin page "Newsletter" under Communication for administrators: subscriber list with filters and counts per status, detail with the consent timeline, CSV import with its report, CSV export, access export and erasure behind a confirm step, in seven languages (#1248). Reference page: the mail outbox.
- Newsletter campaigns, backend (package 4, part 1): a campaign has a name and per language a subject, preheader and Markdown body (the `mail` profile: no raw HTML, links only `https` or a site path, the one placeholder `{{unsubscribeUrl}}`); preview, a "[Test]" send to the internal addresses of the operator, scheduling by an administrator with the confirmed recipient count ("Send to N subscribers"), pause, resume and cancel, and sending at `app.newsletter.rate_per_hour` (600) in chunks of at most 200 through the mail queue, each subscriber in their own language (default language as fallback). Consent is read again right before each mail, so an unsubscribed, bounced, blocked, suppressed or erased person gets nothing; a pause or resume never duplicates a mail. The mail outbox shows one aggregated row per campaign. Editorial staff draft, preview and test but cannot schedule or send and see no counts (#1249).
- Admin pages "Campaigns" under Communication, part 2 of the newsletter campaigns: the campaign list and the editor with the text per language in the Markdown editor, the sandboxed preview of the real mail, the test send to internal addresses, scheduling in the site time zone behind the confirmation "Send to N subscribers" (administrators only), pause, resume and cancel with the sending log, copy, and the aggregated campaign row in the mail outbox, in seven languages (#1249). Reference page: the newsletter subscribers page and the mail outbox.
- Newsletter lists and segments, backend (package 5, part 1): lists named per language, public (offered on the sign-up form) or private, memberships on the subscriber, in the CSV import (`list` column, keys separated by `|`) and in the export; segments are saved filters (list, language, signed-up-between, source, always `confirmed` only, nothing behavioural); a campaign targets lists and an optional segment (default: all confirmed subscribers of the campaign languages) and the schedule confirmation counts that target. Campaign bodies take images only as `![alt](media:<id>)` from released media-library renditions, rendered with absolute public addresses; `{{preferencesUrl}}` is a second placeholder. The campaign page's failed list names subscriber, reason and attempts, and its retry restarts failed mails once, asking consent, suppression and the newsletter quota again. The preference centre (`POST /api/newsletter/preferences/read` and `/preferences`, own token kind) changes lists and language; the public lists are `GET /api/newsletter/lists` and the sign-up accepts `lists`. An administrator adds a subscriber by hand (starts `pending`, double opt-in through the quota) and blocks one with a reason. New action `newsletter.subscribers.write` (administrators only) (#1326).
- Newsletter lists, admin pages and preference centre (package 5, part 2): the **Lists** tab at `/communication/newsletter/lists` (lists with members and reachable confirmed people, public or private, a name per language; saved segments with list, language, source and signed-up-between), memberships, a manual block with a reason and add-a-subscriber on the subscribers page, the list filter, the campaign target picker (ticked lists and a segment; the schedule confirmation shows the target and counts exactly it), the failed list and retry in the sending log, the public preference page `/:lang/newsletter/preferences/<token>` (masked address, language, lists) and the list ticks of the sign-up form, in seven languages (#1326). Reference page: the newsletter subscribers page.

### Changed

- Tests: parallel test workers write their own newsletter erasure ledger file, so the ledger tests no longer read each other's entries (#1281).
- The nightly full CI run now reports its result: `Nightly · Notify` comments on the standing issue "Nightly CI red" with the run URL and the failed jobs, and closes it when the night is green again (#1297).

### Fixed

- The worker container receives `NEWSLETTER_SECRET`, so links built in a job use the same key as the web container (#1248).
- Newsletter: the lists ticked on the sign-up form are recorded as `list_joined` consent records when the double opt-in link is used, and the language-less token pages (`/newsletter/confirm|preferences/<token>`) keep no edge error log line either (#1281).
- MCR services page: pages of a private Gitea that answer anonymous probes with 401/403/404 show "Login required" instead of "Unreachable"; the CI success rate counts only finished runs (success or failure) and reports cancelled and skipped runs separately; the cut-off first day of an incomplete runs sweep shows "no data collected" (#1289).
- MCR shows one token total per agent on every page: K-62 and the header summary use the sums of the daily chart (Codex from the session files, which the ai-log undercounts) (#1291).
- MCR dashboard CI footer lists every run not counted in the rate (cancelled, skipped, other); a 401 or 403 answer of any service shows "Login required" (#1294).
- MCR refills the 15-day Actions history faster after a start (free request budget goes to the runs pages first) and says "Loading history: N runs, X of 15 days covered" under the CI chart until it is covered (#1294).
- Newsletter import and sign-up confirmations share the capped newsletter mail quota with campaigns, so a large import cannot crowd out password-reset, invitation and contact mail at the default limit (#1322).
- `bin/restore.sh` requires `--newsletter-ledger` (explicit opt-out `archive-only`), the placed ledger is flushed to disk, and an erasure during a running backup answers a 503 with a retry hint (#1281).
- Caddy's error log names a newsletter link page without its token, like the nginx log; the English and other import report texts no longer say "1 rows" (#1281).
- Newsletter pre-release hardening: a restarted failed mail is charged to the hourly mail budget and the newsletter quota again, list joins and leaves are written to the consent timeline, preference links expire after 90 days (`app.newsletter.preference_ttl_days`) with a neutral "link expired" page, the preference API has an edge rate limit, the image placeholder of the mail renderer is never built inside a link address, the preference page offers the one-click unsubscribe, and the preference link of a test mail carries the language prefix (#1332).

### Security

- Newsletter hardening: the subscriber import writes in batches (8,000 rows in about a second instead of 8 minutes), uses its own share of the mail queue instead of the public sign-up budget, erasures are kept in a private ledger that `app:newsletter:replay-erasures` applies after a restore, an erased address leaves the bounce history, the purge clears a backlog in one run, and export, import, access export and erasure are journaled with the actor (#1248).
- Campaign mail is built from a sanitized `mail` Markdown profile, subject and preheader refuse every control character and placeholder (no header injection), the unsubscribe link is the recipient's own and the headers of #1246 are on every campaign mail, test mails go only to the operator's internal addresses and are limited to 20 an hour per account and 5 an hour for the whole site, and `newsletter.campaigns.send` is an administrator action (#1249).
- Campaign sending is capped at the site-wide mail limit minus a reserve (default 10 an hour), one rate for all campaigns, so contact, reset and invitation mail are never starved; a campaign row has an optimistic lock; the access export lists a person's campaign mails; the admin preview of a stored mail masks unsubscribe tokens (#1249).
- Newsletter: the one-click unsubscribe location talks to PHP itself, so the token no longer reaches the nginx error log when PHP is down; a list ticked again after leaving it is recorded again at the confirmation (#1281).

### Upgrade notes

This is a MAJOR release: the newsletter module (#1018) is part of the starter, and one operator procedure changes incompatibly (the first item). A build-out that never restores a backup is not otherwise affected: the module is additive, and until an administrator creates a campaign nothing is sent.

- **Breaking: `bin/restore.sh` now requires `--newsletter-ledger <live newsletter-erasures.jsonl>|archive-only` on every restore.** A restore call without it stops with an error before anything is written, so scripts and runbooks of a build-out that call `bin/restore.sh` must be changed. Pass the live `backend/var/mail/newsletter-erasures.jsonl` copied off the source (a ledger shorter than, or diverging from, the copy in the archive stops the restore), or the explicit value `archive-only`, which prints a warning and replays only the erasures up to the backup. The script runs `app:newsletter:replay-erasures` before anything starts. Copy the ledger together with the contact deletion journal into the restricted off-host backup; `bin/backup.sh` also puts the ledger as of the backup into every archive (mail volume). A restore done by hand runs `php bin/console app:newsletter:replay-erasures <ledger>` before the workers start. See `docs/newsletter.md`.
- **Four migrations on all three engines** (`backend/migrations/{mariadb,postgresql,sqlite}/core/`), applied by the deploy. All only add tables or columns and write no data; three of them are irreversible (restore from the backup), `Version20261114140000` has a `down`:
  - `Version20261114103600`: `newsletter_subscriber`, the append-only `newsletter_consent` records and the erasure hashes (sign-up and consent, #1247). Irreversible.
  - `Version20261114140000`: nullable column `evidence` on `newsletter_consent` (imported consent, #1248). Reversible.
  - `Version20261115100000`: campaigns and the record of the subscribers selected for them (#1249). Irreversible.
  - `Version20261116100000`: lists, memberships, segments and the nullable `target` of a campaign (#1326). Irreversible; a campaign without a target keeps meaning "all confirmed subscribers of its languages".
- **New environment key `NEWSLETTER_SECRET`** (at least 16 characters; empty falls back to `APP_SECRET`). It signs the confirmation, unsubscribe and preference links and hashes erased addresses. Set it once and keep it: a new value (or a rotated `APP_SECRET` while it is empty) kills every unsubscribe link already mailed, open confirmation links and the recognition of erased addresses. Run `bin/env-check.sh --sync` to add the key to an existing `.env`, then set a value. `MAIL_DKIM_SELECTOR` came with v2.3.0 and is unchanged; there are no other new keys (`.env.dist` differs from v2.3.4 only by `NEWSLETTER_SECRET`).
- **Edge configuration** (`docker/nginx/default.conf`, `docker/caddy/Caddyfile`, taken over by `bin/starter-update.sh`; a build-out with its own proxy copies them): new locations `/api/newsletter/(subscribe|confirm)` (budget of the public forms), `/api/newsletter/unsubscribe` and `/newsletter/unsubscribe/<token>` (token zone, no access or error log), `/api/newsletter/(preferences|preferences/read|lists)` (token zone) and the SSR pages `/<lang>/newsletter/(confirm|unsubscribe|preferences)/<token>` (token zone, no log). The shared access log and the Caddy error log name a token page as `.../redacted`. Do not put a proxy or log layer in front that records these paths. The edge now has nine `limit_req` zones (guarded by `bin/tests/nginx-edge.test.sh`).
- **Mail quota.** Newsletter mail shares the site-wide hourly mail limit (Settings, default 25 an hour) minus `app.newsletter.reserve_per_hour` (10, at most half the limit), so contact, reset and invitation mail always keep the reserve: with the default limit campaigns and import confirmations send 10 an hour and sign-up confirmations own a third of the quota (5 an hour); campaigns alone are further capped by `app.newsletter.rate_per_hour` (600, `backend/config/services.yaml`; override it in `config/project/services.yaml` for a warm-up). **Raise the site limit in Settings before the first real campaign**, or a list of thousands needs days. Test sends of all accounts together are capped at 5 an hour. Public sign-ups are charged to a global budget of 100 an hour and at most 300 sign-up rows wait (`app.newsletter.signup_waiting_max`).
- **`APP_PUBLIC_BASE_URL` must be `https`** where campaigns are sent: the RFC 8058 unsubscribe headers are only built for an https link, and a plain `http` development base shows previews but refuses to build the mail. The sender's DNS (SPF, DKIM, DMARC) is checked on the admin page Communication, Mail delivery.
- **New permissions** (granted to the administrator profile; editorial staff and the contact service get 403 on routes they lack): `newsletter.subscribers.read`, `newsletter.subscribers.write`, `newsletter.import`, `newsletter.import.confirmed`, `newsletter.export`, `newsletter.erase` (administrators only), `newsletter.campaigns.read` and `newsletter.campaigns.write` (administrators and editorial staff: draft, preview, test send) and `newsletter.campaigns.send` (administrators only: recipient count, schedule, pause, resume, cancel, failed retry). A build-out with custom profiles checks that none of them is granted by accident.
- **Erasure ledger.** Every erasure appends the subscriber id (never the address) and the time to `newsletter-erasures.jsonl` on the mail volume (`backend/var/mail`, mode 0600) before the rows are deleted; an erasure during a running backup answers 503 `Retry-After: 60` and erases nothing. Include the file in the off-host backup next to the contact deletion journal (see the restore item).
- **Admin and public pages.** Communication gets Newsletter (Subscribers, Lists) and Campaigns; the public app gets the pages `/<lang>/newsletter/confirm|unsubscribe|preferences/<token>` and the web component `bx-newsletter-signup`. The newsletter texts are the starter's; a build-out places the sign-up form where it wants it.
- **Not included: click measurement** (#1250, backlog). There is no open-tracking pixel and no link rewriting, by decision.

## [2.3.4] - 2026-11-15

### Fixed

- With `head.media: 'beside'` and `head.align: 'content'`, the head text of a page without a page image starts on the content edge, as with an image (it sat one gutter too far in, 144 instead of 112 px at 1440 px); a layout check of the x positions guards it. The page frame documentation now says that `bodyAlign: 'content'` applies to the core text and image blocks and the Markdown body, and `bandSpacing` to `band` blocks only (#1328)

## [2.3.3] - 2026-11-15

### Added

- More opt-in page frame options for build-outs: block frame `{ span: 'head' }` puts action buttons in the page head (A3); `head.lead: 'regular'` and the `text-lead` style, plus `weight-regular|medium|semibold|bold` font-weight utilities (A5, #1253); `bodyAlign: 'content'` starts the text and image blocks on the content edge (A7); closing band `secondLineKey` and `action.icon` (A8); `bandSpacing: 'section'` takes band padding from the `sectionGap` tokens (A9); block field kind `page` (`BlockField::page`) with `{{page:<content id>}}` in content sets (A10) (#1310)
- Page picture options: `head.mediaRatio: '6/5'` (default 16:9) and `head.mediaSpan: 4 | 5` (width of the picture beside the title, default half) (#1310)

### Changed

- The progress figure keeps a fixed minimum width, right aligned, so a counting-up upload no longer adds up many tiny layout shifts (media bulk e2e CLS flake, #1317).

### Fixed

- The release inventory counts the images of published blocks as public use, and only from published languages and their published snapshots (an image only in a draft language is not proposed), so an image used only in a block no longer shows as "unknown" (#1310)
- With `head.media: 'beside'` and `head.align: 'content'`, a page without a page image keeps the head on the content edge instead of falling back to the reading column (#1310)

### Upgrade notes

- New optional page frame fields in `SITE_FOOTER.pageFrame`: `head.lead`, `head.mediaRatio`, `head.mediaSpan`, `bodyAlign`, `bandSpacing`, and `closing.secondLineKey`, `closing.action.icon`; a block frame `{ span: 'head' }`; the block field kind `page` (`BlockField::page`, `{{page:<content id>}}` in content sets); the utilities `text-lead` and `weight-regular|medium|semibold|bold`. All are opt-in: no migration and no environment change (#1310)

## [2.3.2] - 2026-11-14

### Added

- Page frame options for build-outs: `childTiles: 'none'`, `head.media: 'beside' | 'none'`, `head.eyebrow: 'section'` and `head.legalEyebrow` (#1309)

### Fixed

- The `muted` band tone of blocks uses the `band-muted` colour role, the text of the closing band sits on the content edge (#1309)
- The media usage scan counts an image or gallery fence inside the Markdown of a block field (and of a current snapshot), so such media never looks unused (#1309)
- Build-outs own their visual references: with `.starter.lock` the Visual specs read and write `frontend/libs/project/e2e/visual/__screenshots__`, never the starter's pixels; without references the `Frontend · Visual` job ends green with a notice to run `make e2e-visual ARGS="--update-snapshots"`. In CI a missing screenshot reference now fails instead of being written on the first attempt, for the starter and for build-outs (#1311).
- Full E2E flakes: the dev server no longer hands requests it already proxied (API, media) on to the SSR app, so no page is rendered for every proxied call and the blog-feed `ERR_HTTP_HEADERS_SENT` writes are gone; the proxy ignores an upstream answer that arrives after the client was answered (#1317).

### Upgrade notes

- `bx-page-head` has a new wrapper `div.frame` (`display: contents` by default): a build-out selector `bx-page-head > header` or `bx-page-head > .outer` must drop the `>` (`bx-page-head header`). New optional page frame fields are listed in `docs/extension-points.md` (#1309)

## [2.3.1] - 2026-11-14

### Fixed

- Build-out option gaps: the header language menu and the footer language links follow `SITE_HEADER.languageOrder`, the SSR locale test derives the order from it, and `SITE_FOOTER.hideColumns` leaves out the operator, contact or quick-links column (#1296)
- The header navigation of a two-row header with `rowAlign: 'center'` measures the room of its row instead of its own shrunken width, so entries no longer collapse into "More" at 1440 px (#1296)
- The public navigation travels from the server render to the browser (TransferState), so the first browser render has the same footer quick links as the server markup instead of showing the path link alone until the navigation arrives (#1296)

### Upgrade notes

- New optional `SITE_FOOTER.hideColumns` (`operator`, `contact`, `quick`). `SITE_HEADER.languageOrder` is now honoured by the header language menu and the footer language switches, and the starter's SSR locale test (`frontend/tools/ssr-locales.test.mjs`) derives its expected order from it, so a build-out with a non-default order passes unchanged (#1296)

## [2.3.0] - 2026-11-14

### Added

- Bounce handling: delivery reports (`bounced` with the status code, `policy`, `delayed`), a block after the second matched `5.1.x` report that the administrator can lift, a bounce-burst safety stop, DNS diagnostics of the sending domain and the `List-Unsubscribe` headers for mail of kind `newsletter` (#1246).
- Opt-in page frame options for managed Pages and legal pages: dark head band, eyebrow, breadcrumb from the home page, head on the content edge, subpage tiles under the head and a closing band (`SITE_FOOTER.pageFrame`), and frames for build-out blocks that span the page as full-width bands (`provideBlockComponents` second argument) (issues 1267 and 1269).
- A content set page can carry structured blocks in `content/<id>.blocks.json` (core and registered `x-` project types, per language, `{{media:<name>}}` in media fields); unknown or invalid blocks stop the load before any change, and `--overwrite` replaces the blocks of the set's own pages only (#1268).

### Fixed

- CI catches earlier what slipped through to v2.2.0: `make check-fast` runs the token and colour-literal tests and names the offending line, the changelog assembler adds a missing list bullet, `Frontend · Visual` runs its PR subset whenever a PR to develop changes shared public frontend code (components, templates, style guide, translations), tokens, visual specs or the frontend lockfile (every PR to main runs the full visual suite), and the A1 sign-in journey no longer spends its own sign-in budget (#1260, #1280).
- A content set that is inconsistent inside itself (duplicate slugs per language, duplicate node or member ids, two header listings of one section, a listing in the footer, colliding routes) stops the load before anything is removed, naming the entries involved (#1276).
- MCR shows the published release as the active one with an informational "release table update pending" state for 6 hours after publication instead of a hard conflict; `bin/release.sh` refuses a minor release whose `plan/README.md` table is not updated on the tagged commit (#1286).
- MCR chart "CI runs per day" and the CI rate no longer lose most of the 15-day runs history: runs that Gitea reports with the epoch as start time no longer end the sweep; days without collected runs show "no data collected" instead of zero (#1287).

### Upgrade notes

- One additive migration, `Version20261114100000` (mariadb, postgresql, sqlite): `mail_delivery_report`, `mail_suppression`, `mail_bounce_cursor`, `mail_newsletter_hold`. It writes no data.
- Bounce handling reads the configured mail account's INBOX once a minute, read-only: it sets no flags and moves or deletes nothing. It runs only with an IMAP-verified mail account. An address with two matched hard bounces (`5.1.x`, from two different sent mails within 7 days) is suppressed for **every** mail kind, contact replies and system mail included, until an administrator lifts it on the "Mail delivery" page. A bounce burst holds only newsletter mail, never contact or system mail (#1246).
- New optional variable `MAIL_DKIM_SELECTOR` (default `default`) for the DKIM check of the mail diagnostics; existing `.env` files pick it up with `bin/env-check.sh --sync`.
- `bodyHtml` stays: the compatibility window announced in 2.2.0 is extended. The public API keeps serving `bodyHtml` next to `blocks` in 2.3.x, and `app:content:upgrade` stays opt-in. Removal comes no earlier than v3.0.0, only after every known build-out has committed the upgrade, and is announced one release ahead (#936).
- Content sets: a page may carry `content/<id>.blocks.json`; media inside blocks is referenced only as `{{media:<name>}}`, and literal media ids are refused before anything changes. `app:fixtures --overwrite` now refuses an inconsistent set (duplicate slugs, ids, listings or routes) before any change (#1268, #1276).

## [2.2.0] - 2026-11-14

### Added

- Per-language publication of Pages (package 2 of the content model): each language of a Page is `absent`, `not_planned`, `draft`, `scheduled` or `published` (`content_language_state`) with immutable draft and published snapshots (`content_snapshot`, the latest 10 per language kept). Only a published language is public: its page answers 404 otherwise and the alternates, sitemap, `hreflang` and language switch list published languages only. A saved draft over a published language stays private until published; a scheduled language is published by the scheduler with its current draft. The Page editor shows a language strip with the state as text and the allowed actions (`GET /api/admin/content/{id}/languages`, `POST /api/admin/content/{id}/languages/{locale}/state`). New actions `content.publish` and `content.language.manage` (Admin and Editorial); every state change writes a security-channel audit record (#1178, #936).
- Per-language publication of blog posts (#1180, #936): a post (`kind post`) gets the same five language states, snapshots, transitions and language strip as a Page, through the same service; `kind_not_supported` is gone. The blog list, detail and the feed and sitemap projections read the published language states only (a post without state rows keeps its legacy behaviour and, on the first strip action, keeps every published language unchanged).
- A `bx-tile` with `href` is now clickable as a whole: one stretched link named by `linkLabel` or the heading, with the focus ring and hover on the tile; a dev-mode warning flags a nested interactive element (#1198).
- Opt-in header and footer options for a designed build-out shell, the default rendering unchanged: `HeaderOptions.rowAlign` and `rowBand: 'muted'` (centred navigation row on a muted band), `languageOrder` (order of the language links), `cta.icon` (trailing icon), `logoByLocale` (one logo image per language); `FooterOptions.navigation: 'row'` (compact footer navigation) and `languageSwitch: 'inline'`. A two-row header sets `--bx-header-extra` from its measured height, so sticky sidebars (`top-sticky-offset`) stay below it (#1226).
- `app:content:upgrade` (`bin/content-upgrade.sh`, `make content-upgrade`) moves pages from Markdown to blocks and adds per-language states for pages and posts: `--dry-run` reports per content the blocks and the languages by state and writes nothing, a plain run stages, `--commit` switches the site to blocks, `--rollback` removes what was staged before the commit. It is idempotent and never rewrites `blog_post_translation.body_markdown` (#1238).
- Opt-in footer options for a designed build-out: `FooterOptions.quickLinks` can name managed Pages (`{ page: 'about/team' }`, looked up in the Pages structure by the default-language path, skipped when absent), `columnOrder` (order of operator, contact, quick and legal columns, equally wide in one row from 1280 px so "Rechtliches" no longer wraps) and `bar: 'dark'` (full-width inverse bottom bar; the appearance menu is then left to the header). Defaults render unchanged (#1252).
- A `bx-gallery` block takes `"lightbox": true`: each thumbnail links to the largest public rendition (works without JavaScript) and opens in an image viewer overlay with previous/next (buttons, arrow keys, wrapping), Esc, backdrop and close button, focus trap and restore, and locked page scroll; a gallery without the option renders as before (#1254).

### Changed

- The generated release note for build-out paths words seeded paths separately: bin/starter-update.sh updates a seeded file the build-out never modified, keeps a file the build-out changed (merge the starter change by hand if the starter changed it too, no conflict stop) and creates a new seeded file once (#1175).
- `make sync` refreshes a running local Docker stack after the fast-forward (`bin/stack-refresh.sh`): `make migrate` (with backup) when migrations are pending, `yarn tokens:build` when `design/` or `frontend/tools/tokens` changed, `composer install` / `yarn install` when a lockfile changed, one summary line; nothing happens without a running stack (#1186, docs/development.md).
- The legal notice no longer qualifies optional rows with "if held" / "falls vorhanden" (owner, WhatsApp, VAT and economic identification number) in all seven languages; an empty row is already hidden on the public page (#1205).
- Account menu links to the website, the administration and the style guide open in a new tab and tell screen readers so (#1214).
- `GET /api/media/files/by-key/{key}` answers a declared but unreleased document like the image route since #1170 (#1233): 200 with an empty state (`url` and `title` empty, `bytes` 0) instead of 404, so no failed request reaches the browser console; an undeclared key stays 404. `bx-file-link` renders nothing for the empty state.
- Build-out tooling: `ssr-smoke` detects the starter home from `libs/project/pages/routes.ts` instead of a component selector, new `backend/config/project/*.yaml` files are registered as container resources (picked up in dev without a cache clear), and `bin/starter-check.sh` warns when a build-out's `site.ts` or `shell.ts` misses a required export (#1234).

### Fixed

- A media file is "in use" by a snapshot only when a draft or published language state points at it; pruned and history snapshots no longer keep media undeletable, and the usage scan stays small (#1175).
- Blog list `total` and `pages` no longer count a content whose language is not public, and the blog detail endpoint resolves the slug of the published snapshot instead of the live slug of a working copy or of a language that is not public; alternates and sitemap paths use the published slug (N2, N3 of review 1282 on #1183).
- Language-state follow-ups (#1190): media referenced only by a published or draft snapshot of a page now counts as in use, so deleting it needs the in-use confirmation and no longer breaks a live page; on a page with language states the editor hides the whole-page Publish button and the publication-time field, so publication goes only through the language strip (pages without state rows keep both); materialising the legacy states and removing a language through a save now write the `content_language_state` audit event (actor, content, locale, from, to; no field contents).
- The admin media library no longer shifts its content by 9 px when an upload pushes the total over a page boundary: the selection bar keeps one fixed height whether or not the "select all matching" button is shown (#1202).
- MCR: while the Gitea source is stale or unavailable, every Gitea figure and the daily series carry a note with the time of the last successful fetch instead of looking current (#1207).
- MCR: the Actions runs history collects only the last 15 days (the dashboard window) and stops paging at the first page older than that, so it completes within the history byte limit instead of stalling at the byte limit with more than 5,000 runs; a window that cannot be covered is noted (#1207).
- Deploys through CD (`bin/deploy.sh`, `bin/deploy-host.sh`) now derive the `ROBOTS_NOINDEX` default like `make dev` and `bin/docker-up.sh` (noindex on in staging, off in production, an explicit `.env` value wins), so a build-out preview deployed in staging mode no longer goes public without `X-Robots-Tag`; both paths share `bin/lib/compose-defaults.sh` (#1210).
- Build-out ops papercuts (#1222): `bin/backup.sh --container` runs the verified backup inside the php container (the supported way on staging and production hosts, where the media volume belongs to the container user), and `bin/db-migrate.sh` uses it outside `DOCKER_MODE=dev`, so `make migrate` no longer fails with "Permission denied" on `media/private`; a plain `docker exec <php> bash bin/backup.sh` needs `-w /var/www/html` (documented); `bin/env-check.sh --sync` appends missing keys and reports surplus keys instead of refusing; the same-origin headers of admin writes are documented in the operations runbook and `media.http`.
- `app:fixtures --overwrite` is all-or-nothing when editor content uses a set image (#1232): a pre-flight pass next to `assertKeysFree` checks every image the load would replace for usage by content that is not the set's own, and stops before anything is removed.
- A published or scheduled language keeps its public slug reserved while the draft slug of the same language is renamed (#1237, R-32-35): the slug check now also covers the slugs of published and scheduled snapshots of every other content, through the new index `idx_content_snapshot_slug`, so a second post or page can no longer take it (422) until the rename is published.
- `app:content:upgrade` keeps every staged artefact (blocks and language states) flagged and hidden until `--commit` after an editor changed it while staged (#1243): one shared helper decides the ledger flags, so a re-run no longer makes staged blocks or states public early. A rollback keeps the editor's changed rows and says so (kept contents render from their blocks, states and snapshots).
- A content set can place a "Start" entry that links to the site home: `{ "type": "builtin", "value": "home" }` in `header` or `footer` resolves to the localized root, so no second start page is needed (#1255).
- The image viewer announces its position and caption to screen readers through a visually hidden polite live region that updates on every step (#1263).

### Upgrade notes

- Three migrations: `Version20261113160000` creates `content_language_state` and `content_snapshot` (no data written), `Version20261113170000` adds `idx_content_snapshot_slug` (#1237), and `Version20261113180000` creates `content_setting` and `content_upgrade_item` and, when the installation already has pages, writes one `content.model=markdown` row so pages keep rendering Markdown until `--commit`. Language states are additive. A Page without state rows keeps its post-level status and renders exactly as before; its first language change writes the derived states of all its languages (R-32-82) in one transaction. The scheduler worker must run (it promotes scheduled languages every minute). A build-out that withholds publication from editors must also withhold `content.publish` next to `blog.publish`.
- Rollback after the first language change: once any language state of a Page or post has been changed, undo the upgrade by restoring the pre-upgrade backup, not by reverting the code (v2.1.4) or dropping `content_language_state` and `content_snapshot`. Without the state rows the live rows are authoritative again, so unpublished draft text and non-public languages of such a Page or post become public.
- Operators of staging and production stacks: back up by hand with `bin/backup.sh --container` (not from the host user); archives of `make migrate` now land in the php container's `data` volume (`/var/www/html/backend/var/data/backups`), like the CD deploys. Dev keeps host backups in `docker-data/backups`. `bin/env-check.sh --sync` now also repairs an `.env` that still holds keys the template dropped.
- Content model upgrade: installations that already have pages keep rendering Markdown until you run `make content-upgrade ARGS=--dry-run`, then `make content-upgrade` (it takes a verified `bin/backup.sh --container` backup first, or refuses; `--skip-backup` only for a copy) and `make content-upgrade ARGS=--commit`. `bin/starter-update.sh vX.Y.Z` prints the dry run and asks before converting and before the commit. Until the commit `make content-upgrade ARGS=--rollback` undoes the staging; after the commit a rollback is the restore of the pre-upgrade backup, and edits made after the commit are lost by a restore. For this release the public API serves `bodyHtml` next to `blocks`; `bodyHtml` is removed in v2.3.0 (#1238).
- A declared but unreleased by-key document (`GET /api/media/files/by-key/{key}`) now answers 200 with an empty `url` instead of 404; an undeclared key stays 404 (#1233).

## [2.1.4] - 2026-11-13

Patch release for build-outs: with `CI_JOB_IMAGE=true` the E2E jobs, the smoke job included, run in the prebuilt job image and skip the apt install of the Chromium libraries (#1241).

### Fixed

- The E2E shards and the E2E smoke job use the prebuilt job image when the repository variable `CI_JOB_IMAGE` is `true` and then skip `playwright install-deps`, which ran over apt on every run and could use up the whole 10-minute smoke budget on a stalled mirror. Without the variable the apt step now has a hard deadline (two attempts of 150 s) and fails with a message that names the variable (#1241).

### Upgrade notes

- Set the repository variable `CI_JOB_IMAGE=true` (the image `<registry>/bassix/basic-ci:783e3c95dafb` must exist on the runner hosts, see `docs/ci.md` "Job image") to get the fast E2E path: no apt install of the Chromium libraries, so `Frontend · E2E smoke` and the shards fit their budgets. Without it the old path stays, with a deadline on the apt step.

## [2.1.3] - 2026-11-13

Patch release for build-outs: starter tests follow the documented build-out options and tokens, and `SITE_FOOTER` and `SITE_THEME_OPTIONS` in the new `shell.ts` set the footer slots and the light-only pin without touching starter files (#1225).

This release adds the build-out path `frontend/libs/project/shell.ts`; bin/starter-update.sh creates it and your own `site.ts` is not touched, so nothing has to be done.

### Added

- SITE_FOOTER in `frontend/libs/project/shell.ts` sets the footer slots (quick links, claim, bottom bar) of the public app next to SITE_HEADER; the default is the empty starter options (#1225).
- SITE_THEME_OPTIONS in `frontend/libs/project/shell.ts` sets the light-only scheme pin passed to `provideTheme` (default: no pin), so a build-out does not edit the starter-owned app config (#1225).

### Fixed

- Starter tests follow the options and tokens of a build-out: the SSR theme suite follows `appearance: false` and the light-scheme pin, the theme preview and admin settings specs no longer assume a mid-tone primary, and the style guide breakpoints spec reads the logo height, column and gutter of the tokens when they differ from the starter. The starter keeps asserting its own values; the build-out conformance profile now carries these values (#1225).

## [2.1.2] - 2026-11-13

Patch release for build-outs: the build-out E2E smoke loads its content set non-interactively (#1219).

### Fixed

- The build-out E2E smoke job loads its content set (`CI_E2E_CONTENT_SET`) non-interactively: `e2e-smoke-settings.sh load` passes `--force` to `bin/demo.sh`, so the import no longer stops with "Import not confirmed" after `app:seed` (#1219).

## [2.1.1] - 2026-11-13

Patch release for build-outs: a set owns the images it created, so `--overwrite` can replace keyed images that only project code pages use (#1215).

### Fixed

- A keyed image that a set created (for example one a project home code page reads only by key) is replaced by `app:fixtures <set> --overwrite` instead of stopping with "does not belong to this set"; the set now records a receipt per image it creates. Media an editor uploaded under the key stays protected (#1215).

### Upgrade notes

- Set images created before v2.1.1 carry no receipt: if `--overwrite` still stops with "does not belong to this set" for such an image, take a backup, delete that image once in the media library and run `app:fixtures <set> --overwrite` again; it is then recreated with a receipt (#1215).

## [2.1.0] - 2026-11-13

Build-out readiness: a designed client build-out can be made without forking the starter (header, footer, hero, page head, contact sidebar and token options, content blocks with a project block extension point, a conformance gate and an E2E smoke for build-outs, operation behind an outer TLS proxy).

This release changes build-out paths: `design/tokens.json`, `design/tokens.report.md`, `frontend/libs/project/blocks/index.ts`. bin/starter-update.sh takes them over where the build-out did not modify them and lists a conflict where it did.

### Added

- Content blocks (package 1): a Page holds an ordered list of blocks from a fixed catalog (`text`, `image`) with one shared structure and texts per language, stored in `content_block` and `content_block_text`. `PagePublic.content.blocks` carries a positive allowlist of each block next to `bodyHtml` (kept for one release), and `bx-blocks` renders it through design-system components. A build-out registers its own block types (`x-*`) with a PHP class in `backend/src/Project/` and `provideBlockComponents` in `frontend/libs/project/blocks/` (#936).
- Media: originals are stored as readable `original.<ext>` files with a strict `record.json` per asset, deletes leave a tombstone, and `app:media:storage-check [--repair]` finds and repairs drift between the volume and the database without ever deleting a row or an un-tombstoned directory (#937).
- Insights: cookieless, aggregate-only website usage statistics on the admin dashboard (visitors, page views, top pages, referrer host names and pages not found for the last 7 or 30 days, as a chart or a table; `insights.visitors` for administrators and editorial staff). The public app counts a page with `POST /api/telemetry` (closed schema, nginx body and rate limit, `Sec-GPC` and `DNT` honoured, bots ignored); the daily salt and the visitor pseudonyms live in the cache pool `insights.dedupe` only and are pruned during the day, and only per-day counters (`insights_daily`) are stored, folded and deleted after 400 days by a daily task. **Off by default**: the public app sends no request and the shipped privacy templates are unchanged (#973).
- Build-out conformance (#1146): `make build-out-conformance` creates a build-out from the checkout the way the simulation does, customises it (five languages, one theme with own brand colours, labels and accent font, a contact form extension with attachment limits, an OpenAPI export, a content set) and runs the starter suites in it (PHPUnit on SQLite, Jest, tools tests, `ssr:smoke`, `ssr:locales`, the critical shell suites) plus leak checks of starter defaults. CI job "Build-out · Conformance" runs nightly, on PRs to `main` and manually (optional for now), never on a PR to `develop`.
- Contact attachments: a build-out can allow `xlsx`, `docx`, `dwg` and `dxf` besides `pdf` in `app.contact.attachments.types`, each with its own content check (OOXML ZIP structure with zip-bomb limits, no macros, embedded objects or external links; DWG and DXF headers); the form's `accept` list follows the configured types (#1160)
- Build-out header and footer options, all opt-in with the starter default unchanged: a header `claim` and a `two-row` layout, an `inline` language switch (`DE | EN | FR`), `appearance: false`, a light-only scheme pin (`provideTheme(theme, { scheme: 'light' })`), footer slots (quick links, claim, bottom bar) and system routes by key in content-set navigation (#1162).
- Hero and page head for designed build-outs: `HeroSection` takes optional `eyebrow` and `badge` slots and a `checklist` input (lines with an icon), the page head a `tone: 'dark'` variant with an eyebrow slot and breadcrumbs on the dark band; new surface roles `band-muted` and `band-dark` with their on-colours, every pair in the contrast check; the default output is unchanged (#1163)
- Contact page options for build-outs, both off by default so that the starter page is unchanged: a `CONTACT_SIDEBAR` slot (a project component beside the form from the large breakpoint, below it on narrow screens, after the form in the DOM) and `span: 1` on a `ContactFormField` for two columns of extra fields on wide screens (#1164).
- Optional token gaps of a designed build-out, all defaulting to today's look: button size tokens (`button.sm|md|lg`), a tinted shadow colour (`themes.<id>.shadow`), a page frame (`layout.frame`), fractional type steps with `stepMobile` and `layout.sectionGapMd`; documented in `docs/extension-points.md` (#1165)
- CI: the opt-in E2E smoke job runs in build-outs: `CI_E2E_SMOKE_SCOPE=project` limits it to the `@smoke` specs of `frontend/libs/project/e2e`, `CI_E2E_CONTENT_SET=<set>` loads a content set (`bin/demo.sh --native --no-accounts`) into the E2E stack; both fail closed on a bad value (#1171).
- A stack can run behind an outer TLS proxy: `APP_TRUSTED_ORIGINS` is passed in every mode from `.env`, the optional `CADDY_TRUSTED_PROXIES` lets Caddy take the visitor address from the proxy's `X-Forwarded-For` (so rate limits are per visitor), and `ROBOTS_NOINDEX` sends `X-Robots-Tag: noindex, nofollow` (default on for dev and staging, off for production). `docs/operations.md` gains "Behind an outer TLS proxy" (#1201).

### Changed

- Plan: newsletter module planned for v3.0.0 (#1018).
- CI: the E2E journeys home, contact, admin sign-in, publish a Page and media upload carry the tag `@smoke`, and an opt-in job `Frontend · E2E smoke` (`CI_E2E_SMOKE=true`) runs them on a PR to `develop`; the job `Pipeline · Budget` warns when a PR run needs more than five minutes (#1057).
- `bin/starter-update.sh` accepts any `starter/update-*` branch, so a second starter tag is adopted on the still-open update branch; `main` and `develop` stay refused (#1123).
- CI: the build-out conformance job skips its steps only on an explicit build-out result (#1146).
- The CI job image is built on the runner hosts (`bin/ci-image.sh build-hosts`, hosts from `CI_IMAGE_HOSTS`) instead of a registry; `publish` and the `docker login` are removed (#1147).
- `/api/health` reports the git HEAD of the mounted checkout in dev mode when it is readable (fallback `dev`); prod keeps the build commit (#1152).
- Admin media: the pagination sits apart from the grid (spacing and a divider), and from 1024 px up the folder tree stays in view below the header and scrolls on its own; the navigator is its own component (#1192).

### Fixed

- Backups: a renamed project prunes only its own prefix and never `basic-backup-*` archives, so a starter sharing `BACKUP_DIR` keeps them; `make setup` names the possibly orphaned Compose project without a removal command; `bin/project-env.sh` rewrites `102NN` only in port and URL keys, never in secrets; `GITEA_USER` is documented (#1049).
- Navigation: the chevron next to a linked menu item is named "Open submenu" (translated in all seven languages) instead of repeating the link text (#1101).
- Media: the admin gallery retries a retryable 503 of the folder-subtree listing once, after the `Retry-After` wait, instead of showing a load error (#1101).
- Outbox: the list resolves the enquiry links of a page in two queries instead of two per row (#1101).
- SSR: a stop signal that only meets answered keep-alive connections at the bound no longer logs "cut off" and exits 0 (#1101).
- Tooling: `bin/env-check.sh` names the keys a newer `.env.dist` added and `--sync` adds them after backing up `.env`; no value is printed (#1101).
- The contact request card in the admin stays pinned beside a long message only while it fits the viewport; a taller card scrolls with the page, without an inner scroll (#1101).
- A missing or invalid `design/tokens.email.json` now fails mails under the reason `mail_tokens_invalid` (the log names the offending token and its rule) instead of `snapshot_unavailable`; `make doctor` checks the file, `yarn tokens:build` refuses font names and radii the mail runtime would reject, and the validation patterns no longer accept a trailing newline (#1137)
- `bin/starter-init.sh` sets `SITE_NAME` in `frontend/libs/project/site.ts` to the project name, and `bin/starter-check.sh` warns while an initialised build-out still has `'basic'` (#1155).
- Contact attachments with long Office MIME types (xlsx, docx) no longer answer 500 on MariaDB and PostgreSQL: the `mime` column is widened to 255 (#1187).
- In `DOCKER_MODE=dev` the admin works out of the box: `NGINX_ADMIN_MODE` is empty in `.env.dist` and the Docker scripts derive `dev` for dev mode and `static` otherwise; an explicit value still wins, and `bin/docker-up.sh` warns when dev mode serves the static admin without a build (#1193).

### Security

- The internal media listener (8082) of the Docker nginx now has a per-client connection cap (429 beyond 200 concurrent requests); the dashboard summary endpoints document their 401 and 403 answers.
- Caddy trusts no outer proxy by default; `CADDY_TRUSTED_PROXIES` lists the only peers whose `X-Forwarded-For` counts, the right-most unlisted address is the client, the forwarded port counts only from a listed proxy, and nginx still accepts a single address from Caddy only. `APP_TRUSTED_ORIGINS` is empty unless the operator sets it, and production never sends noindex by default (#1201).

### Upgrade notes

- Media originals (#937): after the update, run `bin/console app:media:storage-check` once (read-only; it compares records, originals and tombstones with the database). Existing originals keep working; `--repair` renames legacy originals to `original.<ext>` and rewrites the records, and needs `--force` in production. Take a backup first.
- Content blocks add the tables `content_block` and `content_block_text` (additive migration) and the file `frontend/libs/project/blocks/index.ts` (empty by default, build-out owned); the public app config imports it. Existing pages keep their Markdown body and render as before; nothing is converted (#936).
- Usage statistics are off. To switch them on, add the privacy text of `docs/insights-privacy-text.md` to the project override of the privacy policy in every published language, then set `app.insights.enabled: true` in `config/project/services.yaml`. A new migration creates the table `insights_daily` (#973).
- Since v2.0.1, a renamed stack pruned legacy `basic-backup-*` archives under its retention. From now on it leaves them alone and reports their number. An operator who wants them gone removes them by hand from the stack's own `BACKUP_DIR` after checking that they are not another stack's (for example, the starter's in a shared folder) (#1049)
- Core port `MailSourceLinks::contactRequestId()` is now `contactRequestIds(array $sources)` (one batched read for a page of mails); `ContactRequests` gains `existingIds()` and `ContactReplies` gains `contactIds()`. A build-out that implements or calls them must adopt the new signatures (#1101).
- Build-outs: the mail partial `styles.css` became `styles.twig`; rename an override or include of `backend/templates/project/mail/_partials/styles.css` accordingly (#1137)
- `app.contact.attachments.types` now accepts only the starter allowlist (`pdf`, `xlsx`, `docx`, `dwg`, `dxf`); any other entry fails the container build with a clear message instead of being dropped silently. Build-outs that enable more types also list them in `CONTACT_ATTACHMENTS` of the frontend (#1160)
- An existing `.env` with `NGINX_ADMIN_MODE=static` used in `DOCKER_MODE=dev` keeps serving an empty admin (404): clear the value or set `NGINX_ADMIN_MODE=dev`. `.env` files are not rewritten; `make dev` prints a warning (#1193).
- `.env.dist` ends with the new keys `APP_TRUSTED_ORIGINS`, `CADDY_TRUSTED_PROXIES` and `ROBOTS_NOINDEX` (all empty). Run `bin/env-check.sh --sync` to append them; behaviour is unchanged until you set them, except that `DOCKER_MODE=dev` and `staging` now send `X-Robots-Tag: noindex, nofollow` through Caddy (set `ROBOTS_NOINDEX=0` to opt out) (#1201).

## [2.0.12] - 2026-11-13

Patch release for build-outs: a supported way to clear or set the home designation on an existing database (#1181).

### Fixed

- Added the console command `app:settings:home` (print, `--clear`, `--page <uuid>`, `--dry-run`) and `"home": null` in a demo set (clears the home designation with `--overwrite`), so an existing database can move from a managed home to a project home code page (#1181).

### Upgrade notes

- A build-out that replaces its managed start page by a project home code page runs `app:settings:home --clear` once per existing database (or loads its set with `"home": null` and `--overwrite`); see `docs/extension-points.md` (#1181).

## [2.0.11] - 2026-11-13

Hotfix for build-outs with their own home page: a media-keys file no longer breaks the backend, a declared media key without a released image answers without an error, and the SSR smoke test follows a project home and a header without account entry.

This release changes build-out paths: `backend/config/project/README.md`. bin/starter-update.sh takes them over where the build-out did not modify them and lists a conflict where it did.

### Fixed

- A build-out can declare its media keys in `backend/config/project/media-keys.yaml` again: the Kernel no longer loads that data file as container configuration, so the backend boots (#1170).
- `GET /api/media/by-key/{key}` answers 200 with an empty `variants` list for a declared key without a released image, instead of a 404 that the browser logs as a console error; an undeclared key stays 404. `bx-picture` renders nothing for it (#1170).
- The SSR smoke test asserts the starter start page (sign-in tile, titles, texts) only while the starter start page is the home; a build-out with its own home page keeps the generic checks (#1170).
- The SSR smoke test follows `SITE_HEADER.account`: it asserts the account entry with its sign-in link while it is on and its absence while it is off (#1170).

### Upgrade notes

- Build-outs that call `GET /api/media/by-key/{key}` themselves: a declared key without a released image now answers 200 with `variants: []` and `alt: ""` instead of 404. `bx-picture` needs no change; a project that created `config/project/media-keys.yaml` as a workaround under another name may move it back (#1170).

## [2.0.10] - 2026-11-13

Hotfix for build-outs: starter tests no longer depend on the build-out's site name, and the backup retention no longer keeps an archive too many.

### Fixed

- Backup retention no longer skips an archive of ours when the manifest check races with `grep -q` under pipefail (#1151).
- The test environment pins `app.site_name` to the starter value, so a build-out that sets its own site name keeps the starter tests green (#1154).

## [2.0.9] - 2026-11-13

Hotfix for build-outs: the generated index.html keeps its head intact when a build-out declares fewer themes.

### Fixed

- The generated `index.html` of the website and the admin keeps its head intact when a build-out declares fewer themes: the font block was cut at offsets taken before the theme list was shortened, so the start of the favicon links ended up as text at the top of every page (#1149).

## [2.0.8] - 2026-11-13

Hotfix for build-outs: a fresh installation no longer seeds the starter's theme colours over the build-out's design tokens, existing installations can reset them, and the logo text follows the site name.

### Fixed

- A fresh installation no longer seeds the starter theme colours (`#0f766e`, `#b45309`, `#4f46e5`): the theme seeds stay NULL, so the design tokens of the build-out decide the site colours and the colours of every mail. The logo and the brand banner take the site name as their accessible name instead of the literal `basic` (#1143).

### Upgrade notes

- A stack whose settings row was seeded before this release still holds the starter theme colours and overrides the build-out brand on the site and in mails. Run `bin/docker-exec.sh php bin/console app:settings:reset-starter-theme --dry-run` and then without `--dry-run` once after the update. It sets a theme seed back to NULL only where it still equals the exact old default (`#0f766e` primary, `#b45309` secondary, `#4f46e5` tertiary), keeps every colour an operator chose and touches no other field; nothing changes automatically (#1143).

## [2.0.7] - 2026-11-13

Hotfix for build-outs: when the home page or a managed page cannot be loaded, server-side rendering answers 503 instead of the starter start page.

### Fixed

- SSR no longer serves the starter start page with 200 when the site settings cannot be read (cold start, timeout, API error or 5xx): the start address and the legal pages answer 503 with `Retry-After` and `Cache-Control: no-store` and render the error state; the starter start page stays the answer where the settings are read (however slowly) and designate no home Page, and where the settings answer 404 (#1133).
- The mail branding test reads the fallback colour from the checkout's `design/tokens.email.json`, so it holds in a rebranded build-out (#1140).

## [2.0.6] - 2026-11-13

Hotfix for build-outs: the mails take their colours, font and shape from the build-out's e-mail tokens, the starter pins its attachment test limits, and two starter tests no longer depend on the build-out or on row order.

### Fixed

- E-mail templates take their colours, font stack, frame width and corner radius from the generated `design/tokens.email.json` instead of hard-coded starter values, so a build-out's brand reaches its mails; the starter's mails are unchanged apart from the font stack being written with the token's spacing and an escaped quote (#1132).
- The token test "tokens.email.json committed in sync" emits from the `design/tokens.json` of the checkout, so it holds in a rebranded build-out; starter values stay asserted against `tokens.default.json` (#1132).
- The starter's test pins (`backend/config/pins/test.yaml`) also fix `app.contact.attachments` (2 files, 64 KiB), so a build-out's own attachment settings no longer break the starter tests and it needs no `when@test` block; the typed contact fields example in the docs no longer uses colliding Transloco keys (#1129).

### Upgrade notes

- Build-outs: run `yarn tokens:build` and commit `design/tokens.email.json` with the brand; the mail templates read it at render time (the production image now ships it as `design/tokens.email.json` next to `backend/`, the dev overlays mount it). Overrides under `backend/templates/project/mail/` may use `mail.colors.*`, `mail.fontFamily`, `mail.width` and `mail.radius` (#1132).

## [2.0.5] - 2026-11-13

Hotfix for build-outs: starter tests no longer see a build-out's contact form extensions, the API contract test compares against a spec file owned by the build-out, and the SSR smoke test works for one, two or seven public languages.

### Fixed

- `frontend/tools/ssr-smoke.test.mjs` works for one, two or seven public languages; cases that need a second language are skipped with a stated reason (#1128).
- Starter contact tests run without the contact form extensions of a build-out, and the OpenAPI drift test compares a build-out against its own export `docs/project/api/openapi.json` instead of the starter file (#1129).

### Upgrade notes

- Every build-out commits its OpenAPI export as `docs/project/api/openapi.json` (`php bin/console api:openapi:export --output=../docs/project/api/openapi.json` in `backend/`); `OpenApiTest` compares against it whenever `.starter.lock` exists, whether or not the build-out adds contact fields (#1129).

## [2.0.4] - 2026-11-13

Hotfix for build-outs: the starter tests follow the build-out's configured languages and design tokens, and the build-out simulation runs only in the starter itself.

### Fixed

- The SSR smoke test follows the configured languages and default of `site.ts`, and the build-out simulation skips itself in an initialised build-out, so the starter tests stay green in a build-out (#1122).
- The starter tests that assert the starter's themes, brand labels and fonts read the starter default tokens, and the ones that read the checkout derive them from `design/tokens.json`, so a build-out with one theme, brand labels and an accent font stays green (#1126).

## [2.0.3] - 2026-11-13

Build-out patch for the first customer project: project-request contact fields with optional PDF attachments, calls to action, media-library images and documents on code pages, themes limited to the build-out brand, and a starter update that adopts changed build-out paths and checks the boundary offline.

This release changes build-out paths: `frontend/libs/project/site.spec.ts`. bin/starter-update.sh takes them over where the build-out did not modify them and lists a conflict where it did.

### Added

- Ordinary documents in the media library (#938): a PDF (20 MiB) is checked by content (`DocumentCheck`), stored unchanged and private, released and revoked like an image, and delivered only as a download (`attachment`, `nosniff`, CSP `default-src 'none'; sandbox`) with the same authorisation, HEAD, Range and validator coverage as images. `GET /api/media/files/by-key/{key}` and `<bx-file-link key="...">` link a released document of a declared `kind: document` key. Upload, tile, viewer and details of the admin handle documents; no inline preview yet.
- Contact forms for project requests (#1025): a build-out declares extra fields as `text`, `textarea`, `tel`, `email`, `select` or `radio` (`TypedContactFormExtension`, `ContactExtraField`; options with translated labels), the form renders them with the existing components, also without JavaScript, and the server validates choices against the allowlist and lengths and formats by type. `?product=facades&type=technical` prefills fields that allow it, only with valid values. The operator notification lists the extra values labelled and escaped; they never reach a header or recipient.
- Calls to action for build-outs (#1026): `provideHeaderOptions({ cta: { labelKey, path, query } })` adds a highlighted header button (desktop bar and mobile menu); managed content may link to site paths (`[Contact](/en/contact)`) and show a link as a button with the title `button` or `button secondary`. Only `/path` and `https://` targets and the two button classes survive the sanitiser (R-95-70). Operator-set header button and extra actions in the contact band are follow-ups.
- Contact: optional file attachments on contact requests (PDF, off by default; count, size and types per build-out in `app.contact.attachments`). A separate upload step returns single-use tokens that the unchanged JSON submission names; files are private, deleted with the request, listed and downloadable by staff with `contact.read`, and named (escaped, never as a mail attachment) in the operator mail. New Core edge Contact to the document content check of Media; nginx admits 21m on `/api/contact/attachments` (#1027).
- Code pages show media-library images (#1028, R-35-31): `bx-picture` renders the released WebP renditions of a media key with `srcset`/`sizes`, alt text in the current language and `priority` for the first image; `HeroSection` has a `background` slot with a scrim and `Tile` a `media` slot; build-outs declare keys in `backend/config/project/media-keys.yaml`, content sets can provide them (gallery `key`), and `GET /api/media/by-key/{key}` serves only declared, released images.
- Read-only security self-check `bin/security-audit.sh` (private repositories, closed registration, repository-scoped deploy runner, deploy secrets only on repository level, read-only deploy keys, branch protection, secret scan, local file modes) with `--json` evidence and `docs/security-audit.md` (#1038).
- `app:settings:sync-locales [--dry-run]` aligns `locales` and `default_locale` of an existing settings row with `app.locales` / `app.default_locale` and changes nothing else; the parameter `app.site_name` sets the site name of a fresh installation (#1094).
- A build-out declares which themes it ships: `design/tokens.json` needs `basic` only, and `indigo`, `terracotta` and `sunset` may be deleted. Undeclared themes are not built, checked, emitted or offered; the theme switcher disappears with a single theme and a stored preference for a removed theme falls back to the default. Every declared theme still passes every contrast pair (#1099).
- `color.brandLabels` names the two brand slots in the style guide instead of "Brand orange" and "Brand blue", and `font.accent` is an optional third font family (self-hosted through `brand.json`, used as `font-accent`); both change nothing for the starter's own tokens (#1099).

### Changed

- CI: the notice jobs `deploy-dev-disabled` and `release-disabled` run on `ubuntu-latest` instead of the host-socket runner, so build-outs without deploy variables finish green; the runner scopes and the build-out deploy-runner steps are documented in `docs/ci.md` (#1059).
- CI: a prebuilt job image (`docker/ci/`, `bin/ci-image.sh`, #1067) replaces the per-job installation of git, PHP extensions, Node, Composer and the self-test tools, which took 0.3 to 5 minutes depending on runner load. The setup scripts skip all work when the tools are present. The image is used when the repository variable `CI_JOB_IMAGE` is `true`, after the Product Owner has published it (`docs/ci.md`, "Job image"); until then the jobs run on the stock images as before.
- Release: pull requests add a changelog fragment `changelog.d/<issue>.<type>.md` instead of editing `CHANGELOG.md`, so concurrent pull requests no longer conflict on it; `bin/changelog-assemble.sh vX.Y.Z` writes the dated section at the release cut, and `bin/check/changelog-fragment.sh` warns about a missing fragment or a direct edit (#1075).
- Starter: tests and docs use neutral example names (`acme-shop`) instead of a customer name; `bin/check/customer-names.sh` (run by `secret-scan`) fails on any name listed in the ignored private file `.customer-names.local` and is a no-op without it. The released 2.0.1 summary lost its customer name too (#1078).

### Fixed

- Media: a folder-subtree listing is read under a structural-revision fence, so a folder move that commits during the read can no longer mix two tree states in one page; after bounded retries the server answers 503 with `Retry-After` (#929).
- Admin Content: the kind and not-placed filters now run in the query before the 5000-row cap, structure row states load every page of the content list, and the unused blog list and embedded editor mode are removed (#959).
- Escape closes a header submenu that was opened by hovering, wherever the focus is; the e2e helpers send the admin `Origin` header again (#965).
- Security audit derives its targets from the checkout (own repository from `.env` or the origin remote); further repositories, organisations and deploy labels come from the environment or the ignored `.security-audit.local` (#1038).
- Starter: `bin/ensure-role-accounts.sh` derives the dev/stage/local-docker stack from the project (`--stack`, `DEPLOY_STACK_<ENV>` or the `.env` `APP_NAME`) instead of the starter's `basic-dev_php`/`basic-stage_php`; with nothing configured, or with a `basic-*` name outside the starter repository, it refuses (#1083).
- Build-out: `bin/starter-update.sh` adopts a release that changes build-out paths (`site.ts`, Project specs and READMEs) instead of rolling back with "build-out bytes changed". A path you did not modify takes the release version and the update report lists it; files that `starter-init` seeds (`seededPaths` in `.starter.json`, such as `README.md` and `.gitattributes`) always keep the build-out version and the release diff is reported; any other path both sides changed stops with a conflict list and a rollback, or stays yours with `--keep-build-out`. The release notes name the paths with "This release changes build-out paths" (#1089).
- Build-out: `bin/starter-check.sh` verifies the boundary offline against the starter commit recorded in `.starter.lock` (`upstreamCommit`), which the merge of the starter tag keeps in the build-out's own history. A build-out CI no longer needs a tag, an `upstream` remote, `STARTER_UPSTREAM_URL` or a credential for the private starter repository; a shallow clone fails with a clear message instead of `cannot resolve tag` (#1090).
- Narrowing the public languages in a build-out no longer turns the starter tests red: the backend test environment pins the starter languages (`backend/config/pins/test.yaml`), `SiteLanguagesConfigTest` reads the configured languages from the files, and the public translation loader and its specs follow `SITE_LOCALES` (#1091).
- The production bundles of the public and admin apps apply `SITE_LOCALES` and `SITE_DEFAULT_LOCALE` again: the bundler had dropped the start-up import (`sideEffects: false`), so the server still linked, routed and listed hreflang for all seven languages and pointed `x-default` at `/en`. `yarn ssr:locales` builds a five-language site and guards it (#1093).
- The SSR API listener (`docker/nginx/ssr-api.inc`, the default of `SSR_API_BASE_URL_DOCKER`) now serves `/api/navigation`, `/api/pages/<language>/...` and the public `/api/blog/...` reads (GET/HEAD only); before, a stack on the default value showed every page as not found. `bin/tests/nginx-edge.test.sh` derives the paths from the frontend API client (#1094).
- Runtime backups (deploy, `bin/demo.sh --fresh`, `app:fixtures`) are named `<APP_NAME>-backup-*`: the php container now receives `APP_NAME` and no longer falls back to `basic-backup-*`; older `basic-backup-*` archives stay in the retention (#1094).

### Upgrade notes

- `.starter.lock` gains `upstreamCommit`, the starter commit of `upstreamTag`: `starter-init.sh` and `starter-update.sh` write it. A build-out from before this release (for example on v2.0.2) keeps working because the guard finds the commit in the merge that adopted the tag; the next `bin/starter-update.sh` adds the field. Do not record it by hand ahead of an update; if the error asks for it, or after an update by an older script, run `git fetch upstream tag vX.Y.Z --no-tags && jq --arg c "$(git rev-parse 'vX.Y.Z^{commit}')" '.upstreamCommit = $c' .starter.lock >.starter.lock.new && mv .starter.lock.new .starter.lock` for the current `upstreamTag` and commit the lock. The build-out CI needs a full clone (the default checkout is one); do not set `STARTER_UPSTREAM_URL` (#1090).
- The first update to a release with this behaviour still runs your checkout's old `bin/starter-update.sh`. If the release notes say "This release changes build-out paths", merge the tag by hand (`git merge --no-ff vX.Y.Z`), set `upstreamTag` (and `upstreamCommit` if the lock has it) in `.starter.lock`, commit, and run `make migrate`, `yarn tokens:build` and `bin/starter-check.sh --overrides`; later updates use the new script (#1089).
- Build-outs that narrowed the public languages may delete `frontend/libs/project/i18n/<locale>/pages.json` of the disabled languages (for example `pl` and `es`): the public translation loader requests and bundles the project texts of `SITE_LOCALES` only. The backend tests ignore `app.locales` and `app.default_locale` of `config/project/services.yaml`; tests of your own that rely on them must set the parameters in their own kernel (#1091).
- A stack whose settings row was seeded before the build-out narrowed its languages (or changed the default) runs `bin/docker-exec.sh php bin/console app:settings:sync-locales --dry-run` and then without `--dry-run` once after the update; `app:seed` and `app:fixtures` never change an existing row. The site name of an existing row is changed in the admin settings (identity). A stack that pinned `SSR_API_BASE_URL_DOCKER=http://nginx` as a workaround may remove it (#1094).

## [2.0.2] - 2026-11-12

Hotfix: the release workflow works with a private repository. Contains 2.0.1, which was never deployed to Stage.

### Fixed

- Release: the credential helper of `release.yml` reads the job-level run token, so the release guard can read the tags of a private repository; v2.0.1 stopped there before the Stage deploy (#1080).

### Upgrade notes

- Build-outs adopt v2.0.2 instead of v2.0.1 (`bin/starter-update.sh v2.0.2`); the 2.0.1 upgrade notes apply.

## [2.0.1] - 2026-11-12

Build-out readiness for the first customer project and a pull request pipeline that finishes in minutes instead of over an hour.

### Added

- A build-out chooses the public languages and the default language in `frontend/libs/project/site.ts` (`SITE_LOCALES`, `SITE_DEFAULT_LOCALE`) and `app.locales` / `app.default_locale` in `backend/config/project/services.yaml`: switcher, redirects, hreflang, content editors and project text checks follow it; the starter keeps all seven languages with English (#1022).
- A build-out rebrands without touching starter files: any colours and self-hosted fonts in `design/tokens.json`, and its own fonts, logo image, favicons, manifest, banner and Material Symbols icons in `frontend/libs/project/brand/`; the token, font and brand guards check structure, contrast and licensing of whatever brand is configured instead of pinning the basic brand (#1021).
- Build-outs load their own content sets from `fixtures/project/<set>/` with the same loader, `bin/demo.sh` and `--fresh` flow as the starter's demo sets (a project set wins over a demo set of the same name), and a set can choose the home page (`"home"`, which must be a published, placed page). The demo loader moved from `backend/src/Project/Demo/` to `backend/src/Core/Fixtures/` (`App\Core\Fixtures`) so that build-outs receive loader fixes: after `bin/starter-update.sh`, delete a leftover `backend/src/Project/Demo/` (it is ignored meanwhile) and change own imports of `App\Project\Demo` (#1024).
- Build-outs add Playwright specs under `frontend/libs/project/e2e/`; `make e2e` and the CI shards run them through the `project` project without editing starter files (#1023).

### Changed

- CI: a pull request to `develop` finishes in minutes instead of about 80 (#1056). Frontend · E2E 1/2, E2E 2/2, the E2E report and Frontend · Visual no longer run for PRs to `develop`; they run for PRs to `main` (the release gate), nightly at 02:17 and on `workflow_dispatch`. The jobs of an area a PR does not touch end green in seconds (`.gitea/scripts/ci-scope.sh`, with the always-everything paths in `docs/ci.md`), Tooling · Tests runs only the shell self-tests the diff can affect, and the jobs no longer wait for each other. The required contexts of `develop` drop to nine; `main` keeps all fourteen. The weekly audit schedule became the nightly full run.
- CI: Tooling · Tests runs tiers on a PR to `develop` (#1057): the critical suites of `bin/tests/critical.txt` plus the suites affected by the diff, instead of all of them; the full set stays for PRs to `main`, nightly and manual runs.
- CI: Backend · Tests runs tiers on a PR to `develop` (#1057): the PHPUnit group `critical` plus the tests of the changed modules (`.gitea/scripts/backend-tests-scope.sh`); the full suite runs in parallel with ParaTest (`brianium/paratest`, a group `serial` for multi-process tests) and stays for PRs to `main`, nightly and `workflow_dispatch`. Guards check risk areas and time budgets, never a minimum test count (#1064).
- CI: the selected shell self-tests run in parallel (`xargs -P`, own `TMPDIR` and `HOME` per suite, buffered output; exclusive suites in `bin/tests/serial.txt`), and a missing or empty critical list fails open to the full set (#1057). Four cheap data-loss and secret suites join the critical list.
- Git: `CHANGELOG.md` merges with `merge=union` (`.gitattributes`), so concurrent pull requests no longer conflict on the [Unreleased] section (#1061).

### Fixed

- Deploys fail closed (#1033): `cd.yml` and `release.yml` deploy only when the repository sets `DEPLOY_ENABLED_DEV=true` / `DEPLOY_ENABLED_STAGE=true`, otherwise a notice job runs and nothing is contacted. `bin/deploy.sh` and `bin/deploy-host.sh` take the stack name and ports from `DEPLOY_STACK_<ENV>`, `DEPLOY_NGINX_PORT_<ENV>` and `DEPLOY_CADDY_PORT_<ENV>` and have no default; `basic-dev` and `basic-stage` are refused outside `bassix/basic`. Build-outs no longer risk resolving to the starter's environments.
- A second local stack (a build-out beside the starter on one machine) starts out of the box: its own port block, `EDGE_SUBNET`, backup prefix `<APP_NAME>-backup-*` and Gitea defaults are derived per project (#1030).
- Build-out contact fields no longer turn starter tests red, and a PHPUnit suite `Project` runs the build-out tests in `backend/tests/Project/` in `make check` and CI (#1047).
- CI: a failed cache restore of `frontend/node_modules` no longer fails a job, and the starter guard test and the media picker upload test no longer depend on the checkout or a response race (#1054).
- Admin: the media usage list follows the interface language (#1042), the group overview page has its section heading and an aligned card grid (#1043), and the contact detail names the enquiry in its title and breadcrumb (#1041).

### Upgrade notes

- Existing installations that deploy with these workflows must set repository variables before adopting this change, or their next deploy is skipped. The starter repository itself needs: `DEPLOY_ENABLED_DEV=true`, `DEPLOY_STACK_DEV=basic-dev`, `DEPLOY_NGINX_PORT_DEV=10200`, `DEPLOY_CADDY_PORT_DEV=10210`, `DEPLOY_ENABLED_STAGE=true`, `DEPLOY_STACK_STAGE=basic-stage`, `DEPLOY_NGINX_PORT_STAGE=20200`, `DEPLOY_CADDY_PORT_STAGE=20210`. Keep the variables repository-scoped (never organisation or instance level) and never rerun a build-out workflow run from before this change once deploy variables exist there. A build-out sets the same keys with its own stack names and ports only once it has its own targets (docs/cd.md).
- After `bin/starter-update.sh v2.0.1`, delete a leftover `backend/src/Project/Demo/` (ignored meanwhile) and change own imports of `App\Project\Demo` to `App\Core\Fixtures` (#1024).
- A build-out that narrows the languages sets them in both `frontend/libs/project/site.ts` and `backend/config/project/services.yaml`; `SiteLanguagesConfigTest` fails when they differ (#1022).

## [2.0.0] - 2026-11-12

Media and Unified Pages. The release is breaking for derived projects (renamed from v1.1.0, #760): one Pages structure replaces the separate Navigation and Categories areas, and there is **no legacy upgrade path** (#914). The media library, the mail and contact workspace, the Pages structure/content separation and a polishing round come with it.

### Breaking changes

- Unified Pages replaces Navigation and Blog/News Categories: managed pages, Groups and listing sections live in one Pages hierarchy with dynamic routes; Blog and News are listing sections in it (#914, #934). The old Navigation and Category data model and its admin areas are gone.
- No legacy data upgrade is provided (#914). Derived projects (build-outs) must either install fresh on v2.0.0 or move their navigation, category and page data by hand into the new Pages structure before adopting the release with `bin/starter-update.sh v2.0.0`. Back up before the update; the migration creates the new tables but does not convert old rows.
- Existing application and legal pages stay components; only managed editorial pages move into the Pages structure (#914).

### Added

- Pages: one hierarchy of pages and Groups with the name in the address, nested public addresses, Group redirect and overview, publication, and content search with filter chips (#914, #934).
- Pages: structure editing is separated from content editing, with Group settings and a public Group behaviour (#934).
- Media: upload queue, filename titles, metadata, search and sort, confirmed delete, detail panel, views and a website teaser (#765).
- Media: folders with bulk move and delete, and backup/restore round trip (#765). Folder subtree moves (#931) are in; the #929 follow-up moved to v2.1.0.
- Media: responsive Explorer, navigable image viewer, unified folder tree and image details, ordered multi-select picker (#896, #900, #907, #765).
- Media: responsive image previews delivered per size (#905); previews regenerated from retained originals (#906).
- Mail and contact workspace: encrypted mail account settings with SMTP verification and test mail, IMAP reply import, Sent filing, two-pane contact conversations, editable reply quotes and styled quotes (#883, #894, #901, #915, #921).
- Media: multi-select with bulk actions and an upload dock that does not make the list jump (#970, #986).
- Admin: dashboard with operational KPIs (#971, #980); grouped collapsible navigation with one route per settings area and badges (#968, #977); mail account settings moved into Settings (#947, #963); consistent dialogs, a shared action bar, users search and filters (#969, #978).
- Public site: editorial content page template with child-page cards and a CTA band (#990, #992); clickable parent menu items, hover submenus and a visitor list/grid choice (#972, #981).
- Public site: contact with its form, contact thanks, the legal pages, the not-found page and the Blog/News listing heads move onto the editorial design of the content page template (#996, #1000).
- Demo: web-agency demo set with a load command, overwrite, role accounts, Blog with expert articles, header order Leistungen, Ueber uns, Blog, News, Kontakt, and a Sommerfest gallery and an "Einblicke" gallery page under Ueber uns (#941, #962, #991, #993, #998, #1003).
- Demo: `bin/demo.sh --set web-agency --fresh` backs up, wipes, seeds and reloads an environment; without `--yes` it only prints what would be deleted (#985, #989). On deployments with named or foreign-owned volumes (CD dev, stage, production) it works through the php container, with a console probe before the backup (#994, #1001).
- Admin: the configured public timezone is applied (#882); the style guide has complete navigation and e-mail previews (#873, #748).
- Admin: Tags under Structure; a chip tag input suggests existing tags and creates new ones on save (names with the same slug become one tag, #1007, #1008); the teaser image block is always visible and the preview opens full-screen with a way back to editing (#997, #1002).
- Tooling (not part of the product): local-model workbench with images, demo content, translations and a minimal crew (#946, #951); MCR token and cost KPIs from Codex sessions and Claude subagent usage (#948).

### Changed

- Public header: header parent items on one baseline (#987, #988); a "More" menu for overflow items, restyled navigation and footer (#942).
- Blog editing focuses on content (#880); blog images, galleries, nested categories and tags, Atom feeds and scheduled publication from the pre-release work ship with this release (#797, #803, #813, #835, #855).
- Polishing round 1: collected small findings of the Pages, Media and Mail areas (#933).
- Deploy: the pre-migration backup runs in the PHP container so private media is readable (#775); E2E runs in two shards with consistent CI context names (#754).

### Fixed

- Docker: nginx re-resolves the PHP upstream after the container is recreated, bind directories are created, and mail is shown in the smtp4dev `Default` mailbox (#952).
- The media-coherence E2E opens a Blog post that is in a listing since Unified Pages (#943).
- Admin: the original enquiry is shown before the reply history (#911); mail and contact content boxes shown in full (#953, #961); Content/Structure editor defects (#967, #976).
- Native console keeps a relative `DOCKER_ENV_FILE` valid (developer tooling, #771, #1005).
- Frontend: SSR shutdown drains keep-alive connections and the skip link no longer covers the sidebar (#984).

### Operations and security

- Tooling: MCR token and cost KPIs, releases page from Gitea milestones (#948, #950, #966, #975, #983); automated independent review and guarded merge (#845, #871); docs, plan and skills slimmed to one current source (#935, #979).
- Binary limit raised to 2 MB per file for demo media (#941).

### Known limitations

- A strict Content Security Policy (nonce-based `script-src`) is deferred to v2.3.0 (#982).
- Fresh mode on a local stack does not yet compare the configured media and mail paths with the bound volume device (#1006).
- Tags are maintained in the admin (Structure → Tags, tag chips in the content editor) but are not yet shown on the public website (#1017).

### Migration

- Run the database migrations; they add the Pages and mail tables. Fresh installations need no further step. Stage needs the mail keys listed in [docs/release.md](docs/release.md#stage-mail-keys-checklist-for-the-v200-deploy).

## [1.0.1] - 2026-11-07

### Fixed

- The media upload rate limit counts only POST requests, so library lists and polls no longer cause "Too many requests" (#744).

## [1.0.0] - 2026-11-06

The stable starter: the website, contact, the admin area, legal documents with revisions, the mail footer, backup and restore, and the build-out of v0.5.0. On top of v0.5.0 it adds the second release candidate's fixes from the stakeholder's acceptance, the safe media pipeline with its admin library and upload, and the blog API. It was accepted by the stakeholder on the dev stack on 2026-11-06. From this release on, the planning-phase rules end.

### Added

- Media: safe image import and delivery (finfo plus decode, a conversion worker on an internal network, WebP variants, nginx allowlist; #687); the admin media API with list, search, edit, delete with usage check and backup/restore coverage (#698); authenticated upload with quota, disk reserve and safe error codes (#699); the admin media library and reusable picker (#688); a 20 MiB upload budget on the upload endpoint only (#711).
- Blog API: posts and categories with public and admin endpoints and blog permissions (#689); the pages follow in v1.2.0.
- Mail previews: the style guide shows the real server-rendered mails in a sandboxed frame (#697).

### Changed

- Sign-in backoff grows along Fibonacci minutes (#681, #683); guests are guarded from the admin, the style guide is admin-only, and saving shows a snackbar (#683).
- Mail look: the footer follows the website footer (operator, contact, legal links, small print) at 680 px with three columns and no mid-word breaks (#682, #697, #723). The contact confirmation carries the same footer with configured links only (decision #725, amends R-95-19). Links and the logo work on localhost and IP hosts through a dedicated validator for the configured public base URL (#723).
- Admin inbox cards label a subject-less excerpt as "Message" (#678).
- Tooling (not part of the product): Gitea auto-merge on an exact-head approval, a review dispatcher with cross-model routing and a binding fallback, branch protection that enforces the approval (decision #720), and the runbook `docs/runbooks/agent-operations.md` (#716); the Git and Gitea setup guide `docs/setup/git-gitea.md` (#717).
- Release chores (R-14-23): the repository history no longer contains the local agent settings `.claude/` and `.codex/` in any branch or tag (#387); `main` accepts changes only through pull requests, the planning-phase direct-push exceptions for plan and doc files are removed. The planned folding of plan adjustments into the initial commit was dropped by the stakeholder (2026-11-06); plan changes stay traceable as commits.
- Stage acceptance definition for v1.0.0 (`docs/qa/v1.0.0.md`, #673).
- Control room (not part of the product): LAN access with an explicit host allowlist and QA credentials switched off on any LAN exposure (#644); the current sprint stays visible while Gitea pagination is incomplete (#664).

### Migration

- Existing clones and forks must fetch with `git fetch --prune --force --tags origin` and reset their branches to the rewritten `origin/*`; every commit SHA changed with the history cleanup, the trees did not.

## [0.5.0] - 2026-11-06

Build-out and legal documents in the admin: operators can generate a customer project from the starter, adopt later starter releases without touching customer files and register template overrides, and administrators write, preview and publish the legal documents themselves. The contact inbox becomes a dense table, legal pages use the full column width, and `make check-fast`, `make check` and `make check-all` give fast and full checks.

### Added

- Build-out: [`.starter.json`](.starter.json) declares customer-owned paths, `bin/starter-check.sh` reports changes outside them against the adopted starter tag, and CI runs the Starter guard on pull requests (#582).
- Build-out: `bin/starter-init.sh <name> <target-remote>` creates a customer project from a release tag with separate `origin` and `upstream` remotes, a starter lock, merge attributes, project tokens and its own start and contact pages (#583).
- Build-out: `bin/starter-update.sh vX.Y.Z` adopts a starter release on its update branch, verifies that customer-owned files are byte-identical, updates the lock and runs migrations, token generation and the override report; failures before migration roll Git back, while failures from migration onward preserve the commit for recovery (#584).
- Build-out: `bin/starter-override.sh <core-path>` registers a Project copy of a Core template, and `bin/starter-check.sh --overrides [--yes]` reports upstream changes and records confirmation after review (#585).
- Build-out: [extension-point contracts and examples](docs/extension-points.md) distinguish implemented ports from missing ones; [UPGRADING.md](UPGRADING.md) covers initialization, ownership, overrides, updates and recovery (#586). Test-child proof of the extension points is scheduled for v1.1 and has not been performed.
- Admin: legal documents area with Markdown text, placeholders, preview, publish and a conflict message when someone else published meanwhile (#587, #575); the editor starts from the bundled template while a document has no revision yet (#658).
- Admin: staff accounts can be deleted under the `users.delete` right, with refusals for oneself and the last administrator and an audit entry (#592).
- Tooling: `make check-fast` checks only touched files in seconds, `make check` runs the touched areas and `make check-all` runs everything (#627, #628, #650).
- Tooling: Ollama helpers for translations, test data, CI log summaries and comment triage, with role files and rule lines (#632).
- Tooling: no new release while a reachable tag has no published Gitea release (#610).

### Changed

- Admin: the contact inbox is a dense table on desktop and labelled cards on phones (#588).
- Public: calmer, coherent layout of the contact page and its thanks page (#609); responsive footer, footer contacts link to the form (#613, #621).
- Public: legal pages show their running text at the full width of the main column (#626, #659).
- Starter: token ownership and extension contracts aligned (#647); `Operator` is closed and typed with one validation path for every writer (#570).
- Control room (MCR, not release-relevant): SQLite store for snapshots, events and history (#639); views aligned with live project evidence (#602).

### Fixed

- Password reset: obsolete queued reset mails are cancelled (#607).
- Admin: rights are checked on every parent route; spam-word rules come from one source in UI, fake and API (#594).

### Breaking

- No breaking changes are introduced by the build-out scripts. Customer projects must keep changes within the paths declared by `.starter.json`; local Core edits fail the guard.

### Migration

- Create new customer repositories with `bin/starter-init.sh`; a release tag must contain the build-out scripts and default pages. Existing forks with Core edits need to move customizations to supported Project extension points before adopting the guarded update workflow.
- Back up before updating, read every intervening release's upgrade notes, and use **merge commit** for `starter/update-vX.Y.Z` update PRs to preserve upstream ancestry. All other customer-project PRs remain squashed; see [UPGRADING.md](UPGRADING.md).
- Register template overrides with `bin/starter-override.sh <core-path>` to copy to the matching Project path and record `{project, core, checkedAt}`. After an update, run `bin/starter-check.sh --overrides` to review Core changes since `checkedAt` and advance it after terminal confirmation (`--yes` records the review without a prompt; without a terminal and without `--yes`, changed overrides stay unconfirmed). Changed overrides are notices, not failures.

## [0.4.0] - 2026-11-05

Legal documents, one theme and a safer way to operate: the website shows the terms and the legal pages from one core, the typeface and colours chosen in the admin apply on the website, in the admin and in the preview alike, every mail ends with the operator footer, and operators get a backup before every migration and a restore that proves it.

### Upgrade notes

- **Typeface.** The chosen typeface now takes effect. Installations whose demo data stored `system` show the system typeface after the update; choose *Typeface of the project* under Settings → Identity to return to Jost.
- **Public base URL.** `APP_PUBLIC_BASE_URL` in `.env` must be the address you actually open in the browser (for example `https://localhost:10210` for the Docker dev stack, as in `.env.dist`). The admin now talks to the real API in development too, and a mismatched value makes sign-in fail with 403.
- **Backup before migrations (P39).** `bin/backup.sh` runs before every migration on every deploy path (`bin/deploy.sh`, the CD workflows, `make migrate`); a missing script, a failed backup or an unusable archive stops the deploy before `doctrine:migrations:migrate` and the previous release is restored. Take one by hand with `bin/backup.sh` before updating a stack that you migrate yourself.
- **Restore (P40).** `bin/restore.sh <archive> --target <project>` restores an archive into an empty, isolated stack and proves the result (migration version, operator record, settings, staff accounts, a throwaway sign-in). It never restores into the stack the archive came from; see `docs/operations.md`.
- **Migrations.** One new migration (`Version20261105000100`, table `legal_revision`) runs on MariaDB, PostgreSQL and SQLite. The chain was proved on all three engines before the release: empty database, intermediate installations with data, an installation migrated by v0.3.3, `down()` and up again, unchanged column types.

### Added

- Website: the thanks page after the contact form shows the entries that were sent and lets the visitor print them; the contact entry in the header stays current there.
- Website and admin: terms and conditions exist as a template in every language and are served only while *Show terms and conditions* is switched on under Settings → Content; the footer links to them and the address answers "not found" while they are off.
- Website: legal pages at localized addresses with a sticky section index; the legal form and the country appear as localized names, table rows whose operator data is empty are left out, and the demo operator completes the legal notice.
- Website and admin: Italian joins the website, the admin and the mails, which now speak seven languages.
- Website: the page header takes options set once by the website (navigation alignment, account entry, logo variant, a focused header without navigation), keeps the account entry on phones and shows language and appearance in one compact row in the footer; the header logo sits in proportion and the phone menu button is a full touch target.
- Mail: every mail ends with the operator footer with company name and public contact data in the language of the mail, in the HTML and the text part.
- Backend: legal documents with revisions (imprint, privacy and terms per language, one live revision each) on all three databases, written by compare-and-set only; the public legal pages serve the published revision and keep the files in `content/legal/` as the source until a revision is published.
- Operations: `bin/backup.sh` writes one verified archive of the database and the media folders with a manifest for MariaDB, PostgreSQL and SQLite; `bin/restore.sh` restores it into an isolated stack.
- Style guide: the guide is built by six layers with one page per layer and component group, a generated component library that shows where each component is used, complete example forms for contact and sign-in in every state, the e-mails of each feature as the backend renders them, and every header option live at real size.

### Changed

- Website and admin: one theme contract for colours and typeface; the choice under Settings → Identity (project typeface, system or serif) applies to headings and body text on the website, already in the server-rendered page, in the admin and in the settings preview.
- Admin: every admin page has a layout mode (narrow forms, wide lists), every admin page starts on one shared content edge with a bounded gap beside the navigation, and at 4K the room beside a form is kept for adjacent context; rail labels appear on hover and focus; the success toast sits above the form action bar and no longer covers *Save*; sign-in and set-password forms work with password managers; the language chosen in the header is saved to the account and survives a reload.
- Website and admin: one language preference for both apps; "Open the website" in the admin keeps the admin language and the account entry of the website opens the admin in the language of the page, and the admin follows the website language until the language is changed in the profile.
- Website: switching "Show terms and conditions" on or off shows or hides the footer link after a reload, and an open tab no longer keeps the old state.
- Admin: the account page ("My profile") is rebuilt like the account settings of large products: a header with initials avatar, display name, e-mail and role, sections for profile, language and password and security in the form layout, one save bar, and a helpful empty state for the display name.
- Website: the contact thanks page sits in the page frame like every other page.
- Website: pages have localized addresses in every language, and the English addresses redirect to them with a permanent redirect (301).
- Admin: a dead password-reset link or an invalidated invitation shows "invalid or expired" at once, before the form; the link checks have a budget of their own and show a notice when it runs out instead of a generic error.
- Website: one page frame from phone to 4K; notes and the legal-notice preview keep the reading measure on wide screens.
- Backend: Settings is closed and every change goes through one validated operation per area; Contact, Identity and Mail read Site only through its immutable contracts (brand, contact rules, mail routing, public operator); encoded API paths answer with problem JSON; API errors carry the security headers.
- Developer: migrations use the DBAL schema API with an explicit-diff helper (`SchemaMigration`) on all three engines, with SQL exceptions that name the reason; the architecture gate enforces vendor and cross-context policies with negative fixtures; Codex can develop in a worktree while Claude reviews its pull requests.
- Developer tooling: no Git hooks any more (`make check-fast` and the checks of the touched areas run explicitly before a pull request, the full `make check` runs in CI); pull requests to `develop` test SQLite only, the pipeline runs in fail-fast stages and caches the compiled PHP extensions; the rule for binary files is one sentence (source and test material yes, runtime and generated data no, each file under 1 MB); Graphify gives every checkout a current code index (`make graphify`); the native and the Docker dev stacks have separate port defaults; the node dev container keeps all dev servers alive within its memory limit; the control room (MCR) is a separate app of the workspace.

### Fixed

- Admin: the Identity page no longer shows an internal text; the no-JavaScript contact notice reads as two sentences in every language; the JavaScript request shows only without JavaScript.
- Backend: the mail queue capacity is reported correctly and the PHP version is hidden from responses.
- Tooling: the HTTP acceptance collection never counts a failed write as green; the repository tidies itself after every merge; Jest specs no longer time out under CI load.

### Security

- Backend: Symfony 8.1.11 and the dependency refresh of 2026-11-04 are included (also released as 0.3.3); `composer audit` reports no advisories.
- Backend: error responses carry the security headers; the invitation and reset link checks have a budget of their own; a staff account cannot end up without a profile.

## [0.3.3] - 2026-11-04

Security update: Symfony 8.1.11 closes the Symfony security advisories of 2026-11-04.

### Security

- Backend: all `symfony/*` packages are updated within 8.1.* (framework-bundle 8.1.9 to 8.1.11, among them config, filesystem, html-sanitizer, http-client, http-foundation, http-kernel, routing, security-http, serializer, validator and yaml); `composer audit` reports no advisories (#533).

## [0.3.2] - 2026-11-01

The sign-in journey starts on the website: an account icon in the header, the addresses everybody tries, a signed-in menu, the language of the website on the sign-in pages and a way back.

### Added

- Website and admin: `GET /api/session` tells the website who is signed in, without a session for visitors; the new setting `account.headerLink` (area Identity, on by default) shows or hides the account entry of the header.
- Website: the header leads to sign-in with a silhouette icon and, once signed in, to a menu with the own account, the administration and sign-out, also in the mobile overlay (setting `account.headerLink`); `/login` and `/account` redirect to the admin, and the home tile "Admin" leads to sign-in.
- Admin: `/admin/login?lang=<locale>` opens the sign-in pages in that language and remembers it, the sign-in pages and the user menu lead back to the website, the identity settings can hide the account icon of the website header, and a required field no longer shows the error border before anybody typed or left it.

### Changed

- Password reset: the link is sealed in the mail queue like the invitation link; a reset mail still queued from before the update fails, and the person requests a new link.
- Deploy: a failed deployment prints the state, the health-check output and the last log lines of every service that is not running healthy before it rolls back, so the cause is in the job log.
- Tooling: `make tidy` (`bin/git-tidy.sh`), the last step of `bin/pr-merge.sh`, keeps `develop` and `main` current and removes local branches and clean worktrees that are verifiably merged; everything else stays and is named.

### Fixed

- Docker: the health check of the SSR server asks `/healthz` instead of rendering a page, so a slow API or a stopped nginx no longer stops a deployment.

## [0.3.1] - 2026-10-31

### Fixed

- Website: the server no longer waits for the site colours before it starts rendering; the request runs next to the page's own requests (at most 4 s). Since 0.3.0 the start page missed the 5 s health check while nginx was not up yet, so the stage and dev deployments rolled back.

## [0.3.0] - 2026-10-30

Admin access: staff sign in to the admin at `/admin/`, see only what their profile allows, and manage contact requests, operator and legal details, site settings and the team (invitations by e-mail, profiles, offboarding); forgotten passwords are reset by a single-use link.

### Added

- Staff accounts: `bin/console app:admin:create <email>` creates the first personal admin account (`active`, profile `ROLE_ADMIN`) and prints a generated password once; addresses are stored normalized (lowercase, Unicode NFC, without whitespace) and unique on all three databases, passwords as Argon2id hashes, and the permission catalog names the actions of the admin, editorial and contact service profiles.
- Admin: `/admin/` serves the admin app as a static build behind a content security policy without `unsafe-inline` (the request id as nonce); it takes the site name and colour seeds from `/api/site`, follows the browser language on the first visit and remembers a manual choice of the six languages independently of the website.
- Admin development: the admin dev server runs against fake admin APIs (sample data, delay, errors) behind the same contracts as the HTTP ones, starting with `GET /api/me`; the production build contains only the HTTP implementations and fails when a fake reaches it.
- Sign-in protections ahead of the login: `GET /api/forms/token` issues signed tokens for `login`, `forgot`, `reset` and `invite` (no minimum time, valid 2 hours, each only for its own form); every write to login, logout, `/api/me`, invitations, password recovery and `/api/admin/` is refused with 403 unless it is JSON from the site's own origin; the nginx `auth` limit covers invitation acceptance and the own password change, and the invitation and reset pages of the admin are never cached.
- Admin layout: every admin page sits in a control-room layout with a sidebar of 240 px that collapses to 64 px and remembers the state, a breadcrumb that follows the route, the page heading, language and theme switch and a user menu; below 1024 px the navigation opens as a modal drawer. The navigation shows only the areas the signed-in account's permissions allow (dashboard, contact requests, operator, settings, users); the areas show a placeholder until their pages arrive.
- Staff sign-in: `POST /api/login` opens a database-backed session (cookie `__Host-bx_session`, `Secure`, `HttpOnly`, `SameSite=Strict`, a new id at every login, 12 hours after the last request), `GET /api/me` returns the account with its permissions and `POST /api/logout` ends the session on the server; unknown, wrong, pending and deactivated sign-ins get the same answer, and a raised security version or a deactivation ends every session of the account at its next request on any PHP instance.
- Admin sign-in: `/admin/login` signs staff in with e-mail and password (honeypot and `login` form token, one neutral message for every refused sign-in, the wait of a rate limit) and returns them to the page they asked for (same-app paths only); every other admin page needs a session, and a page whose action the account lacks shows a "No access" notice under its address without loading its data. A session that ends on the server leads back to sign-in with a notice, sign-out ends the session, and the admin switches to the account's language after sign-in. In development the fake API signs in `admin@example.com` and `contact@example.com` with `fake-password`.
- Admin authorization: every operation under `/api/admin/` and `/api/me` declares one action of the permission catalog; being signed in grants nothing by itself, an account that is not active or whose profiles lack the action gets a 403 without data, and `docs/permissions.md` lists method, path, action and the allowed profiles, generated by `bin/console app:permissions:dump` and checked against the OpenAPI export.
- Sign-in limits: repeated failed sign-ins are slowed down per client, per account and client, per account from any client (20 failures an hour, then a block of 1, 5, 15 and at most 60 minutes, back to 1 minute after a quiet day) and for all accounts together (300 failures an hour); the answer is 429 with `Retry-After` for known and unknown addresses alike, and a broken limiter store refuses every sign-in with 503 instead of letting it through.
- Admin dashboard: the start page shows a card for what the account may act on: the five newest new contact requests with name, subject or first words and received time, linked to their detail (contact service and admin), the system status from `/api/health` as text and icon with database and mail queue (admin), and shortcuts to the permitted areas and the website; a card the account may not see is not shown and its data is never requested. In development the fake APIs add sample contact requests, a ready system status and `editorial@example.com`.
- Contact inbox API: the contact service and admins list contact requests by status with pages, totals and counts per status, read one with every field (reading changes nothing), and move it between `new`, `read` and `done`; admins delete requests and release a spam request, which then becomes `new` and gets its mails exactly once, however often or concurrently it is released.
- Staff self-service: `PATCH /api/me` changes only the own display name and language (any other member is refused with 422), `POST /api/me/change-password` checks the current password and the new one (8 to 128 characters, not listed by the Have I Been Pwned range API; an outage of that service is a repeatable 422 `password_check_unavailable`), ends every other session of the account while the current one continues with a new id, and sends a neutral notice in the account's language; `symfony/http-client` is now a runtime dependency.
- Admin contact inbox: `/admin/contact-requests` lists the requests in the folders new, read, done and spam with their counts (new first, 20 per page, folder and page in the address, every row opens with Tab and Enter); opening a new request marks it read with one explicit `PATCH`, the request page shows every field and form-extension field as plain text with its line breaks, the reply opens the person's mail program through a `mailto:` link with `Re: <subject>` and the quoted message, and "Mark as done" and "Reopen" change the status. Administrators delete a request or release a spam request for delivery, each after a confirmation; the contact service sees neither button. The skip link of the admin now stays on the page under `/admin/`.
- Invitation acceptance: `POST /api/invitations/accept` lets an invited staff member set the own password once with the link token (form token `invite`, same-origin JSON); the account becomes `active` without a session, address and profiles stay as invited, and an unknown, expired, revoked, used or outdated link answers the same 410 `link_invalid` without changing anything. Only a keyed hash of the token is stored, the account lock makes parallel acceptances and a racing revocation activate at most once, the password rules and a leaked-password outage leave the link usable, and more than 10 attempts an hour from one client are refused with 429.
- Admin operator: `/admin/operator` maintains all operator and legal details in one form with seven sections (company, people and roles with "same as owner", address, public contacts, internal recipients with add and remove, mail transport, legal details); required fields follow the rule matrix of `GET /api/admin/operator/rules` live by legal form, country and offering (the person responsible for content appears for editorial offerings), `PUT /api/admin/operator` saves and its 422 violations land on their fields with the first one focused; without `operator.write` the form is read-only, and leaving with unsaved changes asks first. The admin dev server answers from a fake until the backend endpoints arrive.
- Admin operator preview: the operator form shows the website footer and the legal notice with the unsaved details as visitors would see them, through `POST /api/admin/legal/preview` (public projection only, nothing stored, internal recipients and mail transport never appear); a required recipient list is satisfied by an address in any row.
- Admin password links: `/admin/forgot-password` asks for a reset link and shows the same neutral confirmation for every address; `/admin/reset-password?token=` and `/admin/invitation?token=` take the link token out of the address bar at once, fetch only the form token on opening, check 8 to 128 characters before sending, keep the input when the leak check is unreachable, show a neutral "request a new link" or "ask your administrator" page for a dead link and lead to the sign-in with a notice after the password is set (no session).
- Admin profile: "My profile" in the user menu opens `/admin/profile`, where staff change their display name and admin language through `PATCH /api/me` (the admin switches to the saved language at once) and their password with the current one (8 to 128 characters, kept input when the leak check is unreachable); the session stays and a notice says that every other session was signed out.
- Operator API: `GET` and `PUT /api/admin/operator` read and replace every operator field for admins only (internal recipients and mail transport included, never cached); the rule matrix `backend/config/operator-rules.yaml` decides by legal form, country and offering what is required and which conditional details are public, `GET /api/admin/operator/rules` hands it to the admin form, and the same matrix now drives the public release of `GET /api/operator` and the legal pages. A save is refused with field violations for missing duties, unknown countries, non-https websites, invalid addresses and CR or LF in any address, and with `invalid_request` for unknown members; `POST /api/admin/legal/preview` renders the public view and the legal notice of an unsaved draft without storing it.
- Admin users: `/admin/users` lists every staff account with its state as a text badge (pending, invitation expired, revoked or invalidated, delivery failed, active, deactivated), profiles, last sign-in and, while pending, the invitation expiry and mail delivery with a hint when the mail waits because no mail transport works; administrators invite staff with a deliberate profile choice (none preselected, a warning on Administration), invite again, revoke an invitation, change profiles (warning first that an open invitation dies, then "Invite again") and deactivate after a confirmation naming the person; a refusal that would leave no active administrator is explained and changes nothing.
- Settings admin API: `GET/PUT /api/admin/settings/identity|security|content` (`settings.<area>.read|write`, `ROLE_ADMIN`, no-store) read and replace one area each: site name, languages, theme seeds and font preset; anti-spam challenge, spam words and budgets; contact and legal switches. A member of another area is refused, bad values answer 422 with dotted field violations and store nothing; `/api/site` and the contact chain use the stored values with the next request, and every change is logged as `settings_changed` without values.
- Admin settings: `/admin/settings/identity|security|content` change site name and languages (the default language always stays active), the primary, secondary and tertiary colours and the typeface with a live light and dark preview from the token library that states the contrast of each colour on the page and every automatic contrast correction with its ratio before and after, the anti-spam challenge, spam words and budgets, and the contact and legal switches; each area loads and saves on its own (`GET`/`PUT /api/admin/settings/<area>`), is read-only without its write action and asks before unsaved changes are left; the admin runs against a fake until the backend endpoints exist.
- Style guide: the group "Admin variants" shows table header, form row, sidebar entry, the seven account and invitation states as text badges, profile choice, blocked action with its reason and the 403 notice, each in a light and a dark stage of the active theme, then the admin layout itself as the admin app uses it, with the deviations from the MCR styles and their reasons. The identity settings page shows the active logo with the site name next to the `app:media:import` hint.
- Password recovery: `POST /api/password/forgot` answers the same 202 for every address and mails an active account a reset link built from `APP_PUBLIC_BASE_URL` (valid 60 minutes, at most one per 15 minutes; the third request within 24 hours notifies the system recipients); `POST /api/password/reset` sets a new password once under the account lock, ends every session and every other open link of the account and sends a neutral notice; every dead link is the same 410 `link_invalid`. Limits: forgot 10 per client and 3 per address an hour, reset 5 per client an hour, closed when the limiter store fails; when the mail queue is full nothing is sent and the answer stays the same. Mails in six languages.
- Staff invitations: admins invite a colleague with `POST /api/admin/users/invitations` (address, optional name and language, exactly the chosen profiles); one transaction creates the `pending` account without a password, the invitation (valid 48 hours) and the invitation mail with a link from `APP_PUBLIC_BASE_URL` in six languages; an address in use is 409 and never changed. `POST /api/admin/users/{id}/invite` renews and `POST /api/admin/users/{id}/revoke-invitation` revokes, both killing earlier links at once; the mail worker cancels the queued mail of a dead invitation instead of sending it. `GET /api/admin/users` lists every account with status, profiles, last sign-in and the invitation state with expiry and delivery, for admins only; the security log records each invitation change with actor and target.
- Staff access: admins assign profiles with `PATCH /api/admin/users/{id}/profiles` and offboard with `POST /api/admin/users/{id}/deactivate`; both end every session and open link of the account at its next use (a pending invitation shows as invalidated and can be renewed), a deactivated account signs in like an unknown one, and a change that would leave no active admin is refused with 409 `last_admin`, also when two admins act at once. The security log records `profiles_changed` and `user_deactivated` with actor and target. `bin/console app:admin:create <email> --invite` creates the first admin as `pending` with an invitation mail instead of a password.
- Website colours and admin end to end: the website's server-rendered theme takes the colour seeds of the site settings (the site's default theme, both schemes, kept across a switch of scheme), so a primary colour saved in the admin shows on the website and in the admin after a reload (both read `/api/site`, which browsers may keep for a minute). The `e2e` job serves the admin production build behind its nonce CSP against the real API and proves the operator flow, spam release, operator and colour changes, every admin page in six languages and both schemes without CSP or axe findings, the sign-in abuse matrix, the identity mails in six languages with a project footer override, a leaked-password outage against a stub (`LEAKED_PASSWORDS_URL` now sets the range API) and a log run without passwords, session ids or link tokens; `docs/qa/v0.3.0.md` is the release test definition.

### Fixed

- Self-service: the notice of a password change shares the mail queue budget and admission lock with every other mail; a full queue keeps the new password and leaves only the notice out.
- Contact form: a short all-caps subject or name ("SEO", "QA T-16", "JD") no longer quarantines a real request without a mail; shouting counts only in a message of 20 or more capital letters and only together with a link.

## [0.2.0] - 2026-10-29

Contact: visitors write to the operator through a form that works with and without JavaScript; every request is checked against spam, stored once and mailed to the operator by a worker.

### Added

- Contact form: the contact page at `/{locale}/contact` with the operator's contact details and a form (name, e-mail, subject, message, consent) in six languages, errors at the field, a wait time after too many requests and a thanks page at `/{locale}/contact/thanks`; linked from the navigation and the start page tile. Without JavaScript the server-rendered form posts to `/contact` with the same checks, keeps the input on an error and names the wait.
- Contact requests: `POST /api/contact` validates a visitor's request, runs it through the anti-spam chain and stores it once as `new` or `spam`; a build-out can add form fields through `ContactFormExtensionInterface`, and spam entries are deleted after 30 days.
- The anti-spam chain for public forms: honeypot, signed token with a 3-second minimum time, rate limits of 5 per hour per client and 3 per e-mail address, the global budgets from the settings, a double-POST guard, a content heuristic (links, shouting, spam words from the settings) and an optional challenge switch; bots get the same answer as everyone else, and the contact form token is available to the server renderer.
- Mail delivery: every stored contact request is mailed to the operator's contact recipients in the visitor's language (the complete message as plain text, the visitor as `Reply-To`) through the base mail layout (HTML and text, six-language templates, build-out overrides per partial); with `contact.confirmation` on, the visitor gets a neutral confirmation at most once per address per 24 hours; spam, honeypot and limited requests send nothing.
- Worker: a worker container in every stack mode consumes the mail queue and the scheduler and sends each queued mail once, at most the configured number per hour (default 25), and purges failed mails after 90 days; the contact and anti-spam settings come with their default budgets (50 requests per hour, 250 queued, 25 mails per hour).
- Operations: `make doctor` checks the mail configuration (`MAILER_DSN`, the `MAIL_*` addresses, `MAIL_CLAIM_TIMEOUT`) with `app:mail:check` and names the variable, never a value; `GET /api/health` reports `queue: ok|degraded` against the queue budget; `docs/operations.md` lists SPF, DKIM and DMARC as checkpoints.

### Changed

- Pull requests into `main` (releases, hotfixes) and the back-merges into `develop` are merged with a merge commit; `bin/pr-merge.sh` picks the style by the base branch and `bin/gitea-bootstrap.sh` allows merge commits (squash stays the default for feature PRs).
- nginx forwards the published port of a direct request (`http://localhost:10200`) to PHP, so a same-origin form post on that port passes the origin check.

### Security

- Mail is delivered at least once and never silently lost: each mail is stored per recipient in the same transaction as its request, a rejected send is retried three times and then stays visible as failed until `messenger:failed:retry`, and a crash after SMTP acceptance leads to exactly one retry and then `unknown`; exactly-once is not guaranteed (`docs/security.md`).
- Staging can only send into smtp4dev: `DOCKER_MODE=staging` forces `MAILER_DSN=smtp://mailer:1025` for php and worker whatever `.env` holds, and the prod worker refuses to start with an invalid mail configuration.
- `symfony/mime` 8.1.10 closes CVE-2026-45070 (e-mail header injection through non-token characters).

## [0.1.1] - 2026-10-28

### Fixed

- Stage deploys next to the dev stack on the same host: the deploy gives stage its own edge network block when the host `.env` has none, instead of failing with an overlapping Docker network.

## [0.1.0] - 2026-10-28

First visible release: a website that runs, with the design system, the legal pages and the operator's contact card.

### Added

- Start page with the brand banner as the demo hero and the greeting "Hello, {{name}}" below it: a random name from the seeded list on every visit, a button for another name, and a calm fallback when the name service is unavailable. Statements, tiles and the footer link to the style guide.
- Six languages (English, German, Polish, French, Spanish, Dutch) with language detection from the browser, a language switcher that remembers the choice and keeps the page, path, query and fragment.
- Design system with four themes (Basic, Indigo, Terracotta, Sunset), each in a light and a dark scheme, chosen through compact language and appearance menus in the header; the choice is stored in cookies and rendered on the server without flicker. The brand logo keeps its original colours in every theme and scheme. Self-hosted Jost font, a textured background with glass surfaces and fallbacks, the basic brand logo, favicons and a web manifest.
- Style guide at `/{locale}/styleguide`: one long page with a section sidebar, sticky header and stable anchors; basics, about 40 components with their states, the four themes side by side, page shells (admin, sign-in, e-mail) and the brand section.
- Legal notice and privacy policy in six languages, rendered from templates in `content/legal/`.
- Operator contact card in the footer: company, contact person, street, postal code and city, website, e-mail, phone and WhatsApp, visible without a click. The values travel encoded in the operator API and are decoded in the browser, so no e-mail address or phone number appears in plain text in the page HTML, the transfer state or the API response.
- Print styles that print dark text on white paper in every theme.
- `GET /api/health` with the database state and the deployed version and commit.
- Public API under `/api`: greeting, site, operator, legal pages and form token.
- Docker Compose stack with nginx, Caddy (local TLS), PHP-FPM, the SSR node server, SQLite, MariaDB or PostgreSQL, and smtp4dev; `make dev`, `make dev-native`, `make check` and a pre-push hook.
- CI on Gitea Actions (backend and frontend quality, scripts, documents, Playwright end-to-end with axe accessibility checks) and automatic deployment of `develop` to the dev stack.
- Agent workflow tools: prompt logging, review and merge scripts, and the Main Control Room (`mcr/`). Releases are one step: `bin/release.sh` tags `main`, the tag builds, rolls out to stage and publishes the release.

### Security

- Form tokens carry 128-bit nonces; edge limits answer bursts with 429 and ignore forged `X-Forwarded-For` headers.
- Form token responses are never cached.
- The production image carries no test-only code (axe is excluded and checked at build time).
- PHPUnit updated to close the shared-temporary-file advisory (development dependency).

