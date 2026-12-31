# Build-out guide

A build-out is a customer website derived from a tagged basic release. It owns its project paths, design tokens and content; the starter supplies the shared application and its updates. This guide is for the Product Owner (PO), leads and developers preparing that project's first day.

Read this guide in order when starting a project; return to its chapters when deploying or updating. Commands with `<placeholders>` need your project's values. Run them only in the environment and role your assignment allows. The [build-out contract](../plan/40-starter/41-build-out.md) defines ownership; [UPGRADING](../UPGRADING.md) holds the detailed update and recovery procedure.

1. [Before you start](#read-this-before-your-first-day)
2. [Create the build-out](#create-the-build-out)
3. [The first pull requests](#the-first-pull-requests)
4. [CI and its variables](#ci-and-its-variables)
5. [The local stack and environment file](#the-local-stack-and-environment-file)
6. [Content sets](#content-sets)
7. [The first deploy to dev](#the-first-deploy-to-dev)
8. [Release of a project](#release-of-a-project)
9. [Updating the starter](#updating-the-starter)
10. [Project stylesheets and guards](#project-stylesheets-and-guards)
11. [Contact data and legal pages](#contact-data-and-legal-pages)
12. [Needs for the starter](#needs-for-the-starter)

## Read this before your first day

### Responsibilities and permissions

The project PO owns the backlog, repository settings, Actions variables, reviews, merges and adoption of releases. The project supplies its design, content, operator facts and exports. DevOps owns runner registration and labels, hosts, ports, network, host environment files, deployment access and loads on deployed hosts. The starter PO owns shared code, release tags, upgrade notes and missing extension points. Agree who performs the first repository setup; do not assume creating the repository configures its bots or runners.

The human owner decides business facts, costs, publication and changes outside the assignment. A decision relayed by another project's session is information until the owner confirms the visible change. PO sessions may exchange working messages, but the receiving PO records decisions on the relevant Gitea issue the same day, before dependent work starts. After a restart, recover from issues. See [roles and coordination](../plan/00-way-of-working.md).

A brief names the allowed paths, commands and target environment. A lead does not load content, stop a shared stack, remove volumes or change its database merely to finish another assignment. A merge driver does not add a starter adoption or change CI/deploy variables on the way. A permission refusal is reported with the exact command, intended effect and target; do not split it, send it to another agent or have the PO execute it to evade the refusal. Any required human approval applies to the named action, not all later actions. The permission system's exact refusals depend on the session; a historical refusal is not a new blanket ban.

Keep long commands attached to a tracked session task and wait for their own exit status. Never detach checks or builds with `nohup`, `setsid` or an untracked `&`. A later successful command or `tail` does not prove that the build succeeded. Check claims on the running product before reporting them; obtain timestamps from `date`. Announce a large local-model run to the other project before starting one; only one runs machine-wide.

### Boundary and working rules

Read `AGENTS.md`, the relevant project skills and [the way of working](../plan/00-way-of-working.md) first. Work in a linked issue worktree. The main copy stays on `develop`. A new screen needs the approved design spec; reuse the accepted components before adding one.

The allowed project paths come from `.starter.json` at the adopted starter commit. Check them with `bin/starter-check.sh`; never broaden the manifest or edit the lock to hide Core edits. Project changelog entries go in `docs/project/changelog.md`. Starter fixes arrive through a release, including fixes to starter tests. A released defect blocking required checks or the updater qualifies for a patch under [the hotfix rule](../plan/00-way-of-working.md#git-flow); missing options and visual wishes follow the train.

**A weakness in security takes another way.** Never describe it in a public issue, a pull request or the changelog of your project. Report it privately as [SECURITY.md](../SECURITY.md) says, also when you found it in your own project and are not sure whether the starter causes it. The maintainers answer there and tell you which release holds the repair.

The project's own operations scripts (a hook that copies backups off the host, a helper of the hoster, a maintenance switch) go into `bin/project/`, with subdirectories as needed. The folder belongs to the build-out: `bin/starter-check.sh` accepts it, a starter update leaves it alone, and the starter ships nothing there. Every other path in `bin/` stays with the starter. No starter script calls a script in `bin/project/`; a timer or a person on the host runs it. If it needs root, copy it to a directory that only root can write and run the copy: whoever can merge changes the script in the next release, and root would run it. Keep credentials out of these files and read them from the host's private environment.

## Create the build-out

### Initialize and push for the first time

Choose a published tag and an empty, private customer repository. From a clone of the starter (public address <https://github.com/bassix/basic>, or the one you were given):

```sh
git clone https://github.com/bassix/basic.git
cd basic
bin/starter-init.sh customer-site 'https://git.example.org/<owner>/<repo>.git' \
  --tag vX.Y.Z --dir ../customer-site
cd ../customer-site
make doctor
```

Replace the example name, the tag and the URL of the customer repository. Git, Perl, jq and a Git author identity are required. The target directory must not exist. Init creates `main`, `origin` for the customer repository, `upstream` for the starter, one initialization commit and a lock naming the tag and commit. It pushes nothing. Setup derives fresh secrets and the project's port block; never copy another project's environment file.

Initializer options are `--tag`, `--upstream`, `--dir` and optional `--number NN` (03–99, choosing local block `1NN00`–`1NN99`). The name uses lowercase letters, digits and hyphens and cannot start with a hyphen. Without a tag it selects the highest stable release; choosing one explicitly makes the starting point clear. `--upstream` names another source of the starter, for example a mirror in your organisation. Without it the script uses the repository your checkout came from (in a build-out its remote `upstream`, otherwise `origin`). A checkout without a remote uses the public address. The repository at the public address has a history of its own, one commit for each release. A project that began with another source of the starter keeps that source for its updates. The two histories share no commit, so an update from the other source fails. The directory defaults to the project name. Use SSH or a credential helper, never credentials inside a URL.

Init copies the default tokens into `design/tokens.json`, copies the start page into `frontend/libs/project/pages/` and rewires its route. Contact, legal and style-guide routes stay in Core, and `content/project/legal/` starts empty. `.starter.lock` records the release commit and empty override list; `.gitattributes` gives project paths the update merge driver. These generated project files are yours after init. If you replace start/contact pages, retain the sign-up where wanted with `NewsletterSection` from `@basic/contexts/newsletter` and `<bx-newsletter-section />`; footer placements do not insert it into replacement pages. See [newsletter sections](extension-points/newsletter-sections.md). An own contact page also needs [the texts of the contact module](extension-points/design-tokens-and-translations.md).

The new `.env` is made for the computer you develop on (`DOCKER_MODE=dev`); a server gets a file of its own ([going live](go-live.md)). Before running `make setup`, set the real display name in `backend/config/project/services.yaml` (`app.site_name`) and the frontend fallback `SITE_NAME` in `frontend/libs/project/site.ts`. Init writes the slug, which is not necessarily the display name. Configure the [site languages](#repository-access-and-credentials) at this point too. Setup starts the stack, runs migrations and already seeds starter defaults, in that order; no separate `make up` or `make seed` is needed on this successful first run.

If you already ran setup, correct both source values for future installations and the frontend fallback, then change the saved runtime name in **Settings › Website** on that stack. Re-running setup or `make seed` preserves an existing settings row and cannot correct its name; content sets cannot change it either. Check the header and legal pages for the slug and `Basic Demo`.

The lead creates `develop` from the initialization commit. Before a remote `develop` exists, checks need a local remote-tracking ref for their merge-base:

```sh
git switch -c develop
git update-ref refs/remotes/origin/develop HEAD
make setup
make check
bin/starter-check.sh
```

Commit the intended project changes with their real author. Have the responsible operator scan the history for secrets, then push both branches before applying protection:

```sh
git push -u origin main develop
git fetch origin
```

That local `update-ref` is a bootstrap step, not a way to make later checks ignore a diff. The initializer's [implementation](../bin/starter-init.sh) defines the generated files.

### Repository access and credentials

Add `claude-bot` and `codex-bot` as write collaborators before assigning an issue or review. A bot account existing on Gitea does not grant access to this private repository; missing access can answer 404. Set the default branch to `develop`, apply protection to `develop` and `main`, enable squash and merge commits, and bootstrap labels using [the setup order](setup/git-gitea.md#10-setup-order-for-a-fresh-project). Use the required-context list in [CI](ci.md#branch-protection-and-merge-style), rather than a copied count.

The normal identities are `GITEA_TOKEN` / `GITEA_TOKEN_CLAUDE` for claude-bot and `GITEA_TOKEN_CODEX` for codex-bot. Repository administration uses the PO-only, project-scoped `GITEA_BOT_TOKEN` from [the token setup](setup/git-gitea.md#2-identities-and-tokens). It administers only this repository and is outside the review and merge whitelists. Never store an instance-admin token in a build-out. If one was stored, the credential owner rotates it and deals with private backups as well; deleting the current line is insufficient.

Before Gitea scripts, set the non-secret target explicitly in the process environment:

```sh
export GITEA_URL=https://git.example.org
export GITEA_OWNER='<owner>'
export GITEA_REPO='<repo>'
export AI_REVIEW_HUMAN_APPROVERS='<human-login>'
```

Otherwise common script defaults can select the starter repository or starter owner. Use `gitea_api` from `bin/lib/common.sh` with tokens supplied privately by the launcher or secret manager. Never print tokens, put them in URLs or enable shell tracing. Do not source `.env` into a check shell. Configure Actions separately in the [CI chapter](#ci-and-its-variables).

Keep project catalogues for disabled languages in Git, especially seeded `pages.json`; disabling a public language does not require deleting its files. The updater preserves seeded deletions but other changed/deleted project files can conflict. Restoring unnecessary deletions avoids that work. In `frontend/libs/project/site.ts`, configure `SITE_LOCALES` and `SITE_DEFAULT_LOCALE`; in `backend/config/project/services.yaml`, set matching `app.locales` and `app.default_locale`. Do this before setup seeds the database. For an existing settings row, follow the [site-language synchronization procedure](extension-points/site-languages.md): preview `app:settings:sync-locales` with `--dry-run`, then apply it on the intended stack. Seeding again does not update saved languages. A one-language site has no language switch.

## The first pull requests

### One author model per pull request

**What happens.** The review guard checks the PR opener, commit authors, committers and `Co-Authored-By` trailers. A Codex commit with an added Claude trailer counts as work by both models and can leave neither ordinary review wrapper eligible. Cherry-picking retains the original author.

**What to do.** Give the whole package to one model. For Codex work, the driving lead commits only Codex-written changes as `codex-bot`, uses `Co-Authored-By: Codex <noreply@openai.com>` and opens the PR as `codex-bot`. Check the harness's automatic attribution before the first commit; it must not add Claude attribution to Codex work. A wrong attribution is not repaired by rewriting history or relabelling the same work: have one model redo the package with correct attribution, or split genuinely separate work by author. Only verified back-merges and, from v3.5.2, [verified starter updates](#approval-and-merge-of-an-update) have mixed-history exceptions; mechanical edits by another model are not an exception.

**Details.** [Git identities and PR mechanics](../.agents/skills/git/SKILL.md#pull-request-and-review), [working across lanes](runbooks/agent-operations.md#working-safely-across-lanes-1554), and the [guard's definition of authorship](../bin/lib/review-authors.sh).

### Brief, checks and review

Every Codex brief repeats the build-out boundary, approved design spec, permitted commands, languages, stylesheet budget and tests. It permits dependency installation when needed. Codex writes generated exports, formatting changes and check fixes too; the driving lead reviews the diff and commits it, without adding its own edits under Codex's identity. Project texts use catalogue keys. Add no dependency or Core edit to solve a missing extension point.

Follow [Git Flow](../plan/00-way-of-working.md#git-flow) and [Definition of done](../plan/00-way-of-working.md#definition-of-done) for feature and fix PRs. Include the issue link and actual author's attribution. Name only checks that ran on the submitted head.

For frontend work, run `make frontend-check`, `bin/frontend.sh build:public`, `bin/frontend.sh build:admin` and `bin/frontend.sh ssr:smoke` from the root; add `bin/frontend.sh tokens:check` for token changes, `bin/frontend.sh check:public-initial` for blocks, and the changed project journeys. These wrappers run the package scripts with resource checks. A restricted assignment may name only a subset and must report the missing checks. `bin/starter-check.sh` runs from the project root. See also [the CI chapter](#ci-and-its-variables).

Follow [Roles](../plan/00-way-of-working.md#roles) and [review routing](runbooks/agent-operations.md#review-independence-and-routing). Never bypass wrapper refusals with a direct API review.

### Wait for the head and merge

The lead pushes over HTTPS as the author bot, using an environment-backed credential or `GIT_ASKPASS` helper with `GIT_TERMINAL_PROMPT=0` and the stored credential helper disabled. Never embed a token in the URL or arguments. For a rewritten branch, use `--force-with-lease=<branch>:<full-old-sha>`, after checking that the author owns the branch. A rebase sets `GIT_COMMITTER_NAME` and `GIT_COMMITTER_EMAIL` to that author bot; check authors and committers afterwards. Never use Gitea's server-side rebase to change another author's commits.

Check CI on the full submitted SHA, not the latest branch name:

```sh
. bin/lib/common.sh
gitea_api GET '/repos/<owner>/<repo>/commits/<full-sha>/status'
```

Poll in a tracked task at 30–60 second intervals until every required context succeeds. Report a job still unstarted after 20 minutes as blocked, with measured time and job name; ask DevOps about infrastructure symptoms. For a proven runner, transport or flaky failure, record the cause and rerun on the same head. A push just to retry dismisses the approval. Read repeated failures instead of rerunning indefinitely.

Follow [Merge](../plan/00-way-of-working.md#merge) for scheduling (`bin/pr-automerge.sh <pr>`) and sync. Updates use the separate [merge-commit route](#approval-and-merge-of-an-update). Use `make tidy ARGS=--dry-run`, then `make tidy` to remove finished worktrees and verifiably merged branches. Do not delete another lane's work or bulk-remove unverified branches.

### Bundles and conflicts

Before a chain of dependent, same-author packages starts, let the PO group related work into one coherent PR with one review and all included criteria. Different author models and unrelated work do not become one package merely to save CI time. After a lower branch squashes, move only the remaining commits with `git rebase --onto origin/develop <old-base> <branch>`. Ordinary branches rebase only for a conflict, not every time `develop` moves.

`bin/ai-codex.sh develop` needs a linked issue worktree under `.cache/worktrees/` on a named branch. It cannot run on the detached HEAD of a stopped rebase. Follow the local conflict route below; do not relabel authors to get a wrapper to run.

### Finish a conflicting rebase locally

The driving lead handles Git mechanics; Codex resolves the code. Preserve the package, squash its consecutive Codex commits into one local package commit and rebase once onto the intended base. If it stops on conflicts, stage the files with their conflict markers and continue the rebase locally, preserving Codex attribution. This temporary marker-bearing commit puts the worktree back on its named issue branch. Give Codex another development round with the conflicting paths and intended behavior; it resolves the markers and checks the result. The lead reviews and commits that resolution as Codex work. Never push the marker-bearing state. Verify no conflict markers remain, squash the temporary package and resolution commits together and run the required checks. A push after review requires approval on the new head. [Wrapper and lead responsibilities](tooling.md#wrappers-for-codex-and-ollama).

## CI and its variables

### What a green result proves

CI runs on PRs into `develop` or `main`, plus scheduled and manual runs. An unaffected job can report green without running its code checks. A docs-only PR therefore says nothing about the health of the initialized application. Before the first code package, run `ci.yml` manually on `develop` and give the first project PR `ci:full`. Compare full runs on the same base and update branch by job and test name to distinguish existing failures from new ones.

Ordinary PRs into `develop` do not run the full E2E journeys. Full runs happen for `ci:full`, PRs into `main`, scheduled or manual runs; optional smoke has its own switch. Run changed project specs locally against the intended stack:

```sh
E2E_BASE_URL='http://localhost:<nginx-port>' \
  make e2e ARGS="libs/project/e2e/<name>.spec.ts --workers=1"
```

### The minute of the nightly run

Projects on the same runners must not begin their complete runs together: the first one holds every place for over an hour. `bin/starter-init.sh` gives a project a minute of its own, derived from its name, between 00:00 and 03:59 UTC. To change it, or to give an older project its own, edit the one line `- cron: '<minute> <hour> * * *'` in `.gitea/workflows/ci.yml`. The times are UTC. `bin/starter-check.sh` accepts this line and no other change of the file, and an update keeps your minute.

### Variables before the first PR

New repositories inherit no Actions variables. DevOps confirms runner labels and that the image pinned in the adopted `ci.yml` is present on every eligible host. Set `CI_IMAGE_REGISTRY` to your registry in both the builder and the repository; it has no default. Then the PO sets and reads back `CI_JOB_IMAGE=true`. The stock path exists but is not evidence that the adopted release works without the prepared image. A missing local image tag is a DevOps preparation problem, not a reason to edit the workflow.

| Repository variable | Meaning when set | Default when unset |
|---|---|---|
| `CI_RUNS_ON` | General CI jobs, the four Visual library parts of an ordinary pull request, and fallback for specialised labels | `ubuntu-latest` |
| `CI_HEAVY_RUNS_ON` | Frontend test shards, tools and test builds | General label, then `ubuntu-latest` |
| `CI_E2E_RUNS_ON` | E2E jobs, including smoke and content-v4 | General label, then `ubuntu-latest` |
| `CI_VISUAL_RUNS_ON` | Complete Visual job of a full run | Heavy label, then general label, then `ubuntu-latest` |
| `CI_EXCLUSIVE_RUNS_ON` | Conformance and MariaDB/PostgreSQL tests | General label, then `ubuntu-latest` |
| `CI_CLOSING_RUNS_ON` | The ten short jobs that close a run: results of split jobs, report, proof, budget, notification | General label, then `ubuntu-latest` |
| `CI_IMAGE_REGISTRY` | Registry holding the pinned prebuilt job image, a host name such as `registry.example.org` | Unset: the stock images run, also with `CI_JOB_IMAGE=true`, and `Tooling · Tests` turns red on them. Set both together |
| `DEPLOY_RUNS_ON` | The deploy jobs require a repository-scoped runner without a Docker socket | `deploy` |
| `CI_E2E_CONTENT_SET` | Your set name, required for full build-out E2E | No build-out full run without it |
| `CI_E2E_CONTENT_V4` | `true` enables the starter’s content-v4 E2E job | The report counts the job as skipped |

Use only labels DevOps confirms for this repository. Lab examples are not project settings. Record the old value, including unset, set, read back and watch the first run. If a label leaves jobs queued because no eligible runner takes them, restore the previous value and report the symptom. Agents do not inspect instance runner lists. [CI variables and job image](ci.md#runners-and-container-conventions) also explains optional smoke and visual references. Without project visual references, the visual job can finish with a notice instead of comparing pictures.

### Starter tests also read project files

The "Frontend · E2E content-v4" job and its `app:content:fixture` step follow the enabled languages, including a project with only one language.

**What a build-out’s nightly runs (issue 2156).** The full run includes the project’s own browser tests and the inherited site, layout and admin groups. All three groups read `SITE_LOCALES` from `frontend/libs/project/site.ts`. Import `FIRST_LOCALE` from `frontend/e2e/helpers/site-languages.ts` for one language or loop over `ENABLED_LOCALES` for a matrix. The first entry can differ from the default. The layout server probes that first language’s home page. The report job runs `yarn tokens:build` before listing the suite so project specs can import generated files.

Admin setup opens the build-out’s login with `?lang=<first enabled language>`. Use `adminText` from `frontend/e2e/helpers/admin-text.ts` for the expected label and the same locale for fixture data and public links. Three journeys compare the English source with a German translation (Header placements, Footer references and the Structure editor tabs). Each gives a skip reason when that pairing is unavailable.

The starter’s full conformance run lists the inherited suite and project smoke selection in the German-only `german-legal` build-out. Its nightly also runs site, admin and layout there on separate stacks, including the admin and German home page readiness probes. See [CI](ci.md) for timings and scope.

With `.starter.lock` present, Playwright excludes journeys marked `@starter-demo`, including the demo header account, pill tabs, media picker and seeded legal examples. Shared style guide checks for keyboard focus, hydration and dialog reflow still run, as do the content security policy, skip link and anonymous style guide access checks. With Contact active, W5–W7 exercise submission with and without JavaScript, masking in every enabled language, mail delivery and abuse protection. An unavailable Contact module produces a named skip in a build-out.

Browser tests take the name of the site and `STARTER_PRESENTATION` from the text of `site.ts` (`frontend/e2e/helpers/site-values.ts`) and never load the file, so a slot such as `SITE_HEADER.claim` may hold a component of yours. Keep both values as plain literals. `frontend/tools/e2e-imports.test.mjs` refuses an import of `site.ts`, or of any file with a component, below `frontend/e2e/`; Playwright cannot load Angular.

Settings this guide names for `backend/config/project/services.yaml` do not reach the starter's own backend tests: `backend/config/pins/test.yaml` gives them the values of the starter back, `app.contact.require_acknowledgement` and the menu entries of `NavigationSeeder` included. A test of yours that needs your value sets it in a kernel of its own, as `ContactAcknowledgementKernel` does.

Format with `corepack yarn format` in `frontend/`. `prettier --write` with a path of your own skips the ignore lists, reformats `docs/project/api/openapi.json` and turns `OpenApiTest` red.

Inherited tests run inside your tree with your tokens, locales, pages, catalogues and `.starter.lock`. Some tooling tests build altered project copies. Examples include `public-register.spec.ts`, the SSR locale tools and build-out simulations. Project tests should use `SITE_LOCALES`, derive types from default-language files and avoid parameterized cases over an empty list. A starter test refusing legitimate project colours, fonts or languages is a starter defect. Preserve the failing output, compare with the adopted tag in an isolated reproduction and follow [the red-check route](#when-a-required-check-is-red); do not change valid business data or weaken a test to hide it.

### Switching a starter module off

A project module that handles personal data or uses a third party needs a [privacy section](extension-points/project-modules.md#project-privacy-sections). Add its Markdown file before offering a new language. Rebuild the container, check the text and provider hosts in **Modules**, then confirm activation and compare the policy with the preview. Keep the probe and translations deployed after switching off until no records remain.

A project without a newsletter sets `newsletter: { available: false }` in `backend/config/project/modules.yaml`:

```yaml
modules:
    newsletter: { available: false }
```

Public newsletter signup and list discovery also return the module-off response (404) whenever sending is blocked or no public list exists. Existing subscribers retain confirmation, preferences and unsubscribe with their usual token checks. Module defaults and stored choices do not change. The conformance run's `module-off-dev` step lists the fresh build-out's public personal-data intake routes (including account intake), their purposes and effective exposure from the dev router and actual project configuration: `offered`, `disabled` or `retained privacy duty`. Offered routes still enforce their ordinary authentication, token and admission checks; the report submits no data.

Set it in `backend/config/project/modules.yaml` (`newsletter: { available: false }` or `statistics: { default: false }`; syntax in [extension points](extension-points/first-party-modules-and-project-permissions.md)). Inherited PHPUnit tests use the starter manifest for starter modules in `test` and keep your own modules as declared. For project tests use `ModuleStates::save()` to switch an available module or `StarterModules::configured()` to read the project configuration.

Inherited Playwright journeys honour the installation. Inherited cases declare their dependencies on `newsletter`, `statistics`, `contact` and `blog`. The German nightly run with Newsletter unavailable still has open failures (#2568). Check the report for `module unavailable: <id>` on dependent cases. Mixed journeys still check the other modules. Keep `customers` available until the Identity journey (#2511) covers its absence. The current native account test must switch it on. See [module preconditions](extension-points/first-party-modules-and-project-permissions.md) and follow [the red-check route](#when-a-required-check-is-red) for unexpected failures.

## The local stack and environment file

### Environment and dependencies

`.env` has exactly the keys and order of `.env.dist`. Missing, extra, duplicate or reordered keys stop local startup/checks. Keep extra project values in the process environment, not new active `.env` keys. Never open, print or source secrets for diagnosis. Use `make doctor`. After updates, `bin/env-check.sh --sync` adds missing keys; it preserves existing order and surplus keys, so a remaining layout failure needs explicit repair by the environment owner. [Environment contract](docker.md#start-and-build).

Each worktree installs its own `backend/vendor` and `frontend/node_modules`. With the required PHP and Node 24 available, run `composer install` in `backend/` and `corepack yarn install --immutable` in `frontend/`, through the allowed setup/check wrappers. Never link or copy dependencies from another checkout. Without suitable host PHP, use the project's approved PHP dev runtime; arranging that image/runtime belongs to the project and DevOps, not a new dependency or command invented by a restricted developer. See [development](development.md).

### Select a stack deliberately

`make up` starts the mode of `.env`: `dev`, which `make setup` writes into a new file, mounts development source; `prod` uses production images. The build-out gets its own port block and edge subnet from project setup. A worktree's environment link can select exactly the same Compose project as the main copy: running `make up` there can replace that stack. A worktree is not isolation by itself.

For an unmerged demonstration, use a separate environment file and stack with distinct `APP_NAME`, `IMAGE_REPOSITORY`, ports and `EDGE_*` values, selected with `make up ARGS="--env-file <private-env-file>"`. Give that stack its own database, media and mail storage. Sharing media/mail paths with an existing stack is an explicit operation on shared data, not a default setup step. Follow [stack selection](docker.md#start-and-build) and [lane ownership](runbooks/agent-operations.md#working-safely-across-lanes-1554). The main checkout stays on `develop`; the earlier detached-main demonstration practice is not an exception.

For native previews beside a stack, the PO allocates unused side ports inside the project's block: one for SSR and one for the API proxy, if needed. The brief names both and who stops them. Use the existing [native development tools](development.md), never kill another lead's processes to free a port. A browser running in another container may not reach host loopback.

After `make up` succeeds, compare the health commit with the checkout before loading or testing:

```sh
git rev-parse --short=12 HEAD
curl --fail 'http://localhost:<nginx-port>/api/health'
```

A failed build may leave the old images serving. Rate limits still apply locally: run Docker journeys with one worker, serially. Contact journeys should stub `POST /api/contact` with Playwright routing where the test concerns the UI; test real sending separately with synthetic data. Edge form-token limits and contact limits are in [security](security.md). A suite failing only under parallel load is rerun alone to identify its cause, not declared green without evidence.

## Content sets

### Files and fields

Put the set under `fixtures/project/<set>/`. Its `set.json` needs `name`, a stable `project-…` receipt, `contents` and the intended navigation. Keep IDs stable across edits; the loader derives record IDs from them. Use [the set format](extension-points/project-content-sets.md), [DemoSet](../backend/src/Core/Fixtures/DemoSet.php) and the [v4 format](content-model-v4.md) for the selected content model.

Posts in public listings, feeds and default admin Posts views are ordered by publication instant descending, then ID descending for equal instants. Missing publication dates sort last in admin; explicit sorting remains available.

Every content row needs a unique lowercase, hyphen-separated `id`, `kind: page|post`, `status: published|draft` and either an integer `daysAgo` or an absolute `publishedAt`. Optional fields include `image`, `folder`, `listing`, `categories`, `tags`, `visibleFromDays` and `visibleUntilDays`. A post defaults to section `news`; use `listing: blog` or the explicit listing node's section for another destination. A `daysAgo` date is the load time minus that many days, so reloading on another day moves it. `publishedAt` is fixed: a date (`"2026-12-02"`, midnight UTC) or a timestamp with seconds and a time zone (`"2026-12-02T09:30:00+01:00"`); it wins when both fields are given, and an invalid value stops the load before anything is written ([publication dates](extension-points/project-content-sets.md)).

To fix the order of several posts on the same day, give each one a timestamp; the listing shows the latest first:

```json
"contents": [
  { "id": "launch-part-1", "kind": "post", "status": "published", "publishedAt": "2026-12-02T09:00:00+01:00", "listing": "blog" },
  { "id": "launch-part-2", "kind": "post", "status": "published", "publishedAt": "2026-12-02T09:00:01+01:00", "listing": "blog" },
  { "id": "launch-part-3", "kind": "post", "status": "published", "publishedAt": "2026-12-02T09:00:02+01:00", "listing": "blog" }
]
```

Each `content/<id>.<locale>.md` has JSON between two `---` lines followed by Markdown:

```markdown
---
{ "title": "Example", "slug": "example", "excerpt": "A short introduction.", "imageAlt": "" }
---

## First section

The body starts here.
```

`title`, `slug`, `excerpt` and `imageAlt` must all be strings, even without a picture; `seoTitle` is optional. At least one language file is required. Only supplied languages load; check unique public paths in every enabled language. An empty body requires a page blocks file. `content/<id>.blocks.json` is for pages, never posts. The fixture format also works with v4; its writer maps these records into the new model. A second placement with a different entry ID links to the same page. Its optional labels override the published title in those languages.

Terms are optional. If supplied, `terms.categories` and `terms.tags` map stable keys to exactly seven non-empty names in order **en, de, pl, fr, es, nl, it**, even on a one-language site. Repeat the intended name in unused positions. Content rows refer to these keys; unknown keys fail validation. Do not invent a category just to satisfy the loader.

Project catalogue prose uses formal address in every language that distinguishes it, including German “Sie” and Italian “Lei”; buttons use the language's concise standard form. `public-register.spec.ts` reads project catalogues but does not check all fixture copy. The set needs the same editorial review. A project-specific rule such as “things do not act like people” is **not the starter's concern**: keep it in `docs/project/` because the client's voice belongs to the project, while the starter's plain-language and formal-register rules still apply.

### Navigation and what a set cannot express

A header listing defines the path prefix of its member posts. Set localized `labels` and `slugs` explicitly and match the post's section:

```json
{ "id": "journal", "type": "listing", "listing": "blog", "slugs": { "en": "journal" }, "labels": { "en": "Journal" } }
```

Listing nodes belong in the header, one per section, not the footer. The base seed already supplies Contact; adding a builtin Contact node there duplicates it. `hideSeeded` accepts `home` and `blog`, not Contact. Adjust seeded navigation through its project service configuration if necessary. A builtin home entry stays visible; omit it if the logo is enough. A designated home must be a published page placed in the structure. Use `app:settings:home` for a later explicit home change as described in [operations](operations.md#load-a-demo-set).

`hideSeeded` changes seeded records, not `NAV_ITEMS`, `DEMO_LINKS` or footer quick links in project code. Check and replace old `blog` destinations there too. Footer `{ page: '…' }` links resolve the visible navigation's default-language path; they are not a lookup of every set slug. If the listing is absent from that projection, use `{ labelKey: '…', path: '<listing-slug>' }` and test the rendered destination. The source list's blanket claim that page-form listing links never work is too broad.

Under content model v4 a listing node also accepts a lead (`excerpt`) and an `eyebrow`, each an object by language; v3 ignores both. A top-level parent eyebrow has no parent to show. Page blocks cannot be used to replace a post's prose styles. Request these missing controls from the starter; do not copy Core rendering into project paths. Settings and newsletter lists have separate supported declarations in [the format reference](extension-points/project-content-sets.md); site identity is not one of those set settings.

Under content model v4 a listing node also accepts `seoTitle` (at most 200 characters) and `metaDescription` (at most 160 characters), each an object by language. They become the listing's search title and description; a language without them keeps the title and excerpt fallback, a value that is not text or too long stops the load before anything is written, and v3 ignores both ([v4 mapping](content-model-v4.md)):

```json
{ "id": "journal", "type": "listing", "listing": "blog", "slugs": { "en": "journal" }, "labels": { "en": "Journal" }, "seoTitle": { "en": "Journal: notes from the studio" }, "metaDescription": { "en": "Short notes on our projects, tools and workshop days." } }
```

### Project blocks in admin

Issue #2004 (v3.7.0) covers project-block preview texts, block labels and previews in the Contents editor. It also removes the starter example `x-demo` from build-outs and makes starter exception lists tolerate deleted examples. Until adoption, verify project blocks on the hydrated public page as well as in admin; do not treat an incomplete editor preview as proof of the public result. Keep the existing example files needed by the adopted starter's checks, leave `x-demo` out of customer content and do not weaken Core exception lists to remove it early.

### Post bodies and images

CommonMark bodies support tables, strikethrough, task lists and autolinks. Raw editorial HTML is accepted and sanitized; it is not unrestricted HTML. Styles, handlers, frames, forms, SVG and unsafe URLs are removed. A body begins at `##` because the page supplies h1. `[Contact](/en/contact "button")` and title `button secondary` produce button-styled links. Arbitrary project classes do not survive. Numbered step cards use raw `<ol class="bx-content-steps"><li>…</li></ol>`; ordinary Markdown numbering stays a plain list. Inside a step, `<a href="{{document:archive}}">Archive</a>` stores the library id. The link follows a rename and becomes plain text after withdrawal. [Body syntax and allowlists](blog-body-media.md#body-syntax).

In a post header, optional `teaserCaption` sets the public caption for this language. Supply up to 2,000 characters of plain text. The library caption stays private.

A cover names a file from `media/` in the content row's `image`; `imageAlt` is localized and needs a text in at least one language: a picture without any is loaded but not released, so no page shows it. Supported set pictures are WebP/JPEG, not SVG. A body picture is a `gallery` entry in `set.json` plus a Markdown fence, which works in a post:

````markdown
```bx-image
{"id":"{{media:office}}","alt":"The reception area"}
```
````

The gallery entry declares the media name `office`; the loader replaces the placeholder with its library ID. This is separate from pages-only blocks. Keep fixture files below 2 MB and the set within the 40 MB budget. Ready derivatives are required for public rendering. See [library media](blog-body-media.md#library-media).

A set can also choose the site's default social image. Declare an image key in
`backend/config/project/media-keys.yaml` (the starter already declares `og-default`),
and use that stable key in both the gallery and `settings.defaultShareImage`:

```json
{
  "gallery": [{ "id": "share", "key": "og-default" }],
  "settings": { "defaultShareImage": "og-default" }
}
```

Add `media/share.webp` (or JPEG) and its `media/share.webp.json` sidecar with
`{"metadata":{"alt":{"en":"The studio"}}}`, supplying alt text for every active site language.
The loader imports and explicitly releases the image before applying the setting in either content model.
The source must yield an existing public rendition at least 1200 × 630; it is never upscaled.
An already released declared image can also be referenced without a gallery entry.
Omitting the setting preserves the stored key; `null` clears it. Invalid selections fail preflight.
Settings › Website uses the same public-image requirement. A page's own head image takes
precedence; metadata uses the site's default only on pages without an image. Withdrawal
removes image metadata on the next public render without exposing previews or originals.

On overwrite, [DemoMedia](../backend/src/Core/Fixtures/DemoMedia.php) checks ownership
and refuses replacement of an image used by foreign content. The settings usage is
key-based, so it permits replacement without changing `defaultShareImage`.
[DemoMediaReplacement](../backend/src/Core/Fixtures/DemoMediaReplacement.php) keeps
the old asset while the new image is converted and released, switches the key in
one database transaction, and only trashes the old asset after no usage remains.
Both [SetDemo](../backend/src/Core/Fixtures/SetDemo.php) and
[V4SetDemo](../backend/src/Core/Fixtures/V4SetDemo.php) prepare media before applying
settings and prune old media before recording completion. Once writing starts,
a failed load does not roll back every completed stage: it reports the interrupted
stage and leaves no completion receipt. Correct the cause and rerun the same set with `--overwrite`;
before the key switch the old image remains selected, and after it the key resolves
to the released replacement.

A body picture may carry a dark variant: add `darkId` beside `id`, naming a second gallery image of the set, for example `{"id":"{{media:office}}","darkId":"{{media:office-dark}}","alt":"The reception area"}`. The dark image shares the light one's alt text and reserved size; while it is not ready the light image shows ([library media](blog-body-media.md#library-media)). Under content model v4, image, text-image and gallery blocks of a page's blocks file accept `darkMedia` beside `media` in the same way ([pictures with a dark variant](content-model-v4.md#pictures-with-a-dark-variant)). The post date on a dark page head is fixed separately by #2007 (v3.6.0). Until adoption, use a supported head tone with a readable date and verify the actual post in both schemes.

### Build, load and verify

Production PHP images contain a snapshot of both fixture folders; development mounts them. On the `make up` stack, rebuild first, wait for exit 0 and verify `/api/health`, then load:

```sh
make up
git rev-parse --short=12 HEAD
curl --fail 'http://localhost:<nginx-port>/api/health'
make demo ARGS="--set <set> --no-accounts --force"
```

The production Symfony runtime also applies to local production-mode stacks, dev hosts and stage. `--force` confirms that target; it does not mean “overwrite”. The operator must authorize the target and data operation, and the fixture procedure takes its verified backup. A receipt makes a second plain load unchanged. A changed set needs `--overwrite` through [the fixture procedure](operations.md#load-a-demo-set), not merely another rebuild.

Before overwrite on an environment people edit, identify and preserve admin changes to the set's records. Overwrite replaces owned content, placements, blocks and media; do not assume their admin edits survive. Operator fields and declared settings can also be reapplied. Independently created records are preserved according to the loader's ownership rules; activity fixtures can own additional records, so inspect the actual set. Compare intended changes afterwards and recover from the backup if other work was lost. Never load a fresh/reset plan on shared data without the owner's explicit decision.

Add a reader test under `backend/tests/Project/` using `DemoSet::read` for the actual set: prove its intended records, languages, navigation, terms and operator facts. Add a journey under `frontend/libs/project/e2e/` proving the loaded routes and content. Set repository variable `CI_E2E_CONTENT_SET=<set>` for full build-out CI. A parser test or a green skipped E2E context does not prove a loaded page.

## The first deploy to dev

### Hand over and enable

Give DevOps one hand-over with the full commit, target stack, port block and edge subnet, required non-secret host configuration, content-model selection, set name, mailbox requirements and success checks. Share access details through the project's private channel. Before enabling, verify the site name, operator facts and intended publication state. [The deployment reference](cd.md#set-up-a-dev-environment-from-scratch) supplies the host setup and persona provisioning sequence.

The PO sets repository variables with the project settings token, after reading the current values, and reads them back. DevOps supplies the values and the credential owner writes the two secrets directly to Gitea; private keys do not pass through prompts or chat.

| Variable or secret                                                  | What must be supplied                                                   |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `DEPLOY_BASSLAB_HOST`, `DEPLOY_BASSLAB_PORT`, `DEPLOY_BASSLAB_USER` | SSH destination                                                         |
| `DEPLOY_STACK_DEV`                                                  | This project's stack/image name                                         |
| `DEPLOY_NGINX_PORT_DEV`, `DEPLOY_CADDY_PORT_DEV`                    | Its distinct host ports                                                 |
| `DEPLOY_BASSLAB_PATH_DEV`                                           | Absolute directory ending in the stack name                             |
| `DEPLOY_BASSLAB_URL_DEV`                                            | HTTPS origin used for checks                                            |
| `DEPLOY_BASSLAB_KEEP`                                               | At least two retained releases                                          |
| `DEPLOY_REPOSITORY_URL`                                             | Credential-free HTTPS Git URL if the workflow-derived URL is unsuitable |
| `DEPLOY_SSH_PRIVATE_KEY`, `DEPLOY_KNOWN_HOSTS`                      | Repository secrets written by the credential owner                      |
| `DEPLOY_ENABLED_DEV`                                                | Exactly `true`, set last                                                |

Keep these repository-scoped. Disabled deploy/release jobs finish with a notice, without contacting any host. Never reuse the reserved starter stack names or ports. DevOps registers a repository-scoped deploy runner using the label requested by the adopted workflows; different repositories can use the same label with different runners. Do not edit Core workflow `runs-on` lines. Host/daemon sharing is DevOps' decision; names, ports, storage and edge networks must remain distinct. See [runner scope](ci.md#runner-scopes-and-the-build-out-boundary-1059).

DevOps sets up the deployment account and key as in [the host set-up](deploy-host-setup.md) (one account and key for dev and stage of a project, another one for production; set `DEPLOY_REQUIRE_FORCED_COMMAND=true` afterwards); the operator tools keep their own personal access. Enable only after DevOps is ready, then push to `develop` or rerun `cd.yml`. The host fetches the commit itself. For a private repository it needs a read-only token of its own, one per repository and host ([step 4](deploy-host-setup.md#step-4-the-read-credential-private-repositories-only) also says how to rotate it). Dev deploys only the head of `develop`; an older run is skipped, and an unreachable Git server leaves the running release unchanged. What runs on the host is as trustworthy as the merge gates of the repository, so protect the branches and tags first. A feature branch is not a deploy target. Deployment builds, backs up before migrations, migrates, seeds missing starter data and checks health. It never imports your content set.

### Load content and check the public preview

After the image containing the set is deployed, DevOps/operator follows [deployed loading](operations.md#a-deployed-environment-dev-stage). The host needs no `make`: run the documented console command in the selected PHP container with `--force`, and provision role accounts from the operator machine using its private registry. Verify health version/commit, the set's receipt, real operator, paths, media, sign-in and mail before handing over the preview.

If an outer TLS proxy serves the preview, follow [the outer-proxy setup](operations.md#behind-an-outer-tls-proxy) before sharing its address. Confirm public origin, trusted proxy/origins, forwarded port and non-public indexing policy. The proxy owner switches asset caching off and preserves origin cache headers. Test canonical links, public-origin sign-in, images/scripts and a missing chunk (`404`, `Cache-Control: no-store`). Noindex is not access control; the owner chooses whether the preview also needs authentication.

Record a successful deploy on its merged project PR: run, backup reference, migrations or none, health commit/status, checks and any remaining manual steps. Use private evidence references rather than credentials, contact facts or host access details. A running log issue is not a substitute for the deploy result attached to the change.

### Address changes and customer acceptance

For a host/address move, agree a window and way back. DevOps updates the host, host-key secret and outer proxy. The PO updates `DEPLOY_BASSLAB_HOST` and `DEPLOY_BASSLAB_URL_DEV` as applicable. The host owner reviews `CADDY_SITE_ADDRESS`, `CADDY_DEFAULT_SNI`, `NG_ALLOWED_HOSTS`, `APP_TRUSTED_ORIGINS` and `APP_PUBLIC_BASE_URL`, plus `CADDY_BIND` if exposure changes, keeping a private environment backup. Check host Git access, rerun `cd.yml`, then repeat health, canonical, sign-in and asset checks through the public origin.

A customer acceptance date and business decisions are **not the starter's concern**: the project PO agrees them with the owner. The technical consequence is fixed: with dev deployment enabled, merges into `develop` change the preview. Freeze merges during an agreed acceptance window. Before it, rehearse loading/recovery, walk every affected page and language at the required widths and schemes, and resolve operator/privacy facts with the owner. Tell the starter PO about an adoption freeze if it affects release coordination.

Switching a populated environment to content model v4 is a separately planned reset and reload, not an ordinary migration. Keep the current model until the operator approves and the necessary starter tag is adopted. Rehearse in isolation: compare routes, localized content, project blocks, editor preview, media, settings, operator, newsletter placements and account behavior before and after. Only then follow [the environment rebuild](operations.md#bring-an-environment-to-the-content-model-v4), with exported backup and recovery plan. A live site takes its enquiries, subscribers, accounts and settings along: [Records of a live site survive a rebuild](records-carry-over.md). Do not silently convert a customer's edited content.

## Release of a project

Use Dev as the acceptance environment and freeze it for the acceptance walk. A separate Stage is optional.

To practise going live before the real server exists, set up [a trial server on your own computer](setup/trial-server.md).

1. Choose `site-vX.Y.Z`. Increase X for a new generation of the site, Y for new functions or content, and Z for a small urgent fix from `main`. Keep tags that begin with `v` and a digit reserved for the upstream starter.
2. Keep changes under `Unreleased` in `docs/project/changelog.md` during development. For the release, turn that section into the dated release entry and record the `upstreamTag` from `.starter.lock`. Add a fresh `Unreleased` heading.
3. After acceptance, promote the accepted source and changelog to the project's remote `main` through its protected merge process. Fetch `origin/main` and compare the resulting release commit's tree with the accepted Dev revision. Only the release changelog may differ. If anything else changed, run acceptance again on the resulting code. Once the release commit is present on `origin/main`, create and push an annotated project tag on that exact commit with `git tag -a site-v3.0.0 <accepted-main-sha> -m 'Site release 3.0.0'` and `git push origin refs/tags/site-v3.0.0`.
4. Record the tag and commit with the acceptance evidence. If the project uses the [production target](cd.md#production-2142), an approver starts the workflow "Production" on the tag. Otherwise the operator follows the [production go-live runbook](go-live.md) to deploy that release. The starter's `bin/release.sh`, `bin/changelog-assemble.sh`, `changelog.d/`, root `CHANGELOG.md` and `release.yml` belong to upstream starter releases.

Example project changelog in [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) form:

```markdown
## [Unreleased]

## [site-v3.0.0] - 2026-12-11

Starter base: v3.5.4

### Added

- New service pages explain how to request a consultation.
```

## Updating the starter

### Prepare the update branch

The PO/lead creates `starter/update-vX.Y.Z` from the project's `origin/develop` in a worktree and opens its PR into `develop`:

```sh
git fetch origin
git worktree add '.cache/worktrees/<update-issue>' \
  -b starter/update-vX.Y.Z origin/develop
```

Prepare that worktree's agent configuration, graph and dependencies as described in the git skill. The script adopts the tag but opens no PR and pushes nothing. It refuses `main`, `develop`, dirty worktrees and an unfinished merge/rebase/cherry-pick. Keep the original branch name when adopting a later release if the branch’s first merge took the named tag, recorded it in `.starter.lock` and merged an ancestor of the new release. Update the PR title and description and repeat review and CI on the new head. Skipping releases is allowed, but read every intermediate release's notes and migrations.

The starter owns [upgrade fragments](../upgrading.d/README.md) and the [extension chapters and index](extension-points/index.md). The tag includes the assembled [upgrade history](../UPGRADING.md). The normal merge brings these files and the old reference link into older build-outs automatically. Keep project notes in `docs/project/changelog.md` without running the starter generators.

Before running `bin/starter-update.sh vX.Y.Z`, read [the full update procedure](../UPGRADING.md#adopt-a-starter-release), including the rollback boundary. Use the updater in the update worktree. It initially is the old version; after merging, `bin/` is the adopted tag's code. For the first update onto v3.5.2 or later, start review from that update branch's worktree so the verifier is the new version; #2010 (v3.6.0) covers this first-update route, trusted-tag validation and the merge helper.

The trusted update tag must be on upstream `main` (#2010). Until the validating tooling is adopted, have the lead verify that the tag's commit is an ancestor of the fetched upstream `main` before real adoption. A matching tag name alone is insufficient; an unverified tag waits. Pre-tag experiments remain subject to the isolated-trial rule below.

Issue #2006 shipped in v3.5.2: `merge.ours.driver` is enabled only for the updater's own merge. For a build-out that ran an older updater, the lead checks `git config --local --get-all merge.ours.driver` and removes the updater's leftover `true` value with `git config --local --unset-all merge.ours.driver` before ordinary project merges. If it contains a deliberate custom driver, clarify its ownership before changing it. Keep the project-path attributes; do not configure a persistent `ours` driver as an update prerequisite.

Review every path the report says was taken, seeded/kept or conflicted. `--keep-build-out` keeps your bytes and drops that release change for the reported paths; it is not a successful port. Compare the old and new tag versions, port needed changes in project paths and explain deliberate omissions. Generated `design/tokens.report.md` and `design/tokens.email.json` are build-out files: regenerate and commit them, never hand-merge them or call them a Core boundary defect.

Keep catalogue files required by new areas, even if an empty object is appropriate. Restore project imports in seeded route files and regenerate `docs/project/api/openapi.json` when the API changes, using the [project contract command](extension-points/legal-texts-and-the-api-contract.md). Read the first full CI result as evidence of requirements missing from the release notes; report such omissions to the starter rather than assuming unmentioned changes do not apply.

### Migration safety and post steps

The updater calls `make migrate` after the tag merge (`bin/starter-update.sh`), using whichever stack the `.env` of that checkout selects. A worktree that links the `.env` of the main copy therefore migrates the main copy's running stack. A checkout without `.env` belongs to no stack: from v3.8.1 on the updater skips the migration there, says that no database was touched and names `make migrate` for later (#2716). Only that `.env` counts: the updater ignores an exported `DOCKER_ENV_FILE`. It has no `--no-migrate` option and no check of the migration range. `STARTER_UPDATE_SKIP_POST` is a test hook, not a supported operator switch. Do not use it as the routine worktree update command.

Run the updater either in a worktree without `.env` or with a deliberately selected stack whose backup and migration you own. In the first case list “migrate after merge on the intended stack” in the update PR. Do not let an update-preparation worktree select an unrelated live preview stack. Deployment still takes its own pre-migration backup.

Complete token generation (`corepack yarn tokens:build` in `frontend/`), override review (`bin/starter-check.sh --overrides`), confirmed lock/template changes and the boundary check. A migration failure may have changed data: the updater then keeps the merge, so Git reset is not database recovery. Use [rollback and recovery](../UPGRADING.md#rollback-and-recovery).

Issue #2008 (v3.6.0) fixes starter migrations and mapping drift. It requires no build-out action beyond adopting the release through the normal update procedure; do not add project repair migrations or manual SQL for this starter defect. This fix is separate from the updater's migration-control limitation above.

Sync the local environment after adoption. Deployment does not run `env-check` for the host: DevOps keeps a private backup, then runs the new release's `bin/env-check.sh --sync <host-env-file>` and `bin/env-check.sh <host-env-file>`, resolving remaining layout errors without printing values. Missing keys can use defaults during deploy; review whether those defaults suit this host before it runs. If a release calls for media storage repair, first run `app:media:storage-check` without repair on the selected runtime. Repair on a prod runtime, including deployed dev, needs backup and `--repair --force`; follow [media maintenance](media.md) rather than assuming “dev” removes the confirmation.

### Approval and merge of an update

**What happens.** An update brings starter history written by both bots. Older review wrappers can both refuse it with exit 5. From v3.5.2 (#1995), a verified `starter/update-*` PR into `develop` has a bot-approval route comparable to a verified back-merge; an ordinary mixed-author feature PR does not gain that exception.

**What to do.** The PO selects the reviewer through [Review independence and routing](runbooks/agent-operations.md#review-independence-and-routing), with v3.5.2's verification available. The eligible reviewer files the formal approval through the review wrapper. Retain the update report and list any project fixes in the PR body. Do not bypass a refusal with a direct API approval. Before that tooling is adopted, send a `PO action:` hand-off for the human whitelist approval after exact-head checks pass. After approval, the PO/lead merges the update using Gitea's **merge commit** style, preserving the starter ancestry. The feature/fix squash auto-merge command is not the update merge route.

**Details.** [Current review operation](runbooks/agent-operations.md) and [the ancestry contract](../plan/40-starter/41-build-out.md#merge-without-conflict).

The PR opener is the normal author bot, never the settings bot. Its body records taken/kept/hand-merged paths, applicable upgrade notes with reasons, project fixes, migrations and deferred steps. The reviewer checks the report, project changes (`git diff <tag>..<head> -- <build-out-paths>`) and the clean tag merge (`git merge-tree`), rather than re-reviewing all incoming starter history. After approval and green exact-head CI, the authorized PO/lead uses the normal merge identity:

```sh
. bin/lib/common.sh
gitea_api POST '/repos/<owner>/<repo>/pulls/<pr>/merge' '<merge-request.json>'
```

The request file contains `{"Do":"merge","head_commit_id":"<full-reviewed-head-sha>"}`. This preserves ancestry; never squash or rebase an update. Do not use the feature/fix auto-merge helper for it.

Merge an update from v3.8.1 or older with the `bin/pr-merge.sh` of the update branch. The one of v3.8.1 cannot read 50 or more status messages and stops with "no list of statuses".

Issue #2010 (v3.6.0) teaches `bin/pr-merge.sh` the update route. Until that release is adopted, use the explicit merge-commit route above after review and exact-head CI; do not assume the older helper recognizes an update PR.

### A first update on red develop

**What happens.** The first project package can need a starter fix while the update PR needs that project's configuration or content fixes to pass CI. Retargeting the package back and forth does not remove either dependency.

**What to do.** Give the PO the failing jobs and their causes. For this bootstrap case, prepare the starter update from `develop`, then squash the necessary first project package onto that update branch. Keep the starter-tag merge intact; squash only the project package. Use one author model for the project fixes, list them in the update PR and review the combined result through the approval route above. Merge the now-green update into `develop` with a merge commit, then continue project work from it. Close or replace the superseded package PR so the same changes are not merged twice. This is a recovery package, not permission to merge red CI or weaken protection. Retargeting a PR to the update branch does not help: CI triggers target `develop` and `main`.

**Details.** [Adopt a starter release](../UPGRADING.md#adopt-a-starter-release), [finish its PR](../UPGRADING.md#finish-the-update-pr), and [the rule for a red develop](../plan/00-way-of-working.md#merge). Record the bootstrap recovery and its included fixes on the project issue.

### When a required check is red

Compare the failing test on project `develop`, the update head and an isolated pristine tag, including a valid build-out lock where the behavior depends on one. A red only in a legitimate build-out configuration can still be a starter defect. Report job/test, full SHAs, reproduction and results on one project issue linking the starter defect. Do not fabricate an invalid lock to create a reproduction.

Wait for the correcting tag or lift the open update PR to it. An explicit human-owner exception may name one PR and the known red cases; agents never grant it themselves or turn off protection. Other PRs remain blocked unless their own runs add no failures and the owner explicitly extends the exception to each named PR. Keep the nightly issue linked until fixed. [Red-check procedure](../UPGRADING.md#a-required-check-is-red).

A fix existing only on starter `develop` cannot be copied as Core files, even when offered by the starter PO: the boundary still compares with the adopted tag. Pre-tag compatibility trials need a separately agreed, disposable local experiment, never a deployment or a merge of untagged Core into the build-out. The supported updater accepts release/test tags, not `upstream/develop`; wait for a tag for real adoption.

After an update, each open branch's author checks compatibility with the new `develop`, rebasing where a conflict requires it. Compare against its last approved head with `git range-diff <old-base>..<old-head> origin/develop..<new-head>` and inspect changed project paths with `git diff <old-head> <new-head> -- <paths>`. A clean rebase can still lose project imports in seeded files. Restore intended lines, rerun affected journeys and review the new head. Do not weaken assertions to accommodate lost behavior.

## Project stylesheets and guards

### Allowed declarations and colour roles

Start component SCSS with `@reference "#basic.css";`. The [Stylelint configuration](../frontend/.stylelintrc.json) and [current design rule](../plan/90-reference/93-design-system.md#styling-rule-only-apply) accept custom properties and `@apply`, plus selectors and permitted at-rules. They refuse ordinary properties, including `content`, `clip-path`, `mask`, `aspect-ratio` and `grid-template-areas`; the older exceptions described in the gap list no longer apply. Core global/basics exemptions are not project escape routes. No `!important`, hex colours or component `@keyframes`.

A design token is a named design value. A colour role describes its purpose, such as a surface or the text on it, and can resolve differently in light and dark. Prefer these roles to a fixed palette tone so a project stays readable in both schemes.

Custom-property values must not match `/#|rgb|hsl|\d(px|rem|em|%)/`. Use keywords, unitless numbers or token calculations, for example `--blur: calc(var(--bx-space-unit) * 8)`. Percentages, literal lengths, colours and `url(#id)` fail this rule; SVG geometry/references belong in template attributes. The [apply guard](../bin/tests/no-arbitrary-apply.sh) refuses any `[` in an `@apply` statement, including multiline statements. Tailwind's `blur-(--blur)` syntax avoids brackets but is not permission to hide arbitrary values in the variable. Prefer an existing token/utility; a missing repeated value needs the starter's approved extension route.

Do not treat `dark:` as universally broken. The generated theme defines it for `[data-scheme="dark"]`, and the build-out's corrected measurement confirms an element's own rule can match. The reported dead case was `li::before { @apply dark:border-…; }`; apply `dark:before:…` to the `li` rule instead and verify the compiled result on the actual page. A `details` case was reported without a reproducible selector, so do not generalize it. The apply guard now rejects these dead selector shapes; use scheme-aware roles and measure both schemes. Use `dark:` only where the compiled selector works on the intended element. Do not add a blanket ban or assume a green guard proves the selector matches.

The token schema is closed: change supported values in `design/tokens.json`, not arbitrary palette, role or text-style names. The optional categorical group and `project.colors` below are bounded supported extensions, not general role creation. Categorical utilities and contrast by use are covered by #2011 (v3.6.0). Until adoption, use only utilities the adopted generator emits and its supported categorical contract; measure the actual foreground/background pair for its intended use.

#### Project colours and `dark:` in component SCSS

Declare a scheme-dependent colour under `project.colors` in `design/tokens.json`:

```json
{
  "project": {
    "colors": {
      "soft-tint": {
        "light": "#f0f5ff",
        "dark": "#182030",
        "on": { "light": "#111111", "dark": "#eeeeee" },
        "use": "ground"
      }
    }
  }
}
```

Both scheme values are required. Names are lowercase kebab case, at most 48 characters.
`on` is optional: one hex for both schemes or a `{ "light", "dark" }` object. It must reach
4.5:1 against the role in every theme. `use` follows categorical colours: `ground` (default)
reports contrast against `surface` as information; `graphic` requires 3:1. Set `graphic` for a
border, icon or diagram whose colour conveys information without text. For another ground,
declare the pairing in `design/contrast-pairs.json` with the generated role names.

`yarn tokens:build` emits `--bx-project-soft-tint` per scheme and the utilities
`bg-project-soft-tint`, `text-project-soft-tint`, `border-project-soft-tint`,
`fill-project-soft-tint` and `stroke-project-soft-tint`. The optional text colour is
`--bx-on-project-soft-tint`, usable as `text-on-project-soft-tint`. Roles appear in the existing
style guide colour table and token report. They are fixed across themes and runtime seed
overrides. With no `project` namespace, generated files remain byte-identical.

```scss
@reference "#basic.css";

.tinted {
  @apply bg-project-soft-tint text-on-project-soft-tint;

  &::before {
    @apply border-project-soft-tint;
  }
}
```

Plain `@apply dark:bg-primary` on an element rule works, including `details` and
`details[open]`. Inside `.tinted::before`, Tailwind places the scheme condition after the
pseudo-element (`.tinted::before:where(...)`), which cannot match. `before:dark:` also
compiles to a dead selector. The stylesheet guard rejects these orders with a project-role
hint. Prefer a project role for a scheme-dependent colour; when a variant is needed, put
`@apply dark:before:bg-primary` on `.tinted` itself (`dark:after:` for `::after`).

### Depth, gradients and budget

Tailwind's default theme is reset by the [theme generator](../frontend/tools/tokens/emit-css.mjs). Familiar default names need not exist. Use the generated theme and [utility definitions](../frontend/tools/tokens/emit-utilities.mjs), not a list copied from Tailwind examples.

| Purpose      | Current route                                                                                |
| ------------ | -------------------------------------------------------------------------------------------- |
| Elevation    | `shadow-none`, `shadow-low`, `shadow-medium`, `shadow-high`; theme `shadow` supplies tint    |
| Layers       | `z-base`, `z-raised`, `z-header`, `z-dropdown`, `z-overlay`, `z-dialog`, `z-toast`, `z-skip` |
| Blur         | `blur-header`, `backdrop-blur-header`, using `layout.headerBlur`                             |
| Gradients    | `bg-linear-to-*`, `bg-radial`, `bg-conic`, role-based `from-*`, `via-*`, `to-*`              |
| Page effects | `bg-texture`, `bg-page-glow`, `glass`, `glass-solid`                                         |
| Weight       | `weight-regular`, `weight-medium`, `weight-semibold`, `weight-bold` from the text styles     |

Do not expect default `shadow-md`, inset/drop/text shadow scales, default blur sizes, `font-semibold`, `tracking-*` or animation scales. Weight/spacing normally come from a named text style. Masks, rings and blend utilities still need a compile/build check with the selected tokens; passing the source guard is not proof that Tailwind has a utility.

Use role colours for gradient stops; palette tones do not adapt to the scheme. Use supported interpolation modifiers such as `/oklch` for interpolation rather than writing Tailwind's private `--tw-gradient-*` state. Gradient text needs a readable solid role colour first, transparent text only within a matching `@supports` condition, and solid text/no image in forced colours. Measure every stop and the actual composite background; a two-endpoint token check does not prove a whole text gradient. If these conditions cannot be met with allowed utilities, keep the solid colour and request the missing option.

`glass` follows the page surface, so it is not automatically suitable on a dark band. Use an opaque band-role surface until a measured band treatment has its unsupported-blur and reduced-transparency fallbacks. `tokens:check` does not prove every translucent composite. `band-dark-end` supplies the end of `dark-gradient`; omission falls back to this file's `band-dark`, producing a flat band. Check text contrast against both ends and intermediate visible backgrounds.

Page texture opacities are capped at glow 0.06, grain 0.03 and grid 0.02 in the schema. `body::before` paints that texture across the page, not one band. Use zero to disable it. A band's own static layer can use role colours, for example a centred radial glow or an inline SVG grid with geometry attributes and decorative accessibility attributes. It still needs contrast and layout checks; page texture caps are not permission to obscure band text.

Each compiled component stylesheet warns above 4 kB and fails above 8 kB (`frontend/angular.json`). Keep below 4 kB where possible; list any warning with size and reason in the PR. Utility families can repeat Tailwind `@property` registrations and fallbacks in each component, so source line count does not predict compiled size. The source list's approximate 2 kB per family is an observation, not a constant budget rule. Measure the build.

Share repeated effects once in a project UI component. A deliberately unencapsulated component uses `ViewEncapsulation.None`, uniquely scoped project classes, explicit imports on every route that needs it and proof that its lazy loading delivers the styles. It remains subject to the same guard and budget. Use existing grid/span/ratio utilities for layout. R-93-13 forbids Sass mixins in components: the historical project mixins in the source list are not a supported general recipe. A value the schema cannot represent needs a starter request or a written interim approval, not a hidden arbitrary value or duplicate Core page frame. Hash-and-digit comments can also trip a colour-literal guard; write `issue 1234` and put the link in project documentation instead of `#1234` in guarded code.

### Type, fonts and global changes

Text sizes follow `type.scale.display.base * ratio ** step`, with fractional steps allowed. A style selects `step`, optional `stepMobile`, `weight`, `letterSpacing` and a line-height family. There is no arbitrary per-style line height or new style name. Without `stepMobile`, the generated mobile size drops two steps from step 4, one from step 1, none below. `body-1` is shared with forms and admin; changing it to solve a post-body design changes those too. Some Core components select their own text styles: inspect their accepted options before changing global tokens.

Ship project font faces through `frontend/libs/project/brand/brand.json` and its font/assets folders using [the brand extension](extension-points/design-tokens-and-translations.md#brand-fonts-logo-favicons-banner-icons). Set the families in `design/tokens.json`. They also reach admin. Check glyphs in every project language, weights, wrapping, `ch`-based measures and initial loading. Do not copy the starter font's fallback metrics. Measure the new font's width ratio and ascent/descent against the chosen local fallback; without measured metrics, omit that custom fallback entry and its family reference rather than invent values. [Font measurement](fonts.md).

For a project logo, supply `frontend/libs/project/brand/assets/mail/logo.png` or install vips (including `vipsheader`) on every build host to generate it from an SVG `logo.full.light`. A PNG or WebP logo requires the mail PNG. The supplied file wins and must meet the [mail logo requirements](extension-points/design-tokens-and-translations.md#brand-fonts-logo-favicons-banner-icons). The pipeline has no vips: with only an SVG, `yarn tokens:build` and `make check` warn on your machine and print the command that puts the generated PNG in its place; commit that file. Only a brand without a declared logo can inherit the starter PNG. If generation or validation fails, `yarn tokens:build` stops before writing brand output. When the image changes, increment `app.mail_logo_version` (default `1`) under `parameters` in `backend/config/project/services.yaml` to refresh the fallback URL.

After changes to font, type, frame, spacing or other global tokens, recheck every affected page type and admin at the QA widths and in both schemes, including 768–1023 px where starter and project breakpoints may differ. Run layout and affected project journeys. Change an expected measured value only after measuring the new result and confirming the underlying accessibility/layout rule still holds.

### Motion preparation and pause controls

Use the shipped `bx-motion` and `motionScore` API in lazy public content, with a complete still frame. A `bxMotionPart` cannot contain another `bxMotionPart` in the same scene: [the runtime](../frontend/libs/core/components/motion/motion-part.ts) refuses it. Until composition ships, animate either the outer line or the inner caret, not both:

```html
<div bxMotionPart="line"><span class="caret"></span></div>
```

Or leave the outer `div` unmarked and put `bxMotionPart="caret"` only on the inner span. No nested scenes, header/navigation/forms, admin or mail motion; no CSS keyframes, SMIL, direct WAAPI, canvas or animated-image workaround. [Motion contract](extension-points/continuous-motion-r-93-30-1958.md).

The scenes of a page share one quiet pause sign in the lower end corner of a scene whose corner is in sight; keep that corner clear for it. Place `<bx-motion-pause />` where the page wants the sign elsewhere, or give a scene its own control with `control="overlay"` or `control="strip"`. `look="boxed"` shows the framed button. Reduced motion, forced colours, print and off-screen behavior remain part of the contract; run `expectMotionContract(page)` on the hydrated project scene.

## Contact data and legal pages

### Supply the complete operator record

**What happens.** In both content models, a declared `operator` object is a complete replacement. The loader checks it against the admin editor's required fields and conditional duties before writing any set data. Missing or empty required fields refuse the whole load with a list of keys; nothing is changed. An empty object also refuses. Omitting `operator` preserves the stored record. A first load replaces a missing or seeded-demo operator; an edited operator is preserved until explicit `--overwrite`. An already-loaded set without `--overwrite` does nothing.

**What to do.** Before loading an existing build-out set after the upgrade, complete its operator record using `required` and the applicable `rules` in [operator-rules.yaml](../backend/config/operator-rules.yaml). Include people, address, contacts, internal mail routing, hosting and the legal form's registrations. Supply every intended optional value too: omitted optional fields are cleared (`null` for nullable fields, `[]` for lists), including previous demo details and developer credit. The report names only keys that previously held a value. Check the resulting operator in admin and the public footer and legal pages before publication. Use the documented confirmation and backup procedure when an overwrite is needed. See the [breaking upgrade note](../UPGRADING.md#complete-operator-records-in-content-sets-2002).

**Details.** [Project set format](extension-points/project-content-sets.md), [load and overwrite behavior](operations.md#load-a-demo-set), [operator replacement](../backend/src/Core/Fixtures/DemoSetOperator.php), and [operator field validation](../backend/src/Core/Site/Application/OperatorRecord.php).

`hostingProvider` and `hostingCountry` are required; `null` is not a substitute for confirming the real provider. People use the supported name/`sameAs` objects. Get every business value from an owner-confirmed source, and keep the field-by-field source record private.

### Contact privacy notice and acknowledgement (#2107)

Contact forms show a privacy notice and a keyboard-accessible privacy link before Send by default.
Visitors can send with or without JavaScript without checking a box. To require acknowledgement,
create or extend `backend/config/project/services.yaml`:

```yaml
parameters:
    app.contact.require_acknowledgement: true
```

Project configuration loads after the starter services. This one boolean controls the API validator,
the no-script adapter and the public `contact.requireAcknowledgement` field of `GET /api/site`.
The website reads that shared snapshot before presenting its form. Older servers without this field
keep the required-checkbox behavior.

Override `contact.form.privacyNotice`, `contact.form.consent`, `contact.form.privacy` and
`contact.error.consent` in `frontend/libs/project/i18n/<locale>/pages.json` for every supported
language. The legacy key names remain supported; their copy describes a notice or acknowledgement.
For the no-script validation page, override `backend/templates/core/contact/texts.<locale>.html.twig`
through the matching `backend/templates/project/contact/` template path using
`bin/starter-override.sh`. Keep both transports' copy aligned.

The optional JSON transport field remains `consent`. When required, only boolean `true` passes;
when disabled, omitted, false and legacy true values are ignored equally. Native checkbox values
are normalized by the no-script adapter. No acknowledgement, timestamp or copy version is saved
in requests, activities, mail or browser storage, or displayed on the thank-you summary.

### Public contacts and private routing

Only released public fields may reach public responses. Recipients, `fromAddress`, `bounceAddress`, `publicReplyAddress`, private person contacts and `dpoEmail` stay internal; never fill a missing public value from one of them. Use [the operator rules](../backend/config/operator-rules.yaml) and [the privacy boundary](security.md). A need for a public DPO contact requires the approved public route, not exposure of `dpoEmail`.

Project templates, translations and Markdown do not hardcode telephone/e-mail values. Read the masked operator projection and render it through `bx-contact-link`; decoding happens after hydration. The HTML delivered by the server must have neither the unmasked values nor actionable `mailto:`, `tel:` or `wa.me` contacts. Check delivered HTML with `curl` as well as hydrated links with Playwright. Also inspect images, SVGs and downloadable files: masking HTML does not hide a number printed in an image.

When phone/mobile/chat identify the same number, the intended contact list merges them and supplies an accessible chat-icon link rather than repeating rows. This checkout's footer has `footerContacts`; it is not a public shared project-row API. Until the shared implementation is adopted, keep any project implementation within its approved scope, using the existing masked-contact helpers after hydration, and test contact page, legal page, footer and closing band together. Do not copy a private footer helper into project code or assume the footer's behavior proves the others.

Never paste real contact data into Gitea descriptions/comments, commit messages, reports or screenshots. Refer to field names and private sources; redact evidence. Editing a Gitea comment leaves history, so a leak needs the human administrator's cleanup of historical versions. The intended operator fixture may contain approved publication facts; this does not authorize repeating them in coordination text.

Project tests assert distinguishing facts such as the approved trade name and owner, not a city the demo could share. A project journey checks start, contact and legal pages after hydration, their decoded links, and absence of demo markers such as `Demo Studio`, `Basic Demo`, `Fictional demo` and `public.invalid`. Use synthetic contacts in test output and avoid printing the real values on failure.

### Legal text and measured claims

Core legal templates remain effective while `content/project/legal/` is empty. A starter update can therefore change public legal text without changing a project file. Review effective legal pages on every adoption. Project overrides take precedence; review upstream changes against them. Starter template tests select shipped templates, while project tests must check their own effective public endpoints, required disclosures, masked contacts and unresolved placeholders. [Legal adaptation and project tests](legal-templates.md#starter-tests-and-project-overrides).

The project owner supplies legal/business decisions and obtains qualified review; these decisions are **not the starter's concern**, because templates cannot determine the actual business, providers or processing. Follow [the publication checklist](legal-templates.md#operator-decisions-before-publication), keep all enabled languages consistent and do not invent facts to remove a placeholder.

Before saying a plain visit stores nothing, measure the adopted build-out version in a fresh browser context across start, listing and post. Check `context.cookies()` for HttpOnly cookies and inspect local/session storage; `document.cookie` alone is insufficient. Separate anonymous visits from sign-in, appearance and consent choices. Check actual network origins and embeds too. Repeat after an update. QA reports a false claim to the PO with evidence; it does not silently reword approved copy to match a defect.

## Needs for the starter

### Check the existing shell options first

Use the [extension reference](extension-points/routes-navigation-and-content-projection.md) and style guide before briefing design. This index points to the accepted controls; the public option types define exact values and defaults.

| Project entry                      | Controls and scope                                                                                                                      | Reference example                                                                             |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `SITE_HEADER` in `site.ts`         | Claim/CTA slots, `cta.replacesEntry`, rows, alignment/band, language switch/order, appearance, locale and compact logos, phone height   | `/en/styleguide/templates#site-header`                                                        |
| `SITE_FOOTER` in `shell.ts`        | Quick links, claim/bottom slots, column order/visibility, surface, brand row, density, logo, contact labels, language placement and bar | `/en/styleguide/templates#site-footer-options`                                                |
| `SITE_FOOTER.pageFrame.head`       | Tone, alignment, eyebrow, breadcrumb, lead and media layout for supported page types                                                    | [Page head types](../frontend/libs/core/components/page-frame-options/page-frame-options.ts)  |
| `SITE_FOOTER.pageFrame`            | `bodyAlign`, `bandSpacing` and `childTiles` for managed content; width/measure values live in tokens                                    | [Page frame types](../frontend/libs/core/components/page-frame-options/page-frame-options.ts) |
| `SITE_FOOTER.pageFrame.closing`    | Body component/text, action, split/stacked layout and second line on supported page branches                                            | [Page frame contract](extension-points/page-frame-and-header.md)                                    |
| `SITE_THEME_OPTIONS` in `shell.ts` | Public scheme pin; pinning also removes the public appearance/theme choices                                                             | [Theme options](extension-points/routes-navigation-and-content-projection.md)                       |

Options are opt-in. Header/footer are Core components and cannot be replaced arbitrarily. Slots do not remove structural constraints: bottom content stays with the copyright bar, hiding the operator column hides its related details, and the brand-row claim has its defined order. Request a missing arrangement instead of overriding Core selectors.

The current closing band reaches managed pages/groups, posts and not-found, not listing/legal branches. Its built-in dark tone is not a gradient option. A custom closing body can compose accepted effects within the documented slot, but cannot make an unsupported page branch render it. `pageFrame.head.lead: 'regular'` chooses `text-lead`; default is `body-1`. Starter head typography switches to mobile variants below `md`; measure the intermediate widths if project components use `lg` instead. Do not promise listing lead, eyebrow or closing behavior until the release containing that extension is adopted.

### File a need and retire interim work

File a project issue labelled `step:starter` and link the corresponding starter issue. A weakness in security goes to the private form instead ([SECURITY.md](../SECURITY.md)), never into an issue. Give the desired user result, current behavior, adopted tag, file/line or measured failing output, affected page/width/scheme and a minimal reproduction. Group an audit's related findings into one ranked list rather than dozens of unprioritized wishes. The starter PO decides scope and release; record adoption tag/PR/result on its release issue.

An interim solution needs the starter PO's written approval on that issue **before use**. [R-41-12 to R-41-20](../plan/40-starter/41-build-out.md#merge-without-conflict) require build-out paths only, no copied Core, named environments, backup before each data change, an ending release and a `docs/project/` record. Manual SQL is limited to local/dev. Remove the interim solution in the PR adopting its ending release. Historical approvals are not general permission for another project.

### Starter issue map

The release targets below are the PO's assignment for this guide; #2006 and #2009 are marked shipped here. Follow the linked interim instructions until the correcting release is adopted by your project. An issue being planned or merged in the starter is not adoption by your project.

| Guide point                                                                                                                        | Starter issue and release                                                  | What it fixes; what to do until adoption                                                                                                                                                                                                                                                  |
| ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Complete operator record](#supply-the-complete-operator-record)                                                                   | #2002 · v3.6.0            | A declared operator is a complete replacement, validated before any set data is written; omitted optional keys are cleared. Complete existing records before loading and verify admin and public output.                                                                                  |
| [Project blocks in admin](#project-blocks-in-admin)                                                                                | #2004 · v3.7.0            | Preview texts, block labels and Contents editor previews; remove `x-demo` from build-outs; tolerate deleted examples in starter exception lists. Until adoption, check the public rendering, keep example files required by current checks and omit the demo block from customer content. |
| [Update merge driver](#prepare-the-update-branch)                                                                                  | #2006 · shipped in v3.5.2 | Scope `merge.ours.driver` to the update's own merge. Clean up the persistent `true` setting left by older updates before ordinary project merges.                                                                                                                                         |
| [Migrations and mapping drift](#migration-safety-and-post-steps)                                                                   | #2008 · v3.6.0            | Starter migration/mapping correction; no build-out action. Adopt normally; do not add project repair SQL or migrations for it.                                                                                                                                                            |
| [Dark picture variant](#post-bodies-and-images), [listing SEO](#navigation-and-what-a-set-cannot-express)                          | #2009 · shipped in v3.6.0 | Listing nodes take `seoTitle` and `metaDescription` by language (v4); body pictures take `darkId`, v4 image, text-image and gallery blocks take `darkMedia`. Adopt normally; use the keys as described in the linked guide points.                                                        |
| [Trusted tag and first-update worktree](#prepare-the-update-branch), [update merge helper](#approval-and-merge-of-an-update)       | #2010 · v3.6.0            | Require the trusted tag on upstream `main`; teach `pr-merge.sh` the update route; review the first update onto v3.5.2+ from its branch's worktree. Until adoption, verify ancestry, use that worktree's verifier and the explicit merge-commit route.                                     |
| [Motion controls and score](#motion-preparation-and-pause-controls), [categorical colours](#allowed-declarations-and-colour-roles) | #2011 · v3.6.0            | One page pause control, overlay control, document-order stagger, per-step curve, categorical utilities and contrast by use. Until adoption, retain the per-scene strip, use supported score/utility options and measure contrast for the intended use.                                    |
| [Project colour roles and `dark:`](#allowed-declarations-and-colour-roles)                                                         | #2013 · v3.7.0            | Declare project roles with light/dark values under `project.colors`; the apply guard rejects dead `dark:` selectors. Verify compiled selectors and both schemes.                                                                                                                          |
| [Post date on a dark head](#post-bodies-and-images)                                                                                | #2007 · v3.6.0            | Readable post date on a dark page head. Until adoption, select a supported readable head tone and check the post in both schemes.                                                                                                                                                         |

## Source-point map

Two build-outs supplied lists of gaps, called N and F here; the lists have topic names but no point IDs. IDs below are assigned by source chapter and main-table row: `N6.3` means list N, chapter 6, third point; `F8.7` means list F, chapter 8, seventh point. List N has 88 main-table rows (including its 11 contradiction rows), beyond the issue's original 77; list F has 44. All are mapped below. Appendix A in each source already marks documented topics, B retires obsolete reports and C merges duplicates; these are not additional open points. Their still-valid instructions are covered by the same lifecycle chapters.

| Source ID | Topic                                | Answer in this guide                                                               |
| --------- | ------------------------------------ | ---------------------------------------------------------------------------------- |
| N1.1      | Who does what                        | [Responsibilities](#responsibilities-and-permissions)                              |
| N1.2      | Lead and merge-driver limits         | [Responsibilities](#responsibilities-and-permissions)                              |
| N1.3      | Long commands and exit codes         | [Responsibilities](#responsibilities-and-permissions)                              |
| N1.4      | Briefs, refusals and measured claims | [Responsibilities](#responsibilities-and-permissions)                              |
| N2.1      | Repository setup                     | [Repository access](#repository-access-and-credentials)                            |
| N2.2      | After init and first push            | [Initialize](#initialize-and-push-for-the-first-time)                              |
| N2.3      | Bot and settings tokens              | [Credentials](#repository-access-and-credentials)                                  |
| N2.4      | Scripts default to starter           | [Credentials](#repository-access-and-credentials)                                  |
| N2.5      | Site name before seed                | [Initialize](#initialize-and-push-for-the-first-time)                              |
| N3.1      | One author                           | [Authorship](#one-author-model-per-pull-request)                                   |
| N3.2      | Wrong attribution                    | [Authorship](#one-author-model-per-pull-request)                                   |
| N3.3      | Lead does not write Codex files      | [Brief and review](#brief-checks-and-review)                                       |
| N3.4      | Codex prompt rules                   | [Brief and review](#brief-checks-and-review)                                       |
| N3.5      | Wrapper and stopped rebase           | [Conflicts](#bundles-and-conflicts)                                                |
| N3.6      | Independent reviewer                 | [Brief and review](#brief-checks-and-review)                                       |
| N3.7      | PO starts review                     | [Brief and review](#brief-checks-and-review)                                       |
| N3.8      | No API bypass                        | [Brief and review](#brief-checks-and-review)                                       |
| N3.9      | PR body                              | [Brief and review](#brief-checks-and-review)                                       |
| N3.10     | Frontend pre-PR checks               | [Brief and review](#brief-checks-and-review)                                       |
| N3.11     | Exact-head CI                        | [Wait and merge](#wait-for-the-head-and-merge)                                     |
| N3.12     | Same-author bundles                  | [Bundles](#bundles-and-conflicts)                                                  |
| N3.13     | Push as author bot                   | [Wait and merge](#wait-for-the-head-and-merge)                                     |
| N3.14     | Rebase committer identity            | [Wait and merge](#wait-for-the-head-and-merge)                                     |
| N3.15     | Codex conflict route                 | [Local conflict resolution](#finish-a-conflicting-rebase-locally)                  |
| N4.1      | Docs-only green                      | [CI scope](#what-a-green-result-proves)                                            |
| N4.2      | Prepared job image                   | [CI variables](#variables-before-the-first-pr)                                     |
| N4.3      | Runner labels                        | [CI variables](#variables-before-the-first-pr)                                     |
| N4.4      | E2E on ordinary PRs                  | [CI scope](#what-a-green-result-proves)                                            |
| N5.1      | Exact environment keys               | [Environment](#environment-and-dependencies)                                       |
| N5.2      | Worktree dependencies                | [Environment](#environment-and-dependencies)                                       |
| N5.3      | Worktree Docker stack                | [Stack selection](#select-a-stack-deliberately)                                    |
| N5.4      | Side ports and proxy                 | [Stack selection](#select-a-stack-deliberately)                                    |
| N5.5      | Journey rate limits                  | [Stack selection](#select-a-stack-deliberately)                                    |
| N6.1      | Content row fields                   | [Set files](#files-and-fields)                                                     |
| N6.2      | Text front matter                    | [Set files](#files-and-fields)                                                     |
| N6.3      | Seven positional term names          | [Set files](#files-and-fields)                                                     |
| N6.4      | Listing slug                         | [Set navigation](#navigation-and-what-a-set-cannot-express)                        |
| N6.5      | Duplicate Contact node               | [Set navigation](#navigation-and-what-a-set-cannot-express)                        |
| N6.6      | Code links and hideSeeded            | [Set navigation](#navigation-and-what-a-set-cannot-express)                        |
| N6.7      | Footer listing link                  | [Set navigation](#navigation-and-what-a-set-cannot-express)                        |
| N6.8      | Set limitations                      | [Set navigation](#navigation-and-what-a-set-cannot-express)                        |
| N6.9      | Post Markdown                        | [Post bodies](#post-bodies-and-images)                                             |
| N6.10     | Step cards                           | [Post bodies](#post-bodies-and-images)                                             |
| N6.11     | Cover and body pictures              | [Post bodies](#post-bodies-and-images)                                             |
| N6.12     | Relative dates                       | [Set files](#files-and-fields)                                                     |
| N6.13     | Running image snapshot               | [Load and verify](#build-load-and-verify)                                          |
| N6.14     | Production-mode force                | [Load and verify](#build-load-and-verify)                                          |
| N6.15     | Reader tests and CI set              | [Load and verify](#build-load-and-verify)                                          |
| N6.16     | Project copy voice                   | [Set files](#files-and-fields): client voice is not the starter's concern          |
| N7.1      | DevOps hand-over                     | [First deploy](#hand-over-and-enable)                                              |
| N7.2      | Deploy variables and dev head        | [First deploy](#hand-over-and-enable)                                              |
| N7.3      | Enable last                          | [First deploy](#hand-over-and-enable)                                              |
| N8.1      | Update branch and merge              | [Prepare](#prepare-the-update-branch), [approve](#approval-and-merge-of-an-update) |
| N8.2      | Post-update steps                    | [Post steps](#migration-safety-and-post-steps)                                     |
| N8.3      | First update on red develop          | [Bootstrap recovery](#a-first-update-on-red-develop)                               |
| N8.4      | Update approval                      | [Update approval](#approval-and-merge-of-an-update)                                |
| N8.5      | Open branches after update           | [Red checks and branch compatibility](#when-a-required-check-is-red)               |
| N9.1      | Allowed SCSS declarations            | [Declarations](#allowed-declarations-and-colour-roles)                             |
| N9.2      | Custom-property values               | [Declarations](#allowed-declarations-and-colour-roles)                             |
| N9.3      | Brackets and variable shorthand      | [Declarations](#allowed-declarations-and-colour-roles)                             |
| N9.4      | Available depth utilities            | [Depth](#depth-gradients-and-budget)                                               |
| N9.5      | Gradient text                        | [Depth](#depth-gradients-and-budget)                                               |
| N9.6      | Gradient interpolation               | [Depth](#depth-gradients-and-budget)                                               |
| N9.7      | Elevation and glass                  | [Depth](#depth-gradients-and-budget)                                               |
| N9.8      | Page texture caps                    | [Depth](#depth-gradients-and-budget)                                               |
| N9.9      | Band glows and grids                 | [Depth](#depth-gradients-and-budget)                                               |
| N9.10     | Component budget                     | [Depth](#depth-gradients-and-budget)                                               |
| N9.11     | Utility-family output size           | [Depth](#depth-gradients-and-budget)                                               |
| N9.12     | Shared effects                       | [Depth](#depth-gradients-and-budget)                                               |
| N9.13     | Closed schema                        | [Colour roles](#allowed-declarations-and-colour-roles)                             |
| N9.14     | band-dark-end                        | [Depth](#depth-gradients-and-budget)                                               |
| N9.15     | Type scale                           | [Type and fonts](#type-fonts-and-global-changes)                                   |
| N9.16     | Shared body-1                        | [Type and fonts](#type-fonts-and-global-changes)                                   |
| N9.17     | Font change impact                   | [Type and fonts](#type-fonts-and-global-changes)                                   |
| N9.18     | Fallback metrics                     | [Type and fonts](#type-fonts-and-global-changes)                                   |
| N9.19     | Global token changes                 | [Type and fonts](#type-fonts-and-global-changes)                                   |
| N10.1     | Complete operator                    | [Operator record](#supply-the-complete-operator-record)                            |
| N10.2     | Public/internal contacts             | [Contact boundary](#public-contacts-and-private-routing)                           |
| N10.3     | Masked SSR                           | [Contact boundary](#public-contacts-and-private-routing)                           |
| N10.4     | Merged mobile/chat                   | [Contact boundary](#public-contacts-and-private-routing)                           |
| N10.5     | Rows outside footer                  | [Contact boundary](#public-contacts-and-private-routing)                           |
| N10.6     | Distinguishing operator tests        | [Contact boundary](#public-contacts-and-private-routing)                           |
| N10.7     | Measure cookies                      | [Legal claims](#legal-text-and-measured-claims)                                    |
| N10.8     | Verify site claims                   | [Legal claims](#legal-text-and-measured-claims)                                    |
| N11.1     | Shell option index                   | [Existing options](#check-the-existing-shell-options-first)                        |
| N11.2     | Shell limits                         | [Existing options](#check-the-existing-shell-options-first)                        |
| N11.3     | Closing-band coverage                | [Existing options](#check-the-existing-shell-options-first)                        |
| N11.4     | Regular head lead                    | [Existing options](#check-the-existing-shell-options-first)                        |
| F1.1      | PO communication                     | [Responsibilities](#responsibilities-and-permissions)                              |
| F1.2      | Relayed owner decision               | [Responsibilities](#responsibilities-and-permissions)                              |
| F1.3      | Permission refusals                  | [Responsibilities](#responsibilities-and-permissions)                              |
| F1.4      | Hotfix versus train                  | [Boundary](#boundary-and-working-rules)                                            |
| F2.1      | Project settings token               | [Credentials](#repository-access-and-credentials)                                  |
| F2.2      | Disabled-language files              | [Repository setup](#repository-access-and-credentials)                             |
| F3.1      | Same-vendor independent review       | [Brief and review](#brief-checks-and-review)                                       |
| F3.2      | Mixed-model history                  | [Authorship](#one-author-model-per-pull-request)                                   |
| F3.3      | Retry the same head                  | [Wait and merge](#wait-for-the-head-and-merge)                                     |
| F4.1      | Prepared image                       | [CI variables](#variables-before-the-first-pr)                                     |
| F4.2      | Actual runner labels                 | [CI variables](#variables-before-the-first-pr)                                     |
| F4.3      | Compare full baseline                | [CI scope](#what-a-green-result-proves)                                            |
| F5.1      | Unmerged demonstration               | [Stack selection](#select-a-stack-deliberately)                                    |
| F6.1      | Formal register                      | [Set files](#files-and-fields)                                                     |
| F6.2      | Overwrite and admin edits            | [Load and verify](#build-load-and-verify)                                          |
| F7.1      | Repository-scoped deploy runner      | [First deploy](#hand-over-and-enable)                                              |
| F7.2      | Credential owner writes secrets      | [First deploy](#hand-over-and-enable)                                              |
| F7.3      | Host/address move                    | [Address changes](#address-changes-and-customer-acceptance)                        |
| F7.4      | Deploy record                        | [Deploy verification](#load-content-and-check-the-public-preview)                  |
| F8.1      | Update opener/reviewer/merge         | [Update approval](#approval-and-merge-of-an-update)                                |
| F8.2      | Lift or skip tags                    | [Update preparation](#prepare-the-update-branch)                                   |
| F8.3      | No copied develop fix                | [Red checks](#when-a-required-check-is-red)                                        |
| F8.4      | Starter's own red tests              | [Red checks](#when-a-required-check-is-red)                                        |
| F8.5      | Kept bytes still need porting        | [Update preparation](#prepare-the-update-branch)                                   |
| F8.6      | Requirements missing from notes      | [Update preparation](#prepare-the-update-branch)                                   |
| F8.7      | Worktree without stack               | [Migration safety](#migration-safety-and-post-steps)                               |
| F8.8      | Generated token report               | [Update preparation](#prepare-the-update-branch)                                   |
| F8.9      | Host environment keys                | [Post steps](#migration-safety-and-post-steps)                                     |
| F8.10     | Storage repair confirmation          | [Post steps](#migration-safety-and-post-steps)                                     |
| F8.11     | Pre-tag experiment                   | [Red checks](#when-a-required-check-is-red)                                        |
| F9.1      | Hash/digit colour guard              | [Style guards](#depth-gradients-and-budget)                                        |
| F9.2      | Font weight and tracking             | [Style guards](#depth-gradients-and-budget)                                        |
| F9.3      | Layout values/mixins                 | [Style guards](#depth-gradients-and-budget)                                        |
| F10.1     | Contact data in coordination         | [Contact boundary](#public-contacts-and-private-routing)                           |
| F10.2     | Contacts printed in images/files     | [Contact boundary](#public-contacts-and-private-routing)                           |
| F10.3     | Update changes legal text            | [Legal text](#legal-text-and-measured-claims)                                      |
| F10.4     | Required host provider               | [Operator record](#supply-the-complete-operator-record)                            |
| F11.1     | Interim approval and ending          | [Starter request](#file-a-need-and-retire-interim-work)                            |
| F11.2     | Usable ranked requests               | [Starter request](#file-a-need-and-retire-interim-work)                            |
| F12.1     | Tests consume project files          | [Starter tests](#starter-tests-also-read-project-files)                            |
| F12.2     | Outer proxy preview                  | [Preview check](#load-content-and-check-the-public-preview)                        |
| F12.3     | Customer acceptance                  | [Acceptance](#address-changes-and-customer-acceptance): project decisions          |
| F12.4     | Rehearse content-model switch        | [Acceptance and rebuild](#address-changes-and-customer-acceptance)                 |
| F12.5     | Starter-red develop                  | [Red checks](#when-a-required-check-is-red)                                        |
