# Local development

With Docker running, a fresh clone needs one command:

```bash
make setup
```

Open <https://localhost:10210/en>. Use the host name `localhost`, not `127.0.0.1`, for the local admin: the Origin check allows only the configured site origin, so signing in from `https://127.0.0.1:10210/admin` is refused with 403 and the form then shows the generic "e-mail or password not correct" message. `make setup` creates the ignored `.env` with `DOCKER_MODE=dev`, generates empty secrets, starts the development stack, runs migrations and seeds the first content. Later `make dev` starts it again. `make dev` installs the container dependencies, applies bind mounts and waits for health checks before printing the endpoints. Angular CLI serves SSR and watch mode from one process: host ports 10240 and 10242 reach that same server. Polling detects bind-mount changes; nginx forwards its hot-reload WebSocket through Caddy. The admin dev server listens on 10243 under `/admin/`; nginx sends `/admin/` to it with `NGINX_ADMIN_MODE=dev` and to the production build behind its CSP with `static`. Leave `NGINX_ADMIN_MODE` empty in `.env`: the scripts then use `dev` for `DOCKER_MODE=dev` and `static` otherwise, and an explicit value wins. `make dev` warns when `.env` says `static` and no admin build exists in `frontend/dist/admin/browser` (`/admin/` would answer 404).
The dev Node container has a 10 GiB RAM limit for both Angular servers and their build helpers. Give the Docker VM enough memory for that limit plus the other services in your selected stack. The starter launcher limits each Angular build to one TypeScript compilation thread and two transformer workers (`NG_BUILD_PARALLEL_TS`, `NG_BUILD_MAX_WORKERS`). The per-watcher V8 heap caps remain configurable through `DEV_PUBLIC_HEAP_MB` (2560 by default) and `DEV_ADMIN_HEAP_MB` (2048 by default), both sized for the rebuild after a pull that changes many files. If the admin watcher exits, the launcher restarts it while the public watcher keeps serving. The dev health check observes the public `/healthz` endpoint and the admin listener while it rebuilds.

`make dev` neither migrates nor seeds, by design. After a fresh `make dev`, or whenever the database is new, run `make migrate ARGS="--mode dev"` and `make seed ARGS="--mode dev"` (and `make caddy-trust` for HTTPS). Without `--mode`, both take `DOCKER_MODE` from `.env`; with `prod` there they would use the production PHP image. Until then `/api/greeting` fails: with 500 before the migrations, with 404 (no greeting names) after them but before the seed. `make dev-native` does migrations and seeding itself.

For native development, install the prerequisites below, then run:

```bash
make dev-native
```

No Docker is required. The launcher reads `.env`, falling back to `.env.dist` with a message, without evaluating either file. It installs dependencies only if `backend/vendor/` or `frontend/node_modules/` is missing, runs SQLite migrations, then `app:seed` (idempotent, inserts only missing demo data such as the operator and greeting names), and starts Symfony and Angular in separate process groups. It waits for `/api/health` and `/en` before reporting readiness. Without a usable `APP_SECRET` (at least 16 characters) in `.env`, the launcher generates a development secret once per checkout in the ignored `var/dev-native.secret` (0600) and reuses it; it is handed to the backend only and never printed. API and media requests through Angular proxy to Symfony. Native mode sets `APP_ENV=dev`, `LOCK_DSN=flock`, `MEDIA_XACCEL=0`, a local SMTP DSN and the frontend public URL. Every PHP process of the native start and of the native gate has the memory limit of production, whatever your own `php.ini` says (`bin/lib/dev-native-php/memory.ini`, read through `PHP_INI_SCAN_DIR`; a directory you have set there yourself is kept).

Messenger workers run with `--memory-limit=96M --time-limit=600 --no-debug`: they finish the current message before recycling at the memory or ten-minute lifetime limit. The native supervisor restarts the worker after normal exits and failures with a five-second pause; `make dev-native-stop` stops loop and worker together, and diagnostics stay in `var/dev-native-worker.log`.

## Local AI helpers

`make ollama` starts the local Ollama server from the settings in `.env` (details and security note in [tooling](tooling.md#local-ollama-server)); `make ollama ARGS=pull` fetches the configured models once. Agents use it for pre-reviews, translation drafts and a first visual pass over screenshots before the Codex review.

## What runs where

Defaults below come from `.env.dist`; the launcher output reflects configured ports. Paths `/en`, `/de`, `/pl`, `/fr`, `/es`, `/nl` and `/it` are rendered on the server.

| Mode / command | Website | API / health | Data and mail |
| --- | --- | --- | --- |
| Docker `make dev` | Caddy TLS 10210, nginx HTTP 10200; Angular SSR + watch 10240 / 10242 | `https://localhost:10210/api/health` | Selected engine; both MariaDB 10260 and PostgreSQL 10261 available; smtp4dev 10225 / 10226 / 10227 |
| Native `make dev-native` | `http://localhost:10252/en` (SSR + watch), admin `http://localhost:10253/admin/` | `http://localhost:10201/api/health` | SQLite under `backend/var/data/basic.sqlite`; optional native smtp4dev 10250 / 10251 / 10254 |
| Docker `make up` (prod) | Caddy TLS 10210, nginx HTTP 10200; built SSR internally | `https://localhost:10210/api/health` | Selected engine, no mail catcher |
| Docker staging (`--mode staging`) | Built SSR through Caddy / nginx | Same API health path | Selected engine and smtp4dev web UI only |
| Docker minimal (`--mode minimal`) | No application servers | Native API runs separately | Database services and smtp4dev only |
| Docker `make dev` (MCR) | Original HTML/CSS/JavaScript dashboard and API served by the Node MCR service; nginx/Caddy expose the local convenience paths `/mcr/` and `/mcr/api/` | `https://localhost:10210/mcr/api/health` | Same as Docker `make dev`; `make down` stops the MCR with the stack |
| Native MCR | `node mcr/server/main.mjs`; dashboard and API on loopback at configured `MCR_PORT` (default 10290) | `http://localhost:10290/api/health` | Uses the configured project sources and local MCR data directory |

Mail ports mean web UI / SMTP / IMAP respectively. The native stack has its own keys (`NATIVE_PUBLIC_PORT`, `NATIVE_ADMIN_PORT`, `NATIVE_MAILER_WEB_PORT`, `NATIVE_MAILER_SMTP_PORT`, `NATIVE_MAILER_IMAP_PORT`, block 1025x), so it runs at the same time as the Docker dev stack (#448). Database ports and development servers bind to loopback. Native mode always uses SQLite, independently of `DB` in `.env`. Use Docker for the MariaDB/PostgreSQL matrix; `DB=sqlite make dev` selects SQLite for the Docker application while both engines remain available. Native mail capture is optional, but sending mail needs a running sink: the backend and the worker receive `MAILER_DSN=smtp://127.0.0.1:<NATIVE_MAILER_SMTP_PORT>` and `MAIL_FROM_ADDRESS` from `.env`. With `MAIL_PERSONAS=1` (the template default; see [persona mailboxes](docker.md#persona-mailboxes-1668)) the native stack follows the same contract as Compose on its own ports: `var/dev-native.personas` (mode 600, created once, kept across restarts) holds the three logins `qa-<role>-local-native@example.invalid` and their mailbox passwords; only the started smtp4dev receives all three; backend, worker and `bin/dev-native-console.sh` share `MAILER_DSN`/`MAIL_SINK_DSN` with the Admin login and the `MAIL_TEST_SMTP_*`/`MAIL_TEST_IMAP_*` bounds. After smtp4dev answers, the launcher runs the shared readiness check and prints `Persona mailboxes ready ...`; a failed check stops the start, and without smtp4dev it prints `Persona mailboxes not ready: smtp4dev is not installed`. Register the native mailboxes in `.accounts.json` with `bin/mail-accounts.sh --operation provision --opt-in --environment local-native --accounts-file "$PWD/.accounts.json" --runtime native` while the stack runs; when role ensuring names other addresses it rewrites the state file and asks for a restart. The worker consumes the receivers that `debug:container --tag=messenger.receiver` reports (`async`, `scheduler_default`).

**After a pull, `make sync` refreshes a running local Docker stack (#1186).** The `php` container mounts `backend/`, so it runs new code at once, but pending migrations and the generated design tokens do not follow by themselves (the node container builds tokens only at start). After the fast-forward `bin/stack-refresh.sh` looks for a running `<APP_NAME>_php` container (`APP_NAME` from the checkout's `.env`, read only) and, for the pulled range: runs `bin/db-migrate.sh` (`make migrate`, backup first) when migrations are pending; runs `composer install` / `yarn install` in the containers when `backend/composer.lock` or `frontend/yarn.lock` changed; runs `yarn tokens:build` in the node container when `design/` or `frontend/tools/tokens` changed. It prints one summary line, does nothing and prints nothing when no stack is running, and only runs local `docker` and `git` commands. A failed step is reported by name and never stops the sync. After a plain `git pull` run `bin/stack-refresh.sh .` (pending migrations only) or `make sync`.

`make dev-native` also starts the admin dev server (`yarn start:admin`, port 10253, `/admin/`), which proxies `/api` to the native backend like the public server. It talks to the real API (accounts from `app:admin:create`); the in-memory `Fake…` admin APIs (`apps/admin/src/app/api.providers.fake.ts`, R-32-23, sign-in `admin@example.com` / `fake-password`) exist only for `yarn ng serve admin -c fake`, and `yarn build:admin` fails when a fake reaches the bundle.

## Stop and health checks

```bash
make down ARGS="--mode dev"        # free Docker development ports, preserve data
make dev-native-stop              # stop recorded native process groups
bin/dev-native-console.sh messenger:failed:retry  # a console command with the native backend environment
make dev-native ARGS="--check"     # prerequisites and plan, no installs or servers
make dev-native ARGS="--detach"    # wait for readiness, print endpoints, return
curl http://localhost:10201/api/health
curl http://localhost:10252/en
curl -k https://localhost:10210/api/health
curl -k https://localhost:10210/en
make doctor
```

Ctrl+C stops every process started by the foreground native launcher. Detached processes use the same stop command. PID records, private supervisor FIFOs and service logs live in ignored `var/dev-native*`; stop sends a request through the recorded FIFO, so stale records cannot signal a reused PID. Startup failures clean up processes too. Read `var/dev-native-*.log` when readiness times out (default 180 seconds, adjustable with `DEV_NATIVE_TIMEOUT`). Stop one mode before starting another because their ports overlap. `make down` does not stop native processes; native stop leaves separately started containers alone.

For verified local TLS, export the CA with `make caddy-trust` and replace `-k` with `--cacert docker-data/caddy/root.crt`. Browser trust installation is a human action; see [Docker and TLS](docker.md).

## Browser smoke tests

Install Chromium once after installing frontend dependencies (a separate network download, browser revision pinned by Playwright):

```bash
cd frontend
corepack yarn install --immutable
corepack yarn playwright install chromium
cd ..
make dev-native ARGS="--detach"
make e2e
make dev-native-stop
```

On Linux, use `corepack yarn playwright install --with-deps chromium` to install the required system libraries too (needs root for apt). The suite is a quick acceptance test of the user journeys (home page in seven languages, language switch, appearance, legal pages, contact, staff entry, accessibility; with `E2E_NATIVE_MAIL=1` and smtp4dev also the contact mails and the admin against the real backend; see `frontend/e2e/README.md`). Against the Docker stack, run `make migrate ARGS="--mode dev"` and `make seed ARGS="--mode dev"` after a fresh `make dev` first (and `make caddy-trust` for HTTPS), because `make dev` does neither and the site fails without them; `make dev-native` does both. Tests use isolated contexts and no sleeps. `make e2e` fails when the stack is unreachable; `make check` runs browser tests only if a stack is already reachable, otherwise retaining Compose validation and a SKIP hint.

The default base URL is the native stack of the working copy, `http://localhost:10252` (`NATIVE_PUBLIC_PORT`), so `make check` never tests a Docker stack by accident. Override it with `E2E_BASE_URL`; for example:

```bash
E2E_BASE_URL=http://localhost:10242 make e2e   # the Docker dev stack's dev server
# Existing local Caddy stack, after make caddy-trust has exported its CA:
E2E_BASE_URL=https://localhost:10210 E2E_IGNORE_HTTPS_ERRORS=1 make e2e
```

The health probe uses `docker-data/caddy/root.crt` with curl's `--cacert` when present. Playwright's `E2E_IGNORE_HTTPS_ERRORS=1` bypass is for local loopback URLs only; it is unnecessary for HTTP or a browser-trusted certificate. No server is started by Playwright: both frontend and backend must already run. Direct frontend commands are `corepack yarn e2e` and `corepack yarn e2e:smoke`; root `make e2e ARGS="--grep switcher"` forwards arguments. Results, failure traces/videos and CI HTML reports are ignored under `frontend/tmp/e2e/`. Locally there are no retries; CI retries once. Angular reports hydration mismatches (NG0500) only in development builds, so hydration assertions need the dev SSR server. axe runs in the e2e suite (`e2e/public/a11y.spec.ts`, helper `e2e/helpers/axe.ts`) on the style guide, the start page and the legal pages in the light and the dark theme (the legal tests carry `@legal`, so `--grep-invert @legal` leaves them out). axe is MPL-2.0 and a test dependency under a package-specific exception (see [quality deviations](quality-tooling.md#axe-core-mpl-20-as-a-test-dependency-package-specific-exception-93-185)).

For the complete native end-to-end installation, use `bin/dev-native.sh --e2e --detach` (CI uses this flag too).
The isolated CI `--gate` lifecycle shares the same setup. Both write `var/dev-native.modules.yaml`, making the
customer module available but inactive, and pass its absolute path as `APP_MODULES_OVERRIDE` to backend, console
and worker processes. This optional test-only variable is read when Symfony compiles the container; a changed value
requires a cleared cache. Native startup explicitly clears the cache before migrations, including on an ordinary
restart after E2E. Native stop removes the file; a crash leaves only ignored runtime state. Ordinary `make dev-native`
does not create it. Build-outs use the tracked project module file; `APP_ENV=prod` refuses a non-empty override.
See [Customer account](customer-account.md#availability-and-activation-today).

## Native prerequisites

PHP 8.5 with `pdo_sqlite` and `intl`, Composer 2, Node ≥ 24, Corepack and curl are required. Corepack selects Yarn from `frontend/package.json`; a global Yarn shim is unnecessary. Symfony CLI is optional: without it (or if the CLI cannot start) the launcher uses `php -S 127.0.0.1:10201 -t public public/index.php` from `backend/`. Example Homebrew setup:

```bash
brew install php@8.5 composer node@24 corepack curl
brew link --overwrite --force php@8.5 node@24
brew install symfony-cli/tap/symfony-cli  # optional
```

`make doctor` also checks the broader project toolchain, PHP/media capabilities and Gitea credentials; follow its per-tool hints in [tooling](tooling.md). Empty Gitea tokens in a fresh clone still need configuration for that full check; they are unnecessary for local servers.

For optional smtp4dev, install the .NET SDK (`brew install --cask dotnet-sdk`), then `dotnet tool install --global Rnwood.Smtp4dev` and add `$HOME/.dotnet/tools` to PATH. If `smtp4dev` is available, the launcher starts a loopback-only, in-memory mail catcher with web UI 10225, SMTP 10226 and IMAP 10227; POP3 is disabled. It passes `--urls=http://127.0.0.1:<web>`, `--nousersettings`, `ServerOptions__AllowRemoteConnections=false` and empty `ServerOptions__Database` and `ServerOptions__Pop3Port`; verified against `rnwood/smtp4dev:3.15.0` (the Compose `mailer` image), not against newer `dotnet tool` builds. Otherwise it prints a hint and continues. Alternatively, start the Docker dependencies separately with `make up ARGS="--mode minimal"`; the native launcher itself never invokes Docker. Stop those containers with `make down ARGS="--mode minimal"`.

## Style guide screenshots

Every section of the style guide (`[data-visual]`, anchor as name) has a reference screenshot in light and dark under `frontend/e2e/visual/__screenshots__/` (each file under 2 MB; `bin/tests/no-binaries.test.sh` guards it). They are taken and compared only inside the pinned Playwright image of `docs/versions.md`, never with a native browser:

```bash
make e2e-visual                              # compare; needs Docker only
make e2e-visual ARGS="--update-snapshots"    # refresh after an intended design change, commit the changed files
make e2e-visual ARGS="--grep header"         # any other Playwright argument
```

A build-out (`.starter.lock` exists) owns its references in `frontend/libs/project/e2e/visual/__screenshots__/` and never compares against the starter's (its tokens differ). Without references there, `make e2e-visual` and the `Frontend · Visual` job end green with a notice; `make e2e-visual ARGS="--update-snapshots"` creates them (same pinned container), and from then on the job compares as usual (#1311). The folder is a build-out path, so a starter update never touches it.

The script builds the public app and serves it inside the container (no backend; the examples use fixed data), with the dependencies in named Docker volumes, never the host `node_modules`. A new section needs its anchor in the list of `frontend/e2e/visual/components.spec.ts`; the first test fails when the list and the page differ.

### Enabled product languages

The product supports `en`, `de`, `pl`, `fr`, `es`, `nl` and `it` for website, admin and system mail; English remains the default. Fresh seed settings enable all seven. Restricted locale selections are never silently expanded. Staff can choose their admin/account language independently of the public site selection. Italian legal files translate the existing Germany/EU operator model; they do not change the applicable jurisdiction.
