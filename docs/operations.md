# Operations

Checkpoints and binding rules for running a stack beyond `make up`; services, modes and nginx routing are in [docker.md](docker.md), variables in `.env.dist`, deployment in [cd.md](cd.md).

## Ports and environments

Every project has a two-digit number NN and the block `1NN00`-`1NN99` for local development and the dev environment; its staging environment uses `2NN00`-`2NN99` with identical endings. The starter has NN=02 (102xx dev, 202xx staging); a build-out never edits `.env.dist` (a starter path): `bin/starter-init.sh` and `make setup` run `bin/project-env.sh`, which picks the lowest block no socket or published container port uses (or `--number NN`), a free `EDGE_SUBNET` /29 and the Gitea repository of `origin`, and writes them to the ignored `.env`. Check with `git grep` before taking a port by hand.

| Ending       | Service                                                                  | Dev                   | Staging                     |
| ------------ | ------------------------------------------------------------------------ | --------------------- | --------------------------- |
| 00 / 10      | nginx (sole entry point) / Caddy TLS                                     | 10200 / 10210         | 20200 / 20210               |
| 01           | Symfony without Docker                                                   | 10201                 | none                        |
| 25 / 26 / 27 | smtp4dev web / SMTP / IMAP                                               | 10225 / 10226 / 10227 | 20225 / internal / internal |
| 40 / 42 / 43 | SSR server / public / admin dev server                                   | 10240 / 10242 / 10243 | internal / none / none      |
| 50-54        | Native stack (`make dev-native`): smtp4dev 50/51/54, public 52, admin 53 | 102xx                 | none                        |
| 60 / 61      | MariaDB / PostgreSQL host ports                                          | 10260 / 10261         | 20260 / 20261               |
| 90           | MCR control room (local only, not deployed unless configured)            | 10290                 | none                        |
| 91 / 92      | Adminer / phpMyAdmin                                                     | 10291 / 10292         | none                        |

On the deploy host (repository variable `DEPLOY_BASSLAB_HOST`, [cd.md](cd.md#configuration)) two stacks run side by side and share nothing (no database, volume or mail processing):

| Environment | Compose project | Contains                                                            | Data                                                    |
| ----------- | --------------- | ------------------------------------------------------------------- | ------------------------------------------------------- |
| Dev         | `basic-dev`     | latest checked state, deployed by CD on every merge                 | own volumes, own smtp4dev, demo fixtures                |
| Staging     | `basic-stage`   | the released `vX.Y.Z` (`release.yml` on the tag), production images | own volumes, own smtp4dev, demo fixtures for acceptance |

They live in directories of their own, for example `~/services/basic-dev/` and `~/services/basic-stage/`, each with its own `.env` (`APP_NAME`, port block, secrets, `DOCKER_MODE=staging`); credentials exist only there. There is no host reverse proxy: both are reached through their own Caddy with an internal CA, the HTTPS origins in `DEPLOY_BASSLAB_URL_DEV` (port 10210) and `DEPLOY_BASSLAB_URL_STAGE` (port 20210); `APP_PUBLIC_BASE_URL` points there so `Secure` cookies and sign-in work. `make stage-trust` adds the CA to the keychain (human only); CD health checks use `--cacert`. A host proxy with a public certificate is out of scope. `~/backups/basic-<env>/` is the provisional `BACKUP_TARGET`.

## Behind an outer TLS proxy

A stack can sit behind a hoster's or host's TLS proxy (for example Nginx Proxy Manager with Let's Encrypt in front of `https://dev.example.org`). The proxy must send to **Caddy** (`CADDY_BIND:CADDY_PORT`, an `https` upstream; the certificate is Caddy's internal one, so the proxy must not verify it), never to nginx's published port: nginx honours `X-Forwarded-*` only on its unpublished listener 8080 and only from Caddy, so the published port keeps its own scheme and peer address. Set in the stack's `.env`:

| Key                     | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CADDY_SITE_ADDRESS`    | the public host with the internal port, for example `dev.example.org:8443`, plus the names already served (`localhost:8443, 127.0.0.1:8443`); the site block uses `tls internal` and Caddy only answers hosts it lists. The proxy forwards the original `Host`.                                                                                                                                                                                                                                                                                       |
| `NG_ALLOWED_HOSTS`      | add the public host (the SSR server answers only listed hosts)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `NGINX_HTTP_REDIRECT` | `auto` redirects published HTTP to an HTTPS public origin with 308 in prod and staging. Only manually started stacks can use `off` for a TLS terminator forwarding to that HTTP port. Automated deployments require `auto` and an HTTPS public origin. Forward to Caddy over HTTPS to keep the maintenance page in effect. The dev overlay forces `off`. Publish container port 8088 only. Port 80 stays internal and 8080 belongs to Caddy. |
| `APP_PUBLIC_BASE_URL`   | the [canonical public origin](../UPGRADING.md), `https://dev.example.org`: `Secure` cookies, absolute links, canonical URLs and the origin the admin may write from                                                                                                                                                                                                                                                                                                                                                                                                                |
| `APP_TRUSTED_ORIGINS`   | optional comma list of further origins that may mutate the session API, for example the LAN origin `https://<lan-ip>:10210` so the admin sign-in keeps working there. Empty = `APP_PUBLIC_BASE_URL` only. Passed in every mode; in `DOCKER_MODE=dev` the overlay's own localhost origins stay and the value is appended to them. Name only origins you control: each one may send state-changing requests with your session                                                                                                                     |
| `CADDY_TRUSTED_PROXIES` | optional, space-separated IPs or CIDRs of the outer proxy as Caddy sees it (its LAN address). Empty trusts none: every visitor then has the proxy's address and shares one rate-limit bucket (login, contact). With the proxy listed, Caddy takes the visitor from the `X-Forwarded-For` the proxy sends and hands nginx exactly that one address; the right-most address no listed proxy owns wins, so a prefix a visitor sends cannot pick it. List only proxies that overwrite or append to the header; never a range a visitor can reach directly |
| (forwarded port)        | automatic: from a listed proxy Caddy passes its `X-Forwarded-Port` (443 when it sends none) to nginx, which hands it to PHP and the SSR, so canonical and hreflang URLs carry no `:10310`. Without a trusted proxy Caddy sends its published `CADDY_PORT`; a port a client sends never counts. The proxy should send `X-Forwarded-Port: 443`                                                                                                                                                                                                          |
| `ROBOTS_NOINDEX`        | `1` sends `X-Robots-Tag: noindex, nofollow` on every response through Caddy. Empty means `1` for `DOCKER_MODE` dev and staging and `0` for prod (derived by `bin/lib/compose-defaults.sh`, shared by `make dev`, `bin/docker-up.sh` and the CD deploy); an explicit value wins. Without these helpers, the application and both Compose services default to `0`. Production never gets it by default                                                                                                                                                  |
| `HSTS_POLICY` | `subdomains` sends `Strict-Transport-Security` for one year with `includeSubDomains`, `host` for this host only, `off` not at all, `clear` sends `max-age=0`. Empty means `subdomains` for `DOCKER_MODE=prod` and `off` elsewhere, also for `localhost` in every mode (`bin/lib/compose-defaults.sh`). In the CD deploy only the target `prod` sends the header; dev and stage ignore the value with a notice. A preview stack that you start yourself with `DOCKER_MODE=prod` counts as production, so set `off` there. Any other value stops the start. Browsers keep the header for a year. `off` does not take it back, a browser that already has it keeps it. `host` replaces an earlier `subdomains` at the next visit, and `clear` makes browsers forget the policy; leave it for as long as visitors may still hold the old one, at most a year. |

Keep a public preview closed to the world as well as to search engines: `noindex` only asks crawlers to stay away. Put HTTP basic auth (or an IP allow list) on the outer proxy for previews you show to a customer. The application serves `/robots.txt` and `/sitemap.xml`; project files with those paths in nginx or SSR are shadowed. `ROBOTS_NOINDEX=1` also makes `/robots.txt` disallow all crawling. The noindex header is added by Caddy, so a request that reaches nginx's published port directly does not carry it; keep that port on the loopback address (`NGINX_BIND=127.0.0.1`) when the proxy is the only entry. Existing `.env` files may lack these keys: run `bin/env-check.sh --sync` (they are appended at the end of `.env.dist`).

### The outer proxy must not cache or override caching

Switch off any asset caching of the outer proxy (Nginx Proxy Manager: "Cache Assets" off) and let it pass the origin's `Cache-Control` through unchanged. NPM's "Cache Assets" ignores the origin header for scripts, styles and images, caches any status code for 30 minutes and sends `expires @30m` to browsers. During a deploy the new SSR container answers with new chunk names a few seconds before nginx serves the new static files; a request for a chunk that does not exist yet then returns an error, and a proxy that ignores `Cache-Control` keeps that error and shows pages without styles, scripts or images until it expires (issue 1417). A missing asset (any path with a build asset extension) answers `404` with `Cache-Control: no-store`, never with the language-prefix redirect, in both public modes (nginx in `static` mode, the SSR server in the default `ssr` mode), and a missing hashed admin bundle does the same, so a proxy that obeys the header never stores it. Pages keep their redirects.

Rollout order: nginx waits for node to be healthy (`depends_on`), so the new HTML is live for a few seconds while nginx still serves the previous build's files. Starting nginx first is not possible without a circular dependency (it proxies to node), and keeping the previous hashed assets for one release needs a build change that is not part of a patch. The window stays; its effect is now a short run of uncacheable 404s for new chunks instead of 30 minutes of cached redirects.

## Binding rules

- **R-94-01** Omit visitor addresses or shorten them at source (IPv4 last octet zero, IPv6 /48). nginx uses a dash for the peer on access and redirect lines. It discards HTTP error details because the built-in format includes the peer. For a 502 or 504 on a logged route, compare the response status with `$upstream_status`, the internal service endpoint `$upstream_addr` and elapsed seconds `$request_time`. Redirects omit these fields. Startup diagnostics remain available. Caddy has no access log. A request that nginx did not answer is one line with `"logger":"http.log.error"`, its status and the path without query and token: `docker logs <stack>_caddy 2>&1 | grep http.log.error`. Caddy gives these lines the level `debug`, because the visitor got the page of [an update](cd.md#manual-deployment-and-rollback); do not filter them by level. 502 and 504 mean that nginx was away or too slow. 499 means that the visitor left before the answer came, so leave these lines out when you count failures. They omit peer and client addresses, request headers and the free-text fields `msg` and `error`. PHP-FPM logs method and status. Monolog scrubs IP literals in the application and workers. See [privacy operations](privacy-operations.md). In production, application, security and abuse logs go to container output. Compose rotates container logs by size (10 MB per file, five files), not by age; the deprecation log rotates separately and keeps 30 files. No job enforces seven days for access logs, 30 days for application logs or 365 days for security events. Operators who need fixed retention periods ship logs to a log system that enforces them.
- **R-94-02** The published HTTP port redirects to the HTTPS public origin (`NGINX_HTTP_REDIRECT`). In `prod` Caddy sends `Strict-Transport-Security: max-age=31536000; includeSubDomains` on every answer over HTTPS. Dev and stage of the pipeline never send it; a stack that somebody starts by hand in another mode sends it only with an explicit `HSTS_POLICY`. Caddy is the only source: it removes the copy of the application, so an answer carries one value. `HSTS_POLICY` changes the policy (table above). An outer proxy passes the header on or replaces it ([go-live runbook](go-live.md#check-the-network-and-the-proxy)). Evidence: `bin/tests/caddy-edge.test.sh`, `bin/tests/docker-scripts.test.sh`, `bin/tests/deploy-prod.test.sh`.
- **R-94-03** The Compose reference values set `TZ=UTC`; `make doctor` checks the host's NTP synchronisation.
- **R-94-04** The Compose reference values set `mem_limit` and `cpus` per service with defaults in `.env.dist` (`LIMIT_MEM_*`, `LIMIT_CPU_*`); media worker and database get their own limits.
- **R-94-05** `/ping` (php-fpm) and `/nginx-health` are liveness; `/api/health` is the deploy readiness (see Health below) and carries `version` and `commit`. Production and staging report the image's build commit; native dev reads the checkout's Git metadata, and Docker dev resolves the checkout commit at startup (12-character SHA, falling back to `dev` when unavailable).
- **R-94-06** A short downtime during switchover is accepted. `bin/backup.sh` runs before every migration and a failed backup stops the migration. Migrations follow expand/contract (remove only in the following release) so a rollback without `down()` works. A deployment relies on the same rule: it migrates while the previous release still serves and replaces the containers afterwards ([order of the steps](cd.md#manual-deployment-and-rollback), #2602). A migration that breaks the rule is listed in `backend/migrations/needs-maintenance.txt`; visitors then get a 503 page until the new release answers (#2095).
- **R-94-07** This document holds the rotation procedure and order for `APP_SECRET`, `SECRETS_KEY`, `SETUP_TOKEN`, deploy keys and the bot token, plus a checklist for the compromise case.
- When a person loses the admin role, [rotate the module service secrets](module-services.md#credentials-rotation-and-recovery) in every affected environment and verify that the old credentials fail.
- **R-94-08** Dev and staging contain only synthetic data; production dumps are never copied there. To rebuild a Dev or Stage installation, use the existing [CD start-over procedure](cd.md#set-up-a-dev-environment-from-scratch); take and verify a [backup](#backup-before-every-migration-r-23-25-r-94-06) first.
- **R-94-09** One host with one php container and two consumers (`worker`, `media-worker`); multiple instances are a non-goal.

## Mail (R-95-54)

- `make doctor` validates the mail configuration of `.env` with `app:mail:check --environment-only`, always with production rules. Failures such as an empty or `null://` `MAILER_DSN`, a `MAIL_FROM_ADDRESS` that is no address, an invalid optional `MAIL_BOUNCE_ADDRESS` or `MAIL_PUBLIC_REPLY_ADDRESS` and a `MAIL_CLAIM_TIMEOUT` that is no positive number of seconds are `DEVIATION` lines naming the variable, never its value. The production worker also checks stored routing once an operator record exists. The worker logs stored address findings as notices and continues. An invalid environment or a database read error still prevents startup. A missing or reserved operator recipient leaves a failed entry in the Outbox and a reason in the log. Other recipients still receive their mail. The full production check before backup still blocks deployment. Production rejects `example.com`, `example.net`, `example.org`, their subdomains and `.invalid` for all three addresses. `.test` gives a notice. Run `app:mail:check` on the installed production site to include operator addresses and reject missing contact or system recipients. Moderation falls back to contact with a notice.
- The addresses of the operator data win over `MAIL_FROM_ADDRESS`, `MAIL_BOUNCE_ADDRESS` and `MAIL_PUBLIC_REPLY_ADDRESS`; the values of the environment only fill empty fields. The start data hold test addresses, so enter your own before the first visitor ([go-live](go-live.md#verify-mail-and-content), number 1).
- `DOCKER_MODE=staging` sends only into smtp4dev: `docker-compose.mailer.yml` sets `MAILER_DSN=smtp://mailer:1025` for `php` and `worker` whatever `.env` holds; with `MAIL_PERSONAS=1` the persona overlay keeps the host `mailer:1025` and only adds the Admin login from `.env`. Read the mails in the smtp4dev web UI (`MAILER_WEB_PORT`).
- Production uses SMTP with TLS and authentication (`smtps://` or `smtp://` with STARTTLS). The application does not set up the sender domain; before the first real mail the operator checks:
  - **SPF**: the domain of `MAIL_FROM_ADDRESS` (and `MAIL_BOUNCE_ADDRESS`, if set) has a TXT record authorising the provider's hosts.
  - **DKIM**: the provider signs outgoing mail and the selector's public key is published in DNS.
  - **DMARC**: a `_dmarc` TXT record exists, at first `p=none` with a report address, then `quarantine` or `reject` once reports show only aligned mail.
- smtp4dev shows that a mail was created and accepted, not how a client renders it; a visual check in named clients belongs to the release acceptance.

Newsletter-class mail (campaigns, import and sign-up confirmations) shares one capped hourly quota: the site mail limit minus a reserve of 10, so password-reset, invitation and contact mail always keep the reserve; sign-up confirmations own a small share of it that campaigns and imports cannot take; details in `docs/newsletter.md` (Mail quota).

## Scheduled account retention

The default scheduler runs `TrashPendingRegistrationsTask` daily, even with customers switched off: customer-only public registrations still unconfirmed after 14 days move to trash and their links are revoked. Restoring one starts its 14 days again; no rule deletes anything. Erasure is an operator's permanent deletion from Trash. In slice 1, Users › Trash still excludes customer-only accounts (the customer operator UI follows in slice 4), so those registrations are retained but are not yet listed there. The module remains unavailable by default; see [Customer account](customer-account.md) before enabling an isolated stack.

`ExpireRegistrationsTask` does the same daily for the registrations of the customer area (`customer_registration`): after 14 days they are marked expired and their links end; one whose last link still works waits for the end of that link. It deletes nothing. A warning `customer_registration_requested` with `result` `site_allowance` in the security log means that the site has sent its 50 registration mails of the hour and further visitors get none ([Registration](customer-account.md#registration-2512)).

## Missing page scripts

If a public page cannot load its script, the visitor can still read the main content sent by the server.
The notice offers **Reload page**. Form controls in this copy stay disabled until the page loads successfully.
When a link in an open tab needs a missing script, the site first checks the destination. If the server
responds without a server error, the browser opens the destination once. If that page also lacks its script,
the notice appears there. If the check fails, the current page stays active and the notice retries the destination.

## Health (R-94-05)

`GET /api/health`: `status` and `database` are `ok` or `failed` (HTTP 503 when the database is unreachable). `queue` is `ok` or `degraded`: queued mail intents at the budget (`budgetQueueMax`, default 250), an unreadable backlog or a message waiting over five minutes on either the configured mail queue (`queue_name` in `MESSENGER_TRANSPORT_DSN`, normally `default`) or `media` makes it `degraded`. Health follows the mail DSN’s `table_name` option. Use a simple name such as `mail_jobs` or `schema.mail_jobs` with letters, digits and underscores and no leading digit in either part. Other forms report `degraded`. Media stays on `messenger_messages`. Waiting time starts at `available_at`. An active claim is excluded until Messenger can deliver it again. Keep the failure queue separate. A DSN override of `queue_name` also overrides the failure transport name when both use the same DSN. Empty queues stay `ok` even if a worker is down. Poll the JSON once a minute from outside and alert on `queue: degraded`. HTTP stays 200 when readiness passes, so a status code check alone misses this. Check both workers with `make ps` and `make logs ARGS="worker media-worker"`. An unconfigured or paused mail account is `degraded`, not `failed`.

**Scheduled jobs (#3055).** `/api/health` says nothing about them, on purpose: the public learns no names and times of jobs. Administrators see them on the dashboard under **System status** and in `GET /api/admin/schedule` (`modules.read`): whether any job came in the last six minutes, and for every job on its own the last run and a state. `late` means that it came before and has missed its time (twice its rhythm and four minutes), `never` that its first time has passed and it did not come, `failed` that its last run ended with an error, `waiting` that its first time is still ahead, as for the daily jobs of a new installation. The dashboard lists every job in words under **All jobs**, the ones in the first three states first and with the name of their class, as in the log. The worker writes its start and the time of every run to `backend/var/share/cache`, beside the checkpoints of the schedule. The status degrades, and a scheduled page or post that is five minutes late says so in the list and in the editor.

### The services an installation without our containers has to run

Compose starts all of this by itself. Whoever sets the application up by hand needs these processes, each as a service that starts with the server and starts again whenever it ends. Without the third one nothing is published on time, no mail leaves and nothing is cleaned up.

| Service | Command in `backend/`, or what it is | Without it |
|---|---|---|
| Web server with PHP | serves `/api`, `/admin` and the media files | nothing answers |
| Node server of the website | the server build of the public frontend | the public pages do not appear |
| Worker for mail and time | `php bin/console messenger:consume async scheduler_default --time-limit=3600 --memory-limit=256M` | mails wait, scheduled pages and posts stay drafts, spam and old records stay |
| Worker for pictures | `php -d memory_limit=128M bin/console messenger:consume media --time-limit=3600 --memory-limit=128M` | uploaded pictures stay in processing |
| Database | not needed with SQLite | nothing answers |

- Both workers end after an hour or at their memory limit. That is intended, so a service without an automatic restart stands still after the first hour.
- Run them as the user of the web server's PHP, with the same environment and the same `backend/var/share`. The status reads what the worker writes there; with two directories it says "Not running" although the worker runs.
- Stop both during a migration and start them again after every update, because a running worker keeps the old code.
- To see that they run: the dashboard shows **Scheduled jobs** as **Operational** within a minute or two after the start. `php bin/console debug:scheduler` lists all jobs with their next run; it does not tell whether the service runs. `queue` in `/api/health` turns `degraded` when a mail or a picture waits longer than five minutes.

## Backup before every migration (R-23-25, R-94-06)

R-23-25: every migration is preceded by a verified backup (what stays is under Retention below).

`bin/backup.sh` writes one archive of the database, media folders and private Mail files. Every deploy path runs it before the migration (`bin/deploy.sh` and the CD workflows via `bin/deploy-host.sh`; `make migrate` too): a missing script, non-zero exit or unusable archive stops the deploy before `doctrine:migrations:migrate`, and the previous release keeps serving. Only the first deployment of a SQLite stack may find no database file (`--if-database-exists`, no effect for MariaDB and PostgreSQL).

- **Run by hand:** `bin/backup.sh [--db mariadb|postgres|sqlite]` on the Docker host (engine defaults to `DB`; `DOCKER_ENV_FILE` selects another file). It uses `docker exec` into `<APP_NAME>_mariadb`, `_postgres` or `_php` and reads the password inside the container, so none appears in an argument, file, log or manifest. `BACKUP_SQLITE_FILE=<file>` backs up a host SQLite file of a native run without Docker, with the media and the mails of `backend/var`. To take others, set `MEDIA_VOLUME_PATH` and `MAIL_VOLUME_PATH` in the call; the two values in the `.env` are the folders of the Docker stack and do not count here. It needs `jq` on the host. `make migrate` passes its engine to the backup so both target the same database. For a Docker stack the paths of media and mail come from the `.env`. The php container writes an empty file into each storage for a moment, and the backup ends if it does not appear at that path.
- **SQLite before migration:** `make migrate` compares `SQLITE_PATH`, the directory and any existing file in the running PHP service and a fresh Compose container. On a deployed stack it takes the stack lock before this comparison and holds it through backup, migration and transport setup. If you pass a relative path to `--env-file`, both backup and migration resolve it from the directory where you ran the command. In dev the path must also match the setting in the selected environment file. The host backup and both console commands then use that verified path even if the file changes. If verification fails, check the data volume and path, unset `BACKUP_SQLITE_FILE` and remove any unintended shell override of `SQLITE_PATH`. Run `make up` with the same stack settings to recreate the PHP service, then retry. Keep the stack and its settings unchanged until migration finishes.
- **Staging and production hosts (#1222):** run `bin/backup.sh --container` (and `make migrate`, which does the same outside `DOCKER_MODE=dev`). It calls `docker exec -w /var/www/html <APP_NAME>_php bash bin/backup.sh --runtime` as the container user, so private media stay readable and the host's `docker-data/backups` mode does not matter; the archive lands in the `data` volume and its path is printed (`BACKUP_KEEP` and `BACKUP_KEEP_DAYS` are passed on, `--result-file` is not available). The script ships in the image at `/var/www/html/bin/backup.sh`, but the image's working directory is `backend/`: a plain `docker exec <php> bash bin/backup.sh` fails with "No such file", the `-w /var/www/html` is the fix. Only local dev, whose volumes are bound inside the checkout, backs up from the host. The rule stays: no migration without a verified backup; a failed container backup stops `make migrate`.
- **Deploy backups:** `bin/deploy-host.sh` runs `bash bin/backup.sh --runtime` in a one-off PHP container as its normal user in `/var/www/html`, so private media stay readable without loosening permissions. Only a configured `BACKUP_KEEP` or `BACKUP_KEEP_DAYS` is passed separately; no credentials are passed as arguments.
- **Where:** deploy and runtime backups live in `/var/www/html/backend/var/data/backups` in PHP's `data` volume; the output prints the path. `make migrate` outside dev runs its pre-migration backup inside the php container, so that archive lands on the stack's data volume and a host `$BACKUP_DIR` is not used (#1175). Host-mode backups use `$BACKUP_DIR` (default `docker-data/backups`). Files are `<APP_NAME>-backup-<UTC yyyymmddThhmmssZ>-<engine>.tar.gz` (`basic-backup-…` for the starter; a renamed project never prunes `basic-backup-…` archives, it only reports them; give every stack its own `BACKUP_DIR`, #1049), mode 600, in a directory of mode 700 (#518): the script creates it with 700 and refuses one owned by another user or open to group or others.
- **Inside:** `manifest.json`, `db/` (`dump.sql` from `mariadb-dump --single-transaction`, `dump.pgc` from `pg_dump --format=custom`, or `database.sqlite` from the SQLite online backup API) and `media/private/original`, `media/public`, `media/protected` where they exist. The manifest records `engine`, `schema_version`, `doctrine_migration`, `installation_ready`, `schema_checked`, `app_version`, `app_commit`, `started_at`, `finished_at`, `content_model` and `modules_available` (from the `.env`, because no table holds them) and every file with size and SHA-256.
- **Verification:** the media and the mail storage are read once, into a copy in the backup directory, and the list, the checksums and the archive come from this copy (#2284). Two names of one file (a hard link) become two files there. A read that fails stops the backup. The archive is written as a hidden `.part` file, unpacked and checked (manifest keys, file list, every SHA-256, a non-empty dump with MariaDB header and completion line, a `pg_restore` that reads the whole PostgreSQL dump, or SQLite header and `PRAGMA integrity_check`), then renamed; on failure nothing remains under the final name. Before the dump and once more before the archive gets its name the script lists every entry of both storages: kind, mode, owner, inode, size and both times. Any difference stops the run and names the files: `a file of the storage changed during the backup`; run it again. The locks keep the application from writing meanwhile. One writer takes no lock: the hourly clean-up of files that were uploaded to a contact form and never sent, together with the folder `contact-attachments` that the first upload creates. The backup directory needs room for the dump, the archive and one copy of the storage at the same time. The script asks for this before the dump and again after it, keeps 256 MiB free and ends with `not enough free space for the backup` otherwise. Nobody knows before how large the dump of MariaDB or PostgreSQL becomes, so it is written only up to this reserve; the message then names its size. The SQLite snapshot goes to the hidden directory `.<name of the database file>.basic-backup` (mode 700) beside the database file (not `/tmp`, a 64 MiB tmpfs), so keep about twice the database size free there. After a power failure or `kill -9` this copy stays; the next backup removes it and says so. It only removes a real directory of its own user that holds nothing but the files of the copy. If anything else lies at this place, the backup stops, names it and removes nothing. Directories `.backup-<16 characters>` beside the database are from interrupted backups up to v3.8. They may hold a copy of the database; each backup names them, and you remove them yourself. The lock files of the application (`private/<id>/lock` of the media, `.snapshot.lock` of the mails) are in no archive. If another file has such a name, the backup stops and names it.
- **Checksum:** beside each archive lies `<archive>.sha256` with its SHA-256 (first line, the form of `sha256sum`) and its size, and a third line about the lists of erasures in it: `# lists whole`, or `# damaged ...` if one is [damaged](#a-damaged-list-of-erasures). It belongs to the archive in this folder and goes with it. A copy elsewhere can do without it as far as the files go: `bin/restore.sh` checks every file against the manifest. Look at the third line before you copy, because a backup with a damaged list ends without an error too. The archive holds the lists only as of the backup; a restore also needs [the current ones](#restore-into-an-empty-isolated-stack-p40-e9), copied separately.
- **Consistency while the application writes (#1532):** each engine's dump is a point-in-time snapshot, so web requests need not be stopped. A backup that starts on the host pauses `worker` and `media-worker` and starts them again afterwards, also after a failure (#2095). MariaDB: `mariadb-dump --single-transaction` reads one consistent InnoDB snapshot (a schema change during the dump is not isolated; the deploy paths run the backup before the migration, never during it). PostgreSQL: `pg_dump` runs in one transaction snapshot by default. SQLite: the online backup API copies the file in one step; the connection waits up to 30 s for a committing writer (journal mode DELETE, as on the native stack) instead of failing at once with `source database is busy`, which made the demo import's backup fail intermittently. Under a longer write lock the dump fails and the backup stops without an archive.
- **Failure cause:** `bin/backup.sh` writes one `backup: <reason>` line to stderr for the step that failed; the dump step adds only a fixed class (`database busy or locked`, `authentication refused`, `connection failed`), never the client's own text. `make fixtures` and `make demo` print an allowlisted summary of it (`Backup failed; no demo data was imported. Cause: ...`); a stderr line that is not on the list yields `no known cause` plus the exit code, and no host, user, password or path is ever printed.
- **Retention (R-23-25, #2095):** two settings in the `.env` of the stack. An empty one follows `DOCKER_MODE`:

  | Setting | What stays | `prod` | `dev`, `staging` |
  | --- | --- | --- | --- |
  | `BACKUP_KEEP` | that many of the newest archives | 14 | 5 |
  | `BACKUP_KEEP_DAYS` | every archive of these last days, however many there are; `0` = the age does not count | 14 | 0 |

  In production many deployments in a short time therefore never push out the backup from before a fault or an attack. The price is space: when it runs out, the next backup and with it the deployment stops before anything is changed. Nothing is deleted for it; make room yourself. While a failed migration keeps a site closed, backups keep all archives in every environment. This applies to deployments and to `bin/backup.sh`, `make migrate`, `make demo` and `make fixtures` with the `.env` of the stack itself or a link to it. The host finds the note beside this file and passes the protection to the backup. On a deployed stack, `make demo` and `make fixtures` wait up to an hour for the deployment lock before reading the note. The host holds the lock through fixture confirmation and import. On the same stack, `make migrate` holds this lock from before its backup through the migration and queue setup. With `--fresh`, both native and Docker resets take the same lock after confirmation and hold it through backup, deletion and the base seed, even without media and mail volumes. The import takes the lock again. A backup can continue after the native console exits or the Docker client disconnects. Backups started by `make migrate`, fixture imports and fresh resets therefore keep all archives, including in a local checkout. A regular backup also skips removal if a list is damaged or recovery could not be verified. Allow space for these backups until a regular backup runs. While the site is closed, avoid copies of the `.env` in another folder and direct calls to `bin/backup.sh --runtime` or `php bin/console app:fixtures` inside the container. Those calls cannot see the note. If the backup from before the migration is missing or damaged, every backup says so, and `deploy-admin.sh ... status` says when it is missing. Each new attempt needs room then; if the next backup does not fit, copy older archives to another machine and remove them here yourself, but never the one from before the migration. When the site is open again, the next regular backup follows the rule again.

  **After a failed `make migrate`, Docker import or Docker reset on a deployed stack**, check for the empty directory `.fixture-running` beside the stack's `.env`. The host creates it under the deployment lock and removes it on success. For a Docker import, update the host scripts and PHP image together. The command waits for the host to create the directory after confirmation and any required backup, immediately before the import. A missing or unknown set, invalid options, a refused or unconfirmed import, a failed launch or a failed backup leaves no directory. You can retry immediately. For `make migrate` this covers Doctrine and queue setup. A disconnected client can leave the container writing. A failure after permission to write leaves the directory in place because some data may have changed. While it exists, deployments, host backups, backup copies, migrations, resets and imports that use the stack lock stop. Use updated host scripts for all of them. Before retrying, rule out any pending or running migration, queue setup, fixture, backup or reset command on the Docker host and any remaining database work. Check the data and the backup for a partial migration, import or reset. If unsure, leave the directory in place. Once safe, from the stack directory run `flock -n .work-lock rmdir .fixture-running` once. If the lock is busy, check again later. Leave `.deploy-maintenance` in place.

  In the ordinary state there is one rule. Newest first, an archive counts when its whole content fits its checksum and its time is not in the future. When as many count as `BACKUP_KEEP` says, the older ones go, but none of the last `BACKUP_KEEP_DAYS` days. What does not count is named and stays, so an older good one keeps its place. An archive with [a damaged list of erasures](#a-damaged-list-of-erasures) does not count either, because it cannot be restored, and the backup that makes one removes nothing and announces nothing. An archive of a version before v3.9.0 has no such note. It is read several times at the first backup that looks at it, also its lists, and then it has one. This takes time at each backup that may remove something: the PHP image reads about 235 MiB per second (measured on an Apple M-series machine), so 14 archives of 500 MiB need half a minute, five of 100 MiB two seconds. The site runs meanwhile; only the workers wait. When nothing can go, only the size is compared. **An archive only goes when the backup before this one has named it.** So every removal was announced one backup earlier, and an archive lives one backup longer than the two settings say: one more than `BACKUP_KEEP` always lies there, 15 in production and 6 on dev and stage with the values above. A backup lists the archives that the next one will remove, one per line, with the rule and where it comes from: `backup: the rule: the newest 5 (DOCKER_MODE=staging, BACKUP_KEEP is empty, ...)`. It keeps their names in the file `.retention.<APP_NAME>` in the backup directory. The next backup removes an archive when its name stands there and the rule of that moment still calls it surplus. After an update, a changed setting or one that got lost there is therefore one backup long time to set `BACKUP_KEEP` higher or to copy an archive away. The same holds when the clock is wrong for one run. If the file is missing, damaged or a link, nothing goes in that run. **One limit remains:** a clock that is wrong for two backups in a row can remove archives that are younger than `BACKUP_KEEP_DAYS`; the newest `BACKUP_KEEP` stay all the same. A backup warns when archives lie in the future, because the clock is wrong then, or it was when they were made. It ends with the number of archives, their size and the free space, and warns when the next backup will not fit; `status` shows the same numbers. Only files matching the name pattern whose manifest says `basic bin/backup.sh` are pruned. By hand: `head -n 1 <archive>.sha256 | sha256sum -c -` in the backup directory checks one archive in full. (Without `head` the `sha256sum` of the PHP image takes the line with the size for a second file.) One of an earlier version has no such file: the next backup reads it once in full and writes it. Before an archive goes, the script looks at its size and its beginning, so one that is cut or not from this script stays as well. The archive of the present run always stays.
- **Beside a deployment (#2095):** a deployment and a backup that starts on the host both stop the workers and start them again. For SQLite, make migrate keeps the workers paused from backup through Messenger transport setup. It resumes only previously running workers and respects the deployment maintenance note. They take the same lock, `.work-lock` beside the `.env`, so a timer may run at any time. The backup waits up to an hour for a deployment and then fails; the deployment waits up to 15 minutes for a backup and then stops before anything has changed.
- **During migration (#2982)** the `make migrate` command locks the stack before its backup and through Messenger transport setup. The host lock waits up to an hour on a deployed stack and refuses a conflict immediately in a checkout. Checkouts use `flock` on Linux or Python 3 where the command or Linux descriptor paths are unavailable. The running PHP container also locks the stack’s data volume. A backup from another environment file for the same stack or from a fixture import stops on a conflict there. Only the prerequisite backup can reuse the migration lock. Every backup compares the migration count and latest version before and after the dump. If either changes, no archive is published. Retry the command after migration finishes.
- **Time limit:** a backup or restore holds the write locks of media and mail for two hours at most (`backend/bin/media-lock.php`). A longer one fails with `lock lease expired` and leaves no archive; a deployment then stops before the migration. While the lock is held, a request that writes media, a page, an article or a category waits five seconds and then answers 503 `storage_busy` with `Retry-After`; the admin area says in its language that a backup is running and keeps the input. Files of the contact form are refused with such a sentence as well, the message itself can be sent. Mail is never lost: the workers pause during the backup, and a mail that meets the lock all the same goes back to the queue without counting as a failed attempt. The job that watches a deployment ends after 60 minutes for dev (`cd.yml`), 90 for stage (`release.yml`) and 120 for production (`production.yml`) and is red then; on a host with the present set-up the deployment itself goes on, and its log is there ([cd.md](cd.md)).
- **Outside the host:** see [A copy outside the host](#a-copy-outside-the-host-2626). There is no schedule inside the stack; a timer of the host calls the commands. The `mariadb-backup` and `postgres-backup` sidecars are separate from this archive.

### A copy outside the host (#2626)

The backup lies on the same host as the site. If the host is lost, both are lost. This copy is optional for dev and stage and a [condition for go-live](go-live.md#back-up-switch-and-observe) in production.

The archive is encrypted in the PHP container and written to a directory that you mount from another machine. The host has only the public key. It can write copies and cannot read them.

To set it up, follow these steps in this order:

1. **On another machine**, in a checkout of the project, make the two keys: `bin/backup-copy.sh keygen ~/private/acme-backup.key`. It needs PHP 8 with sodium, or Docker: `bin/backup-copy.sh --image php:8.5-fpm-alpine keygen ...` uses a container without network. The same holds for the restore. Keep the key file in two safe places outside the host. **Without it no copy can be read, by nobody.**
2. **On the other machine** create a directory for this stack only and offer it to the host, for example over NFS or SMB. Switch on snapshots there and decide how long copies stay. The host never deletes a copy, but somebody who takes over the host could. Only snapshots help against that.
3. **On the host** mount it, for example at `/mnt/backup/acme-prod`, so that it comes back after a restart. Every stack needs a mount point of its own; a directory inside a share that is mounted above it is refused, because the other machine could exchange it. Use a mount that gives up after a while (`soft` for NFS). The scripts need `perl` on the host; Debian and Ubuntu always have it. Root of the host writes there, so root needs the right to create, rename and remove files (`no_root_squash` for NFS, or an owner that root is mapped to). Add `nosymfollow`, `nodev` and `noexec` where the host knows them.
4. Look first whether the share is mounted: `findmnt -T /mnt/backup/acme-prod` has to name the other machine under `SOURCE`. Then write the name of the stack into the share: `echo acme-prod | sudo tee /mnt/backup/acme-prod/.backup-target`. The scripts write only where they find this line, and never on a file system that holds a part of the original: the system, the stack, the volumes of Docker, the media or the mails. Such a copy would be lost with the host. Another disk, a partition or a btrfs subvolume of the same host looks like a share to them. So this look at `SOURCE` is up to you.
5. In the `.env` of the stack set `BACKUP_TARGET=/mnt/backup/acme-prod`, and put the line that step 1 printed in the place of the empty `BACKUP_PUBLIC_KEY=`. If the target is empty or misspelt and the key is there, or this host has made copies before, a deployment stops before the migration.
6. Make the first copy and look at it:

   ```sh
   sudo -i
   cd /srv/example-deploy/acme-prod/current
   export DOCKER_ENV_FILE=/srv/example-deploy/acme-prod/.env
   bin/backup.sh --container && bin/backup-copy.sh copy
   ```

   It ends with three lines: `wrote acme-prod-backup-<time>-<engine>.tar.gz-<16 digits>.sealed (... bytes, sha256 ...)`, the line that a restore needs, and the line that this copy is good. Keep the second one on another machine: it has the name of the copy and its checksum, so nobody has to type them. The 16 digits are the beginning of the checksum.
7. Let a timer of the host run this last line every day, with the `&&`: after a backup that failed, `copy` would only find that the one from before is there. Both commands wait while a deployment runs, so any hour will do. The other way round a deployment waits 15 minutes for a backup or a copy and then stops with a message, so choose a quiet hour if a copy takes longer. Run `bin/backup-copy.sh --env-file <file> check --erasures` immediately after the first copy and every hour. Alert a person on failure of either timer. Keep both logs outside the host and separate from the share. The newest `erasures for restore` line gives the name and checksum of the export to use. Check for missing runs on another machine too. For example, `find <directory> -name '*-backup-*.tar.gz-*.sealed' -mmin -1560 | grep -q .` fails without an archive in 26 hours. Monitor `*-erasures-*.lists-*.sealed` separately. A recent export says nothing about the age of the archive.
8. **Restore once** before you rely on it, see below. Nothing else shows that the key on the host is the right one: the host cannot open its copies. Repeat this step after every change of the key. The copies that are there still need the former one, so they do not count any more: call `bin/backup-copy.sh copy`, which writes a new one beside them. Run `check --erasures` again with the same new key.

**On a new installation** the snapshot before migration stays on the host. With no previous release, an empty database qualifies even when the worker has created its transport and lock tables. Deployment writes `.deploy-installing` with the engine before migration and removes it after seeding. If either step fails, correct the cause and repeat the deployment with the same database. A partial migration history without operators, settings, staff, customers or subscribers can also resume. A populated database without the marker receives the usual protection. A new SQLite installation can have no database file yet. With a copy configured, the deployment checks the target first, then takes a new backup after migration and `app:seed`. It encrypts and reads back that backup before activation. Allow space for both archives. If a required copy fails at this point, the deployment stops with the migrated volumes intact. Correct the failure and repeat the deployment. An optional failure gives a warning.

**On an existing installation** the copy is made after the backup and before the migration. In production a copy that fails stops the deployment there, and nothing has changed. Dev and stage go on with a warning. `BACKUP_COPY_REQUIRED=0` or `1` changes this. With an explicit `1` a release from before v3.9.0, which cannot encrypt, is stopped as well; without a value it runs and says so. A copy that holds [a damaged list of erasures](#a-damaged-list-of-erasures) counts as failed: it is made, and production stops until the list is repaired. The target is checked before the backup starts and again before and after the upload. The site is open and the workers run while the copy is sent. A [stop](cd.md#what-the-previous-release-has-to-cope-with) in that time takes effect when the upload has ended.

A release with a listed migration ([cd.md](cd.md)) needs the backup from right before it if it fails. The upload would make this backup old, so the order is: backup, copy, a second backup, maintenance page, migration. A failure then loses no more than without a copy. The second backup stays on the host, so such a deployment needs the time and the space of two. While the site is closed after a failure, a repeated deployment makes its backup and sends no copy, because visitors would wait for the upload. `bin/backup-copy.sh copy` refuses for the same reason, so a timer reports a failure then. Send a copy when the site is open again.

**What counts as a good copy.** The host keeps a record of its own of every copy that it has written and read back in full before giving it its final name: `.backup-copies` in the directory of the stack, with the name, the size, the checksum, the checksum of the backup in it, the time and the public key, and whether the lists of erasures in it are whole. All of this was known before the copy left the host: the program that encrypts says it about the bytes that it has read and written. Everything the host decides is compared with this record and never with what lies on the share, because somebody else can write there. The `.sha256` file beside a copy is only for the person who restores it on another machine. The record keeps its line when a copy is long gone, about 350 bytes for each: only the other machine could say that it is gone, and its word does not count. A copy that is not in the record does not count. That is so on a new server, on a share that was in use before, and when the record is damaged. The output says so and names the last one of them, and the next `copy` makes one that counts. The older ones can be restored as before.

**Installation readiness.** A verified archive has passed the file and dump checks. For an existing installation, migration also requires the message `backup: schema and base data verified`. An empty database can start its first migration. `backup: no installation yet` also allows setup to continue after worker startup or an interrupted initial migration. These snapshots never qualify for off-host recovery. Run an ordinary backup periodically on development stacks to apply retention. Migration backups always protect earlier copies. A failed query, a missing checker or an unexpected answer stops the backup. Check database access, install the matching PHP dependencies and recreate an outdated PHP service with `make up` before retrying.

A local snapshot marked `recovery unverified` cannot authorize a fixture import or a migration of a populated database. It cannot replace a recovery backup in retention. On a development database that has completed migration but lacks base data, run `make seed` and repeat `make migrate` or `make fixtures`. For an upgrade, use the new scripts and PHP image with the source database. The checker uses only the migrations recorded on that database. If the history has gaps or the source lacks required columns, repair the installation using its own release before retrying. For an unsupported release, test recovery in isolation and upgrade through a supported intermediate release. A trial restore does not change the original archive or earn a receipt.

Before the dump, the backup reads the migration history and table and column names. It runs the corresponding Doctrine migrations in an empty SQLite database in memory. All three engines use the same migration versions and logical names. Every table and column in that reference must exist in the source, including those outside the ORM. Extra columns and tables are allowed. The backup also requires exactly one operator and settings row 1 with a nonempty site name. It also checks live legal revisions when their migration is present. Zero staff accounts are allowed. The manifest records the result as `installation_ready` and confirms the schema check with `schema_checked`. Encryption reads only the readiness result, migration count and version from `db/recovery.json`, which the backup checks against the manifest and includes in its file inventory. This keeps the media inventory out of temporary storage during encryption. The count must be positive, the version nonempty and both flags true. When the schema of an older backup cannot be verified, only a trial restore proves recovery. To qualify a new copy after an upgrade, run `bin/backup.sh --container && bin/backup-copy.sh copy`. A snapshot taken before seeding stays local. Only a restore drill verifies sign-in.

The private `.backup-ready` file marks each verified pair with `schema` and records the checksums of the encrypted copy and its archive. The previous release can still read `.backup-copies` if deployment stops before activation. Older backups remain available for restore. If the newest copy lacks proof of schema, migration and base data, update the scripts and PHP image together and run `bin/backup.sh --container && bin/backup-copy.sh copy` after seeding. Verify with `bin/backup-copy.sh check --read`.

**Check.** `check` looks at the newest copy that this host has made. It fails when there is none, when it is older than `BACKUP_MAX_AGE_HOURS` (26 without a value), gone or damaged, or when the backup in it holds [a damaged list of erasures](#a-damaged-list-of-erasures). `copy` and a deployment judge in the same way exactly the copy that they have just made, whatever lies beside it. `check` compares the size and the last MiB, which finds a copy that was cut or lost its end. Only `check --read` reads all of it and finds every change, also one that somebody has made on purpose; do this once a week. The age comes from the name and is compared to the second. A date in the future means that a clock was wrong; up to five minutes are taken for the usual difference between two clocks.

**Hourly erasure export.** Plain `check` only reads. With `check --erasures` or `check --erasures --read`, the timer first takes the stack lock and exports contact deletions, newsletter erasures, account erasures and newsletter withdrawals under the mail lock. Each list has a size and SHA-256 inside one encrypted file, even when a list has no entries yet. Keep room in the PHP data volume for the withdrawal journal in addition to the other three lists and their headers (up to 192 MiB plus headers). Keep at least 194 MiB free on the share before each run, plus room for the withdrawal journal. The timer checks for three full lists, framing and the archive safety margin even when the lists are small. If the share has too little space or cannot report it, the timer skips the export and still checks the archive. It also checks the archive while the site is closed after a failed migration. Both cases return a failure because the export is missing. The exporter removes the temporary file name before writing the lists. The host releases the mail lock before upload. The timer logs the verified export before checking the archive, so even a stale archive can have a fresh export. A pending contact deletion stops the export. Retry after the deletion finishes. If it persists, reconcile on the live site before exporting again. For a damaged list follow [the repair steps](#a-damaged-list-of-erasures). Allow space for the hourly files and keep the latest good export with the backups when setting retention on the other machine.

Keep the private file `.backup-erasures` in the stack directory across deployments and key changes. The first successful export creates it. An existing three-list checkpoint protects those lists while the next export establishes the withdrawal prefix. Current exports include a fourth header even before the first unsubscribe. A three-list export restores the site with campaigns on hold when subscribers remain. A withdrawal can proceed during a backup. The engine snapshot precedes the withdrawal journal copy. The backup verifies the captured prefix and allows later appends. A concurrent change during export can require another export. Each later export checks that all four lists still start with the bytes of their last verified export. If the timer names a missing, shortened or changed list, keep the last good receipt. Recover the complete list including later entries before retrying. Never delete the file to clear an error. If the stack directory is lost, recover the lists from the latest trusted export before restarting the timer.

**Time.** A copy that is not sent and read back after `BACKUP_COPY_MINUTES` (60 without a value) counts as failed, and so does one when the other machine gives no answer for a minute. `check --read` has the same time. Set a higher value if your backup is large and the line is slow. The job that watches a production deployment ends after 120 minutes.

**Whoever can write to the share can still stop a production deployment**, by taking away the mark, by filling the share or by damaging the copies. They cannot make a deployment go on with a bad copy. If you need the deployment at that moment, set `BACKUP_COPY_REQUIRED=0` in the `.env`: the log then warns, and the backup stays on this host only. Set it back afterwards and find out who it was.

**Nothing is replaced on the share.** The name of a copy holds the beginning of its own checksum, and each copy is encrypted with a new key. So two copies never have the same name, also when two backups have the same one after a corrected clock, and a new copy lies beside the others. If the copy of this backup is damaged, was made for another key or is gone, call `copy` again while the backup is still on the host: it writes a new one. A damaged one stays as it is, and `check` names it until you remove it on the other machine. A copy for a former key is still good for whoever has that key. If a good copy of the same backup for the present key is there, `copy` reads all of it and writes nothing.

The host reads the entire unfinished file back and compares its checksum before it gives the file its final name. After the rename the host asks the share to confirm the write and checks the size and the last MiB again. This catches a cut file or a lost last write without a second full transfer on a slow line. A change earlier in the file after the first read needs `check --read` to detect it. If either comparison fails the host removes the new copy and its checksum and adds nothing to the record. After a power failure of the server before it counts, the file stays, `check` names it, and the next `copy` writes a new one. Only one copy of a stack runs at a time. The rest of an interrupted one (`.unfinished-copy-*`) goes with the next copy.

**Restore.** On the machine of the isolated stack, with the copy and its `.sha256` file:

```sh
DOCKER_ENV_FILE=<target env> bin/backup-copy.sh restore <directory>/<name of the copy> --key <key file> --sha256 <checksum> -- --target <project> <the other options of bin/restore.sh>
```

The log of the host has this line with the name and the checksum already in it (`a restore on another machine needs this line`). Do not rename a copy: its name has to fit its content. The machine needs `perl`, as the host does. The options after `--` are the ones of [bin/restore.sh](#restore-into-an-empty-isolated-stack-p40-e9). `--key -` reads the private key from standard input, so that it need not lie on that machine. `open <copy> --key <key file> --sha256 <checksum> --output <file>` only decrypts and never writes over a file.

`--sha256` says which copy you expect: the 64 characters after `sha256` in the line `backup-copy: wrote ...` of the log of the deployment or timer that wrote the copy. Another copy is refused before anything is restored: somebody who can write to the share and knows the public key could have put one of their own there. The log of a deployment is in Gitea. The one of a timer is only on the host, unless you keep it elsewhere. The `.sha256` file beside the copy is no answer, because it lies on the same share. If nobody has the line any more, write `--sha256 unknown`. The restore then goes on with a warning, because nothing can show any more whether the copy was exchanged.

**First installation restore test (#2983).** Repeat with MariaDB, PostgreSQL and SQLite using synthetic data, an empty share set up for the stack and no backup timer. Deploy once. Require exactly one `.sealed` file, the name and checksum from the first deployment log and a successful `bin/backup-copy.sh check --read`. On an isolated empty stack with the same engine and release, follow [Restore into an empty isolated stack](#restore-into-an-empty-isolated-stack-p40-e9) for preparation. Do not migrate or seed the target. Name the targets restore-drill-mariadb, restore-drill-postgres and restore-drill-sqlite. In a private drill directory use one subdirectory per engine (mariadb, postgres and sqlite). In each, use source.env as a link to the real source configuration beside its copy register, target.env for the empty target, share for the mounted copy directory, deploy.log for the trusted first deployment log and drill.key for the matching private test key with mode 600.

Run `bash bin/tests/first-backup-restore.sh <drill directory>`. It checks the only published copy against the deployment log and runs the real restore including sign-in, logout and account removal. It uses archive-only replay for these fresh synthetic installations only. Recreate empty targets before repeating the drill.

**What a copy does not hold.** The `.env` of the stack with its secrets, and erasures that were made after the backup. Keep the `.env` outside the host as well, separately from the copies. The site comes back without it, but [some things are lost](#if-the-env-is-lost-as-well). Use the latest encrypted export for erasures made after the backup as described in [The host is gone](#the-host-is-gone).

| Message | What to do |
|---|---|
| `there is no directory` or `no share is mounted` | mount the share. Do not write anything into the directory before: it lies on the host itself |
| `is not set up for <stack>` | look at what is mounted there. Is it the share of another stack? If it is the right one and new, do step 4 |
| `BACKUP_TARGET is empty or misspelt` | correct the line in the `.env`. If all the `BACKUP_` lines are gone, the end of the file is lost: look at the other values as well. If no copy is wanted any more, set `BACKUP_COPY_REQUIRED=0` |
| `was made for another BACKUP_PUBLIC_KEY` | after a change of the key: `bin/backup-copy.sh copy`. If you have not changed it, somebody else has: compare the value with your key pair (`keygen` printed it) |
| `the record of the copies, cannot be read` | nothing was changed. Look at the disk of the host, then repeat |
| `the site is closed after a failed migration` | repair the site first ([cd.md](cd.md#after-a-failed-breaking-migration)), then copy |
| `the list mail/... is damaged` or `a list of erasures in it is damaged` | [A damaged list of erasures](#a-damaged-list-of-erasures) |
| `BACKUP_TARGET must be the directory itself` | a link leads to the directory. Write the real path into the `.env`; if you know of no link, find out who has put it there |
| `BACKUP_TARGET must be the mount point itself` | the share is mounted at a directory above. Mount the directory of this stack at a place of its own (step 3) |
| `does not answer`, `cannot be looked up in time`, `cannot be read now` or `took longer than` | look at the other machine and the network. If the copy is only large, raise `BACKUP_COPY_MINUTES` |
| `perl is missing on this host` | install `perl-base` |
| `say which copy you expect` | add `--sha256` with the checksum from the log, or `--sha256 unknown` |
| `has been renamed or exchanged` | nothing was written. If you or somebody else has renamed the copy, give it the name in the message. Otherwise somebody has exchanged it: take another one |
| `this is not the copy that you expect` | nothing was written. Compare the name with the one in the log; if it is the same, somebody has exchanged the copy: take another one |
| `cannot see where Docker keeps its volumes` | start Docker, or run the command as root |
| `the target has changed while the copy was written` | the line before it names the reason. Repeat when the share is back |
| `the target is full` or `did not take the whole copy` | make room on the other machine, or look at the share; the last copy is still there |
| `the other machine does not confirm` | nobody knows whether the copy outlives a power failure there. A new one was removed. Look at the share, then `bin/backup-copy.sh copy` |
| `the newest copy ... is damaged`, `does not count any more` or `is not on the share any more` | `bin/backup-copy.sh copy`; if the backup is gone from the host, make a new one first. If nobody has changed or removed the copy, look who can write to the share |
| `this host has made no copy ... yet` | `bin/backup-copy.sh copy` |
| `files on the share that do not count` | they are not in the record of this host. After a move to a new server or to a new share, and after a copy that was interrupted by a power failure or changed while it was written, that is right: look into the log, and remove on the other machine what nobody needs. Otherwise find out who has put them there |
| `.backup-copies is cut or damaged` | `bin/backup-copy.sh copy` begins a new record. The damaged one stays beside it as `.backup-copies.damaged`; remove it when you have looked at it |
| `lies in the future` | look at the clock of the host, then make a new backup and a new copy. Do it soon: when the time in the wrong name has come, that backup or copy looks like a new one for a day |
| `the checksum of ... cannot be read` | the running containers do not answer, or belong to another release than the scripts. Call the scripts of the release that runs, in `current` |
| `the encryption did not say what it has written` | the running containers belong to another release than the scripts. Call the scripts of the release that runs, in `current` |
| `nobody knows the lists of erasures in it` or `nobody could judge the list` | the archive on the host is damaged, or the application in the container did not answer. Make a new backup with `bin/backup.sh --container`, then copy again |
| `the archive differs from its checksum file` or `has no checksum file` | the backup on the host is damaged or of an earlier version; make a new one with `bin/backup.sh --container` |
| `differs from what was sent` or `is gone again` | the share or the network damaged the file, or somebody changed it there. The host discards the failed upload. Repeat the copy. If it happens again, check the share and who can write to it |
| `cannot be read back` | the line is too slow for `BACKUP_COPY_MINUTES`, or the other machine does not answer. The file was removed. Look at the share, or set a higher value, and repeat |
| `BACKUP_PUBLIC_KEY must hold the public key` | the value is missing or it is the private key. If it was the private key, make new keys, because the host has seen it |
| `the private key does not belong to this copy` | the copy was made with another key; older copies need the key of their time |
| `the copy is damaged or incomplete` | take another copy |
| `differs from its checksum file` or `holds no checksum` | take another copy. If there is none, move the `.sha256` file away and try again: the encryption shows by itself whether the copy is whole |

### A damaged list of erasures

A backup warns when the application would refuse a list in `var/mail`, for example because a power failure has cut a line, and `bin/backup-copy.sh copy` and `check` fail. The backup itself still ends without an error; it prints `backup: damaged lists:` with the names, and the last line of the `.sha256` file says `# damaged`. `copy` does not rely on the word of the backup: it takes the lists out of the archive while it encrypts it, and asks the application again. As long as the server is there, the list can be repaired. If the server is lost, no backup with the damaged list can be restored, only an older one. So repair it on the same day. Both `make migrate` and a deployment stop before the migration when the backup reports a damaged list. The message names the damaged lists and shows the repair command for the first one. Run it from the backend directory in the PHP container, once for each damaged list, with a different unused file for each former list. If the running release lacks the command, use the example below.

Every line of a list is one JSON object. A power failure cuts the one that is being written, and the application writes the next one right behind the cut. This command takes the cut piece out, keeps every whole entry, also one that has lost only its line end, and prints what it did. The site can stay open: the command and the application wait for each other. The former list stays under the last name, which must not exist yet:

```sh
stack=acme-prod; base=/srv/example-deploy/$stack
script=$(grep -ls -- --repair-list "$base"/releases/*/backend/bin/mail-lock.php | tail -n 1)
docker exec -i "${stack}_php" php -- var/mail --repair-list deletions.jsonl var/data/deletions-damaged.jsonl < "${script:?no release on this host knows the command}"
```

The container gets the script through its input, because the release that runs can be older than the command: the first deployment of v3.9.0 may be the one that finds the damage and stops, and then v3.8 is still running. For the other lists write `newsletter-withdrawals.jsonl`, `newsletter-erasures.jsonl` or `account-erasures.jsonl`. An empty line goes as well. If the command says that a line `holds no whole entry at its end and was not cut off either`, or that no line is cut off although the backup calls the list damaged, the damage has another cause. It has changed nothing then; ask for help.

A deployment checks for migration files even when every migration has already run. If an urgent deployment has to run before the list is repaired, set `BACKUP_LISTS_REQUIRED=0` in the `.env` for it, and with a copy outside the host also `BACKUP_COPY_REQUIRED=0`. It goes on with a warning. If its migration fails, the backup from before it cannot be put back, and only a repetition of the deployment leads on. Take the lines out again afterwards. These settings never let `make migrate` proceed with a damaged list.

What happened to the entry that was cut off?

- **`deletions.jsonl`:** nothing is lost. Either that deletion did not happen, or its outcome is looked up again. Let the application do that. This command also reads the whole list, so it shows whether the repair was enough:

  ```sh
  docker exec <stack>_php php bin/console app:contact:reconcile-deletions
  ```

- **The lists of newsletter and accounts:** withdrawals are in the separate file `newsletter-withdrawals.jsonl`. Keep workers stopped until the original evidence is recovered and verified. For an erasure, check the subscriber or account id against the live records.

Then make a new backup and a new copy, and remove `var/data/deletions-damaged.jsonl`.

### A restore was not finished

From v3.9.0 onward, backup and deployment refuse while a file `.restore-deletions-*` lies in `var/mail`. `bin/restore.sh` stages the contact list there before it writes the database. It also stages the newsletter and account lists when available. It keeps the files through erasure replay and sign-in verification. An interruption can leave a temporary administrator in the database. Restore checks that the account is gone, the staff count is unchanged and the workers are still off. It syncs storage, removes the staged files with the contact list last and syncs the mail directory before reporting `restore: OK`. If the last sync fails, discard the isolated target even if the file is gone.

Older restores could remove the marker before testing sign-in. If the backup contains a staff address matching `restore-check-<16 hexadecimal digits>@example.test`, restore keeps the new marker and stops before creating another administrator. Keep the target isolated and run the printed `dbal:run-sql` command there to inspect the immutable ID, address, profiles and status. Restore never deletes an inherited account on its name alone.

If independent staff records confirm that **every** match is legitimate, repeat the restore on an empty target. Append `--verified-staff-id <UUID>` once per matching account to the original restore command (after `--` for `backup-copy.sh`). Use the lowercase IDs from the query. Keep the operator log with the backup checksum and the evidence of ownership. Restore requires exactly those IDs, records each acknowledgement with the target name on standard error and runs all remaining checks. The option applies only to this restore.

If any match is uncertain, stop. For a confirmed temporary administrator, use a clean backup or, if the source is available, follow the permanent removal and check for zero unverified matches below on that source before making a fresh backup. Repeat the restore on an empty target.

If nobody has used the site since the interruption, restore again into an empty stack. If the site has reopened, stop traffic and workers on both sites and let requests finish. Restrict access to the operator. Inspect matching addresses with the printed command above or use the query below with `id, email, profiles, status` in place of `COUNT(*)`. Confirm their origin against the recovery record. For this recovery only, record the stack and each legitimate matching lowercase UUID once in the operator log with independent staff evidence. Use an empty list if there are none. From another administrator account, move only confirmed temporary accounts to the trash and permanently delete them from there. Deactivation and trash both keep the address. If ownership is uncertain or removal fails, stop and leave the marker in place.

Before copying the contact list, [reconcile open contact deletions on the original source](#a-damaged-list-of-erasures). Compare each list with the current source. Even a staged `.live` copy can be old. For each missing history, put a fresh, private copy of the full source list in the target's `var/mail` as `.restore-deletions-<unique-id>.live.<list>` (for example `.restore-deletions-check1.live.account-erasures.jsonl`). Use a new name each time. Confirm each list below only after accounting for every erasure or verifying that none exist.

Before running `app:restore:finish`, check all staff rows, including inactive accounts. Set `engine` to `mariadb`, `postgres` or `sqlite` and replace `<stack>` with the stack name.

```sh
case "$engine" in
  mariadb) check="SELECT COUNT(*) FROM app_user WHERE LOWER(email) REGEXP '^restore-check-[0-9a-f]{16}@example[.]test$'" ;;
  postgres) check="SELECT COUNT(*) FROM app_user WHERE LOWER(email) ~ '^restore-check-[0-9a-f]{16}@example[.]test$'" ;;
  sqlite) check="SELECT COUNT(*) FROM app_user WHERE LOWER(email) GLOB 'restore-check-[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]@example.test'" ;;
  *) check='' ;;
esac
[ -n "$check" ] && docker exec <stack>_php php bin/console dbal:run-sql "$check"
```

Run the same query again with `id` in place of `COUNT(*)`. The count must equal the number of verified IDs. Sort both lists in byte order (`LC_ALL=C sort`) without removing duplicates. Compare the IDs alone. They must match exactly, with no missing, extra or duplicate IDs. With an empty list the count must be zero and the second query must return no rows.

If either query fails or the counts or lists differ, keep the markers and the site closed. Run the command only after both checks confirm zero unverified matches.

Before confirming the newsletter list, verify both source journals against their [combined digest](newsletter.md#erasure-ledger-and-restore). The command joins erasure lists and reads withdrawals from the installed `var/mail/newsletter-withdrawals.jsonl`. It does not stage or merge withdrawal files. Preserve any withdrawals recorded since reopening. If the installed history is incomplete or you cannot verify the order, keep delivery stopped until you have reconciled the full history.

```sh
docker exec <stack>_php php bin/console app:restore:finish \
  --reconciled=deletions.jsonl --reconciled=newsletter-erasures.jsonl --reconciled=account-erasures.jsonl
```

The command joins the lists and repeats the erasures. It uses the restored database only for open contact deletions from the site or its matching archive. If a staged source operation lacks an outcome, even all three confirmations leave backup blocked. Keep the old copy and stage a new export with the outcome from the original source. It cannot check the source itself. Without all three confirmations it leaves the staged files in place and backup and deployment stay blocked. It saves your confirmations in `source-resolution.json` before moving the inputs into the same private folder. If cleanup stops between moves, leave the private `.restore-deletions-cleanup` folder in place. A retry checks the moved files against the receipt and stages them again. On failure keep the site closed, [repair any damaged list](#a-damaged-list-of-erasures) and retry.

Make a fresh backup after the command succeeds.

### The host is gone

The server is lost. You have the copies on the other machine, the private key and, at best, the saved `.env`. These steps lead to the running site on a new server. The archive recovers data up to the backup. The newest verified export replays deletions through its own cutoff. Deletions after that export can still come back. Check for them and repeat any known erasures before reopening the site.

If the old server still runs, do not use `archive-only`. Take the export and the two ledgers from it first. If it comes back later, for example after a failure of the provider, shut it down at once or take the share away from it: its timer writes copies beside the ones of the new server, and its workers send mails.

Steps 2 to 7 were rehearsed on 2026-12-24 with Ubuntu 26.04 and MariaDB, from an empty server to the running site. The copies lay on a second disk. New since then are the recovery release, the login for the clone, `--sha256` and the encrypted erasure export. Not tried: step 1 in Gitea, step 8, a share of another machine, PostgreSQL and SQLite. The example is for MariaDB; for PostgreSQL write `postgres` instead of `mariadb`, for SQLite leave the word out.

1. Set `DEPLOY_ENABLED_PROD` in the repository to `false`, so that nobody starts a deployment while you work: it would go to the old server if that one comes back. Use v3.12.0 for the recovery tools and PHP image for backups from v3.7.0 through v3.12.0. Earlier restore scripts can leave an administrator behind without a marker. The backup name and `app_version` do not select the recovery release. A deployment backup can name the incoming release. Restore checks the imported migration history and runs pending migrations before verification. For newer backups use the matching approved recovery tag and PHP image. Tools before v3.12.0 also lack `--newsletter-sha256`.
2. Set up the new server with the [host set-up](deploy-host-setup.md), steps 1 to 9, and put the saved `.env` into the stack directory, or [a new one](#if-the-env-is-lost-as-well). Install `jq`. Mount the directory with the copies again, as in step 3 of [A copy outside the host](#a-copy-outside-the-host-2626). Do not deploy yet, and keep visitors away.
3. Get the recovery release. For a newer backup, set `recovery_tag` to the approved tag from step 1 and replace `clone --branch v3.12.0` with `clone --branch "$recovery_tag"` in the command below. Git takes the name and the token from the credential file of step 4 of the host set-up, so nobody types them, and they stay out of the history, the list of processes and the clone:

   ```sh
   sudo -i
   umask 022
   stack=acme-prod; base=/srv/example-deploy/$stack; work=/root/restore-$stack
   login=/etc/example-deploy/acme.credentials GIT_TERMINAL_PROMPT=0 git -c credential.helper= \
     -c 'credential.helper=!f() { [ "$1" != get ] || cat "$login"; }; f' \
     clone --branch v3.12.0 <address of the repository> "$work"
   ```

   With a stricter `umask`, which some servers have for root, the files of the image could not be read, and PHP would start again and again with `Permission denied`. A public repository does not ask for the file. If Git says `could not read Username` or `Authentication failed`, look at the file and at the token. Go on when the clone has ended without an error. Then start only the database and PHP, empty, in the same shell:

   ```sh
   cd "$work" && . bin/lib/env-value.sh
   folder() { local value; value=$(env_value "$base/.env" "$1"); value=${value:-./docker-data/$2}; case "$value" in /*) echo "$value" ;; *) echo "$base/$value" ;; esac; }
   export DOCKER_ENV_FILE=$base/.env IMAGE_TAG=restore
   export MEDIA_VOLUME_PATH=$(folder MEDIA_VOLUME_PATH media) MAIL_VOLUME_PATH=$(folder MAIL_VOLUME_PATH mail)
   ```

   Set `archive` to the absolute path of the original plain archive or encrypted copy on private storage outside the checkout, both data folders and all Docker volumes. Use the separate backup disk and do not mount it inside any cleanup directory. Keep these paths unchanged in this shell. If the check fails, stop and preserve the files. If necessary, secure a separate copy outside those directories and verify its checksum before proceeding.

   ```sh
   archive="/mnt/backup/$stack/<name of the copy>"
   archive_is_safe() {
     local source dir root
     source=$(realpath "${archive:?}") && [ -f "$source" ] && [ "$source" = "$archive" ] || return 1
     for dir in "${work:?}" "${MEDIA_VOLUME_PATH:?}" "${MAIL_VOLUME_PATH:?}"; do
       root=$(realpath "$dir") && [ -d "$root" ] && [ "$root" != / ] || return 1
       case "$source" in "$root"/*) return 1 ;; esac
     done
   }
   archive_is_safe && echo 'archive outside cleanup directories'
   ```

   Continue only if the confirmation appears.

   ```sh
   RESOURCE_GATE_DISABLED=1 bin/docker-build.sh php
   ls -A "$MEDIA_VOLUME_PATH" "$MAIL_VOLUME_PATH"
   docker compose $(bin/docker-list.sh --env-file "$base/.env" --compose-args) up -d --no-build --wait mariadb php
   ```

   `ls` must name the two folders and no file in them. If there are files, for example because the disk with the media has survived and is connected again, stop: take nothing away, and give the restore two other folders in the `.env`. The setting before the build switches off a brake that protects the computers of developers. Otherwise a server that has less than 8 GB of free memory or 50 GB of free disk space waits for half an hour and gives up.

   If this step fails, find the cause. Then use the cleanup commands at the end of step 4, which remove the attempt, and begin step 3 again. They empty the two folders as well, so look at them first.

4. Take the newest `erasures for restore` line for this stack from the timer log kept outside the share. Use both options from that line exactly as logged. Leave the file beside the archive. A directory listing or a checksum beside the file cannot prove which export the host sent. Use a release that supports `--erasures` and withdrawal replay for this procedure. Reconcile withdrawals after the last export before starting delivery. For a plain archive, verify the trusted checksum and use `bin/restore.sh` with the [current newsletter journals and digest](newsletter.md#erasure-ledger-and-restore) and the other live lists. The command asks for the private key: paste its line and press Enter. So the key is in no file of the server.

   ```sh
   bin/backup-copy.sh --image "$stack/php:restore" restore /mnt/backup/$stack/<name of the copy> --key - --sha256 <checksum of the copy> \
     --erasures <name of the export> --erasures-sha256 <checksum of the export> -- --target "$stack"
   ```

   The log that wrote the copy has a line with the name and the checksum for this command (`a restore on another machine needs this line`). Take both from there; the checksum also stands in the line `backup-copy: wrote ...`. A copy of a deployment has it in the log of that run in Gitea. For a copy of the timer you need the log that you kept on another machine; the one on the lost server is gone. Recovery with the export requires both trusted checksums. If either is missing, stop and locate the logs. If the command says `this is not the copy that you expect`, nothing was restored: look whether the line belongs to this name, and otherwise take another copy and find out who can write to the share.

   A damaged export or a supplied list that diverges from its archive prefix stops recovery. Find an intact copy of the latest export. Never fall back silently. Only for a lost source without a usable export, including older releases, omit both export options and add `--deletion-log archive-only --newsletter-ledger archive-only --account-ledger archive-only` after the target. Read all three warnings. This can bring back everyone erased after the backup.

   **Newsletter recovery hold.** With restored subscribers, an archive missing `mail/newsletter-withdrawals.jsonl`, an archive alone, a three-list export from v3.11.0 or missing withdrawal proof leaves campaigns and tests on hold. An archived list counts only when the manifest says `records_withdrawals: true`. A release that cannot record withdrawals may leave an older file in place. The backup checks the running code. Before migration, deployment checks the previous release even though the incoming image writes the archive. A failed check of the serving code stops the backup. A missing or unverified answer in an existing archive leaves campaigns on hold regardless of the project version. A later verified export cannot fill a gap before recording began. Restore reports the backup start as the beginning of that gap. The site can reopen after successful restore. Sign-up confirmations and unsubscribe links still work. Newsletter settings show the hold. A bounce reset cannot clear it. Use a compatible PHP image for every worker. Choose one procedure.

   - With recovered evidence, stop writers and workers. Preserve both installed journals. Reconcile the complete source histories including clicks after reopening, retaining their order. Install the two verified private files together as the application user in `var/mail`. Run `php bin/console app:newsletter:release-recovery --sha256=<trusted-combined-digest>` in the PHP container. The command checks the [source digest](newsletter.md#erasure-ledger-and-restore), replays both lists and checks again before release.
   - If the history is lost, check pending campaigns and reconcile known withdrawals first. Only the operator who accepts the risk of sending to someone who unsubscribed should run `php bin/console app:newsletter:release-recovery --since=2026-12-01 --reason="Source lost after last verified export"`. Replace the example with the first unknown UTC date and a reason without personal data. The hold row keeps the last explicit date and reason. Newsletter settings show both. The security log also receives them and may write only to the command terminal. This action cannot reconstruct consent.

   If an older backup reports `unknown` for the content model or modules, recover those settings from the saved configuration or deployment record and check the configured values with `env_value "$base/.env" APP_CONTENT_MODEL` and `env_value "$base/.env" APP_MODULES_AVAILABLE` before step 6.

   Each list taken from the archive produces a warning. Go on only if you read `restore: OK`. When recorded, the lines above it name `APP_CONTENT_MODEL` and `APP_MODULES_AVAILABLE` of the lost site: the `.env` needs the same values before the next deployment. The output also says that worker and scheduler are to be started only after a test mail transport is confirmed. That is meant for a rehearsal: here the deployment of step 6 starts them. If it says that the list in the archive is damaged, take an older copy. After any failure find the cause, remove the attempt and do steps 3 and 4 again. Cleanup removes everything in the two folders, so do this only if they were empty in step 3:

   ```sh
   archive_is_safe && docker compose -p "$stack" down -v &&
   rm -rf "${MEDIA_VOLUME_PATH:?}" "${MAIL_VOLUME_PATH:?}" &&
   cd /root && rm -rf "${work:?}"
   ```

5. Remove the containers. The database and the files stay in their volumes:

   ```sh
   docker compose -p "$stack" down
   ```

6. Set the values of the repository to the new server: the variables `DEPLOY_HOST_PROD`, `DEPLOY_PORT_PROD` and `DEPLOY_USER_PROD` and the secrets `DEPLOY_KNOWN_HOSTS_PROD` and `DEPLOY_SSH_PRIVATE_KEY_PROD` ([the list](cd.md#production-2142)). They still belong to the old one. If that one is back, a deployment with the former values runs there and is green, and the new server stays empty.

   Then set `DEPLOY_ENABLED_PROD` back to `true` and deploy the newest approved tag compatible with the recovered schema, at least as recent as the recovery tag. Reconcile any withdrawals that the source could not record before starting delivery. For this server it is the first deployment: it takes the database and the files as they are, runs the migrations that are missing and starts the workers. Mails that waited when the copy was made leave then, and some of them may have been sent already.
7. Sign in, look at the pages, a picture and the enquiries, and repeat the deletions that you know of. Then let the visitors in and remove the rest, which holds personal data and the built image:

   ```sh
   archive_is_safe && cd /root && rm -rf "${work:?}" &&
   docker image rm "${stack:?}/php:restore"
   ```

8. Set up both the daily backup and the hourly erasure timer again (step 7 of the copy). The new server has no record of the former copies, so its first deployment names them and makes a copy that counts.

#### If the `.env` is lost as well

Make a new one from the `.env.dist` of the release of step 1, as in step 2 of [Set it up once](cd.md#set-it-up-once). `APP_NAME`, `DB` and the name of the database (`DB_NAME` or `PG_NAME`) have to be the same as before; the name of a copy begins with `APP_NAME` and ends with the engine. Enter the address, the ports, the mail server, `BACKUP_TARGET` and `BACKUP_PUBLIC_KEY` again. New secrets are made by the command there.

`APP_CONTENT_MODEL` and `APP_MODULES_AVAILABLE` have to be the same as well, and the template has only their defaults. No table names them; the restore prints them in step 4 if the backup recorded them. Correct the `.env` before you deploy in step 6. With the wrong content model the site runs without its pages, although nothing is lost.

Pages, media, enquiries, subscribers and accounts with their passwords come back. What the former secrets had sealed does not:

- The passwords of the mail account: enter them again in the admin area.
- Mails that waited to be sent and hold a sealed part, such as an invitation or a new password: they fail. Send them again.
- Links in mails that were sent before, to unsubscribe from the newsletter, to confirm an address or to set a password: they stop working. Unsubscribe by hand whoever asks.
- The blocks of addresses whose owners were erased: they no longer match. Such a person can be written to again if somebody enters the address once more.

### After a failed migration: put the backup back

This is way 2 of [After a failed breaking migration](cd.md#after-a-failed-breaking-migration): choose it if you need the former release now or a MariaDB migration stopped halfway. Its first tables usually exist already, so repeating it fails. Otherwise prefer way 1 (repeat or deploy a fix), which loses nothing. If `.deploy-confirmations` exists, complete the interrupted confirmation cleanup in [cd.md](cd.md) before way 1. For way 2 leave the note in place. The restore clears it after health checks, worker startup and the switch to the restored release. Here everything that was entered after the backup is lost.

On a host with the updated [administrator scripts](deploy-host-setup.md), use the backup named by `status`. Install `jq` on the host. Keep room under `/var/lib/<installation>/<stack>` for the archive, its unpacked contents and a cold copy of the database, mail and media. For SQLite the copy includes the whole data volume including other backups. Pause scheduled jobs and external writers. For example, on Stage run

```sh
sudo /usr/local/lib/example-deploy/deploy-admin.sh acme-stage restore acme-stage-backup-20261227T121500Z-mariadb.tar.gz
```

Only a deployment backup with its host record and both retained releases qualifies. The record binds the archive checksum to the release serving at backup time and the release whose deployment script ran the backup. For `back` or `again` that script can come from a different release than the deployment target. A retry while closed cannot replace that first record. Check the version and UTC time. Counts include surviving rows created from the start second of the backup, so they can include writes already in the dump. For a listed migration, keep the matching `.restore-<archive>.counts` beside the host record. The deployment saves the figures during maintenance before changing the schema. While the site remains closed, recovery of that backup uses these figures even if a table is missing. Before the customer split, the figure counts accounts with the customer profile. Edits and media changes are lost too. Type the stack name exactly. Cancelling the first prompt before recovery begins returns status 2 and leaves the temporary directory intact. For a live site the command counts again after stopping writers. Confirm again if the figures change.

Keep media and mail separate from the deployment installation, configuration, state, releases, logs, Caddy files and temporary directory. The command checks both paths before it cleans up temporary files. The private recovery copy must survive when the command empties the stores.

Before starting, make sure an independent custodian can account for every newsletter withdrawal and every newsletter and account erasure through the moment writers stop. Keep the append only lists independently of the live mail volume, including entries written before a transaction rolled back. A periodic backup alone cannot prove this. If there is a gap, keep the site closed and reconcile the records first.

The command keeps Caddy serving maintenance, stops the writers and prints a fresh recovery challenge. Give it to the custodian. After verifying coverage through this stop, the custodian uses the independent copies named `newsletter` and `account` in a private folder for this stack. If the command reports a withdrawal file, append `newsletter-withdrawals.jsonl` after `account` in the checksum command. Verify this third file independently even when empty. If a known withdrawal file is missing, recover it first. Use a zero byte file only for a list independently known to have no entries. In Bash in that folder, replace the example challenge with the one displayed and run

```bash
set -eo pipefail
{ printf '%s\n' 'acme-stage.EXAMPLE'; sha256sum newsletter account; } | sha256sum | cut -d' ' -f1
```

Paste the result at the restore prompt over a trusted channel. Never derive it from the restore inputs or the archive. A missing live list can match only an independently confirmed empty history. A mismatch stops before replacement. Recover the complete live files and repeat with a new challenge. The command checks the saved proof again on every import attempt.

The command checksums the cold copy in the printed private directory. It empties the stores, runs the normal restore with the contact deletion journal and both erasure lists and checks the restored release before switching `current`. The command preserves the live withdrawal journal beside the erasures and passes their combined digest after the independent check. A compatible image replays later withdrawals. Without withdrawal proof it holds campaigns for restored subscribers. An older image that cannot safely replay withdrawals opens with Newsletter switched off. After upgrading again, keep workers stopped. Verify both installed journals and run `php bin/console app:newsletter:replay-erasures-and-withdrawals var/mail/newsletter-erasures.jsonl` in the PHP container. Reconcile any unsubscribes the former release could not record before switching Newsletter on in Modules. The notice also appears after a successful startup retry. Reconcile later withdrawals from independent records before releasing the hold. Staff and customers must sign in again. Both workers stay stopped until the page and API checks pass. Queued mail can go out as soon as the workers start. Verify mail routing before confirming. Reconcile later changes from the private copy, respect subsequent erasures and remove the copy under your retention policy.

If the connection drops, check `status` and the deployment log. The host can finish without the terminal once it has all confirmations. On failure keep the private directory and both releases. Fix the reported problem and repeat the same command. An unfinished restore blocks deployments. In `prepare` the original stores still exist. In `saved` each attempt checks the preserved files and repeats the import into empty stores. In `ready` it only retries startup and checks. Never remove the restore record or open the site by hand.

#### Stage rehearsal for v4.0.0

**Pending. No duration measured yet.** On isolated Stage with a production sized copy and the mail sink, record database and media sizes, engine, UTC date and both commits. Back up active staff and customer sessions with remembered devices. Revoke them and trigger a failed listed migration with known changes since the backup. Time the command from invocation through successful health with `time sudo /usr/local/lib/example-deploy/deploy-admin.sh acme-stage restore <backup>` using the actual name. Check 503 during import, the loss counts, the saved state, a media download, erased records, workers and the previous commit at `/api/health`. Check that the old cookies leave both visitors anonymous and that fresh sign-in works. Repeat with an interrupted import. Replace this pending note with the measurements and outcome before release.

#### Manual fallback for an older deployment

The manual steps ran twice on a server on 2026-12-24, a virtual machine with Ubuntu 26.04 and MariaDB, the second time after a power cut in the middle of the migration. The locks, extra checks and separate v3.12.0 recovery tools came later. PostgreSQL and SQLite have not been tried. Go through them once on stage before a release with a listed migration goes to production. They keep the failed state, so nothing is final until you delete it. The example is for MariaDB. For PostgreSQL use `postgres` and `postgres_data`. **For SQLite** the database shares `<stack>_data` with the backups. Never remove that volume. Use a separate empty stack as in [The host is gone](#the-host-is-gone), keep the failed stack closed and use the local archive and live journals with the recovery tools in step 4 below. Use the new stack name and paths and omit the database service. Follow [isolated target preparation](#restore-into-an-empty-isolated-stack-p40-e9) for the new configuration. Skip the commands that replace volumes or restart the failed stack. Run the server commands as root.

Set `DEPLOY_ENABLED_PROD` in the repository to `false` first (`DEPLOY_ENABLED_DEV`, `DEPLOY_ENABLED_STAGE`). A deployment in between would open the site with an empty or half restored database and give up the protection of the good backup. The locks of step 1 keep it out as well, but only as long as this shell is open. Pause the backup timer as well. Releases before v3.9.0 ignore the marker. Keep both deployment and automatic backups disabled across interruptions until step 5 succeeds, then restore the timer and set the variable back to `true`.

1. Become root, in a line of its own:

   ```sh
   sudo -i
   ```

   Then take both locks, note the name of the backup, prepare a private directory and take the folders of media and mail from the volumes. A path typed by hand can differ from the one the volume has: Compose then offers to recreate the volume, or step 3 moves another folder. The locks end with this shell: a new one has to run this block again before anything else. Meanwhile a deployment is refused with `another deployment holds the lock`, and a backup of a timer waits.

   ```sh
   exec 20>&- 21>&-
   stack=acme-prod; base=/srv/example-deploy/$stack; work=/root/restore-$stack; missing=''
   exec 20>> "/var/lib/example-deploy/$stack/lock" && flock -w 60 20 && exec 21>> "$base/.work-lock" && flock -w 900 21 || missing="$missing, the locks (a deployment or a backup is running)"
   command -v jq || missing="$missing, the program jq (install it, step 4 needs it)"
   backup=$(sed -n 's/^backup //p' "$base/.deploy-maintenance"); archive=$work/${backup##*/}; echo "backup: $backup"
   mkdir -p -m 700 "$work" && cd "$base/current" || missing="$missing, the directory $work or $base/current"
   media=$(docker volume inspect --format '{{.Options.device}}' "${stack}_media") && [ -n "$media" ] || missing="$missing, the folder of the media"
   mail=$(docker volume inspect --format '{{.Options.device}}' "${stack}_mail") && [ -n "$mail" ] || missing="$missing, the folder of the mails"
   echo "media: $media"; echo "mail: $mail"
   [ -z "$missing" ] && echo 'locked: no deployment and no backup starts now, and the folders are known' || echo "STOP, this is missing${missing#,}"
   ```

   Go on only if the last line begins with `locked`. If you repeat this block and the locks are missing although nothing runs, look for a second window or an inner shell of your own that still holds them: `exit` until you are the first user again, and start with `sudo -i`.

   Before changing any volumes, get the v3.12.0 recovery tools in a separate directory. Keep the shell in `$base/current`. Use the same repository and credentials as for host recovery. On a retry reuse the verified checkout. Stop if the clone or tag check fails.

   ```sh
   login=/etc/example-deploy/acme.credentials GIT_TERMINAL_PROMPT=0 git -c credential.helper= \
     -c 'credential.helper=!f() { [ "$1" != get ] || cat "$login"; }; f' \
     clone --branch v3.12.0 <address of the repository> "$work/recovery"
   git -C "$work/recovery" describe --tags --exact-match HEAD
   ```

   The result must be `v3.12.0`. In the preflight below replace `mariadb` with `postgres` or `sqlite` for those engines. Use the backup from immediately before the failed migration and the PHP image of the former release. The recovery script runs migrations inside that image. A newer PHP image could apply the breaking migration again. If the matching image is unavailable, keep the site closed and deploy a fix instead.

2. Copy out the backup, both newsletter journals and the account erasure list. Export contact deletions separately. The checksum of the export goes into `deletions.sha256`.

   ```sh
   . "$work/recovery/bin/lib/restore-commands.sh" &&
     restore_commands mariadb docker exec "${stack}_php" || { echo 'STOP, missing restore capabilities'; exit 1; }
   ```

   Continue only after a successful check.

   ```sh
   php=${stack}_php; missing=''; out=var/data/deletions-export.jsonl
   docker cp "$php:$backup" "$work/" && gzip -t "$archive" && inside=$(tar -tzf "$archive") || missing="$missing, the backup"
   folder=$(docker exec "$php" ls -A var/mail) && for name in newsletter-erasures newsletter-withdrawals account-erasures; do
     case $'\n'$folder$'\n' in
       *$'\n'"$name.jsonl"$'\n'*) docker cp "$php:/var/www/html/backend/var/mail/$name.jsonl" "$work/" && echo "$name: copied" || missing="$missing, the list $name" ;;
       *) case "$inside" in *"$name.jsonl"*) missing="$missing, the list $name (it is in the backup and not in the folder)" ;; *) echo "$name: there is no list" ;; esac ;;
     esac
   done || missing="$missing, the names in the mail folder"
   script=$base/releases/$(sed -n 's/^release //p' "$base/.deploy-maintenance")/backend/bin/mail-lock.php
   known=$(docker exec "${stack}_mariadb" sh -c 'MYSQL_PWD="$MARIADB_ROOT_PASSWORD" exec mariadb --user=root --batch --skip-column-names "$MARIADB_DATABASE" -e "SELECT COUNT(*) FROM contact_deletion"') &&
     [ -n "$known" ] || missing="$missing, the number of deletions in the database"
   docker exec "$php" rm -f "$out" && docker exec -i "$php" php -- var/mail --export-deletions "$out" < "$script" > "$work/deletions.sha256" &&
     docker cp "$php:/var/www/html/backend/$out" "$work/deletions.jsonl" && docker exec "$php" rm -f "$out" && sum=$(cat "$work/deletions.sha256") && [ -n "$sum" ] &&
     found=$(sha256sum < "$work/deletions.jsonl") && [ "${found%% *}" = "$sum" ] &&
     { valid=$(docker exec -i "$php" php bin/console app:contact:validate-deletions - < "$work/deletions.jsonl") && valid=${valid#*Validated } && valid=${valid%% *} &&
       echo "deleted enquiries: $valid in the export, ${known:-unknown} in the database" &&
       { [ "$valid" -ge "${known:-0}" ] || missing="$missing, deletions that the database knows (the export has fewer)"; } ||
       missing="$missing, a list of deletions that a restore takes (repair it now, see below)"; } ||
     missing="$missing, the export of the deletions"
   [ -z "$missing" ] && echo 'complete: the backup, the lists, the export and its checksum are here' || echo "STOP, this is missing${missing#,}"
   ```

   For a site with newsletter subscribers, first check whether the source ever had an erasure journal. If you can establish that it never had one, run `docker exec "$php" sh -c 'umask 077; set -C; : > var/mail/newsletter-erasures.jsonl'` on the closed source and repeat the copy. Then compute the [combined digest](newsletter.md#erasure-ledger-and-restore) on the closed source. With pipe failures enabled, run `docker exec "$php" cat var/mail/newsletter-erasures.jsonl var/mail/newsletter-withdrawals.jsonl | sha256sum` and check success. Only if withdrawals were never recorded, omit the second file. Keep its first field separately as `newsletter_digest` for step 4. Stop if the journal is missing or the source cannot establish its completeness.

   Go on only if the last line begins with `complete`. Step 3 removes the container that all of this comes from. After a `STOP` find the cause and repeat the block. A list that is in the backup and not in the folder is lost: ask for help.

   - `a list of deletions that a restore takes`: a deletion has no known outcome yet, or a line was cut off. Only this installation can tell, so do it before step 3. Run `docker exec "$php" php bin/console app:contact:reconcile-deletions`. If that fails, [repair the list](#a-damaged-list-of-erasures) first. Then repeat the block. The helper below has neither the settings nor the network of the stack; with it call the same command through Compose (not tried yet):

     ```sh
     IMAGE_TAG=sha-$(basename "$(readlink "$base/current")" | cut -c1-12) MEDIA_VOLUME_PATH="$media" MAIL_VOLUME_PATH="$mail" \
       docker compose $(bin/docker-list.sh --env-file "$base/.env" --compose-args) run --rm --no-deps -T php php bin/console app:contact:reconcile-deletions
     ```

   - `deletions that the database knows`: the journal is lost, or it was lost once and began again, or this is another folder. A restore would bring back persons who were deleted: ask for help.

   For PostgreSQL the number comes from this command, in the place of the one with `mariadb`: `docker exec "${stack}_postgres" sh -c 'PGPASSWORD="$POSTGRES_PASSWORD" exec psql --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" --no-psqlrc --tuples-only --no-align -c "SELECT COUNT(*) FROM contact_deletion"'`.

   If `docker` says that the container is not running, because the new release does not start for example, use a helper with the same image and the same folders. Then repeat the block, but with this in the place of its first line:

   ```sh
   missing=''; out=var/data/deletions-export.jsonl; docker run -d --name "${stack}_helper" --network none --volumes-from "${stack}_php" --entrypoint sleep "$(docker inspect --format '{{.Config.Image}}' "${stack}_php")" 7200; php=${stack}_helper
   ```

   `there is no list` is the normal answer on a site without a newsletter or without customers. It means `archive-only` for this list in step 4.

   The export may be empty: on an installation where no contact enquiry was ever deleted there is no journal, and the command says so in one sentence. If you know of a deleted enquiry, the journal is lost, so stop. The container gets the script of the release that failed through its input. The release that runs can be older, and a script from before v3.9.0 refuses an installation without a journal.

3. Keep the failed state. Caddy keeps running, so visitors still see the page. First the database: its volume is removed only when a complete copy of it is on the disk.

   ```sh
   volumes=$(docker volume ls --format '{{.Name}}') && { printf '%s\n' "$volumes" | grep -qxF "${stack}_failed_db"; [ $? = 1 ]; } && [ ! -e "$media.failed" ] && [ ! -e "$mail.failed" ] &&
     image=$(docker inspect --format '{{.Config.Image}}' "${stack}_mariadb") &&
     { docker rm -f "${stack}_php" "${stack}_helper" "${stack}_nginx" "${stack}_node" "${stack}_worker" "${stack}_media-worker" || true; } &&
     left=$(docker ps -a --format '{{.Names}}') && { printf '%s\n' "$left" | grep -Ex "${stack}_(php|helper|nginx|node|worker|media-worker)"; [ $? = 1 ]; } &&
     docker stop -t 60 "${stack}_mariadb" && docker volume create "${stack}_failed_db" &&
     docker run --rm --entrypoint sh -v "${stack}_mariadb_data:/from:ro" -v "${stack}_failed_db:/to" "$image" -c 'cp -a /from/. /to/ && sync' &&
     docker rm "${stack}_mariadb" && docker volume rm "${stack}_mariadb_data" && echo 'the failed database is kept' || echo 'STOP: this step did not reach its end'
   ```

   That one container is not there is no error; only the last line counts. If you read `STOP`, find the cause, for example a full disk or a container that could not be removed (its name stands alone in a line), and look at `docker volume ls`:

   - `<stack>_mariadb_data` is there: nothing has been removed yet. If there is a `<stack>_failed_db` as well, it is the rest of this attempt or belongs to an earlier exercise. Make sure which, then remove it (`docker volume rm`) and repeat the block.
   - `<stack>_mariadb_data` is gone: the copy is complete. Go on.
   - `media.failed` or `mail.failed` lies beside the folders: it belongs to an earlier exercise. Move it away and repeat the block.

   Then put the two folders aside. This block can be repeated:

   ```sh
   missing=''
   for folder in "${media:?}" "${mail:?}"; do
     { [ -e "$folder.failed" ] || mv "$folder" "$folder.failed"; } && mkdir -p "$folder" && left=$(ls -A "$folder") && [ -z "$left" ] || missing="$missing, $folder"
   done
   [ -z "$missing" ] && echo 'both folders are put aside, and empty ones are in their place' || echo "STOP, not put aside or not empty${missing#,}"
   ```

4. Start only the database and PHP of the former release, empty, and restore with the separate v3.12.0 script. When the image lacks withdrawal replay or the recovery hold, the script switches Newsletter off in the database before reopening.

   ```sh
   export IMAGE_TAG=sha-$(basename "$(readlink "$base/current")" | cut -c1-12)
   export MEDIA_VOLUME_PATH="$media" MAIL_VOLUME_PATH="$mail"
   docker compose $(bin/docker-list.sh --env-file "$base/.env" --compose-args) up -d --no-build --wait mariadb php
   recovery_dir=$work/recovery
   cd "${recovery_dir:?}" || exit 1
   DOCKER_ENV_FILE=$base/.env "$work/recovery/bin/restore.sh" "${archive:?}" --target "$stack" \
     --deletion-log "$work/deletions.jsonl" --deletion-sha256 "$(cat "$work/deletions.sha256")" \
     --newsletter-ledger "$work/newsletter-erasures.jsonl" --newsletter-sha256 "${newsletter_digest:?}" --account-ledger "$work/account-erasures.jsonl"
   ```

   With no newsletter subscribers and no journal, replace both newsletter options with `--newsletter-ledger archive-only`. Write `archive-only` in the place of a list only if step 2 said `there is no list` for it: then neither the site nor the backup has one. That is the ordinary state of a site where nobody was erased in that way, but it is no proof, because a list is also gone when the mail storage was lost. If you know of an erasure, the list is lost: look for a newer one in the other backups and in the copy outside the host before you go on. Never write `archive-only` because a copy failed. The restore would then bring back persons who were erased after the backup, and only warn. Go on only if the restore reports success: its last line begins with `restore: OK`. If verification stops after account creation, the marker stays in the mail folder. Never run step 5 after a failure, even if the marker is absent. Keep the site closed, retain the failed state and the backup, and repeat step 4 only on an empty target.

5. Only after `restore: OK`, check whether the former release can run the restored schema. If any migration ran, keep the site closed and deploy a compatible repaired release. Preserve both journals. If the script switched Newsletter off, reconcile later unsubscribes before switching it on again in Modules. The command below starts workers. Start the former release only when both the schema and delivery checks pass. A new shell is fine: the script starts with an empty environment and reads the `.env` of the stack, so it needs none of the variables from step 4. Only `$stack` stands in the command itself. The script asks for the name of the backup, makes a new backup, starts everything and opens the site after its check. For a former release from before v3.9.0 it uses the script of the release that closed the site, so leave that one in `releases/`. The first line gives the two locks back, because the script takes them itself:

   ```sh
   exec 20>&- 21>&-
   /usr/local/lib/example-deploy/deploy-admin.sh prod "$stack" again
   ```

   Now the **former** release runs on the restored database. What leads to the new one depends on the cause:

   - The release itself was in order, and a power cut or a full disk ended its migration: ask for the same deployment again when the cause is gone, in production with a new run for the same tag. It starts from the beginning with a backup of its own.
   - Its migration was at fault: deploy only the repaired release. The same one would close the site again.

6. Look at the site: the start page, a picture, a sign-in, the enquiries. In a new shell run step 1 again first; that `.deploy-maintenance` is not there and the backup has no name is right now. Then make a new backup. It takes the lock itself, so the first line gives it back:

   ```sh
   exec 20>&- 21>&-
   cd "${base:?}/current" && DOCKER_ENV_FILE="$base/.env" bin/backup.sh --container
   ```

   Only when both are good, delete what is left. It holds personal data. The first line removes the work folder in `/root` with the backup that was copied out, the second one the folders `media.failed` and `mail.failed`, the third one the copy of the failed database. A line stops if its variable is empty:

   ```sh
   rm -rf "${work:?}"
   rm -rf "${media:?}.failed" "${mail:?}.failed"
   docker volume rm "${stack:?}_failed_db"
   ```

### Admin API writes by hand (#1222)

Every `/api/admin/*` call that is not GET, HEAD or OPTIONS passes the same-origin rule: it needs `Content-Type: application/json` (also on `DELETE` without a body) and an `Origin` header naming the site (`APP_PUBLIC_BASE_URL` or an entry of `APP_TRUSTED_ORIGINS`), otherwise it answers `403` "Mutation headers refused". Example: `curl -X DELETE -b cookies.txt -H 'Content-Type: application/json' -H 'Origin: https://dev.example.org' https://dev.example.org/api/admin/media/<id>`. Uploads (`POST /api/admin/media`) use `multipart/form-data` plus `X-Requested-With: XMLHttpRequest` instead. See `docs/api/http/admin/media.http`.

### Change the database password of a running stack

The database keeps the password it was created with, so the new one goes into the database first and then into the `.env`. Between the two and the start of the new containers the serving release cannot sign in and answers with errors. Do it in a maintenance window, start the running release again with the new value, and never do it together with a deployment of another release.

### Persistent volume ownership and modes (#775)

Every service that writes persistent data leaves it readable by its backup process. Deploy backups run in the PHP container as the same `www-data` user (UID/GID 82) as PHP and the media worker. Keep private permissions; never make uploads world-readable for a host backup user. A new volume needs an owner, modes and a documented backup or recovery path before use.

| Volume / data                     | Ownership and access                                                                                                                                                                        | Backup / recovery path                                                                                            |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `media` (`MEDIA_VOLUME_PATH`)     | `www-data`; private directories 700, originals 600; published variant directories 755, files 644 for nginx; contact attachments below `contact-attachments/` (700/600, never served, #1027) | Runtime backup reads as the writer; host mode needs the same UID or explicit access                               |
| `mail` (`MAIL_VOLUME_PATH`)       | `www-data`; directories 700, MIME, sidecars and deletion ledger 600; nginx has no mount                                                                                                     | Database and private Mail files under one snapshot lease; manifest v2; latest deletion ledger retained separately |
| `data` (SQLite, runtime archives) | `www-data`; database 600, directories 700                                                                                                                                                   | SQLite online backup as `www-data`; archives under `data/backups`                                                 |
| `mariadb_data`, `postgres_data`   | Database image's user; engine-managed modes, PostgreSQL 700 (or 750)                                                                                                                        | Authenticated logical dump; never tar live database files                                                         |
| `backups` (optional sidecars)     | UID/GID 999; directory 700, dumps 600 (umask 077)                                                                                                                                           | Separate from deploy archives                                                                                     |
| `logs`, `sessions`, `share`       | `www-data`; sensitive directories 700, files 600                                                                                                                                            | Outside the archive; sessions are disposable, logs follow retention                                               |
| `caddy_data`                      | Caddy's user; CA and key directories 700, keys 600                                                                                                                                          | Separate restricted infrastructure backup                                                                         |

These are provisioning requirements, not a recursive chmod recipe. After the first real uploads, verify that backup and deploy still pass. `bin/tests/deploy.test.sh` and `bin/tests/backup.test.sh` cover the archive path and access failures.

### Storage behind a link in a release layout (#2284)

An installation without the Docker stack often keeps every release in its own directory and shares the storage between them:

```text
/srv/site/current               -> releases/42
/srv/site/releases/42/          the checkout of this release
/srv/site/releases/42/backend/var/media -> /srv/site/shared/media
/srv/site/releases/42/backend/var/mail  -> /srv/site/shared/mail
/srv/site/releases/42/backend/var/data  -> /srv/site/shared/data
/srv/site/shared/               real directories, owned by the PHP user, modes as in the table above
```

The application resolves the roots of the media and the mail storage once, when it builds its container. Everything that reads, writes or removes media, contact attachments, mail content and the deletion journals works with these real paths from then on. A link above a root or at the root itself is therefore fine at that moment. Every other link is refused, inside the storage and also where one later takes the place of a real directory of the resolved path: files behind it answer 404, and uploads, the image worker, mail and the clean-up fail with a message that names the folder, before they touch a file.

Superseded private image originals stay until the operator runs `app:media:prune`; no scheduled task deletes them. The command keeps each original for 30 days by default after its replacement. If the replacement date is missing, the first check starts a full retention period. The release inventory excludes retained originals from `orphanEntries`.

The storage holds regular files and folders and nothing else. A FIFO, a device, a file in the place of a folder or a folder in the place of a file is refused like a link. Everybody who uses the storage looks before the first operation and again after a wait, for a lock or for the conversion of an image:

- An image whose converted files are not exactly those of the conversion is not published. It ends as failed, and the original stays.
- A deletion removes a link that lies in the place of a file or a folder of the item, never what the link points to. It is reported as an error or in the log; a repeated deletion finds nothing and succeeds.
- `bin/backup.sh` ends with `the media storage holds a link, a special file or a name with control characters: <path>` (or `the mail storage …`) and leaves no archive, so a deployment stops before its migration. A control character is shown as `?`. Look at the entry, move it out of the storage and start again; `app:media:storage-check` lists all of them ([media](media.md)). A file name without valid UTF-8 stops the backup as well. What lies in `media/private/work` is work in progress and never part of a backup.
- `bin/restore.sh` refuses a target folder that is a link or holds one, and looks again after the import of the database.

What another program of the same account exchanges between two steps without a wait is not covered: only the account of the application may write in the storage.

Keep this order for a release: create the links, then clear and warm the cache (`php bin/console cache:clear` in `backend/`), then switch `current`, then restart PHP and the workers. A link without a target at that moment is not resolved: every image answers 404 and no mail is stored until the cache is built again. If you move the shared folder later, clear the cache as well; until then the application stays with the old path. Set `APP_CACHE_DIR` to an absolute path if the cache must not live below `backend/var`.

The Docker stack needs none of this: its volumes are mounted at real directories.

**Rollback of the language states (#1178).** Once any language state of a Page has been changed, roll back from the pre-upgrade backup, not by reverting the code or dropping `content_language_state` and `content_snapshot`: without the state rows the live translation rows are authoritative again and every draft language of that Page becomes public. Edits made after the upgrade are lost by a restore.

## Upgrade the content model: Markdown pages to blocks (`app:content:upgrade`, #1238)

The upgrade in this section describes v3. The opt-in [v4 model](content-model-v4.md) has separate empty tables and no existing-data migration. With v4 enabled, operators use **Pages** in the sidebar for all addressable pages, posts and listings; **Structure** still controls their placement. **Pages / Trash** is manual, with no retention or automatic emptying. Trash takes the Page offline but keeps its contents and listing posts. Restore returns every language as a draft; publishing is a separate action. **Delete permanently** requires a fresh password in a remembered session, preserves contents, and asks before promoting children changes their public addresses. The editor lists former addresses per language; they redirect with 301 only while that language is published. The existing v3 Content list and the procedures below keep their v3 meaning.

Existing installations and build-outs keep rendering the Markdown bodies of their pages after they adopt the release that brings blocks and per-language states (the migration pins `content.model = markdown` when pages exist; a fresh installation starts on `blocks`). The operator moves a site in three explicit steps, each re-runnable. Run them on a copy of the production database first.

1. `make content-upgrade ARGS=--dry-run` (`bin/content-upgrade.sh --dry-run`, add `--json` for scripts): per content the blocks it would create and the languages by state; it writes nothing and needs no backup. A content whose text is not valid UTF-8 is listed as `aborted` and stays on Markdown; everything else is reported normally.
2. `make content-upgrade`: takes a verified backup (`bin/backup.sh --container` outside dev, a host backup in dev), then converts and stages. Per page one `text` block per body (a body above 20,000 characters is split at the last heading or paragraph break, never truncated; one shared block id carries all languages) and, for pages and posts, the language states of the R-32-82 mapping (published, scheduled by a future `publishedAt`, draft; a language without a translation row stays `absent`, none is `not_planned`) with their snapshots. Posts get states only, no blocks. `blog_post_translation.body_markdown` is never written. The site still renders Markdown: what the command staged is invisible publicly, while blocks and states that exist without it (block-only pages, language states of earlier releases) render exactly as before. Keep this window short: the admin already shows the staged language states and the scheduler skips them. A content whose Markdown changed since staging is refreshed by the next run; rows an editor changed after staging (a block, a language state) are never overwritten or deleted, the command lists such contents as kept. A content that cannot be converted (invalid UTF-8) is listed as `aborted`, the run exits non-zero and `--commit` is refused until it is fixed and staged. Check the pages, then continue.
3. `make content-upgrade ARGS=--commit`: refuses while any content is aborted; otherwise converts what is missing or stale, then switches `content.model` to `blocks` in one transaction. The public API serves `blocks` next to `bodyHtml` for this release (R-32-85); `bodyHtml` stays through v2.3.x; removal comes no earlier than v3.0.0, after every known build-out has committed the upgrade, announced one release ahead (#936).

An installation that has only posts is not pinned to Markdown; its posts keep the legacy derivation of the states until an editor changes one, nothing is lost.

**Rollback.** Before the commit: `make content-upgrade ARGS=--rollback` removes exactly the blocks, states and snapshots the command created (recorded with a digest in `content_upgrade_item`); rows it did not create or that an editor changed after staging stay and are listed, and the site keeps rendering Markdown, except the kept contents, which render from their blocks, states and snapshots. After the commit the command refuses a rollback: restore the pre-upgrade archive (`bin/restore.sh`, the section below); edits made after the commit are lost by a restore. A re-run after the commit changes nothing.

**Backup rule (R-32-71).** The PHP container has no Docker, so `bin/content-upgrade.sh` runs the backup and the command then verifies it: the newest archive of this project (`APP_NAME` prefix) in `backend/var/data/backups` (or `BACKUP_DIR`) must come from `bin/backup.sh` (which publishes an archive only after unpacking and checking it), agree with the checksum beside it over the whole file, match this engine and the latest migration of the database and be at most 60 minutes old; otherwise it refuses and prints what is missing. `--skip-backup` is the operator's explicit answer for a database that is a copy or has a restore point of its own. In local dev the host backup runs first and the command gets `--skip-backup`. `bin/starter-update.sh vX.Y.Z` (`bin/starter-update.sh`) prints the dry run after the migration and asks before the conversion and again before the commit; without a terminal it only prints the commands.

## Restore into an empty, isolated stack (P40, E9)

`bin/restore.sh` proves that an archive of `bin/backup.sh` can be restored into empty stores. For this test use a separate stack. Only the [administrator recovery procedure](#after-a-failed-migration-put-the-backup-back) prepares empty stores on the original stack.

Recovery verifies the imported migration count and version against the manifest. It then runs all pending target migrations on the isolated database before application replay. The verified source archive remains the recovery point if migration fails. The reported migration is the imported version.
After migration and before replay or sign-in, recovery clears staff and customer sessions and remembered devices. Everyone must sign in again. If a store cannot be cleared or verified, keep the target offline and discard it.

For a deploy/runtime archive, export it from the source container first (use `basic-stage_php` for stage), keeping it private on the host:

```sh
(umask 077; mkdir -p -m 700 ./restore-archives && chmod 700 ./restore-archives)
(umask 077; docker exec basic-dev_php cat '/var/www/html/backend/var/data/backups/basic-backup-<timestamp>-<engine>.tar.gz' > ./restore-archives/source.tar.gz)
```

Use a new destination filename per export and continue only if `docker exec` succeeds.

**On the host of production the target blocks every production deployment.** As long as a container of it is there, also a stopped one, the deployment ends with `refused: this host also carries the stack <target> for dev or stage`. `docker compose -p <target> down` ends this; volumes and folders may stay. So choose a time without a planned deployment, better another host, and do step 6 as soon as you are done.

1. Start the target as its own Compose project. For backups from v3.7.0 onwards, use the restore script and PHP image of the same recovery release (v3.12.0 or later). For a rollback to the former schema, follow [the separate rollback procedure](#after-a-failed-migration-put-the-backup-back) instead. The target needs an env file with values of its own for:

   - `APP_NAME`, all ports and the secrets
   - `MEDIA_VOLUME_PATH` and `MAIL_VOLUME_PATH`: two empty folders of its own, with absolute paths. Create them first, Docker does not
   - `EDGE_SUBNET`, `EDGE_CADDY_ADDR` and `EDGE_NGINX_ADDR`, all three from one block that no other stack uses. With only the first one changed Docker says `invalid endpoint settings`

   `DB` and `DB_NAME`/`PG_NAME` stay as in the source. `DOCKER_MODE=staging` pins mail to smtp4dev.

   **On a deployment host** use a compatible recovery tag, v3.12.0 or later. Run the commands from that checkout with its matching images and no workers. Use the source directory `current` only if it is that release. Set `IMAGE_REPOSITORY` to the repository of the recovery images. If you have no matching images, build PHP as in [The host is gone](#the-host-is-gone) and omit nginx for the restore. For prebuilt images use the recovery commit below. Replace `mariadb` with `postgres` for PostgreSQL and omit it for SQLite.

   ```sh
   IMAGE_TAG=sha-<first 12 characters of the commit> docker compose $(bin/docker-list.sh --env-file <target env> --compose-args) up -d --no-build --wait mariadb php nginx
   ```

   Use the commit of the recovery release for `IMAGE_TAG`. Check the tag with `docker ps`. Do not use `bin/docker-up.sh` there: it builds the images and starts the workers.

   **On a computer of a developer** `DOCKER_ENV_FILE=<target env> bin/docker-up.sh` is the short way. It starts the workers as well, so stop them before step 2: `docker compose -p <target> stop worker media-worker`.
2. `DOCKER_ENV_FILE=<target env> bin/restore.sh <archive> --target <project> [--db <engine>] --deletion-log <export> --deletion-sha256 <trusted export digest> --newsletter-ledger <live newsletter-erasures.jsonl> --newsletter-sha256 <trusted source digest> --account-ledger <live account-erasures.jsonl|archive-only>` (both erasure ledgers are required; see `docs/newsletter.md` and `docs/api/customer-administration.md`). Only if the source is lost: `--deletion-log archive-only` without a digest, see [The host is gone](#the-host-is-gone).
3. The script verifies the archive (manifest, file list, sizes, SHA-256, engine, readable dump) and refuses unsafe paths. It then checks the target: `--target` equals `APP_NAME` of the env file (the default `.env` is never accepted), `<project>_php` and the database container run with that project's Compose label, `<project>_worker` and `<project>_scheduler` do not run. It refuses a database with tables, an existing SQLite file or a non-empty media folder. Every mount containing, equal to or inside a restore destination must be a tmpfs or a named volume of the target project, and no volume may bind a directory that contains or lies inside another's (resolved real paths; a copied env with the same `MEDIA_VOLUME_PATH` is refused). `php` must use the same engine, database name and a host resolving to the target database container. Restored media get modes 755/644. A lookup, a listing or a count that fails stops the run with a message; it never counts as "nothing there" (#2284). Run it with an account that can read the directories which the volumes of the machine bind, otherwise it cannot tell that the target is separate. A MariaDB dump may contain one `USE`, at most one `CREATE DATABASE` and no user or grant statements. The checks protect against a wrong target, not a hostile archive: restore only your own backups.
4. After import, restore checks the original migration count and latest version against the manifest. Older backups can lack tables needed for erasure replay and sign-in, so the script runs `doctrine:migrations:migrate` on the isolated target first. It then clears staff sessions, customer sessions and remembered devices. A failure stops recovery. It restores media and private Mail files, checks their hashes and replays erasures and withdrawals. It verifies the operator record and settings, reports the staff count and tests sign-in with a temporary administrator that it then removes. It prints how many mails would still be sent (`queued` or `sending`); they stay unsent. It also prints `APP_CONTENT_MODEL` and `APP_MODULES_AVAILABLE` of the source; the env file needs the same values. Start worker and scheduler only after a test mail transport is confirmed. For IMAP in this target, point the private `MAIL_TEST_IMAP_*` endpoint to its own sink mailbox and change the restored account's IMAP fields and password; a restored production endpoint is rejected before connection.
5. A failure after the first write leaves a partial target: discard the project (`docker compose -p <project> down -v`), never repair it. Work files live in `RESTORE_WORK_DIR` (default `docker-data/restore-work`), unique per run and removed on exit.
6. To look at the target yourself, ask Caddy: `https://localhost:<CADDY_PORT>`. If it does not run, repeat the command of step 1 with `caddy` at its end. Its certificate is valid for `localhost` and `127.0.0.1` only, and nginx answers plain HTTP with a redirect (308). A request by hand that changes something, a sign-in for example, needs the header `Origin` with the `APP_PUBLIC_BASE_URL` of the target. When you are done, remove the containers with `docker compose -p <target> down`. On the host of production this is what lets the next deployment through. The volumes and the two folders hold personal data: `down -v` removes the volumes, and you delete the folders by hand.

A restore on a deployment host is announced separately (E9): own project, volumes, network, ports and mail catcher, stage health recorded before and after, and clean-up naming only the exercise's resources. The archive covers database, media and private Mail volume, so it is no proof of recovery outside the host.

**Mail recovery and deletion replay (#883).** Mail-era archives use manifest version 2 (immutable `.eml`, preview sidecar and the append-only contact deletion journal, copied under the Mail snapshot lease); a pre-migration backup uses version 1. Every restore, version 1 included, requires the latest validated private deletion journal, with `--deletion-log <sealed private export>` and `--deletion-sha256 <trusted source digest>`. A version-1 restore works only when the journal holds no committed deletion; otherwise recovery is refused before the first database write. Use a version-2 archive when deletions must be replayed, and never remove entries or supply an old or empty journal to bypass the refusal.

If the source is lost, nobody can make an export any more. Then `--deletion-log archive-only` takes the journal out of the archive, or an empty one if the archive has none. Contact enquiries that were deleted after the backup come back, and a warning says so. The script never chooses this by itself, and it refuses a digest beside it. If the journal is empty although the database knows of deletions, it was lost at some time, and a warning says so. If the journal is damaged, the archive cannot be restored: take an older one.

A version 1 archive with an open deletion is refused before import because its schema cannot replay deletions. If a version 2 archive holds a deletion without an outcome, `app:contact:reconcile-deletions` asks the restored database after the import. That is right only here, because the journal and the database come from the same backup. If an enquiry was still present in the dump, the restore marks its deletion as aborted and leaves the enquiry in place. The report gives the number of aborted deletions and the enquiry IDs. Before letting visitors in, sign in as an administrator and open each ID under `contact/requests/{id}` in the admin area. Move the enquiry to **Trash** if needed, then choose **Delete permanently** in **Trash** and confirm.

To produce the export on the original source: stop incoming contact/admin requests and contact retention jobs, let in-flight operations finish, run `app:contact:reconcile-deletions` on that live installation (never on the restored database, which is older than this journal), and keep the source quiesced until cutover. As the storage owner run `php backend/bin/mail-lock.php backend/var/mail --export-deletions /private/new-deletions.jsonl` (the destination must be new). It copies the journal under the `.snapshot.lock` all writers use, verifies size and SHA-256, syncs, and prints the digest only on success. Record that digest independently in the trusted recovery record and transfer the export separately; never compute the expected digest from the file given to restore. Everything committed through the export is included; later operations need a fresh export before cutover. The application creates the journal with the first deletion. On an installation without one the export is empty, with the checksum of an empty file, and a sentence on standard error says that no enquiry has been deleted yet; whoever knows of a deleted one stops there, because the journal is lost. In every case standard error says how many deletions were exported and from which folder: read it, because an export from the wrong folder would bring deleted enquiries back. If a link leads to the storage, the export is refused and names the folder behind it; call it again with that path if the running application has its mails there. A folder that no backup, restore or deletion has ever used is refused too, because it can be the empty mount point of a disk that is not mounted. A link in the place of the journal, another kind of file, a journal that others can read, a storage that cannot be listed and a path that does not exist are refused. The restore refuses an empty list when the archive holds a journal that is not empty. The source owner and filesystem are trusted; this is an advisory writer-coordination contract, not protection against a malicious storage owner.

Restore captures each journal (contact deletions, newsletter erasures and withdrawals, accounts) once and stages the available deletion and erasure lists in the target before the database import. It installs the live withdrawal copy after import, before newsletter replay. Leave the journals alone while restore runs. Right before a live journal replaces the archive copy it is compared with its source on this host, and a difference ends the restore with a message, because an erasure that came in between would be lost (#2284). Then discard the target and restore again with the present journal. For the contact deletions it checks the bytes against the digest before parsing or any database write, validates the staged file with `app:contact:validate-deletions`, and refuses unresolved or ambiguous outcomes (a crash between commit and outcome marker stops recovery until the live source proves the result). Committed deletions replay through `app:contact:replay-deletions`; a replay failure leaves workers stopped. Keep the latest journal in the restricted off-host operational backup too: without it, post-backup deletions cannot be claimed preserved.

Test mailboxes on local Docker, dev and stage are provisioned by `MAILER_MAILBOX` with matching `MAILER_IMAP_USER`, or, once an environment has opted in (`MAIL_PERSONAS=1`), as three authenticated persona mailboxes for Admin, Editorial and Contact; provisioning, the opt-in command per environment, credentials in the ignored `.accounts.json` and sink limits are in [Docker mail sink](docker.md#mail-sink-smtp4dev) and [persona mailboxes](docker.md#persona-mailboxes-1668). On a CD host the opt-in runs from the operator machine (`bin/mail-accounts.sh ... --ssh <host> --stack-dir <dir>`), writes only the persona keys into the host `.env` and takes effect with the next deploy; Stage changes only when somebody opts in there explicitly. Never put mailbox passwords in a backup report, Gitea comment or URL.

**Incoming contact replies.** Migration 20261223161700 preserves the live UID and import total. It resets the old warning counters and copies the live UID into a separate recovery boundary. A new mailbox, a changed connection or a changed UID validity starts live processing at the newest UID. Each minute the worker scans new mail first and then recovers messages of any size from the last 90 days through the saved boundary. Each scan covers up to 50 messages in 1,000 UIDs. The scans share a 30 second budget. A slow listing can extend the time needed for the first live message. Recovery sends no mail and adds no warnings. The inbox and recent activity show **New customer answer** even on requests marked done. Opening the request with status permission acknowledges the displayed version and leaves a done request closed. A warning about matching stays visible until you leave the request.

If the server counts one message but omits it from the listing, both readers verify the missing UID against the sequence numbers. Each reader retries independently. On the third confirmed omission it logs the UID and validity, counts the message as unreadable and continues. Check the original mailbox for that UID. Clearing the application cache or waiting a day between attempts restarts this count. A failed listing, an unstable count or a lost connection cannot establish an omission.

A verified mailbox reports `starting` until the first attempt. If no attempt occurs within five minutes of the first status check, it reports `stopped`. Clearing the application cache restarts this grace period. While it reports `catching_up`, new replies may be late. During `recovering`, leave the worker running. If recovery fails, ask the mail administrator to check access to older messages. The last successful scan does not guarantee that recovery has finished.

Compare `unmatchedCount` with the distinct inbox requests in `requestIds` across all pages (50 per page). This count excludes connection failures, spam and trash. Check the original sender and message in the mailbox before acknowledging a warning. A newer reply keeps the mark even when the status change succeeds. Refresh the request and check again.

Check `GET /api/admin/contact-import-status` for the latest successful scan. For `away`, check IMAP connectivity and verification. `serverFault: mail_server_silent` says that the server does not answer at all; the worker asks again every minute ([details](communication-mail-account.md)). For `stopped`, check scheduler, worker and database health. On a connection error, completed messages are saved and the cursor stops before the interrupted message. A failed historical read reports `recovery_failed` while live mail continues. A timeout, disconnect or worker interruption leaves the UID, validity and attempt in `contact_import_cursor.pending` for live mail or `history_pending` for recovery. A recovery read can reach the shared 30 second limit twice even when the message is intact. In that case the stored answer says the text was unreadable. Check the original in the mailbox. After two interrupted body reads, the header alone determines whether to store an unreadable reply or flag a request. The reader scans the entire header and retains only routing, correlation and automatic reply fields of up to 32 KiB each. An unreadable header produces a warning with UID and validity only. Check the original inbox for missing information. Do not rewind the live cursor. Removed messages and erased outbound records cannot be recovered automatically.

Back up before migration. During a deployment the previous release serves on the new schema until the switch (#2602). MariaDB can commit each table change separately. The upgrade recognises existing columns and indexes on retry. Rolling back removes the new metadata and recovery position, keeps the live UID and cannot reconstruct old counter values.

The reader combines text parts up to 262144 encoded bytes and stores up to 65535 decoded bytes. Attachment names and estimated sizes come from MIME metadata. Files stay in the mailbox. Only unresolved inbox requests count toward the warning. Automatic mail and internal senders add no warnings. Matching replies stay with the request even in Spam and Trash.

**Contact request trash.** Requests in Trash retain personal data, assignments, replies and files until explicitly restored or permanently deleted from Trash; an erasure request requires permanent deletion. Trash has no retention period or automatic emptying, including requests previously classified as Spam. The daily default-schedule task moves Spam to Trash after 30 days from receipt, even when the Contact module is off; it never deletes requests or their content. Restore returns the exact prior state and restarts the 30-day period for Spam from the time of restoration. Only staff permanently delete requests from Trash; operators should empty it from time to time. Moving to Trash cancels unclaimed customer-reply intents in the same transaction and keeps their text and cancellation reason. Restore never requeues them. Correlated incoming visitor replies are still retained in the read-only conversation without operator notification. Already queued operator, assignment and confirmation notices remain owed. The delivery guard also refuses a reply claimed while the request is in Trash; a worker that passed that guard before the trash commit may already be delivering to SMTP, and such in-flight or accepted mail cannot be recalled.

**Durable private-content erasure.** Contact erasure and Mail retention enqueue metadata-only `mail_content_erasure` work in the same transaction that clears references; physical deletion follows the commit under the Mail snapshot lease, and only an idempotent success acknowledges the job, so a crash leaves retryable work. The worker retries bounded batches each minute; `app:mail:drain-erasures` drains explicitly, and a failure retains the work. SMTP delivery and IMAP APPEND hold the same file lease from a fresh ownership check until the transport call returns; erasure may commit cancellation meanwhile but completes only after the effect, and after completion no paused worker can send or reconstruct the original. Accepted risk: this cannot recall mail an external server already accepted. A backup holds the same lease, so it contains either the referenced files or the cleanup work. A version-2 restore replays the contact ledger and then drains erasures before reporting success; a failed drain leaves workers stopped and the incomplete target must be discarded.

**Key recovery and rotation (R-94-07).** `SECRETS_KEY` (32 bytes Base64, in the host `.env`, never in the archive or repository) seals fields of queued mails. Keep a copy in the operator's password manager, apart from the backups. After a restore with a lost or different key, queued mails with sealed fields fail in the worker; database, accounts and sign-in are unaffected (Argon2id hashes). To rotate: stop `nginx` and `php` (the worker keeps running), wait until `SELECT COUNT(*) FROM mail_intent WHERE status IN ('queued','sending')` and `SELECT COUNT(*) FROM messenger_messages` are both 0 (`queue: ok` does not prove this), stop the worker, set the new key in `.env`, start `php`, `worker`, `nginx`. Intents in `unknown` or `failed` stay unreadable afterwards; accept that or resolve them first. Replace an exposed key like any secret. `APP_SECRET` (form tokens) may change at any time; open forms expire. Requests for a new customer password that still wait for the worker end as well: they name the address only by a hash made with this secret. Keep an explicit stable `NEWSLETTER_SECRET` for newsletter links, erased-address hashes and retained suppression hashes (see docs/newsletter.md). If that value is empty, these durable identities fall back to `APP_SECRET` and also become invalid on its rotation. To preserve existing identities when leaving the fallback, first set `NEWSLETTER_SECRET` to the previous `APP_SECRET`, then rotate the form key; restore the same durable key with the backups. Recovery time scales with dump size; measure with a real archive on stage before relying on a figure.

## Bring an environment to the content model v4

There is no content migration. This rebuild deletes the selected database, media and private Mail store, then loads content anew. A live site first [writes its records into a file](records-carry-over.md) and reads them back after the rebuild. Otherwise arrange a maintenance window and obtain the owner's agreement to discard those records. Keep the old release and a verified backup outside the installation being rebuilt. `--overwrite` is not a model conversion. Replace `<stack>`, `<host-env>`, `<archive>` and `<origin>` below with that installation's values; never paste credentials into a command or a report.

### A local environment

Choose one variant throughout: Docker development (`--mode dev`), Docker production mode (`--mode prod --environment local-docker`), or native (`--native`). On a server put `RESOURCE_GATE_DISABLED=1` before every `make up`: without it a machine that has less than 8 GB of free memory or 50 GB of free disk space waits and gives up. Replace `<host-env>` with the absolute path of the chosen Docker environment file; direct `docker cp`/`docker exec` commands select the container explicitly by `<stack>` from that file. A command without an environment-file selection acts on the checkout's default `.env`. For an older Docker file, run `bin/env-check.sh --sync "<host-env>"` from this release's checkout first: `make up` calls `setup.sh --secrets-only`, whose `env-check.sh` requires all `.env.dist` keys in order, even though a missing model key itself defaults to v3.

1. **Save the old environment before changing its model.** Run the backup and copy verification for your variant. On native, the host SQLite backup archive lands in `docker-data/backups`:

   ```sh
   BACKUP_SQLITE_FILE="$PWD/backend/var/data/basic.sqlite" MEDIA_VOLUME_PATH="$PWD/backend/var/media" MAIL_VOLUME_PATH="$PWD/backend/var/mail" bin/backup.sh --db sqlite
   cp <archive> <private-backup-directory>/
   shasum -a 256 <archive> <saved-copy>
   tar -xzOf <saved-copy> manifest.json
   ```

   On Docker development, the database comes from its container and the archive is written on the host:

   ```sh
   DOCKER_ENV_FILE="<host-env>" bin/backup.sh
   cp <archive> <private-backup-directory>/
   shasum -a 256 <archive> <saved-copy>
   tar -xzOf <saved-copy> manifest.json
   ```

   On Docker production mode, the archive is written inside the PHP container's data volume. The backup script accepts the variable, not `--env-file`:

   ```sh
   DOCKER_ENV_FILE="<host-env>" bin/backup.sh --container
   docker cp <stack>_php:<archive> <private-backup-directory>/
   docker exec -i <stack>_php sha256sum <archive>
   shasum -a 256 <saved-copy>
   tar -xzOf <saved-copy> manifest.json
   ```

   You see: `backup: wrote <archive>` with byte/file counts, matching original/copy SHA-256 hashes and the copied archive's manifest naming the intended engine and storage. Keep the copy and the old release outside this installation. Native has no container archive.

   Otherwise: stop here, fix the backup failure and repeat. Do not use a zero-byte archive or continue without the saved old release.

2. **Stop native processes, then select v4.** Stop the native stack before the reset; Docker stays available for backup and console commands. Align an older Docker file from this release's checkout, then edit the chosen private environment file and set `APP_CONTENT_MODEL=v4` before the next start. Remove a conflicting shell export for either stack.

   ```sh
   make dev-native-stop                 # native only
   bin/env-check.sh --sync "<host-env>"  # Docker only, without printing values
   ```

   You see: native supervisors stop; the Docker environment check succeeds or reports inserted keys. The file contains the selected key after your edit.

   Otherwise: fix the reported selection or environment problem before starting. Do not overwrite project configuration files by hand.

3. **Start the selected model.** Before `make down`, inspect `docker-list.sh --compose-args`: its `-p <stack>` names the Compose project that will stop, with the selected file and Compose files. Docker development:

   ```sh
   bin/docker-list.sh --mode dev --env-file "<host-env>" --compose-args
   make down ARGS="--mode dev --env-file <host-env>"
   make up ARGS="--mode dev --env-file <host-env>"
   ```

   Docker production mode, including a new empty installation: an initial unhealthy/500/503 result is possible until migration and seed complete. Startup alone does neither; repeat `make up` after both succeed.

   ```sh
   bin/docker-list.sh --mode prod --env-file "<host-env>" --compose-args
   make down ARGS="--mode prod --env-file <host-env>"
   make up ARGS="--mode prod --env-file <host-env>"
   make migrate ARGS="--mode prod --env-file <host-env>"
   make seed ARGS="--mode prod --env-file <host-env>"
   make up ARGS="--mode prod --env-file <host-env>"
   ```

   Native stays stopped until step 5; its console wrapper applies the key independently:

   ```sh
   bin/dev-native-console.sh about --no-interaction
   ```

   You see: Docker ends with the selected endpoints after migration and seed; native prints console information.

   Otherwise: stop on a failed migration/seed; inspect the named error before continuing. `APP_CONTENT_MODEL must be v3 or v4` means correct the key. A failed native console must be repaired before resetting.

4. **Preview exactly what will be emptied.** Run only your variant:

   ```sh
   make demo ARGS="--set web-agency --fresh --mode dev --env-file <host-env> --no-accounts"
   make demo ARGS="--set web-agency --fresh --mode prod --env-file <host-env> --environment local-docker --no-accounts"
   make demo ARGS="--set web-agency --fresh --native --no-accounts"
   ```

   You see: `Nothing was changed`, the database engine, and the database/media/Mail locations. Docker also prints the Compose project, environment file and database name (or SQLite file and data volume). Compare these with the installation you intend to replace. A production-mode local stack needs the explicit `--environment local-docker`.

   Otherwise: correct the selection; do not add `--yes` until every location matches.

5. **Apply the preview and restart native workers.** Run only your variant. The reset verifies another backup, makes a best-effort `messenger:stop-workers` request, resets database/media/Mail, clears cache without warming, migrates, warms cache, creates queue tables, seeds and imports. It does not supervise native workers: stop before and start after; a managed native PID file refuses the wipe. In Docker it neither stops Compose worker containers nor waits for consumers to exit: they may log missing-table errors during the reset before their supervisors recover against the rebuilt database. `--no-accounts` skips role accounts, including in linked worktrees; recreate sign-ins explicitly with `bin/ensure-role-accounts.sh --environment local-native` or, for Docker, `DOCKER_ENV_FILE="<host-env>" bin/ensure-role-accounts.sh --environment local-docker` on the operator machine.

   ```sh
   make demo ARGS="--set web-agency --fresh --mode dev --env-file <host-env> --no-accounts --yes"
   make demo ARGS="--set web-agency --fresh --mode prod --env-file <host-env> --environment local-docker --no-accounts --yes"
   make demo ARGS="--set web-agency --fresh --native --no-accounts --yes"
   make dev-native ARGS="--detach"     # native only, after the import succeeds
   ```

   You see: `BACKUP <archive>`, `Fresh environment ready.` and the import result; native starts again on the rebuilt database.

   Otherwise: retain the printed backup path and diagnose the failure. Do not repeatedly reset a partial import; use the documented complete-unit recovery or the isolated restore below. If accounts are missing, provision them separately before the admin check.

6. **Check the website.** Use the printed API/public origins (native API normally 10201, public site 10252; Docker uses configured ports). Open `/en`, other enabled homes, listings, a post, terms, feed and `/sitemap.xml`; compare with the old set. Sign in: Pages/Contents list the import, block-text search finds it, and an imported Page opens, saves and publishes. With the seed alone, Home, Blog and Contact work.

   ```sh
   curl --fail <api-origin>/api/health
   curl --fail <api-origin>/api/site
   ```

   You see: health `status: "ok"`, `database: "ok"`, and site `contentModel: "v4"`; the browser checks above succeed.

   Otherwise: check model, language, import and account-permission results; a 404 or missing home is not a successful rebuild.

7. **Go back if necessary.** Set `APP_CONTENT_MODEL=v3` in the same file, then stop/start your variant. This changes the code path, not the discarded data: recover that with the old release and pre-reset archive through the [isolated restore procedure](#restore-into-an-empty-isolated-stack-p40-e9). Docker development:

   ```sh
   bin/docker-list.sh --mode dev --env-file "<host-env>" --compose-args
   make down ARGS="--mode dev --env-file <host-env>"
   make up ARGS="--mode dev --env-file <host-env>"
   ```

   Docker production mode:

   ```sh
   bin/docker-list.sh --mode prod --env-file "<host-env>" --compose-args
   make down ARGS="--mode prod --env-file <host-env>"
   make up ARGS="--mode prod --env-file <host-env>"
   ```

   Native:

   ```sh
   make dev-native-stop
   make dev-native ARGS="--detach"
   ```

   You see: `/api/site` reports v3; startup removes the managed override.

   Otherwise: verify the selected file, shell exports and recreated PHP services. Never restore the archive over a populated v4 installation.

### A deployed environment (Dev, Stage)

Run host commands as the deployment user, from `~/services/<stack>/current`. Dev follows `develop`; Stage changes with its release workflow. The host stack's private file is `~/services/<stack>/.env` (one level above `current`). Keep the private account registry on the operator machine.

1. **Back up the still-running old environment and export its archive.**

   ```sh
   DOCKER_ENV_FILE="$HOME/services/<stack>/.env" bin/backup.sh --container
   docker cp <stack>_php:<archive> <private-host-backup-directory>/
   ```

   You see: `backup: wrote <archive>` after verification, with a path inside `/var/www/html/backend/var/data/backups`. The copy is outside `services/<stack>`, `releases` and `docker-data`. Verify it on the host:

   ```sh
   docker exec -i <stack>_php sha256sum <archive>
   sha256sum <exported-host-copy>
   tar -xzOf <exported-host-copy> manifest.json
   ```

   You see: identical original/exported SHA-256 hashes and the manifest of the intended environment. Copy the exported archive to private storage on the operator machine too, compare that copy's hash, and keep the old release separately before retention can prune it.

   Otherwise: stop; a container path alone is not a saved off-installation backup.

2. **Set the host key before deployment.** From the checkout of the release about to deploy (not the old `current` checkout), align the host file with that release's `.env.dist` template using the command below. Then edit `~/services/<stack>/.env` to `APP_CONTENT_MODEL=v4`:

   ```sh
   bin/env-check.sh --sync "$HOME/services/<stack>/.env"
   ```

   You see: keys aligned, existing values retained. The edited host file selects v4 before the next deployment builds/activates PHP.

   Otherwise: resolve the named key problem. `bin/deploy-host.sh` rejects empty values and values other than v3/v4 before Docker starts.

   To test a module that the starter withholds (today Comments and the customer area, `customer_account`) in this environment only, also set `APP_MODULES_AVAILABLE=comments` in the host file (comma-separated module ids; empty is the default). The customer area is still being built: name it on a test environment only, never on a production installation ([Customer administration](api/customer-administration.md#with-the-customer-area-available)). The key can name only a module the starter itself marks `available: false`; a module the starter already makes available is decided by the build-out in `config/project/modules.yaml` (its `available: false` is never overridden), and a module that is on by default is refused, because the key never switches anything on. A key that names a module the build-out set to `available: false` has no effect, silently. It is applied when the containers start, needs no image rebuild, and an earlier stored administrator choice (for example Comments switched on before) returns as active when the module becomes available again; otherwise an administrator still activates it ([Comments walk](comments.md#walk-on-a-deployed-environment)). `bin/deploy-host.sh` builds the module manifest in the new image (`backend/bin/modules-check.php`, no database needed) before replacing running containers, so a wrong value stops the deployment with the old release still serving. Native mode and the end-to-end stacks should keep the key empty.

3. **Deploy the release containing these loaders through normal CD.** Dev uses its next approved `develop` deployment; Stage its release workflow. CD applies the host key, backs up, migrates, seeds missing data and verifies health/version/commit, including on empty volumes. This does not convert v3 content: step 4 explicitly resets/loads it. Until step 4 reloads content, old page/post addresses answer 404 and the website serves the remaining builtin home and static routes; the v4 base seed leaves an already initialized navigation unchanged. From the new `current`, check the console:

   ```sh
   docker exec -i <stack>_php php bin/console about --no-interaction
   ```

   You see: a successful deployment with the intended version/commit; the deployed console runs.

   Otherwise: set `APP_CONTENT_MODEL=v3` again in the host file and deploy again; do not run the reset on an old or unhealthy release.

4. **Preview, then reset and load on the host.** Substitute `stage` for `dev` on Stage; keep its configured Compose mode in the host file. Check the preview before the second command. That command verifies another data-volume backup, resets/migrates through the running container, seeds and loads the set; export its printed backup too. `demo-fresh-volumes.test.sh` exercises this exact command. The next deployment keeps the host key, migrates and idempotently seeds; it never resets or imports the set again.

   ```sh
   bin/demo.sh --set web-agency --fresh --environment dev --env-file "$HOME/services/<stack>/.env" --no-accounts
   bin/demo.sh --set web-agency --fresh --environment dev --env-file "$HOME/services/<stack>/.env" --no-accounts --yes --force
   ```

   You see: the selected stack/database/storage and `Nothing was changed`; after confirmation, `Fresh environment ready.` and the import result.

   Otherwise: keep the original exported v3 backup and stop on the named error; never clear receipts to force a retry.

5. **Provision/check sign-ins and this environment's addresses.** On the operator machine, use its registry and remote Docker connection. Where mail personas are enabled, follow the [CD provision/check steps](cd.md#set-up-a-dev-environment-from-scratch). At this host’s own HTTPS origin check `/en`, every enabled home, Blog/News, a post, a tag, `/sitemap.xml`, `/robots.txt`, a feed, admin Pages/Contents search and the editor. Check the supervised workers and scheduler too.

   ```sh
   DOCKER_HOST=ssh://<user>@<host> bin/ensure-role-accounts.sh --environment dev --stack <stack> --runtime docker:<stack>_php --repair
   curl --fail --cacert <Caddy-root.crt> <origin>/api/health
   curl --fail --cacert <Caddy-root.crt> <origin>/api/site
   ```

   You see: provisioned sign-ins, healthy responses with `contentModel: "v4"`, and successful website/editor/worker checks at this environment's own origin.

   Otherwise: keep maintenance in place and fix the specific health, content, account or mailbox failure.

6. **Return to v3 if the rebuild cannot be accepted.** Set `APP_CONTENT_MODEL=v3` in the same host file before rerunning its normal deployment. Recover discarded data only by restoring the exported original archive with the old release into an empty isolated stack; [verify it](#restore-into-an-empty-isolated-stack-p40-e9), then arrange the environment cutover. Check the deployed selection:

   ```sh
   curl --fail --cacert <Caddy-root.crt> <origin>/api/site
   ```

   You see: v3 after PHP is recreated.

   Otherwise: inspect the selected host key and deployed commit; changing a key alone never restores data.

For a run without a terminal add `--force` to the import command (included in the deployed example); it confirms the import but never bypasses the verified backup. `--yes` confirms the fresh reset. Script doubles cover reset selection, backup refusal and command order; real-engine health, provisioning and the browser walk require the selected running installation.

## Load a demo set

On a development starter, `make setup` and `bin/dev-native.sh` load version posts only when the base seed fills an empty database. Before seeding, there must be no accounts, content or settings. The starter presentation and Blog must be active, with a Blog listing in the header. Browser test stacks, deployments and plain `app:seed` skip the import. Move the posts to the trash to remove them from the website. Later starts leave the blog alone, even after permanent deletion. If the optional import stops, setup continues and reports the cause before the command to finish it. For errors that may contain private details, setup shows only the error type.

For a manual import use `make demo ARGS="--set starter"`. Add `--native` for native SQLite or `--overwrite` to restore the set. The existing blog keeps its address and other posts.

Before import, `FixtureSafety` counts legacy managed pages/posts, terms, media, legal revisions, fixture receipts and staff accounts beyond the initial administrator. It also counts site settings, operator records, contact history and attachments, customers and registrations, mail records, newsletter data including subscribers and campaigns, comments and daily visit counts. Under v4 it adds Pages and Contents, retaining the legacy counts so a switched database still requires a backup.

With `APP_CONTENT_MODEL=v4`, the same set commands create Pages, Contents and language snapshots through the v4 writers. The set's languages, registered project blocks and block IDs survive reload/overwrite; `home: null` with a builtin home keeps a build-out's own route after `hideSeeded` makes the seed give way. The first placement owns the Page. Later placements link to it. In web-agency, the Careers footer link follows the address of the header Page in each published language. See [the mapping and recovery rules](content-model-v4.md#load-the-existing-set-format). The default remains v3.

For a [records carry-over](records-carry-over.md), use `bin/demo.sh` with `--no-activity --no-accounts` on the fresh installation. The option `--no-activity` on `app:fixtures <set>` skips sample records, including comments, while keeping initial newsletter lists from `lists.json`. It leaves existing activity in place. In v4, `--overwrite --no-activity` stops before writing if the new set omits an existing post with comments. Keep that post under its original set ID and retry. If you already deleted the post permanently, leave it out of the set. The loader drops its ownership receipt and keeps the archived comments.

By default the web-agency set also fills Contact, Mail and Newsletter with fictional activity (`activity.json` and `campaigns.json`): enquiries and quoted replies, accepted/failed mail with bounced/delayed reports, lists, segments, subscriber states and sent campaigns including partial failures. All activity addresses use `example.invalid` or `example.org`. `customers.json` adds the customer base of the agency: 64 invented customers, private ones and companies in Germany and seven other countries, in every state from "no account" over invited, active and deactivated to the trash, with contact details, addresses and six registrations. One company has three persons, three addresses and six contact details. Another has 99 contact details, one below the limit, one has a contact person without an e-mail address and two have no person at all ([format](extension-points/project-content-sets.md)). Their addresses are under reserved names, their telephone numbers are from ranges reserved for film and television or cannot exist, and their VAT ids have a wrong check digit; no account of them has a password. Loading sends and queues no mail: only completed or failed metadata is stored, without deliverable payloads, archive jobs or Messenger messages; delay is a delivery report on an accepted intent. Confirmed demo subscribers are excluded from real campaign audiences by their consent source `demo`; historical campaign subscribers stay blocked. Assignment uses existing eligible staff only and is skipped if none exists. The receipt prevents repeated imports; `--overwrite` replaces only records derived from the set and keeps operator-created enquiries, subscribers and campaigns. Production imports require explicit `--force`; the usual backup still applies.

A demo set is a folder of data, not code: `fixtures/demo/<set>/` (the starter's sets) or `fixtures/project/<set>/` (a build-out's own content set, same format and same commands, a project set wins over a demo set of the same name, see [extension points](extension-points.md#project-content-sets)) with `set.json` (the contents, the header and the footer structure), `content/<id>.<locale>.md` (one JSON front matter line with title, slug, excerpt and image alt text, then the Markdown body) and `media/<id>.webp|jpg` (the image of a content, with its prompt, seed and tool version beside it). Adding a second set needs only such a folder (#941). The set `web-agency` is the fictitious web agency "Lichtfeld Webagentur" in Dormagen: pages (start, services with web design, hosting and SEO, team, history, careers, one unplaced draft), a Group "Über uns", a Blog listing with eight expert articles and a News listing with five company updates (a post says which one with `"listing": "blog"`; a listing node may set its own `slugs` so the route does not clash with the seeded Blog; the header order is Leistungen, Über uns, Blog, News, and Contact stays last), a gallery in one News post (`"gallery"` in `set.json` lists images from `media/`; `{{media:<name>}}` in a text becomes the library ID, for a `bx-gallery` block), header and footer entries, one content reused in two places, and texts in all seven starter languages. Everything in it is invented.

```bash
make demo ARGS="--set web-agency"                  # additive: a second run changes nothing and says so
make demo ARGS="--set web-agency --overwrite"      # asks to confirm and makes a verified backup; without a terminal add --force
make demo ARGS="--set web-agency --native"         # the native SQLite stack; Docker selection flags (--mode dev) work as for make fixtures
make demo ARGS="--set web-agency --fresh"          # prints what a fresh environment would delete and stops
make demo ARGS="--set web-agency --fresh --yes"    # a clean environment with only the demo set, the base seed and the role accounts
```

A second run also changes nothing when the set itself has grown since the import. An environment that loaded `web-agency` before v3.2.0 therefore keeps its three languages (German, English, French) until you run `--overwrite` or `--fresh`; the set has had a start page and a Blog listing in all seven languages since then.

**Fresh environment (`--fresh`).** Loads the set into an environment that is emptied first, so the result contains only the demo set, the base seed and the role accounts. Order: (1) a verified backup with `bin/backup.sh` (database and media storage); the archive must exist, be non-empty, carry a valid manifest of this tool and engine, list a `db/` entry and list media entries whenever the media storage holds files, otherwise nothing is deleted, with `--force` too; the path is printed as `BACKUP <path>`; (2) drop the database (MariaDB: drop and recreate the database; PostgreSQL: drop and recreate the schema `public`; SQLite: delete the file), which also empties the Messenger queues and lock tables that live in it; (3) delete `private/`, `public/` and `protected/` inside the configured `MEDIA_VOLUME_PATH` (exactly what the backup archives; nothing else in that folder) and empty the mail store `MAIL_VOLUME_PATH`, whose messages and outbox evidence belong to the dropped database and are in the backup. The four privacy logs in it (`deletions.jsonl`, `newsletter-erasures.jsonl`, `newsletter-withdrawals.jsonl`, `account-erasures.jsonl`) stay, because an older backup restored later needs them; a path that is not absolute, not existing or a top-level folder is refused, and so is a setup where `BACKUP_DIR`, the archive or `MAIL_VOLUME_PATH` lies inside the media storage (or the backups or media inside the mail store); (4) clear the caches, run the migrations, create the Messenger tables and run the base seed; (5) load the set and ensure the role accounts. Without `--yes` it only prints this plan (exit 0, nothing changed). The environment is decided like in the accounts step: `--native` is `local-native`, `DOCKER_MODE=dev` or `--mode dev` is `local-docker`, `--environment dev|stage|local-docker` names one (`local-native` only together with `--native`); any other host counts as production, which is refused unless `--force` is given (`--environment production` is accepted only together with `--fresh --force`). On local, dev and stage the role accounts are created and registered in `.accounts.json` unless `--no-accounts` skips that step; on CD hosts use the operator-machine procedure below. On production they are created only with `--with-accounts` (`app:staff:ensure --force-production`, the only way past its production refusal besides `--confirm-non-production`), their passwords are printed once to the terminal and written nowhere, and the registry is never touched. Never run it against a stack you did not mean to empty: the backup is the way back (`bin/restore.sh`).

A native fresh load skips backup only when the SQLite file is absent and there are no media files or stored messages. If only mail remains and the backup cannot run without SQLite, the load stops before deleting the messages.

**Fresh environment on a CD deployment (#994).** On dev, stage and production `media` and `mail` are volumes whose content belongs to the container user (plain named volumes, or a bind to a folder outside the release, such as `<service>/docker-data/media` owned by `www-data`), and the project folder is a release folder that is pruned. `--fresh` detects this (both `<app>_media` and `<app>_mail` exist and are not bound inside the project folder) and works only through `<app>_php`: the backup is `bin/backup.sh --runtime` inside the container and lands in the data volume (`/var/www/html/backend/var/data/backups`, printed as `BACKUP <path> (in container <app>_php)`; `BACKUP_KEEP` is passed on), it is verified through the container, and `private/`, `public/`, `protected/` and the mail store (without the erasure logs) are emptied inside the container after the same mail-store check. A stopped container or unreadable storage refuses before any change. It also refuses as ambiguous: only one of the two volumes existing, one volume bound inside the project and the other outside it, and an absolute `MEDIA_VOLUME_PATH` or `MAIL_VOLUME_PATH` that differs from the folder the volume is bound to. The local stack, whose volumes are bound inside the checkout (`./docker-data/*`), and native mode keep using the host paths.

Run the fresh reload in the host's release folder, using its environment file. CD hosts have no `make`:

```bash
bin/demo.sh --set <set> --fresh --environment dev --env-file <host .env> --no-accounts --yes
```

Step 4 runs `app:seed` before the set import, so the sink mail account (#1512) exists immediately after the fresh load. `--no-accounts` skips the role-account registry step on the host. Then run the account helper from the project checkout on the operator machine, selecting the same stack over SSH:

```bash
DOCKER_HOST=ssh://<user>@<host> bin/ensure-role-accounts.sh --environment dev --stack <stack> --runtime docker:<stack>_php [--repair]
```

Replace the placeholders with the target values; omit `[--repair]` on the first run, and pass `--repair` to repair credentials after a reset when the registry already contains those accounts. The Docker CLI must have SSH access to the target host. The private registry (`.accounts.json`, or the absolute path in `QA_ACCOUNTS_FILE`) is written on the operator machine, never in the host's release folder, which is pruned. For stage, use `--environment stage` in both commands and its host environment file and stack.

The wrapper prints the deployment target separately from the Symfony runtime: a dev or stage deployment normally runs with `Symfony runtime: prod`. That runtime still requires `--force` for fixture imports and keeps the same backup checks. The database label comes from the configured connection (the SQLite file path for SQLite), not the starter name. Production-mode deprecations are recorded in `backend/var/log/prod.deprecations-YYYY-MM-DD.log`, with 30 daily files retained, instead of flooding the import console; security, abuse and error output remains available. The isolated media worker keeps the same files at `/var/www/html/backend/var/log/prod.deprecations-YYYY-MM-DD.log` in its service-private `media_worker_logs` named volume (Compose prefixes the volume with the project name). This volume survives container replacement and is mounted only by `media-worker`; the shared PHP/general-worker `logs` volume is never exposed to media processing.

`--fresh` resets application data and private Mail files but keeps messages already held by the separate smtp4dev sink. For a clean test mailbox, select and delete the old messages in the smtp4dev web UI before the rehearsal; this is a separate operator action. It does not remove the application's outbox evidence or private Mail volume. See [the mail sink](docker.md#mail-sink-smtp4dev) for its ports and settings.

The demo images are placed in thematic media library folders (`set.json`: `"folder": "Leistungen/Hosting"` per content, created level by level through the folder module). A folder that exists already is reused and never changed or removed; an overwrite puts the demo images back into their folders. The start page of the set is the site home (`"home"`, stored as `settings.home_page_id`), `"hideSeeded": ["home", "blog"]` hides the seeded Home and Blog entries of the header, and `"operator"` replaces the public operator data while the operator is still the seeded demo (or on `--overwrite`). Images are converted by the loader itself and never queued, so a running media worker cannot fail them; a failed leftover of an earlier run is repaired by the next run. An empty `LOCK_DSN` uses the database lock store on every `bin/console` call. `"home": null` in a set clears the designated start page when the set is loaded with `--overwrite`; a set without a `home` key leaves it alone. On an existing database the designation is shown, cleared or set with `app:settings:home` (#1181): without options it prints the current page id and paths (or `none`), `--clear` removes it, `--page <uuid>` designates an existing managed Page (exit 1 with a reason otherwise), both together are refused, and `--dry-run` prints before and after and writes nothing. Only `home_page_id` changes.

The loader (`app:fixtures <set>`, wrapped by `bin/demo.sh`) writes through the Pages structure: Groups, Pages, the listing with its member Pages, the header and footer entries, and the images through the media pipeline (import, conversion into the variants, key `demo-<set>-<content>`, alt text per language, explicit release). Under v3, record IDs are derived from the set name; under v4, ownership receipts record model-generated Page, Content and entry IDs, while block IDs remain stable across overwrite. With `--overwrite` exactly those records are removed and loaded again; under v3 operator children of a demo Group move up and stay; under v4 foreign children return under a recreated set parent, in their former order after the set’s children (if that parent no longer exists, they stay moved up and the result names them), and accounts, media without the set's key and all other content are never touched. The set may change the home page (`settings.home_page_id`) and its explicitly declared [allowlisted content settings](extension-points.md#project-content-sets); a first load (including after `--fresh`) and `--overwrite` apply those preferences, while ordinary reloads preserve edits. The public operator record is replaced on `--overwrite`, and on a first load only while it is still the seeded demo. A slug or a route that another record already uses stops the load before anything changes (both are checked up front); media with the set's key that the set does not own (its demo posts do not use it as their image) is never replaced or deleted, and without `--overwrite` nothing is deleted at all. The existing confirmation and the verified backup of `app:fixtures` apply; unattended use needs `--force`. The demo entries go before the seeded Contact entry; the seeded Home and Blog entries are hidden (`hideSeeded`), never deleted.

After a records import, a demo or QA volume load, or a restore, PostgreSQL and MariaDB refresh table statistics so the next customer search can use current row counts. PostgreSQL runs `ANALYZE`. MariaDB runs `ANALYZE TABLE` after commit and uses `mariadb-check --analyze` during restore. A failed refresh during restore prints a warning and recovery continues. Records import logs a warning if the refresh fails after commit.

To inspect a slow customer list or customer palette query on PostgreSQL, run `BEGIN`, `SET LOCAL enable_nestloop = off` and `SET LOCAL jit = off` before `EXPLAIN`, then run `ROLLBACK`. This reproduces the settings used for these reads when table statistics still describe an empty database. The application uses the same settings for these reads with fresh statistics.

The set carries one publication status; under v4 it is applied to each language with a text, while the editor can subsequently change individual language states. A language without a text file stays absent.

### Role accounts in non-production environments

After the import, `make demo` ensures one active account per role (ROLE_ADMIN, ROLE_EDITORIAL, ROLE_CONTACT) and registers each in the private `.accounts.json` (schema: `mcr/qa-accounts.md`) only where it is certain that the target is not production: with `--native`, with an explicit `--environment`, or on the local Docker development stack (`DOCKER_MODE=dev` or `--mode dev`); on any other host it is skipped with a notice. `--no-accounts` skips it always, and a linked worktree skips it unless `QA_ACCOUNTS_FILE` names a registry of its own. The same step runs after `make seed` on the local Docker development stack and after the native start, but only when the registry file exists and CI is not running, and by hand with `make accounts ARGS="--environment dev"` (environments `local-native`, `local-docker`, `dev`, `stage`; production is refused). The helper `mcr/server/qa-registry.mjs` upserts by a stable id per environment and role (`qa-<role>-<environment>`, or the existing entry of that environment and role), keeps working credentials, creates an account (and its entry) only when it is missing, and with `--repair` brings back an account whose registry entry no longer works. Passwords are generated by the application, travel in one JSON line or on standard input, and are written only to the registry (atomic replace, mode 0600, validated by the MCR reader, private backup); they are never printed. The console command behind it, `app:staff:ensure`, accepts only reserved fiction addresses (`*.invalid`, `*.example`, example.com/org/net), refuses in a production-mode runtime unless `--confirm-non-production` is given (the helper passes it for `dev` and `stage` only, whose hosts run production builds) or `--force-production` (only `make demo --fresh --force --with-accounts` passes it), and prints a generated password only with `--show-password` (without it nothing is created).

When the command refuses, it prints the reason of the application once for all roles it concerns. It offers `--repair` only where a repair can help: the account exists, but its password or profiles do not match the registry, or it is not active yet. A reason the tool does not know is not printed, because it could contain a password.

**A stack in production mode is refused, also on your own machine (#2690).** Role accounts are test accounts and need a stack in dev or stage mode. On your own machine that is `DOCKER_MODE=dev`; `DOCKER_MODE=staging` runs the application in production mode as well. On a host it is the environment `dev` or `stage`. The first administrator of a stack in production mode comes from this command, which prints the password once:

```bash
make exec ARGS="php php bin/console app:admin:create you@example.com"
```

#### Rotate the passwords of the QA accounts (#2057)

Next to the secrets of R-94-07 (which keep their own procedure above), the passwords of the QA role accounts and of their persona mailboxes can be replaced on demand, for example after a password was shown on a screen or shared. Rotation changes the password of the account that already exists: same user, same roles, nothing deactivated, no new account. The helper generates the new password and writes it to a private journal next to the registry (`.accounts.json.rotation`, mode 0600) first, the application then sets exactly that password, and only then does the registry take it, so a working credential always exists in the registry or in the journal; no command prints a password; you only see status words. It works for `local-native`, `local-docker`, `dev` and `stage`; production is refused. Do it on the operator machine, in the checkout that holds the registry.

1. **Role accounts** (the sign-ins `qa-admin-<env>`, `qa-editorial-<env>`, `qa-contact-<env>`): locally `bin/ensure-role-accounts.sh --environment <local-native|local-docker> --rotate`; for Dev and Stage from the operator machine `DOCKER_HOST=ssh://<user>@<host> bin/ensure-role-accounts.sh --environment <dev|stage> --stack <stack> --runtime docker:<stack>_php --rotate`. Each line ends with a status word:
   - `rotated`: the account has a new password and the registry holds it.
   - `failed`, and the command exits with 1: the application call, its answer or the registry write did not work. The journal keeps the new password; run the same command again (any run of `bin/ensure-role-accounts.sh` settles it): it asks the application read-only (changing and creating nothing) and adopts the password if it works, drops it if it clearly does not, and stops with a message that names the role if the account no longer exists (nothing is created; restore the account, then run again) or if the answer is unclear (the password is kept).
   - `refused`: there is no such account, with or without a registry entry (create it first with the command without `--rotate`; rotation never creates one), or it is deactivated, in the trash or not active yet. Rotation never creates, reactivates or restores an account: restore it in the admin area (Users, Trash) or have an administrator reactivate it, then run the command again.
   Check afterwards: run the command once without `--rotate`; every line must say `ok`.
2. **Persona mailboxes** (the registry entries `mail-imap-<role>-<env>`; only where the environment opted in with `MAIL_PERSONAS=1`). Rotation needs all three mailboxes registered already; with none or only some registered it stops with `nothing to rotate` and changes nothing: provision them first without `--rotate`.
   - Before changing persona keys, the account tool saves the previous file as `<stack-dir>/.archive/<YYYYMMDD>-<HHMMSS>-env` on Dev and Stage. Local Docker uses the same layout beside the selected environment file. The tool prints the backup path and uses UTC, directory mode `0700` and file mode `0600`. If that name already exists, retry in the next second. The tool keeps all backups, including existing `.env.bak-*` files in their original locations. The operator decides when to remove old copies.
   - Local Docker: step 1 already did it. `bin/ensure-role-accounts.sh --environment local-docker --rotate` rotates the mailbox passwords after the role accounts, writes them to `.env`, recreates `mailer`, `php` and `worker`, checks SMTP AUTH and IMAP LOGIN/LIST and only then registers them. The last lines read `Mailbox passwords: rotated ...` and `Persona mailboxes ready for local-docker: ...`.
   - Native development (`local-native`): `bin/mail-accounts.sh --operation provision --rotate --opt-in --environment local-native --accounts-file "$PWD/.accounts.json" --runtime native` writes the new passwords to `var/dev-native.personas` and answers that a restart is required. Restart native development, then run **the same command again**.
   - Dev and Stage (from the operator machine): `DOCKER_HOST=ssh://<user>@<host> bin/mail-accounts.sh --operation provision --rotate --opt-in --environment <dev|stage> --accounts-file "$PWD/.accounts.json" --runtime docker:<stack>_php --ssh <host> --stack-dir /home/<user>/services/<stack>`. On a host with the present [set-up](deploy-host-setup.md#operator-access-is-separate) write `--installation /usr/local/lib/<installation>` instead of `--stack-dir`. The first run writes the new passwords into the host `.env`, registers nothing and says so. **Repeat the deployment of the running release**: `sudo deploy-admin.sh <environment> <stack> again` on the host. The deployment job leaves a commit that already runs alone; only on a host with an older set-up you rerun it. A CD host is never recreated outside its deploy. Then run **the same command again, with `--rotate`**: it finds the new passwords on the host, checks SMTP AUTH and IMAP LOGIN/LIST there and registers them. Its line reads `Mailbox passwords: adopted`: that is the expected word of this second run (the values the host already held were registered). `rotated` means new passwords were generated in this run. If you see `adopted` without a rotation before it, the host's `.env` differed from the registry (for example a hand edit or a restore) and its values were registered after the checks passed. **Do not skip the second run:** the next routine deploy activates the new passwords on the host while the registry still holds the old ones, and MCR then shows mailbox passwords that no longer work. Detect that state with the same command and `--operation check`: it prints `Pending mailbox rotation` and names the command to run. Running the rotation a third time rotates again.
   - A mail account that an operator saved in the admin area (E-mail › Settings) with a persona mailbox's password keeps the old password: enter the new one there after a mailbox rotation (the registry entry `mail-imap-admin-<env>` holds it).
3. **Check the result** with the mailbox contract: the same mail command with `--operation check` instead of `--operation provision --rotate` must end with `CONTRACT_PROTOCOL_OK`, and MCR must still list the accounts (it reads the registry on every request).

The legacy single mailbox entries `mail-imap-local-docker`, `mail-imap-dev` and `mail-imap-stage` are the registrations of the one anonymous sink login (`MAILER_IMAP_USER` and `MAILER_IMAP_PASSWORD`) from before persona mailboxes. A stack with persona mailboxes does not use them; they stay in the registry until someone removes them by hand (no rule deletes registry entries), and rotation does not touch them. A stack that has not opted in to personas still relies on them; its sink password is a stack secret changed in the `.env`, not by this procedure.

## Release protected image previews (`app:media:release-inventory`)

An image stays protected until an authorized operator releases its verified WebP previews; conversion, filenames, keys, folder changes, pickers and Blog references never release it. Originals need `media.read`; only `media.publish` releases or revokes. The command is a deployment procedure on a host with deployment authority, not permission to migrate a real installation: obtain explicit approval for the installation, maintenance interval, paired backup and exact selection first.

1. Before schema or routing changes gate `/media`, `/_media`, storage aliases and private `/api/admin/media` byte paths on every origin with `503` and `Cache-Control: private, no-store`; drain in-flight requests; stop workers and every writer (admin, Blog, import, configuration). Never mix old static and new protected servers in a rolling deployment.
2. Take the paired backup with `bin/backup.sh --db <engine>` (native SQLite: `BACKUP_SQLITE_FILE` and `MEDIA_VOLUME_PATH`), keep the verified archive outside the changing volume, then run the additive migrations. All old rows start protected; the directory named `public` becomes private backing storage and nginx no longer serves it.
3. Review: `php bin/console app:media:release-inventory --dry-run --report=/private/operator/inventory.json` writes a private `0600` report (exact versions, profiles, checksums, published Blog evidence, scheduled dependencies, invalid or unknown files) outside media storage. An image in use that has no alt text in any language and is not released is listed as invalid with the reason `alt_missing` and cannot be approved: describe it in the library first. `--external-use=UUID:reason` proposes a legitimate external use; it is only a candidate.
   Choose a new filename in an existing writable folder owned by the account running the command. The dry run requires POSIX user identification. Only that account or root may own the ancestors of the resolved folder. Neither the folder nor its ancestors may allow group or other writes. The dry run creates the file and checks for mode `0600` before scanning. If creation fails or a default ACL grants wider access, the command prints the path and reason. It never overwrites an earlier report. After a failure, an empty or incomplete file can remain if the command cannot safely remove it. Choose a fresh name for the next run.
4. Apply the exact reviewed set: `--apply --report=<file> --approve-report=<reviewed sha256> --approve-assets=<uuids> --actor=<id> --approval=<reference> --ingress-gated --writers-drained`. Apply recomputes under the media write lock; a changed source, version, unexpected file or schedule boundary is a conflict, never widened automatically. The digest identifies the decision, it is not a signature.
5. Before reopening verify each released URL and checksum, protected and original denials, every alternative listener and database-outage behavior; purge operator-controlled CDN and proxy caches. Earlier immutable responses and downloaded copies cannot be recalled.

On a partial migration failure keep all gates closed, inspect the ledger and repair forward or restore the paired backup; the migration has no `down()`. Rollback never reinstalls an unrestricted static alias.

## Load the complete QA volume overlay

With `APP_CONTENT_MODEL=v4`, the content part uses the Page and Content stores: 80 hidden draft Pages, seven translations each, beneath the nested group, with stored search text and receipt-owned model IDs. The remaining overlay is shared with v3, including target, backup, protected media, history and resume behaviour; the home and existing operator data stay unchanged.

Only selected local/Dev operators declare `QA_FIXTURES_TARGET=local` or `dev` in private runtime configuration. Never add it to Stage, production or default environment files. The declaration is independent of `APP_ENV`; even `--force` cannot admit an undeclared or mismatched target. After the normal `app:seed`, run from `backend/`:

```sh
php bin/console app:fixtures:qa-volume --no-debug --target=dev --dry-run
php bin/console app:fixtures:qa-volume --no-debug --target=dev --force
```

Use `--no-debug` to keep debug instrumentation from exhausting memory while loading the acceptance volumes.

For a local declaration both invocations require `--target=local`. Preview is read-only and calls no backup. A write requires explicit confirmation, the initialized site-settings row and default-newsletter receipt, a nonblocking import flock on the installation's shared media volume, full-profile collision preflight and a verified private paired database/media backup whenever data exists. All runtimes importing one installation must share that flock-capable volume. Backups use the existing verifier, private directory/archive modes 0700/0600 and private storage outside the public root; failure refuses before the durable first anchor. Unlike ordinary demo imports, the overlay never permits a production-force exception.

Only additive, receipt-owned work is loaded. The original anchor survives an interrupted resume; rerun the identical command to recheck remaining collisions and resume owned steps. Completed reruns preserve operator edits, deletions and suppression lifts without backup or refill. A tombstoned, receipt-owned reserved asset stays deleted; released/moved/rekeyed interrupted assets give actionable refusal instructions. There is no partial profile, overwrite/reset switch or automatic deployment/startup invocation. Operator/settings/staff/mail accounts, module switches and home are unchanged. Existing media permissions protect originals and variants; the 150 images are not released. The 80 QA Pages remain drafts and have no public route/search/sitemap presence.

The overlay also brings 2,000 customers for the customer list, its search and its order (#2868): 1,000 private ones and 1,000 companies, 200 companies without a person, 200 with three people, 80 customers in the trash, with no to three contact details and no to two addresses in eight countries. Each is made from its number alone, so every load plans the same rows; names begin with `[QA]`, addresses are under `example.invalid`, telephone numbers come from the ranges reserved for film and television, and VAT ids have a wrong check digit. None has an account. Enable Customers to see them. Each gets a customer number on insertion. Search for the company containing 0004 to try three functions. To try the customer area as a customer, give the first of them a sign-in: `qa-volume-v1-customer-1@example.invalid` is a private customer and `qa-volume-v1-customer-2@example.invalid` a company with one person and two contact details ([Trying the area](customer-account.md#trying-the-area-on-a-development-or-stage-host)).

To undo the overlay, restore the paired database/media backup made by the load before its first write; this also discards any operator work done since that backup.

The three campaigns retain 425 SMTP-accepted and 295 failed intents, with 22 hard-bounce and 35 delayed reports; 120 standalone historical mails are additional. Acceptance is transport history, not inbox delivery. No SMTP messages, deliverable payloads, snapshots, confirmation tokens, archive or Messenger jobs are created; campaign retry restarts zero demo recipients. Quarantine release is a separate operator action that may notify real configured contact recipients. While QA history fills the newest-200-mail bounce-stop window, five to nine real hard bounces on a target with fewer than 200 real newsletter mails do not trigger the stop. This limitation applies only to opted-in local/Dev targets. Keep the 200-row suppression/failure display caps as P10/P12 findings.

Before issue closure the lead records actual first-load, interrupted-resume and completed-rerun elapsed durations and database/media byte deltas, together with the target, runtime/engine, converter/profile, first anchor and interruption point. Keep backup sizes separate; measure SQLite sidecars or the server engine's database size consistently and the whole media volume before/after. There is no assumed performance threshold. Follow the [measurement procedure and final lead QA handoff](../fixtures/demo/README.md#lead-verification-and-measurements), including ordinary demo regression, protected previews, draft public exclusion, preserved edits and empty SMTP/archive/queue channels. The lead runs the plan's independent browser walk and posts private evidence and actual measurements to the issue.

## Import the fictional blog demo

Demo content is never imported by a deployment or release; in every environment, production included, only an explicit operator action imports it (#739/#740). Run `make fixtures ARGS="demo"` on the Docker host (stack flags precede `demo`, for example `--native` or `--mode staging`) or `php bin/console app:fixtures demo` in the runtime. The command shows environment, database and content counts and asks for the environment name; unattended use needs `demo --force`. If [the content, settings or people counts](extension-points/project-content-sets.md) include any rows, it first runs the same backup as `make migrate` (runtime archive, directory 700, mode 600, retention `BACKUP_KEEP`), prints the archive path and stops if the backup fails; `--force` never skips it. A partial result (placements rolled back on a route conflict) and its handling are in the [operator runbook](runbooks/demo-import.md); the source is in [the demo source](../fixtures/demo/README.md).

## Signed-in devices

The admin sign-in offers **Stay signed in**, off by default; use it only on an own device. Settings → Security sets the remembered lifetime (1–365 days, default 14). The existing browser-session idle limit stays 12 hours. Profile → Signed-in devices lists active session-only and remembered devices, their coarse browser/system label, sign-in time and last activity; activity writes are coalesced to five minutes. End one device or every other device; the acting device stays signed in for the latter. An administrator can end another account’s sessions in Users with the existing `users.revoke` permission. This changes neither its status nor its permissions. No retention period or automatic trash emptying is introduced.

A resumed session asks for the password once before sensitive access/security changes or permanent deletion, while reversible content, media, contact-request and term trash/restore do not ask again. Account trash and restore change access and require confirmation like every other account write. Closing the prompt performs no operation. A password change/reset, access-profile change, deactivation or trash ends old remembered credentials. Password change preserves this browser as a new session-only device. An upgrade from before device tracking requires a fresh sign-in; existing account data is retained. The Secure remembered cookie requires HTTPS; localhost is the browser’s development exception. On a plain-HTTP host other than localhost the browser drops it and Stay signed in cannot persist. Strict cookies may be absent on the first document reached from an external mail/site; the admin’s same-site session probe restores access before its guarded screen is rendered.
