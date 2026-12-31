# Put a build-out into production

This page takes a release that passed acceptance on Dev to a public server. It has three parts:

1. [What any hosting has to provide](#what-any-hosting-has-to-provide) names the parts of basic and what each needs. It holds for a rented server and for a hosting package alike.
2. [With Docker](#with-docker) is the way that the starter builds, checks and updates itself.
3. [Without Docker](#without-docker) says what you then set up and keep current by hand.

The starter describes no single hosting product and no panel. Steps for a certain hosting belong into the project's own documentation, in a build-out under `docs/project/`.

## What any hosting has to provide

basic is more than PHP files in a web folder. Beside PHP and a database it needs a Node.js process and two workers that run all the time. A hosting that cannot keep such processes running cannot run basic.

### The parts

| Part | What it needs | Where the starter defines it |
| --- | --- | --- |
| PHP | PHP 8.5, as FPM behind the web server and on the command line for the workers. Extensions that the locked packages require: `ctype`, `dom`, `filter`, `iconv`, `imap`, `libxml`, `mbstring`, `xml`. Extensions that the image installs or `make doctor` checks beside them: `exif`, `gd` with WebP and AVIF, `intl`, `pcntl`, `posix`, `sodium`, `zip`, and the PDO driver of the database (`pdo_mysql`, `pdo_pgsql` or `pdo_sqlite`). Settings: `upload_max_filesize = 20M`, `post_max_size = 21M`, `memory_limit = 512M`. For mailboxes over IMAP, `pcntl` and `posix` have to be in the PHP of the command line; the PHP of the web server needs neither, only the functions `proc_open`, `proc_terminate`, `proc_close` and `stream_select` ([mailboxes over IMAP](#mailboxes-over-imap-without-docker)). | `backend/composer.json`, `backend/composer.lock`, `docker/php/Dockerfile`, `docker/php/conf.d/app.ini`, `bin/doctor.sh` |
| Database | MariaDB, PostgreSQL or SQLite, chosen with `DB`. The stack runs MariaDB 11.4 and PostgreSQL 17. SQLite is one file in the data folder, shared by PHP and the worker. | `.env.dist`, `docker-compose.mariadb.yml`, `docker-compose.postgres.yml` |
| Web server | nginx with `docker/nginx/default.conf` and the `.inc` files beside it. They send `/api` and `/media/` to PHP, serve the admin from files and pass every other page to the rendering server. They also hold the limits for requests and uploads. The starter has these rules for nginx only. | `docker/nginx/` |
| Rendering server | Node.js 24 with the built website, started as `node dist/public/server/server.mjs`. Every page of the website comes from this process, so it runs all the time. Only nginx talks to it. | `docker/node/Dockerfile`, `docker-compose.node.yml`, `docker/nginx/public-ssr.inc` |
| Workers and scheduler | Two PHP processes that run all the time as services. `messenger:consume async scheduler_default` sends the mails and runs the timed jobs, for example the publication of a page at its planned time. `messenger:consume media` processes uploaded images. The scheduler is part of the first process and needs no cron entry. Each process ends after an hour, and the service manager starts it again. | `docker-compose.worker.yml`, `docker-compose.media-worker.yml`, `backend/config/packages/messenger.yaml` |
| Storage | Six folders under `backend/var/` that survive an update: `data`, `log`, `sessions`, `share`, `media` and `mail`. PHP and the first worker write to all of them, the media worker only to `data` and `media`. The stack keeps each in a volume of its own. `backend/var/cache` holds nothing that has to survive. | `docker-compose.php.yml`, `docker/php/Dockerfile` |
| Memory | The stack limits PHP to 1536 MB, each worker to 768 MB and the rendering server to 1 GB. A server that builds the images itself needs 8 GB and 4 GB of swap. | the Compose files, [host set-up](deploy-host-setup.md#what-the-host-needs) |
| Mail | An SMTP server that accepts mail from a sender address of your domain (`MAILER_DSN`, `MAIL_FROM_ADDRESS`), and the DNS records for SPF, DKIM and DMARC. | `.env.dist`, [Verify mail and content](#verify-mail-and-content) |
| Backup | One archive of the database, the media folders and the private mail files before every migration. A timer of the server makes the others, because basic has no schedule for backups. A copy outside the server is a condition for go-live. The lists of deletions and erasures are copied more often than the archive, because a restore needs the current ones. Keep the environment file outside the server as well: `SECRETS_KEY` in it encrypts the credentials stored in the database. | `bin/backup.sh`, [operations](operations.md#backup-before-every-migration-r-23-25-r-94-06) |
| Update | A release brings code, built files and often migrations of the database. The order is always backup, migration, then the switch to the new release. Read the notes of every version in between in `UPGRADING.md` first. | [deployment](cd.md#manual-deployment-and-rollback), `UPGRADING.md` |
| Way back | Keep the previous release until the new one has passed its checks. Going back to it keeps the schema, the content and the files. Only stored confirmations of modules can be lost ([which ones](cd.md#go-back-to-the-previous-release)). After a migration that removes or renames data, only the backup from before it leads back. | [deployment](cd.md#go-back-to-the-previous-release) |

### The server in front

Where a server of the hosting stands in front of basic (a proxy, a load balancer or the web server of a panel), each task below has exactly one owner. Done on both sides, it breaks.

| Task | The server in front | basic behind it | The mistake to avoid |
| --- | --- | --- | --- |
| TLS | Holds the public certificate and redirects HTTP to HTTPS, also from the bare domain or from `www`. | With Docker, Caddy has an internal certificate only, and nginx redirects its published HTTP port to HTTPS (`NGINX_HTTP_REDIRECT=auto`). The files of nginx hold no certificate, so without Docker basic speaks plain HTTP. | Send requests to the HTTPS entry of the stack. Sent to that HTTP port, they are redirected a second time and loop. |
| Forwarded headers | Passes `Host` on unchanged. Sets `X-Forwarded-For`, `X-Forwarded-Proto` and `X-Forwarded-Port` itself and replaces what the visitor sent. | Believes them only from the address you name: `CADDY_TRUSTED_PROXIES` with Docker, `/tmp/edge-trust.inc` in an nginx of your own. | Without that entry every visitor has the address of the server in front and shares its rate limits. Port 8080 of nginx takes one address, never a list: a front nginx sends `$remote_addr`, not `$proxy_add_x_forwarded_for`. |
| HSTS | Sends `Strict-Transport-Security` only if basic does not. | With Docker, Caddy sends it as `HSTS_POLICY` says and removes a copy from the application. Without Docker no part of basic sends it. | The browser gets exactly one header. Set `HSTS_POLICY=off`, or let the server in front replace the header of the stack. |
| Internal port | Reaches basic on one port that nobody else can reach. | With Docker that is Caddy on `CADDY_BIND:CADDY_PORT`, over HTTPS. Without Docker it is port 8080 of nginx. | Never publish it. On port 8080 nginx believes the forwarded scheme and port without checking the sender. |
| Size of a request | Lets a request of at least 21 MB through. | nginx allows 21 MB for an upload into the media library and for the attachments of the contact form, and less everywhere else. | With a smaller limit an upload fails before it reaches basic. If a panel writes this limit itself, set it there and not a second time in a directive of your own. |
| Caching | Passes `Cache-Control` through unchanged and caches nothing by a rule of its own. | Sends `Cache-Control` with its answers. | A proxy that caches by its own rule keeps an error from the seconds of an update and shows pages without styles or scripts ([operations](operations.md#the-outer-proxy-must-not-cache-or-override-caching)). |

### An older website on the same domain

If the domain served another website before, switch that one off completely, its script handler included. Otherwise single old addresses keep answering, for example `/index.php`. To check, ask the public host for `/index.php`: basic answers every address that ends in `.php` with 404.

## With Docker

This runbook deploys a release that already passed acceptance on Dev. We checked the environment helpers with scratch files and exercised both fresh provisioning and a populated deployment in an isolated production-mode SQLite stack. Both workers stayed stopped through the checkpoint, migration and private health verification, and became healthy after separate startup. The copied checkpoint's SHA-256 matched the source. We separately backed up and restored pre-migration checkpoints into isolated production-mode stacks running the same release on SQLite, MariaDB and PostgreSQL. The migration version, site settings, administrator sign-in, a media file and the latest erasure ledgers passed verification. Public DNS, proxy settings, live mail and recovery of a production archive require verification in the operator's environment.

There are two ways to bring a release onto the host. With the [production target of the pipeline](cd.md#production-2142) a tag and an approval replace steps 4, 8 and 9 of [Prepare a private production stack](#prepare-a-private-production-stack): it checks out the tag, builds, backs up, migrates, seeds, starts everything including the workers and rolls back after a failed health check. The manual steps below stay the way for a host the pipeline cannot reach. Everything else in this runbook applies to both; on a host of the pipeline, name the environment file of the stack before every command ([set it up once](cd.md#set-it-up-once), steps 2 and 5). Check the actual sitemap and social preview, including the project routes and images tracked in #2138 and #2139.

### Prepare a private production stack

1. Record the approved project tag, commit, domain, enabled languages, content model, storage paths and recipient addresses in private operator documentation. Confirm who controls the server, domain, certificates and mail provider. Have a separate host or isolated stack for recovery.
2. On the host, verify Git, Docker with Compose, enough space for images and backups, 8 GB of memory with 4 GB of swap if the host builds the images ([commands](deploy-host-setup.md#what-the-host-needs)), and access to the project repository. Choose a production-only Compose project name, port block, volumes and bind directories. Follow [host and stack configuration](operations.md). Keep production isolated from application tests and demo fixtures.
3. For an existing installation, schedule a maintenance window and pause new writes before taking the final recovery point. Put the outer proxy in maintenance for public traffic and admin writes, pause external jobs and imports, and let accepted requests and in-flight work finish. Pause the stack's `worker` (which also runs `scheduler_default`) and `media-worker`. Verify that no job or direct origin can still write to the database or media. Retain the old PHP and database containers for the backup, and leave the public write freeze in effect until the post-switch checks pass.

   Take the recovery point from the old release before replacing its source, editing its environment, or starting the new stack. From the directory of the currently deployed release with its existing environment, run `bin/backup.sh --container`. Export it to an off-host target using [the archive export procedure](operations.md#restore-into-an-empty-isolated-stack-p40-e9) and verify the copy's SHA-256. The last line of the `.sha256` file beside the archive has to say `# lists whole`: with `# damaged` the backup also ends without an error, but it [cannot be restored](operations.md#a-damaged-list-of-erasures). Keep a private copy of the old environment, the current lists of deletions and erasures and the deployed tag. The archive holds these lists only as of the backup.

   Before changing the live installation, use that exact off-host checkpoint to [restore into an empty isolated stack](operations.md#restore-into-an-empty-isolated-stack-p40-e9) running the old release. Use the latest sealed contact deletion journal and both current erasure ledgers. Keep both workers stopped, and verify the database migration version, site settings, administrator sign-in, media hashes and erasure replay. Record the archive, tag and result privately. Continue only after the restore succeeds with the original source still quiesced.

   The pipeline makes its own backup before the migration, but it does not pause writes, and its archive stays on the host unless [the copy outside the host](operations.md#a-copy-outside-the-host-2626) is set up. For the first change of a live site, for a release that removes or renames data, and whenever you want a recovery point without gaps, follow this step before you approve the deployment.

   If the stack was stopped, preserve the original database and media before starting anything and use the old release only to take the backup within the same maintenance window. A fresh stack with empty volumes has no old production data to back up.
4. Fetch the project's tag and check out that exact commit in a production directory. For example, run `git fetch origin --tags`, `git switch --detach site-v3.0.0` and `git rev-parse HEAD`. Compare the full SHA with acceptance. Do not initialize a fresh build-out on the production host, and do not run `make setup` there: without a `.env` it prepares a local environment with `DOCKER_MODE=dev`.
5. Initialize a private environment from the released `.env.dist` on first deployment. Use `bin/project-env.sh <project> --number NN --dry-run` to preview project defaults and choose values that do not collide. The template already says `DOCKER_MODE=prod`; a file that `make setup` or `bin/project-env.sh` made for a checkout says `dev`, so do not copy that one. On an existing server, back up its private `.env` and use the new release's `bin/env-check.sh --sync .env` before editing. Set file permissions to 600.
6. Edit the file. Set `MAIL_PERSONAS=0` and `MAIL_FROM_ADDRESS` to a sender on your own domain. For the first deployment set `MAIL_INITIAL_CONTACT_RECIPIENT` and `MAIL_INITIAL_SYSTEM_RECIPIENT` to one monitored address each. Only trusted staff should receive security notices. Clear any previous persona addresses and passwords. Set `DOCKER_MODE=prod`, the production project name and storage paths, the database engine and accepted content model. Reserve loopback ports for the backend and internal TLS. Configure the public HTTPS origin and mail values from the operator's records. The origin needs a name; with an IP address the health check of the deployment fails. Use `bin/env-check.sh .env` to check the file's keys and `bin/setup.sh --secrets-only` to fill empty generated secrets. The first command checks the template layout. Confirm that the real values work in the following steps.
7. Run `bin/docker-list.sh --mode prod --services`. Check that the selected database and application services are intended and that smtp4dev, admin database tools and development services are absent. Confirm the application origin is reachable only from the chosen proxy and private management network.
8. With public traffic still disabled, set the actual project tag and commit, then build the images. Start only the database and application services. The stack helper selects the project and Compose files from the private environment.

   ```sh
   export APP_VERSION=site-v3.0.0
   export APP_COMMIT="$(git rev-parse --short=12 HEAD)"
   RESOURCE_GATE_DISABLED=1 make build # without the brake for the computers of developers, which wants 8 GB of free memory
   bash -e -c '
     . bin/_docker.sh --mode prod
     docker_bind_volumes
     targets=(php node nginx caddy)
     case "$DB" in mariadb|postgres) targets+=("$DB") ;; esac
     dc up -d --no-build --wait --wait-timeout 180 "${targets[@]}"
   '
   make ps
   ```

9. Before migration, confirm that the selected stack is healthy and neither `worker` nor `media-worker` is running. Stop and investigate any unexpected worker or unhealthy service. On a first install run `make exec ARGS="php php bin/console app:mail:check --first-install"` and correct any failures before seeding. Run `make migrate` followed by `make seed`. Migrations must exit successfully. The seed creates missing base data without loading a demo set. Check `/api/health` through the private origin and verify the revision before exposing traffic.
10. If the project ships an approved content set, load that exact set once with `make demo ARGS="--set <project-set> --no-accounts --force"`. Despite the command name, the supplied set must contain production content. Check the receipt and public pages. Before using `--overwrite` on an existing site, follow the [build-out content-set safeguards](build-out-guide.md#build-load-and-verify).
11. On an empty installation create the first personal administrator with `make exec ARGS="php php bin/console app:admin:create <first-admin-email>"` in a private terminal. Store the generated password directly in the user's password manager. The command prints it once. For an address that exists it answers `An account with this e-mail address already exists.` and changes nothing. On a populated stack keep the existing administrators. Verify sign-in after the HTTPS proxy is configured, then invite staff with their actual roles. Keep demo accounts out of production. With the origin still private, check the deployed route table using `make exec ARGS="php php bin/console router:match /api/setup --method=POST --host=project.example.org --scheme=https --env=prod"`. Substitute the real public hostname. The starter reports that no route matches. If your project provides its own setup flow, verify that it has finished and refuses further provisioning before exposing traffic.

### Check the network and the proxy

1. Configure the public certificate and redirect HTTP to HTTPS at the internet-facing proxy, including the chosen apex or `www` redirect. If a hosting panel owns the virtual host, use its supported per-domain configuration and recheck after regeneration. For the private Caddy upstream, follow [Behind an outer TLS proxy](operations.md#behind-an-outer-tls-proxy). Keep certificate verification enabled and trust only the actual proxy address on the upstream. Let this proxy accept requests of at least 21 MB, and switch off an older website on the same domain together with its script handler. [The server in front](#the-server-in-front) gives the reason for both and a check.
2. Pass the original public host and HTTPS port and set the trusted-proxy settings for this topology. Check the HTTPS redirect, the health endpoint and the canonical address. A port in the public canonical address or a client address shared by unrelated visitors indicates a proxy configuration error.
3. Decide the transport security policy before the first public answer, because a browser keeps `Strict-Transport-Security` for a year. In `prod` Caddy sends it on every answer with `includeSubDomains`, which also binds every subdomain of the public host. Verify the certificate of each subdomain first. If one is not ready, set `HSTS_POLICY=host` in the stack's `.env`: the header then covers this host only. The way back is slow: `off` only stops sending the header, and browsers that have it keep it. `host` replaces an earlier policy with subdomains at the next visit; `clear` makes browsers forget it. Both need HTTPS on the public host to keep working. Caddy sends exactly one header, and an outer proxy that passes it on needs no setting of its own.
4. If the outer proxy sets the header itself, either set `HSTS_POLICY=off` in the stack or let the proxy replace the upstream header, never add a second one. In an nginx TLS virtual host proxying to Caddy the settings below implement a host-only policy. Keep the existing backend trust and forwarding directives. Use the equivalent response-header controls if a panel provides the proxy. Repeated `add_header` declarations can change inheritance. Check other security headers after applying the configuration.

    ```nginx
    # In the TLS proxy location. Preserve other required add_header directives.
    proxy_hide_header Strict-Transport-Security;
    add_header Strict-Transport-Security "max-age=31536000" always;
    ```

5. Before DNS cutover, use curl's `--resolve` with the production hostname and proxy address. Inspect actual GET responses for the homepage, an enabled Contact route such as `/en/contact`, and its `/en/contact/thanks` route. Substitute the site's enabled language and configured paths. Verify one HSTS header on each response, with the value of the chosen policy. Also verify the HTTP-to-HTTPS redirect and certificate chain. A prior HSTS policy may still be cached by browsers.
6. If transferring an existing site, configure the permanent redirects from known old addresses to their matching pages, including localized URLs. Probe both the redirect status and the final address. Coordinate DNS TTL and record changes with the domain operator. Check the expected A and AAAA records and test from outside the host after propagation.

### Verify mail and content

1. **Enter the operator data before the first visitor.** The first deployment seeds contact and system recipients from the two initial addresses. Verify both, then clear the initial settings. Editing them later does not change the stored addresses. Until the operator sets transport addresses, the site uses `MAIL_FROM_ADDRESS`, `MAIL_BOUNCE_ADDRESS` and `MAIL_PUBLIC_REPLY_ADDRESS`. An empty bounce or reply address defaults to the resolved sender. Existing operator addresses take precedence. Open **Settings › Website** in the admin area. Change **Site name**, which also stands in the subject of the notifications. Under **Website owner** fill **Internal recipients** (**Recipients of contact requests**, **Recipients of system notices**, **Recipients of moderation notices**) and **Mail transport** (**Sender address**, **Bounce address**, **Reply address**), then replace the other fictional details, because they appear in the footer and the legal notice. Without recipients an enquiry stays in the inbox and nobody is notified.
2. Point `MAILER_DSN` at the production SMTP relay and set the approved sender and optional bounce addresses. Keep credentials in the private environment. If the relay runs on the Docker host, check the source address it sees from both PHP and worker. Both containers attach to the stack's `internal` network. Find its actual name and subnet on the host:

    ```sh
    docker inspect --format '{{range $name, $network := .NetworkSettings.Networks}}{{println $name $network.IPAddress}}{{end}}' PROJECT_php PROJECT_worker
    docker network inspect --format '{{range .IPAM.Config}}{{println .Subnet}}{{end}}' ACTUAL_INTERNAL_NETWORK
    ```

    Replace `PROJECT` with the production project name and use the network common to both containers. `EDGE_SUBNET` belongs to Caddy and nginx. If the host relay or its firewall sees another address due to routing or NAT, use the observed source. Permit only the intended clients and use the relay's authenticated or narrowly scoped configuration. Container loopback reaches the container itself. Record the actual relay hostname and approved source here. Verify connectivity from both running containers before resuming public traffic.

3. Publish the relay's approved SPF and DKIM records and the domain's DMARC policy. Compare the DNS values with the mail provider's configuration. Run `make exec ARGS="php php bin/console app:mail:check --no-interaction --no-ansi"` to validate the application configuration. Send a contact enquiry yourself while the origin is still private. The mail must reach the first address under **Recipients of contact requests**, from your sender address. The check names fields with reserved domains and fails if contact or system has no usable recipient. An empty moderation list uses contact. This fallback and `.test` addresses give notices. A missed security notification is never sent retroactively. It cannot prove delivery. After public service resumes, send one real Contact or password-reset message to an address you control, confirm receipt and inspect its authentication results for SPF, DKIM and DMARC alignment. Check the delivery queue if it does not arrive.
4. Verify the operator record and the reviewed privacy, imprint and applicable terms pages in every enabled language. Compare published retention periods and the request procedure with [privacy operations](privacy-operations.md). Confirm that real contacts appear only where intended and that no placeholder data, demo pages or test accounts remain.

### Back up, switch and observe

- [ ] Before v4.0.0 rehearse `deploy-admin.sh <stack> restore <backup>` on Stage with a production sized copy. Record the measured time and retry result in [operations](operations.md#stage-rehearsal-for-v400).

1. **A restore from a copy outside the host is a condition for go-live.** Set up [the encrypted copy](operations.md#a-copy-outside-the-host-2626), run `bin/backup.sh --container` after seeding and `bin/backup-copy.sh copy`. Then take the copy from the other machine, not from the host, and restore it into an empty isolated stack with `bin/backup-copy.sh restore` and the checksum that `copy` printed, including the deletion and erasure ledgers. Keep the `.env`, the ledgers and the private key outside the host as well. [The host is gone](operations.md#the-host-is-gone) is the way from such a copy to the running site on a new server; read it once now and see that you have everything it needs. Add the daily timer and the check of the age. Record the tested copy, its checksum and the result privately.
2. Configure external checks for the public home and `/api/health`, HTTPS certificate expiry, backup age and mail delivery. Test alert delivery to the operator. Restrict log access. From a known test address, check an ordinary request, a redirect and a controlled upstream failure in an isolated stack. Verify that neither the peer nor the forwarded address appears in container output. Check the outer proxy and collectors separately. Set and test deletion by age outside the stack.
3. Switch DNS or the public proxy only after the private verification passes. Keep public writes paused while you check HTTPS, the health revision, redirects, the Contact routes, and at least one page in each enabled language through the public host with restricted operator access. After these checks pass, start only the paused workers with `bash -e -c '. bin/_docker.sh --mode prod; dc up -d --no-build --no-deps --wait --wait-timeout 180 worker media-worker'`. Verify their health with `make ps` and confirm that the configured SMTP relay resolves and is reachable from both PHP and the running worker. Then resume public traffic and external jobs. Verify sign-in and mail delivery and record any deliberate production test writes.
4. Request `/robots.txt` and `/sitemap.xml`. Confirm that the intended public host, routes and languages appear, and the site's public responses have no accidental `X-Robots-Tag: noindex`. Check the canonical URL, language alternates and actual social image from the public response. Verify ownership in Search Console and submit the production sitemap.
5. Record the deployed tag, commit, backup and smoke-test results. If the site must roll back, re-enter maintenance, drain writes and pause background jobs again before changing data. Switch back to the previous trusted route or release only if it can use the current schema and data. For data recovery, take a separate copy of the current database, media and latest deletion and erasure ledgers first. Restore and verify the previous checkpoint in an empty isolated stack using the latest validated ledgers as required by the restore procedure. Reconcile all accepted changes since that checkpoint, including edits, new records and media replacements, against the preserved current copy. Verify that reconciliation preserves the effect of every erasure before resuming service. Keep the site in maintenance if operators cannot account for accepted writes and erasures.

## Without Docker

The starter builds, tests and updates the way with Docker. Without Docker you assemble the same parts by hand and repeat that at every update. No script of the starter does it for you: `make setup`, `make up`, `make migrate` and the deployment all drive Docker. `make dev-native` does run basic without Docker, but for development on your own computer with SQLite.

### What you set up yourself

1. **The code, in the layout of the repository.** Check out the tag of the release, each release into a folder of its own. PHP reads files beside `backend/`: `content/`, `design/tokens.email.json`, `fixtures/` and `frontend/libs/core/contexts/customers/countries.json`. Let nginx and all services use one path, for example `/srv/example/current`, a link to the folder of the running release. The code belongs to another user than the processes, so that they can read it and not change it.
2. **The folders.** Create `data`, `log`, `sessions`, `share`, `media` and `mail` once, outside the folders of the releases, for the user of PHP and with mode 0700, and in `media` the folders `private`, `public` and `protected`. In every release `backend/var/data` and the five others are links to them. They hold the data of the site: an update never replaces them. `backend/var/cache` is a real folder in each release, and PHP writes there too.
3. **The environment.** PHP does not read the `.env` in the root of the repository; that file belongs to Compose. Give each process its keys as environment variables of its service. [What each process may use](#what-each-process-may-use) says which. Keep one file for each service in a folder that only `root` can open, for example `/etc/example/php.env`, with every value in single quotes; then a service manager such as systemd (`EnvironmentFile=`) and a shell read the same file. Do not use `backend/.env.local`, which PHP reads as well: every PHP process would get everything in it.

   PHP-FPM passes nothing of its environment on to the site unless the configuration of the pool says `clear_env = no`. Set `catch_workers_output = yes` there too, because the site logs to the error output. Give basic a PHP-FPM service of its own: one that other sites share would hand them the keys too, and `env[KEY]` in a pool cannot hold the empty value of `LOCK_DSN`. In the `[global]` part set `process_control_timeout = 120s`; an update relies on it.

   Compose sets some values for you that you now set yourself:

   | Key | Value | Why |
   | --- | --- | --- |
   | `APP_ENV`, `APP_DEBUG` | `prod` and `0` | `backend/.env` starts with `APP_ENV=dev`. |
   | `APP_SECRET`, `SECRETS_KEY` | one secret each; `SECRETS_KEY` is 32 bytes in Base64 | They have no usable default. `head -c 32 /dev/urandom \| base64` makes one. Change neither later. |
   | `APP_PUBLIC_BASE_URL` | the public address, with `https` | `backend/.env` holds `http://localhost:10200`. |
   | `DB` and the keys of its engine | `DB_HOST`, `DB_NAME`, `DB_USER` and `DB_PASSWORD`, or the same four with `PG_`, or `SQLITE_PATH`, relative to `backend/`, for example `var/data/basic.sqlite` | `backend/.env` holds `DB=sqlite`. The site takes the port from `DB_INTERNAL_PORT` or `PG_INTERNAL_PORT` and, if unset, 3306 or 5432. `bin/backup.sh` needs it in `DB_PORT` or `PG_PORT` as well. Create the database empty, for MariaDB with `utf8mb4`, and give its user all rights on it. |
   | `LOCK_DSN` | present and empty | Empty means locks in the database, which all processes share. `backend/.env` holds `flock`, meant for development. |
   | `APP_NAME` | a short name of the site | `bin/backup.sh` names the archives after it. |
   | `APP_VERSION`, `APP_COMMIT` | the tag and the commit of the release, new at every update | `/api/health` reports them. `backend/.env` holds `dev`. |
   | `MAILER_DSN`, `MAIL_FROM_ADDRESS` | the SMTP server and a sender of your domain | `backend/.env` holds `null://null`, which `app:mail:check` refuses in production. |
   | `PHP_CLI_PATH` | only if needed: the full path of the command line program of PHP 8.5, for example `/opt/php/8.5/bin/php` | The website starts it for the check of a mailbox. Without the key it looks where PHP itself was installed (`PHP_BINDIR`), first for `php8.5`, then for `php`. |
   | `TRUSTED_PROXIES` | `REMOTE_ADDR` | Compose sets this value, because only nginx reaches PHP-FPM and nginx sets the forwarded headers itself. It is safe only while the same is true for your PHP-FPM. Behind a server in front, an empty value makes the check of the origin refuse writes while `/api/health` stays green. |

4. **The builds.** Build what the images build, on the server or on another machine:

   | Result | Commands of the image | Where it belongs |
   | --- | --- | --- |
   | PHP packages | in `backend/`: `composer install --no-dev --no-scripts --no-autoloader --prefer-dist --no-progress`, then `composer dump-autoload --no-dev --optimize --no-scripts` and `php bin/console assets:install public --no-interaction` | `backend/vendor/` and `backend/public/` |
   | Admin | in `frontend/`: `yarn install --immutable`, then `yarn build:admin` | `frontend/dist/admin/browser/`, copied to `backend/public/admin/` |
   | Website | in `frontend/`: `yarn build:public` | `frontend/dist/public/browser/` for nginx and `frontend/dist/public/server/server.mjs` for Node.js |

   The frontend builds need Node.js 24 with Corepack and read `design/` and `docs/handbook/` beside `frontend/`. `build:public` also needs the image tool `vips`, unless the brand brings its mail logo as a PNG.
5. **nginx.** Turn `docker/nginx/default.conf` and its `.inc` files into the configuration of your server, as [Render the nginx files without our image](../UPGRADING.md#render-the-nginx-files-without-our-image) describes. Its simplest case fits a hosting with a server in front: that server does TLS and forwards to port 8080 on the same machine. `docker/nginx-adapter-lines.txt` lists every line that depends on the images: the addresses `php:9000` and `node:4000`, the two `root` paths, the resolver, the log lines and the included files that a start script writes. On one machine let port 8080 listen on `127.0.0.1` only. The note then also names one `if` to leave out of `ssr-api.inc` and `ssr-media.inc`; with it nginx answers the rendering server with 403.
6. **The rendering server.** Run `node dist/public/server/server.mjs` in `frontend/` as a service, with `NODE_ENV=production`. `SSR_PORT` is its port; the files of nginx expect 4000. `HOST=127.0.0.1` keeps it away from the network. `SSR_API_BASE_URL` is the address of port 8081 of your nginx, and `NG_ALLOWED_HOSTS` holds the public host. Set `NG_TRUST_PROXY_HEADERS=x-forwarded-proto,x-forwarded-host,x-forwarded-port` as Compose does; that is safe because only nginx reaches the process. `/healthz` tells whether it runs.
7. **Both workers.** Run them in `backend/` as services that the service manager starts again when they end:

   ```sh
   php bin/console messenger:consume async scheduler_default --time-limit=3600 --memory-limit=256M
   php -d memory_limit=128M bin/console messenger:consume media --time-limit=3600 --memory-limit=128M
   ```

   Before the first one starts, the image runs `php bin/console app:mail:check --worker-startup` and `php bin/console messenger:setup-transports --no-interaction`. A mail environment that is not valid stops the worker there. Give a worker 60 seconds to stop: it finishes the message it works on.

### Mailboxes over IMAP without Docker

SMTP is enough to send mail. Filing copies in **Sent** and reading answers and returned mail need IMAP as well. A mail server that stays silent must not hold a process of the website, so every wait has a limit, and that needs a second process:

| Where | What it needs | How to see that it is there |
| --- | --- | --- |
| Command line PHP, for the worker and for the check | the extensions `imap`, `pcntl` and `posix`; they may be loadable modules, named in the `php.ini` of the command line. The functions `proc_open`, `proc_terminate`, `proc_close`, `proc_get_status`, `stream_select`, `getmypid`, `usleep` and those of the three extensions not in `disable_functions` | `php bin/console app:mail:check` says `IMAP on the command line (worker): OK.` or names what is missing. Run it with the PHP and the user of the worker. |
| PHP of the web server (PHP-FPM) | the functions `proc_open`, `proc_terminate`, `proc_close` and `stream_select` not in `disable_functions`. It needs no `pcntl`, which PHP-FPM often lacks. | **Verify IMAP** under **E-mail › Settings** lists the folders. If something is missing, the message says so under **Details**, and afterwards `app:mail:check` repeats it. A function with `(PHP CLI)` behind it is missing on the command line. |

If the web server cannot find the command line PHP, set `PHP_CLI_PATH`. `open_basedir` may stay as it is, and the folder of PHP does not have to be in it; the website only cannot see then whether `php8.5` lies there and starts `php` from the same folder, so set `PHP_CLI_PATH` when several versions share that folder. Ask the provider for a missing extension or a switched off function; the names in the table are all they need.

### What each process may use

The stack keeps the processes apart. A mistake in the processing of an uploaded image, for example, then reaches neither the mails nor the internet. Without Docker nothing does that by itself. This is what the Compose files give to each process:

| Process | System user | Keys of its environment | Folders | Network |
| --- | --- | --- | --- | --- |
| PHP-FPM | the user of PHP (`www-data` in the image) | all keys of the table above, and the other keys of `.env.dist` that the site reads, if you use them, for example `MAIL_BOUNCE_ADDRESS` or `NEWSLETTER_SECRET` | writes to all six folders, to `backend/var/cache` and to the folder for uploads | is called by nginx only; calls the database, the mail server and the internet |
| Worker with the scheduler | the same user | the same as PHP-FPM, `SECRETS_KEY` included. Not needed: `APP_NAME`, `MAIL_INITIAL_CONTACT_RECIPIENT`, `MAIL_INITIAL_SYSTEM_RECIPIENT`, `MAIL_DKIM_SELECTOR`, `TRUSTED_PROXIES`, `ROBOTS_NOINDEX`, `APP_TRUSTED_ORIGINS` | writes to all six folders and to its cache | is called by nobody; calls the database, the mail server and the internet |
| Media worker | the same user | only `APP_ENV`, `APP_DEBUG`, `APP_SECRET`, `APP_PUBLIC_BASE_URL`, `DB` with the keys of its engine, `MESSENGER_TRANSPORT_DSN=doctrine://default` and `MAILER_DSN=null://null`; never `SECRETS_KEY` | writes to `data` and `media`, and to a log and a cache of its own; does not see `mail`, `sessions`, `share` and the common `log` | is called by nobody; calls the database and nothing else, with SQLite nothing at all |
| Rendering server | a user of its own | `NODE_ENV`, `SSR_PORT`, `HOST`, `SSR_API_BASE_URL`, `NG_ALLOWED_HOSTS`, `NG_TRUST_PROXY_HEADERS`; no key of the database, no mail key, no secret | reads `frontend/dist/public/`; none of the six folders | is called by nginx only; calls port 8081 of nginx. It has no access data for the database or the mail server; in the stack that alone keeps it away from them |
| nginx | a user of its own | none | reads `backend/public/` and `frontend/dist/public/browser/`; none of the six folders | port 8080 for the server in front, port 8081 for the rendering server; calls PHP-FPM and the rendering server |

`APP_MODULES_AVAILABLE` and `MEDIA_LOCK_DIR`, if you set them, have the same value for all three PHP processes. `CSP_FRAME_SRC`, if you set it, belongs to the rendering server. Each process can write only to its folders and to a temporary folder, and none can gain further rights.

The three PHP processes need the same user, because PHP stores an uploaded file so that only its owner can read it. So the user does not keep the media worker away from the mails; the service manager has to. With systemd these settings of its service do it: `InaccessiblePaths=` for the folders that it does not see, `BindPaths=` for its own folders in the place of `log` and `backend/var/cache`, `IPAddressDeny=any` with `IPAddressAllow=` for the address of the database, `NoNewPrivileges=yes`, and `PrivatePIDs=yes` (from version 257), because a process can read the environment of another one of the same user. If your hosting offers nothing of this kind, a flaw in the processing of an image reaches everything that PHP reaches. Decide knowingly whether that is acceptable for your site.

### Environment keys without effect

These keys of `.env.dist` belong to Compose, to a start script of an image or to a script in `bin/`. Without Docker, a value there changes nothing for the running site.

| Keys | What they do with Docker | What counts without Docker |
| --- | --- | --- |
| `IMAGE_TAG`, `IMAGE_REPOSITORY`, `PG_IMAGE_TAG`, `DB_ROOT_PASSWORD`, `SETUP_TOKEN` | Compose names the images and the database container with them, and requires `SETUP_TOKEN`. | nothing |
| `NGINX_BIND`, `NGINX_PORT`, `CADDY_BIND`, `CADDY_PORT`, `DB_PORT`, `PG_PORT` | the addresses and ports that Compose publishes on the host | the `listen` lines of your nginx, and `DB_INTERNAL_PORT` or `PG_INTERNAL_PORT` for the database. Only `bin/backup.sh` reads `DB_PORT` and `PG_PORT`. |
| `NGINX_PUBLIC_MODE`, `NGINX_ADMIN_MODE`, `PUBLIC_RENDER_MODE` | The build of the nginx image copies `public-<mode>.inc` and `admin-<mode>.inc`; Compose passes the render mode on. | the files that you include yourself: `public-ssr.inc` and `admin-static.inc` |
| `NGINX_HTTP_REDIRECT` | The start script of the nginx image writes the redirect from HTTP to HTTPS. | the files `/tmp/http-redirect.inc` and `/tmp/http-listen.inc` that you supply; both are empty when the server in front redirects |
| `CADDY_SITE_ADDRESS`, `CADDY_DEFAULT_SNI`, `CADDY_CONFIG_FILE`, `CADDY_TRUSTED_PROXIES`, `HSTS_POLICY` | settings of Caddy | the server in front: its certificate, the address it is trusted from and its `Strict-Transport-Security` |
| `EDGE_SUBNET`, `EDGE_CADDY_ADDR`, `EDGE_NGINX_ADDR` | the network between Caddy and nginx; the nginx image writes `EDGE_CADDY_ADDR` into `/tmp/edge-trust.inc` | the address in the `/tmp/edge-trust.inc` that you write |
| `SSR_API_BASE_URL_DOCKER`, `SSR_MEDIA_BASE_URL_DOCKER` | Compose hands them to the rendering server as `SSR_API_BASE_URL` and `SSR_MEDIA_BASE_URL`. | `SSR_API_BASE_URL` in the environment of the Node.js process |
| `MEDIA_VOLUME_PATH`, `MAIL_VOLUME_PATH` | the folders of the Docker host that hold media and mail | They do not move the storage: the application writes to `backend/var/media` and `backend/var/mail`. |
| `APP_CONTENT_MODEL` | The start script of the PHP image applies it at every start (`docker/php/content-model.sh`). | PHP does not read the key and uses `v3`. For `v4`, call `content_model_apply` of that script each time before the cache is built. |
| `BACKUP_KEEP`, `BACKUP_KEEP_DAYS`, `BACKUP_TARGET`, `BACKUP_PUBLIC_KEY`, `BACKUP_MAX_AGE_HOURS`, `BACKUP_COPY_MINUTES`, `BACKUP_COPY_REQUIRED`, `BACKUP_LISTS_REQUIRED` | `bin/backup.sh`, `bin/backup-copy.sh` and the deployment read them. | They count only where you run these scripts. |
| `MAIL_PERSONAS` and the `MAIL_PERSONA_*` keys, `MAILER_SMTP_PORT`, `MAILER_WEB_PORT`, `MAILER_IMAP_PORT`, `MAILER_BIND`, `MAILER_MAILBOX`, `MAILER_IMAP_USER`, `MAILER_IMAP_PASSWORD`, `ADMINER_PORT`, `PHPMYADMIN_PORT`, `PUBLIC_DEV_PORT`, `ADMIN_DEV_PORT`, `DEV_PUBLIC_HEAP_MB`, `DEV_ADMIN_HEAP_MB` | tools of the development and test stacks | nothing in production |

The sections of `.env.dist` on Gitea, the agent log, the control room, the supervisor, the assistant with the local models and the deployment hold keys of the tools around the repository. The site reads none of them.

`DOCKER_MODE` is not on this list. PHP reads it from its own environment, and unset it counts as `prod`: the mail rules of production apply. `ROBOTS_NOINDEX` keeps half of its effect: `/robots.txt` still follows it, but the `X-Robots-Tag` header came from Caddy.

### The first installation

A command by hand needs the environment and the user of PHP. As `root`, open a shell that has both:

```sh
cd /srv/example/current/backend
set -a; . /etc/example/php.env; set +a
runuser -u <user of PHP> -- bash --norc
```

In this shell run these commands, before the first visitor and before PHP-FPM and the workers start:

```sh
php bin/console app:mail:check --first-install
php bin/console doctrine:migrations:migrate --no-interaction --allow-no-migration
php bin/console messenger:setup-transports --no-interaction
php bin/console app:seed
php bin/console app:admin:create <first-admin-email>
php bin/console cache:warmup
```

They are the commands that `make migrate`, `make seed` and steps 9 and 11 of [Prepare a private production stack](#prepare-a-private-production-stack) run inside the PHP container.

**Set `MAIL_INITIAL_CONTACT_RECIPIENT` and `MAIL_INITIAL_SYSTEM_RECIPIENT` first,** to one monitored mailbox each. The first seed in production stores them as the recipients of contact requests and of system notices; security notices go to the second one. Later nothing falls back to them, and they cannot correct a record that exists. Without them:

- `app:mail:check --first-install` stops and names both keys. With Docker the deployment of the pipeline runs this check before the backup. Without Docker nobody runs it for you.
- A seed that runs all the same stores the website owner without recipients. A contact request then stays in the inbox and nobody is notified. A security notice that was not sent is never sent later.
- From then on `app:mail:check` fails until both lists are filled under **Settings › Website**, **Website owner**. The worker still starts and prints a notice.

After the first success clear both keys. Then start PHP-FPM, the rendering server and the workers.

### Checks, backup, update and the way back

The checks under [Check the network and the proxy](#check-the-network-and-the-proxy), [Verify mail and content](#verify-mail-and-content) and [Back up, switch and observe](#back-up-switch-and-observe) hold here too. Where they say `make exec ARGS="php php bin/console …"`, run `php bin/console …` in the shell of [the first installation](#the-first-installation). `bin/backup.sh --container`, `bin/backup-copy.sh copy` and `bin/restore.sh` need Docker; what takes their place stands below.

#### Backup

In the shell of the first installation, one folder up from `backend/`:

```sh
cd /srv/example/current
bash bin/backup.sh --runtime
```

This call takes the engine and its access data from the environment, not from a file. It writes the database, the media and the mails into one archive in `backend/var/data/backups`, holds the locks that keep the site from changing media and mails meanwhile, and unpacks and checks the archive before it gives it its name. It needs `bash`, `jq` and `tar`, for MariaDB also `mariadb` and `mariadb-dump`, for PostgreSQL `psql`, `pg_dump` and `pg_restore` of at least the version of the server. It does not stop the workers: stop both before it and start them afterwards.

The command has to end without an error and print `backup: schema and base data verified`. With `recovery unverified` the backup is no basis for an update. That alone is not enough, so look at the archive, in the same shell:

```sh
cd backend/var/data/backups
archive=<file name from the line "backup: wrote", without the folder>
head -n 1 "$archive.sha256" | sha256sum -c -
tail -n 1 "$archive.sha256"
tar -xzOf "$archive" manifest.json | jq '{engine, installation_ready, doctrine_migration, files: (.files | length)}'
```

All three have to be right:

- `sha256sum` says `OK`.
- `tail` shows `# lists whole`. If it shows `# damaged` and the name of a list, this archive cannot be restored, although the backup ended without an error. [A damaged list of erasures](operations.md#a-damaged-list-of-erasures) says what was lost and how to repair the list. Without Docker the command is, in `backend/`: `php bin/mail-lock.php "$(readlink -f var/mail)" --repair-list <list>.jsonl var/data/<list>-damaged.jsonl`. Then make a new backup.
- The last command shows your engine and `"installation_ready": true`.

Then bring the archive and its `.sha256` file encrypted to another machine, by your own means. Let a timer of the server do all this every day, and let it report an error when one of the three is not right.

Do not put a backup together from a dump and copies of the folders. Nothing locks the site then, and nothing checks whether the parts fit together. If the script cannot run on your server, everything has to stand still from the first copy to the last: PHP-FPM, both workers, every timer and every command by hand.

#### The lists of deletions and erasures

The site records in four lists in `backend/var/mail` who was deleted or has unsubscribed: `deletions.jsonl` (contact requests), `newsletter-erasures.jsonl`, `newsletter-withdrawals.jsonl` (unsubscribes) and `account-erasures.jsonl`. An archive holds them only as of the backup, and a restore from the archive alone brings back whoever was erased later. So copy the lists separately. [Newsletter](newsletter.md#erasure-ledger-and-restore) and [Restore into an empty isolated stack](operations.md#restore-into-an-empty-isolated-stack-p40-e9) say how a restore uses them; the starter's own copy of them, `bin/backup-copy.sh check --erasures`, needs Docker.

**With the site at rest,** for an update and before a restore. Only this copy is complete. The site is closed, PHP-FPM and both workers are stopped. In the shell of the first installation, in `backend/`:

```sh
set -o pipefail
storage=$(readlink -f var/mail)
copy=$(mktemp -d)
[ ! -e "$storage/deletions.jsonl" ] || php bin/console app:contact:reconcile-deletions
php bin/mail-lock.php "$storage" --export-deletions "$copy/deletions.jsonl"
php bin/console app:contact:validate-deletions "$copy/deletions.jsonl"
for list in newsletter-erasures newsletter-withdrawals account-erasures; do
  [ ! -e "$storage/$list.jsonl" ] || { cp "$storage/$list.jsonl" "$copy/" && cmp "$storage/$list.jsonl" "$copy/$list.jsonl"; }
done
for file in "$copy"/*.jsonl; do
  name=${file##*/}
  echo "$name: $(php bin/erasure-list-check.php "${name%.jsonl}" < "$file")"
done
cat "$storage/newsletter-erasures.jsonl" "$storage/newsletter-withdrawals.jsonl" | sha256sum
```

Each command has to end without an error, `cmp` has to stay silent, and every list has to be `whole`. The export prints the checksum of the contact deletions, and the last command that of the two newsletter lists. Both come from the lists of the site. Never calculate them from a copy: a copy that lacks the last entries is whole too and fits its own checksum. Encrypt the folder, bring it to the other machine and delete it here. Keep the two checksums apart from the lists.

`app:seed` creates the two newsletter lists, the other two appear with their first entry. Without `deletions.jsonl` the export writes an empty file and says so. If a list is missing or empty although you know of an entry, it is lost: stop there.

**While the site runs,** every hour, for the case that the server is lost. Use the same commands without `app:contact:reconcile-deletions` and without the last one. If `cmp` reports a difference, a list is not `whole` or `app:contact:validate-deletions` fails, an entry may have come in between: repeat it. Such a copy covers only the time up to its export. It cannot show what was deleted, erased or unsubscribed after that.

#### Update

Prepare before you close the site: read the notes of every version in between in `UPGRADING.md`, compare the nginx files with `git diff <old tag> <new tag> -- docker/nginx docker/nginx-adapter-lines.txt`, and make the folder of the new release with its builds, its links to the six folders and an empty `backend/var/cache`. Then keep this order:

1. **Close the site.** The server in front answers every request with 503. Stop the timers that run commands of basic, the one of the backup included.
2. **Let running requests end.** Stop PHP-FPM with the signal `QUIT`. With the `process_control_timeout` from above it lets them finish; without it, it breaks them off. Now no request can write.
3. **Stop both workers** and wait until the processes are gone.
4. **Make the backup and check it,** as above, with the old release, and [copy the lists with the site at rest](#the-lists-of-deletions-and-erasures). If a command fails or one of the three checks is not right, a damaged list included, stop here: start PHP-FPM and the workers again and open the site. Nothing has changed. Repair the cause and begin again another time.
5. **Switch the code.** Let `current` point to the new release, set the new `APP_VERSION` and `APP_COMMIT` and put changed nginx files in place.
6. **Migrate.** Open the shell of the first installation again, so that it has the new code and the new values, and run `doctrine:migrations:migrate`, `messenger:setup-transports`, `app:seed` and `cache:warmup` as there. Each has to end without an error.
7. **Check in private.** Start PHP-FPM, restart the rendering server and reload nginx. The server in front stays closed; ask port 8080 on the server itself:

   ```sh
   curl -s -H 'Host: www.example.org' -H 'X-Forwarded-Proto: https' -H 'X-Forwarded-Port: 443' http://127.0.0.1:8080/api/health
   ```

   `status` and `database` say `ok`, and `version` is the new one. Ask for a page of the website in the same way, for example `/en`. Then run `php bin/console app:modules:clear-obsolete-confirmations` in the shell of step 6, as the deployment with Docker does after its check.
8. **Open the site.** Start both workers, then the server in front, then the timers.

#### Way back

Keep the folder of the previous release and the backup from step 4. While the site is still closed, let `current` point to the previous release, set the former `APP_VERSION` and `APP_COMMIT`, open the shell again and continue with step 7. If the previous release does not know the last command of that step, run it with `--legacy-release` in the newer release before you switch. That keeps the schema, the content and the files. One thing it can take away: `app:modules:clear-obsolete-confirmations` forgets that an administrator has confirmed the privacy section of a project's own module. Without the option it does so only for modules that bring no such section in the release that runs, with `--legacy-release` for all of them. The switches of the modules stay as they are, but after the next update such a module appears off until somebody reads the section under **Modules** and switches it on again.

The way back works as long as the old code copes with the new schema. [What the previous release has to cope with](cd.md#what-the-previous-release-has-to-cope-with) lists the cases in which it does not, and `backend/migrations/needs-maintenance.txt` names the migrations after which only the backup leads back.

**The starter has no command that puts an archive back without Docker.** `bin/restore.sh` restores into an empty Docker stack only. So before go-live restore an archive on a machine with Docker, as [Restore into an empty isolated stack](operations.md#restore-into-an-empty-isolated-stack-p40-e9) describes, and decide before an update with such a migration how you would bring the site back from there.

The archive alone is not enough for that. The restore also takes the lists, with `newsletter-withdrawals.jsonl` under its name beside `newsletter-erasures.jsonl`:

```sh
DOCKER_ENV_FILE=<environment of the target> bin/restore.sh <archive> --target <project> \
  --deletion-log deletions.jsonl --deletion-sha256 <checksum of the export> \
  --newsletter-ledger newsletter-erasures.jsonl --newsletter-sha256 <checksum of the two lists on the site> \
  --account-ledger account-erasures.jsonl
```

- **The site is there and at rest.** Copy the lists as above and give the restore both checksums. It repeats the deletions, erasures and unsubscribes in the lists. If the archive has no reliable list of unsubscribes, it holds the campaigns all the same.
- **The server is lost.** Take the last hourly copy with the checksum that its export printed, and leave `--newsletter-sha256` out. If there are subscribers, the restore then holds campaigns and tests. Whoever was deleted or erased after that copy comes back: keep the site closed until you have repeated every deletion and erasure that you know of from that time. Nobody can show that no later unsubscribe is missing, so no newsletter goes out until you have followed "Newsletter recovery hold" in [The host is gone](operations.md#the-host-is-gone), step 4.
- **`archive-only` in the place of a list** is no way around a copy that failed. For `--account-ledger` it is right if the site at rest has no `account-erasures.jsonl` and you know of no erased account. [Put the backup back](operations.md#after-a-failed-migration-put-the-backup-back), step 4, explains it for each list.

Read every warning of the script. `restore: OK` says that the restore ran to its end. It does not say that the lists were current, and it also appears while campaigns are on hold.

After a failure of this kind keep the site closed, and keep the database and the six folders as they are, because the current lists are there. A dump that you load by hand repeats no erasure and no unsubscribe, and the starter describes no such way.

## Privacy gaps to cover before launch

| Area | Starter coverage | Operator action |
| --- | --- | --- |
| Logs | nginx omits peers and drops HTTP error details. The edge filters request errors. PHP-FPM omits peers and Monolog scrubs IP literals. Container rotation limits size. | Check custom formats and external proxies. Enforce retention by age and expire older copies. |
| Requests and retention | Separate module tools cover parts of a request. Contact has no timed erasure. | Assign a regular deletion review and rehearse the [request checklist](privacy-operations.md) including mailboxes and restores. |
