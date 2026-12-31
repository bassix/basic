# Dev deployment

For a build-out's first deployment, responsibilities, outer proxy and customer preview, follow the [build-out guide](build-out-guide.md#the-first-deploy-to-dev); this document defines deployment operation and recovery.

This document describes how pushes to `develop` are built and activated on the dev stack of the deploy host (repository variable `DEPLOY_BASSLAB_HOST`, see [Configuration](#configuration)), how stage and the [production of a build-out](#production-2142) reuse the same scripts, and the guards and rollback rules. The release flow is in [release.md](release.md).

Every push to `develop` runs `.gitea/workflows/cd.yml` independently of CI. The `deploy-dev` job (next to its notice twin `deploy-dev-disabled`) runs on the socket-free label `deploy` (repository variable `DEPLOY_RUNS_ON` overrides it, [ci.md](ci.md#runner-scopes-and-the-build-out-boundary-1059)) with `docker:29.9.0-cli` as job container image; concurrency group `deploy-dev` queues deployments without cancelling a running one. Deploys fail closed (#1033): the job runs only when the repository sets the variable `DEPLOY_ENABLED_DEV=true`. Without it the sibling job `deploy-dev-disabled` prints a notice, the run stays green and no host is contacted. There is no default target: a build-out repository inherits these workflows and must never resolve to the starter's `basic-dev`.

- The runner fetches the exact push SHA (one commit, depth 1) with the run token through a credential helper. `bin/deploy.sh dev <sha>` sends the host one line, `deploy dev <sha>`; for stage and production the release tag follows the commit. The host fetches this commit from the Git server itself, checks its origin and creates the release from its own copy ([host set-up](deploy-host-setup.md), #2095). A `flock` serializes everything from the fetch to the clean-up. Compose builds php, nginx and node there with `sha-<12 characters>` tags (no registry) and logs the image IDs.
- **Origin rule.** Before anything of a release runs, `bin/deploy-root.sh` fetches the branch and the tags and decides on the host. Dev takes only the head of `develop`. Stage and production take only the commit of the newest release tag (`vX.Y.Z`, production `site-vX.Y.Z`; numeric order, prereleases excluded), and it must be on `main` and contain the running release. An older commit of `develop` and an older release tag on stage end green with `skipped: newer deploy exists`. Everything else is refused with a fixed message. If the Git server does not answer, the deployment ends red. In none of these cases does anything on the stack change. The version comes from the tag, never from the request.
- **Older hosts.** A host that still takes an archive from the job (protocol 1) or gives the key a general shell works for dev and stage until v4.0.0, with a `WARNING` in the job log. There the check is the former one: `deploy-host.sh` asks the Git server with `git ls-remote` after the build. Production refuses such a host.
- `/api/health` returns `status`, `version`, `commit`, `database` and `queue`. The PHP image bakes in only `APP_COMMIT` (first 12 SHA characters); `APP_VERSION` is passed at runtime by `docker-compose.php.yml` and `docker-compose.worker.yml` (unset keeps `dev`). The fifth argument of `deploy-host.sh` supplies the version (up to 40 characters from `[0-9A-Za-z._-]`, default `develop`; stage passes the tag without `v`). The host health check fails the deployment, and so starts the rollback, unless the body reports exactly that `version` and the first 12 SHA characters as `commit`. A successful deploy writes the version to `releases/<sha>/.deploy-version`; a rollback exports the restored release's recorded version.

## Configuration

Gitea secrets (deploy-step environment only, mode 600 temporary files, always removed): `DEPLOY_SSH_PRIVATE_KEY` (SSH identity) and `DEPLOY_KNOWN_HOSTS` (trusted host keys; strict checking is mandatory).

Gitea variables, also exported locally for manual deployment:

| Name | Purpose |
| --- | --- |
| `DEPLOY_BASSLAB_HOST`, `DEPLOY_BASSLAB_PORT`, `DEPLOY_BASSLAB_USER` | SSH host, port and the deployment account ([host set-up with a forced command](deploy-host-setup.md); older hosts work for dev and stage until v4.0.0) |
| `DEPLOY_REQUIRE_FORCED_COMMAND` | `true` once the host is set up: the job then never uses the general-shell path, even if the host does not answer as expected. Production behaves like this always |
| `DEPLOY_ENABLED_DEV` | Must be exactly `true` to deploy dev; unset or anything else skips the job (also refused by `bin/deploy.sh`) |
| `DEPLOY_STACK_DEV`, `DEPLOY_NGINX_PORT_DEV`, `DEPLOY_CADDY_PORT_DEV` | Compose project and image repository of the dev stack (lowercase, `a-z0-9_-`) and its two distinct host ports (1024 to 65535); required, no defaults |
| `DEPLOY_BASSLAB_PATH_DEV` | Absolute dev directory ending in the value of `DEPLOY_STACK_DEV` |
| `DEPLOY_BASSLAB_URL_DEV` | HTTPS dev origin for both health checks |
| `DEPLOY_BASSLAB_KEEP` | Release retention including current and previous; at least two |
| `DEPLOY_REPOSITORY_URL` | Credential-free public HTTPS Git URL; the host names its own in its configuration, only older hosts take this one; set it when the runner reaches Gitea over a different URL than the public one (a LAN `http://` URL fails the check); without it workflows derive it from the server URL, manual deploys use `remote.origin.url` |

`DEPLOY_ENABLED_STAGE`, `DEPLOY_STACK_STAGE`, `DEPLOY_NGINX_PORT_STAGE`, `DEPLOY_CADDY_PORT_STAGE`, `DEPLOY_BASSLAB_PATH_STAGE` and `DEPLOY_BASSLAB_URL_STAGE` belong to `release.yml` and follow the same rules. The host needs Bash, Docker with Compose/buildx, tar, curl, Git and util-linux `flock` (GNU coreutils for symlink switching), and Node.js and Python 3 for the host half of the persona mailbox provisioning ([docker.md](docker.md#persona-provisioning-chain-1668)). The host reads the repository over HTTPS, a private one with a read-only credential that only root can read ([host set-up, step 4](deploy-host-setup.md#step-4-the-read-credential-private-repositories-only)). Runner credentials are never forwarded. Raw Git messages are suppressed, so test the access as in step 9 there when the job says `cannot fetch from the Git server`.

## Content model selection

For backup, reset, set loading and verification follow [A deployed environment (Dev, Stage)](operations.md#a-deployed-environment-dev-stage). The host stack's `.env` selects `APP_CONTENT_MODEL=v3` (default when absent) or `v4`. `bin/deploy-host.sh` reads that one key with `env_value`, exports it and calls `docker/php/content-model.sh` before any image build or activation. An empty/unknown value stops before Docker runs. The host override validates the selection; each PHP container applies it again in its own writable cache tmpfs before compiling its Symfony container. PHP and the mail worker use the main entrypoint; the isolated media worker applies only the content-model helper before PHP, with no mail startup path.

The verified pre-migration backup, the migrations and `app:seed` run in one-off containers of the new image; then activation starts the services (production FPM warms its own cache) and the health verification follows. A one-off migration or seed container also applies the key before booting; no deploy imports a demo set. Changing an environment that already has content is the [environment rebuild procedure](operations.md#bring-an-environment-to-the-content-model-v4), including an exported backup, reset and explicit set reload, not an ordinary deployment or a data migration. Leave the key at v3 until that operation is planned.

`APP_MODULES_AVAILABLE` in the same host `.env` (comma-separated module ids, empty by default) makes a module that the starter manifest withholds (`available: false` in `backend/config/modules.yaml`, today `comments` and `customer_account`) available in this one environment. `customer_account` is the customer area, which is still being built: name it on a test environment only, never on a production installation ([Customer administration](api/customer-administration.md#with-the-customer-area-available)). The compose files pass it to the php, worker and media-worker services next to `APP_CONTENT_MODEL`, so all three boot the same manifest. It cannot name a module the starter already makes available (a build-out decides that in `config/project/modules.yaml`, and its own `available: false` always stays), a project module, an unknown or malformed id, or a module that is on by default in this installation: the key never switches anything on. The container reads it from its process environment when it builds the Symfony container, and the production cache is a tmpfs, so a changed value applies when the containers are next started; Compose recreates the containers whose environment changed, so an ordinary deployment needs no image rebuild. Before the running containers are replaced, `bin/deploy-host.sh` builds the module manifest once in the new image (`backend/bin/modules-check.php` in a one-off container with the entrypoint bypassed, so no database is needed and a first deployment behaves like any other): a refused value stops the deployment there, with the previous release still serving and no rollback needed. Native development (`make dev-native`) does not read the key from the root `.env` (the Docker dev stack of `make dev` does); keep it empty in the shell of native and end-to-end runs.

## Targets of the starter and of build-outs (#1033)

`cd.yml`, `release.yml` and the deploy scripts are starter paths, so they exist in every build-out repository. They fail closed:

- **Explicit opt-in.** `deploy-dev` runs only with `DEPLOY_ENABLED_DEV=true`, `release` only with `DEPLOY_ENABLED_STAGE=true` (repository variables). Otherwise `deploy-dev-disabled` / `release-disabled` run instead: one notice step, no checkout, no secret, no SSH, no Gitea release. A skipped target is not an error. `release` is one job, so without a stage target the version tag publishes nothing either.
- **No default stack.** `bin/deploy.sh` refuses (exit 2) unless `DEPLOY_ENABLED_<ENV>=true` and `DEPLOY_STACK_<ENV>`, `DEPLOY_NGINX_PORT_<ENV>` and `DEPLOY_CADDY_PORT_<ENV>` are set, and passes them to `bin/deploy-host.sh`, which refuses (exit 1) without them. No stack name or port is hard-coded in either script.
- **Starter names are reserved.** `basic-dev` and `basic-stage` are accepted only when the repository is `bassix/basic` (`GITHUB_REPOSITORY`; for a manual run the path of `DEPLOY_REPOSITORY_URL`, which a manual starter deploy must therefore export; `remote.origin.url` is not consulted for this check). Each starter name is bound to its environment: `basic-dev` only for dev, `basic-stage` only for stage, in every repository, refused before anything touches the host. The starter port blocks (10200/10210, 20200/20210) are likewise reserved to the starter. Actions compare `true` case-insensitively while the script requires exactly `true`, so `True` ends red instead of skipping. The deploy variables must stay repository-scoped, never organisation or instance variables, and a pre-#1033 run of a build-out (hard-coded `basic-dev`/`basic-stage`) must never be rerun once deploy variables exist there. Anywhere else, or when the repository is unknown, both scripts refuse (`bin/lib/deploy-target.sh`).
- **Guarded steps.** In `cd.yml` the whole `deploy-dev` job (tools, checkout, SSH files, deploy). In `release.yml` the whole `release` job: tag resolution, SSH files, stage deploy and the Gitea release. Everything in them either contacts the host, writes the deploy key or publishes, and the images are built on the host inside the deploy, so no build or tag step remains outside the guard.

Example, the values of the starter's own repository: `DEPLOY_ENABLED_DEV=true`, `DEPLOY_STACK_DEV=basic-dev`, `DEPLOY_NGINX_PORT_DEV=10200`, `DEPLOY_CADDY_PORT_DEV=10210`, `DEPLOY_ENABLED_STAGE=true`, `DEPLOY_STACK_STAGE=basic-stage`, `DEPLOY_NGINX_PORT_STAGE=20200`, `DEPLOY_CADDY_PORT_STAGE=20210`. A build-out that gets its own dev or stage host sets the same keys with its project's stack name and port block (#1030) together with its own `DEPLOY_BASSLAB_*` variables and the two secrets, for example `DEPLOY_STACK_DEV=acmeshop-dev`, ports `10300`/`10310` and `DEPLOY_BASSLAB_PATH_DEV=/srv/services/acmeshop-dev`; the host `.env` of that stack must carry the same `APP_NAME`, `IMAGE_REPOSITORY`, `NGINX_PORT` and `CADDY_PORT`. Edge subnets are still chosen per environment (dev `172.30.250.0/29`, stage `172.30.251.0/29`) unless the host `.env` sets `EDGE_*`; two build-out stacks on one Docker host must set distinct blocks.

## Host layout and TLS

Under the stack directory (for example `~/services/basic-dev`): `.env` is the single runtime configuration source and is never replaced or sourced as shell code; `releases/<full-sha>/` holds archived source and a build marker; `current` points to the active release; `tmp/` holds the lock and the temporary public CA. Deploy backups live in `/var/www/html/backend/var/data/backups` inside PHP's persistent `data` volume. Named volumes use the host `.env`'s `APP_NAME`; a relative `MEDIA_VOLUME_PATH` resolves against the stack root. The deploy refuses a project (`APP_NAME`) other than `DEPLOY_STACK_<ENV>`, an nginx or Caddy port other than the configured ones, and a host `IMAGE_REPOSITORY` other than the stack name. Host mode must be `staging` (production images plus smtp4dev) or `prod`.

Deployment sets `APP_COOKIE_SUFFIX` to `-dev` on Dev and `-stage` on Stage automatically, while production keeps the original names unless the operator sets a suffix such as `-preview` (a hyphen followed by 1 to 32 lowercase ASCII letters, digits or hyphens, starting with a letter or digit).

The deploy resolves each `EDGE_*` key of the host `.env` on its own: a missing subnet gets its target's block (`172.30.250.0/29` dev, `172.30.251.0/29` stage; on one Docker daemon the blocks must differ), missing addresses follow the subnet (`.2` Caddy, `.3` nginx), own values win, and on stage the `.env.dist` defaults count as unset.

`bin/deploy.sh` and `bin/deploy-host.sh` do not run `bin/env-check.sh` or synchronize the host `.env`. Missing keys use the applicable script/Compose default, where one exists; this is safe only when that default suits this host. Upgrade notes introducing keys must name their defaults and host-specific action: sync before the next `make up`/`make dev` on that host, and before deployment if a non-default value is needed. From the release directory about to run, first make a private mode-600 copy of the host file, then run `bin/env-check.sh --sync <host-env-path>` and `bin/env-check.sh <host-env-path>`. Compare key names only, never print values. Sync adds missing keys but keeps surplus keys and existing order, so resolve any remaining key-layout failure explicitly. Local `make up` and `make dev` reject missing, surplus, duplicate or misordered keys; deployment has no equivalent layout gate. Secret rotation/removal also covers [private environment backups](setup/git-gitea.md#2-identities-and-tokens).

Both deployed stacks use staging mode. The published HTTP port redirects to the exact HTTPS origin with 308. On every target the deployment refuses a listener that serves the application directly, before any container changes. This includes the current release because a failed switch can start its images again. Both releases need the nginx redirect support introduced in v3.7.0. An outer proxy must forward to Caddy over HTTPS so that maintenance also covers writes. Use the [canonical address form](../UPGRADING.md) before deploying. An unsafe redirect stops nginx. A noncanonical origin fails the existing TLS health probe with 503. Inspect the JSON at `/api/health` over TLS for the failing key.

These keys of a host `.env` belong together. The example is for the stack `acme-dev` on the LAN address `192.0.2.10` and fits the `dev.conf` of the [host set-up](deploy-host-setup.md#step-3-what-the-account-may-deploy):

```ini
APP_NAME=acme-dev
IMAGE_REPOSITORY=acme-dev
DOCKER_MODE=staging
NGINX_PORT=10300
CADDY_PORT=10310
CADDY_BIND=0.0.0.0
CADDY_SITE_ADDRESS="localhost:8443, 127.0.0.1:8443, 192.0.2.10:8443"
CADDY_DEFAULT_SNI=192.0.2.10
NG_ALLOWED_HOSTS=localhost,127.0.0.1,nginx,node,192.0.2.10
APP_PUBLIC_BASE_URL=https://192.0.2.10:10310
```

`8443` is the port inside the container and stays. `.env.dist` has loopback values for the `CADDY_*` keys, with which the health check on the LAN address fails. For dev and stage an empty `CADDY_BIND` and an empty `CADDY_SITE_ADDRESS` let the deployment choose the values above.

A second stack on the same host also needs its own `MAILER_WEB_PORT`, `MAILER_SMTP_PORT` and `MAILER_IMAP_PORT`, for example 10525, 10526 and 10527. With the defaults both mail catchers want 127.0.0.1:10225 and 127.0.0.1:10227.

The deployment copies only Caddy’s public `root.crt`. The curl checks use `--cacert` with retries. The preliminary loopback wget checks readiness without verifying the certificate. A rollback target archived before the Caddy site-address change may fail its LAN health check once.

## Set up a Dev environment from scratch

For v4, set `APP_CONTENT_MODEL=v4` in the private host environment prepared in step 1, before the first deployment; finish with the [deployed reset/load procedure](operations.md#a-deployed-environment-dev-stage).

A new Dev stack (the starter's `basic-dev` or a build-out's own) ends with the persona mailboxes ready, the one mail account set to the Admin mailbox with SMTP and IMAP verified, and the registry entries written after one deploy and one provisioning run ([persona mailboxes](docker.md#persona-mailboxes-1668)). `<user>`, `<host>`, `<stack>`, `<caddy-port>` and `<lan-ip>` are placeholders; the registry is the operator's ignored `.accounts.json` in the checkout.

Prerequisites: the host tools and the repository variables and secrets of [Configuration](#configuration) for this target; on the operator machine a checkout of the revision to deploy and SSH access to the host (also used as `DOCKER_HOST=ssh://<user>@<host>`).

With the present [host set-up](deploy-host-setup.md) the stack directory is the `BASE` of the configuration and belongs to root: place the file of step 2 as in step 5 there, and run what this section does on the host as an administrator. The paths below are the ones of an older host.

1. **Prepare the host `.env` on the operator machine**, outside the checkout: `umask 077; mkdir -p ~/private && cp .env.dist ~/private/<stack>.env`. Set the ten keys of the example in [Host layout and TLS](#host-layout-and-tls) in it, with your own names, ports and address, and `EDGE_*` if another stack on the host uses the block. Then run `DOCKER_ENV_FILE=~/private/<stack>.env PERSONA_ENVIRONMENT=dev bin/setup.sh --secrets-only`. It prints nothing; the file now holds generated secrets and database passwords, `MAIL_PERSONAS=1`, the addresses `qa-<role>-dev@example.invalid` and three mailbox passwords. With empty persona keys the first deploy stops at `MAIL_PERSONAS=1 needs MAIL_PERSONA_ADMIN`; without `PERSONA_ENVIRONMENT=dev` the file gets the local addresses and step 4 asks for a second deploy.
2. **Place it on the host**: `ssh <user>@<host> 'mkdir -p ~/services/<stack> && umask 077 && cat > ~/services/<stack>/.env' < ~/private/<stack>.env`. Keep the private copy only as the backup of the host's secrets.
3. **First deploy**: push to `develop` or rerun the `cd.yml` job, or deploy by hand ([Manual deployment and rollback](#manual-deployment-and-rollback)). The log ends with `Missing starter data seeded.`, then `Mail account unchanged: the Admin persona login (SMTP verified, IMAP verified); ...` and as the last line `Deployed <sha> (sha-<12>, version=develop, commit=<12>)`. The seeding has set the mail account to the Admin mailbox, and after the start of the mail catcher the deployment has verified SMTP and IMAP with the product's own checks (`app:mail:sink-account`; a failure is a warning in the log). Step 4 prints that state.
4. **Provision the personas once**, on the operator machine in the checkout: `DOCKER_HOST=ssh://<user>@<host> bin/mail-accounts.sh --operation provision --opt-in --environment dev --accounts-file "$PWD/.accounts.json" --runtime docker:<stack>_php --ssh <host> --stack-dir /home/<user>/services/<stack>`. On a host with the present [set-up](deploy-host-setup.md#operator-access-is-separate) write `--installation /usr/local/lib/<installation>` instead of `--stack-dir`. It ends with `Persona mailboxes ready for dev: ... are registered. No credentials printed.`, `Operator test routes now name the three personas.` and `Mail account unchanged: the Admin persona login (SMTP verified, IMAP verified); ...`. The registry now holds `qa-<role>-dev` (the role account's sign-in) and `mail-imap-<role>-dev` (its mailbox) for admin, editorial and contact; both entries carry the same address, with different passwords, and the address is the one the host `.env` names in `MAIL_PERSONA_<ROLE>` (a fresh account gets `qa-<role>-dev@example.invalid`, an existing one keeps its address). Nothing asks for a redeploy, because the host `.env` already has these addresses and passwords.
5. **Check**: the deploy already required `/api/health` to report `"status":"ok"` with the deployed commit (by hand, on the host: `curl --cacert <Caddy root.crt> https://localhost:<caddy-port>/api/health`; `https://127.0.0.1` fails there when `CADDY_DEFAULT_SNI` is the LAN address); the command of step 4 with `--operation check` ends with `Persona mailbox contract passed for dev (CONTRACT_PROTOCOL_OK)`; signed in as `qa-admin-dev@example.invalid` (password in the registry), **E-mail → Settings** shows SMTP `mailer` 1025 and IMAP `mailer` 1143, security none, the Admin address with *Password stored* in both, both verified. Practise from there with [the guide, Part C](guides/mail-account-step-by-step.md#part-c-practise-on-a-development-installation).

**Start over.** The media and mail folders under `docker-data/` belong to the container user `www-data` (UID 82, directories 700, files 600; [operations.md](operations.md#persistent-volume-ownership-and-modes-775)), so the SSH user cannot delete them directly. On the host run, as the SSH user:

```sh
cd ~/services/<stack> && args=$(current/bin/docker-list.sh --env-file "$PWD/.env" --compose-args) \
  && image=$(docker compose $args images -q php) && [ -n "$image" ] \
  && docker compose $args stop \
  && docker run --rm --user 82:82 --entrypoint "" -v <stack>_media:/data/media -v <stack>_mail:/data/mail "$image" find /data/media /data/mail -mindepth 1 -delete \
  && docker compose $args down -v --remove-orphans \
  && rm -rf current releases docker-data tmp
```

It stops the stack, empties the media and mail folders as their owner, then removes the containers and volumes (database, application data, Caddy CA) and finally the releases and folders; each step runs only after the previous one succeeded, so a failure stops before anything is removed. Continue with step 3: the `.env` still matches the registry. If you instead prepare a new `.env` (step 1), keep valid registry entries: provisioning reconciles the registered persona credentials with the host configuration. When step 4 reports `persona settings were written to the host .env; repeat the deployment of the running release (on the host: deploy-admin.sh <environment> <stack> again), then run this command again (nothing registered yet)`, do that and repeat step 4 before the acceptance check. The deployment job does not help here: it leaves a commit that already runs alone. This extra deploy is conditional on an actual settings change, not a guaranteed consequence of creating a new `.env`; deleting registry entries is not a prerequisite.

## Manual deployment and rollback

On the Mac, export the dev variables and use the existing agent and a known-hosts file:

```sh
export DEPLOY_SSH_USE_AGENT=1
export DEPLOY_SSH_KNOWN_HOSTS_FILE="$HOME/.ssh/known_hosts"
bin/deploy.sh dev "$(git rev-parse HEAD)" --dry-run
bin/deploy.sh dev "$(git rev-parse HEAD)"
```

A dry run validates locally and prints the plan without SSH or Docker. Deployment selects files with `docker-list.sh --env-file <host .env> --compose-args` and runs `up -d --no-build --wait`. Migrations run non-interactively when migration files exist.

**Order of the steps (#2602).** The origin rule, the build and the module check come first and touch nothing. Then the backup, the migrations and `app:seed` run in one-off containers of the new image while the previous release still serves. Only then do the new containers replace the old ones, the health check runs and `current` moves. So `current` names the last release that passed its check, also after a power failure in between. So a visitor sees the previous release or the new one after its migration, never new code on the old schema while the media are backed up. A backup must finish within two hours and needs room for the archive and an unpacked copy ([limits](operations.md#backup-before-every-migration-r-23-25-r-94-06)); otherwise the deployment stops before the migration.

**Free space before a build (#2767).** On 2026-12-24 the first deployment on an empty server used 5.5 GiB, including 4.1 GB of build cache. The default allowance on the Docker disk is 5632 MiB for every build. Compose reuses the host builder and its cache. Leave the size of one more unpacked release free on the stack disk. The script measures this with `du -sk .` in the release and adds both amounts if the disks are the same. A rerun that reuses its images skips this check. Keep additional room for the database, mail and backups.

From the stack directory run `sudo docker info --format '{{.DockerRootDir}}'` and `sudo df -h . "$(sudo docker info --format '{{.DockerRootDir}}')"`. With a warm cache you can lower the allowance by setting `DEPLOY_BUILD_MIB` in the host settings to a positive whole number of MiB. Leave it empty for the default. If space is short, review `sudo docker image prune` and `sudo docker builder prune` with the other users of the host before confirming either. Check again and repeat the job. The deployment runs neither command.

A successful build keeps its cache. After a failed build the deployment discards the newly unpacked release and compares the record IDs from `sudo docker buildx du --verbose` before and after the build. If either list is unavailable, the cache and images stay. Otherwise the deployment can remove newly exported tags for that new release and runs `docker buildx prune -f --filter id=<id>` only for new records. It makes up to five passes while records disappear because a parent may have to wait for its child. The deployment lock covers this project alone, so a concurrent build from another project can lose new cache records and take longer to rebuild, with no other effect.

If the first write to `progress` fails, the deployment stops before changing the site. Check free space and write permissions in the deployment state directory.

**An interrupted deployment (#2768).** A waiting request names the work holding the lock and the maximum wait. If the deployment stops during a migration, the database may have changed. The migration can still be running. Repeat the indicated job for the same commit and tag. The site status comes from the current release and the maintenance note. Check the public URL to confirm it answers.

**What a visitor sees during the switch (#2095, #2757).** Visitors see the former release through the backup, migration and seed unless a listed migration needs the page earlier. Just before replacing containers, the deployment puts a mark on Caddy’s data volume. New requests get the maintenance page. nginx has up to five seconds to finish requests it already accepted. A repeat with the same running containers stays open.

Caddy keeps showing the page even when nginx is ready again. The deployment asks `/api/health` from inside Caddy on `127.0.0.1:8443`. After a successful response with the expected version and commit, the deployment checks the certificates and expects maintenance on the published start page, production hostname and API. It then checks those same URLs through Caddy’s loopback with TLS verification. This uses curl from the local PHP image in a temporary container sharing Caddy’s network namespace and a read-only copy of its public CA certificate. Only after the pages answer and the API confirms the release again does the site open.

If any of these checks fails, visitors see the page throughout the retries and the ordinary rollback, then the former release again once it passes. If the rollback check fails while maintenance is on, the deployment repeats the check once before forcing a Caddy restart. A stop during the switch also triggers recovery. A kill can leave the page in place without a migration note. Repeat the deployment even if the status reports no maintenance note. A listed migration has its own recovery procedure below. On a first installation the deployment marks the volume before starting Caddy. A failed first deployment stops its stack and keeps the volumes.

**When Caddy itself changes.** Caddy normally restarts last and only if its image, settings or `docker/caddy/Caddyfile` change. When an administrator uses a newer deployment script to start an older release, the script supplies its own Caddy service and configuration so the older release cannot bypass maintenance. A legacy Caddy that cannot show the page stops before the switch, so visitors get no answer until its replacement starts. A normal Caddy restart interrupts service for about two seconds. For this the deployment keeps a copy of the file in `<stack-dir>/caddy/` under its checksum, and Caddy mounts this copy. A rollback works the same way. It creates the containers of the release anew and leaves the database, the mail catcher and Caddy running. There is one exception: if a network of the stack has changed, for example `EDGE_SUBNET`, and at the first deployment after an update from v3.8, all containers are replaced together. Then nobody answers for ten to twenty seconds, and the log says so before it starts.

Caddy answers with status 503, `Retry-After: 30` and a small page in English and German while the mark exists or when nginx cannot be reached or reports 502. The page reloads by itself. A request to `/api` gets problem JSON with the code `maintenance` instead. A 503 or 504 of the application itself passes unchanged. An outer proxy can cover the seconds in which Caddy itself is replaced.

**The workers pause during the backup (#2095).** `worker` and `media-worker` stop before the backup and start again after it, also when it fails. If the deployment is killed, its watcher starts them only if it can confirm that the maintenance note is absent. If the note exists, the watcher asks Caddy to publish and flush the maintenance page before it restores the stop policy for both workers. It holds the stack lock throughout. A backup by hand or by a timer does the same, so both take one lock: the deployment waits up to 15 minutes for a running backup and then stops before anything has changed. Mails and pictures wait in the queue meanwhile. A deployment that has waited for a backup can then print nothing for about a minute (seen with 2 GB of data).

Before stopping a running worker for a backup, the host sets its Docker restart policy to `always` and flushes the Docker file system. If either step fails, the backup aborts before stopping a worker. For both backup and migration, the host uses `sync -f` on Docker's data directory when it can read it. If the deployment or backup user cannot read that directory, plain `sync` flushes all file systems and can also wait for network shares. A power cut kills the watcher too, so Docker starts those workers when the host comes back. The backup or its watcher restores `unless-stopped` only after all paused workers start successfully. If the start fails for even one worker, the group keeps `always` so Docker can try again at boot. After a failed start or a power cut the temporary policy can last until the next successful backup with those workers running or until container replacement. The deployment writes the maintenance note and switches on the page where supported before it restores `unless-stopped` on both stopped workers and flushes Docker's file system. Power loss during this transition can still restart workers on the unchanged schema. The migration starts only after the flush succeeds. A failed reset or flush blocks the migration. Only a deployment that found the site open tries to resume the workers and reopen it. If deployment fails with the maintenance note in place, it resets and flushes the policy even for exited workers. If the deployment is killed, its backup watcher attempts this even when Caddy cannot show the page. A backup on a closed site leaves the workers stopped.

Check [queue health](operations.md) from outside every minute. If work waits over five minutes, check `sudo deploy-admin.sh <environment> <stack> status`. Never start old workers while the site is closed.

**Power cut rehearsal (#2769).** Use an isolated disposable host with test data, a mail sink and a known good backup. From another machine record the commit, Docker version, UTC cut and boot times, HTTP status and health fields. Before each cut and again after boot, record each container's ID, state, start time and restart policy with `docker inspect --format '{{.Name}} {{.Id}} {{.State.Status}} {{.State.StartedAt}} {{.HostConfig.RestartPolicy.Name}}' "${stack}_worker" "${stack}_media-worker"`. Track each test job by a distinct synthetic ID. Save only the IDs, queue states and outcomes. Use the hypervisor's immediate power off in each case without a guest shutdown.

1. During a timer backup, wait for both workers to exit and queue one test mail and one picture. Confirm both jobs are waiting, both workers are exited with `always` and the site is open. Cut power and boot. Without starting containers by hand, verify both workers run, the mail arrives once, the picture is ready and `queue` returns to `ok`.
2. From a clean snapshot deploy a listed test migration with a long wait after its first schema change. Queue both jobs during the backup. Record the first schema change, HTTP 503, the maintenance note and both workers exited with `unless-stopped`, then cut power during that wait. After boot and before recovery, verify HTTP 503, the note and the same two exited containers with unchanged start times and policies. Verify both jobs are still unclaimed, neither handler ran, no mail arrived and no picture was produced. Use the recovery instructions below.

**A migration that removes, renames or narrows something (#2095).** The author of the migration names it in `backend/migrations/needs-maintenance.txt`, a project in `backend/migrations/<engine>/project/needs-maintenance.txt`: one migration per line, without `.php`. `bin/check/breaking-migrations.php` fails when a migration contains such a statement and is neither listed nor explained with a comment `// Harmless for the previous release: <reason>`. It runs with the quality check of the backend and reads only the file of the migration, so what a helper class removes stays the author's task. A line is never removed again, and neither is its migration: a deployment refuses a release that names one it does not have, or that lacks one that has run on the host.

Such a migration is new for a host when the running release does not have its file for the database of the stack. The list alone does not decide that: a release from before the lists has run these migrations as well, and it keeps its rollback and the way back. If one is new, the deployment does this after the backup:

1. It closes the site. Every visitor gets the 503 page.
2. It leaves the workers stopped, so that the old code does not work on the new schema in the background.
3. It migrates, switches and asks the new release from inside the Caddy container for its version and commit.
4. It opens the site and checks the public address as always.

The first deployment that brings this page cannot show it, because the running Caddy does not know it yet; the log says so. This is the only case, beside a Caddy that does not run at all, in which the migration starts without the page. If the running Caddy knows the page and it cannot be switched on, or if Caddy does not answer, the deployment stops before the migration and the former release goes on serving.

### After a failed breaking migration

From the moment such a migration has started, no older release is started any more, whatever fails. The site stays closed, the workers stay stopped, and the log ends with a box that says what happened. **Nothing runs out. Take your time.** Each attempt makes a backup, and no backup is removed while the site is closed; `status` shows how much space is free. There are two ways:

1. **Repeat (first choice).** If `.deploy-confirmations` exists, follow **Interrupted confirmation cleanup** below first. Start the deployment again: dev and stage by running the job again, production with a new run for the same tag. It continues from there. If the release itself is wrong, merge a fix and deploy the next release; it continues as well. Every release from now on must keep the migration and its line in `needs-maintenance.txt`. One without the file is refused, also a release that takes the whole change back. If a repair brings another migration of this kind, the releases after it need both.
2. **Restore the backup from before the migration** if you need the former release at once or a MariaDB migration stopped halfway. In the latter case choose this way because the first tables usually exist already and repeating the migration fails. What was entered after this backup is lost. Run `sudo deploy-admin.sh <stack> restore <backup>` on the host after reading [Put the backup back](operations.md#after-a-failed-migration-put-the-backup-back).

`sudo deploy-admin.sh <environment> <stack> status` shows this state at any time, with the name of the backup, and says so if the file is missing. Do not remove the page by hand: visitors would get errors.

### What the previous release has to cope with

The previous release therefore runs on the new schema from the migration to the switch, as it would after a rollback. Added tables, columns with a default and new rows do not disturb it. These cases need more than the deployment gives:

| Case | What happens to visitors | What to do |
| --- | --- | --- |
| A migration removes or renames something the previous release still uses | errors from the migration to the switch, and a rollback would not work either | expand and contract over two releases (R-94-06); if that is impossible, list the migration in `needs-maintenance.txt` and accept that there is no way back but the backup |
| Several releases are skipped, and one of them removes what the installed release uses | the same, unless the migration is listed: the page covers every listed migration that is new for this installation | read the upgrade notes of every release in between; deploy the releases one after the other if a removal is not listed |
| A migration moves data that the previous release can still change | changes made between the migration and the switch stay in the old place | deploy at a quiet time, or pause editing |

Before every migration, every environment runs `bash bin/backup.sh --runtime` in a one-off PHP container from `/var/www/html` (only a first deployment with SQLite adds `--if-database-exists`). A stopped database server is started before; a running one is not replaced. A missing script or failed backup stops the deploy before the migration, with the previous release untouched. The script verifies the archive, applies the [retention](operations.md#backup-before-every-migration-r-23-25-r-94-06) of the environment (production keeps every archive of the last 14 days, dev and stage the newest five) and prints its path in the `data` volume (directory 700, archives 600). To export a deploy archive for `bin/restore.sh` follow [operations.md](operations.md#restore-into-an-empty-isolated-stack-p40-e9) with `basic-dev_php` or `basic-stage_php` as source.

After the migrations every deployment runs `app:seed`, which creates only missing starter data and never overwrites edited values; a failing seed fails the deploy like a failed migration. Demo fixtures are an explicit operator action; CD and releases never import them (#739/#740).

**A commit that already runs is left alone (#2095).** The job ends green with `already running` and makes no backup. So nobody who holds the key can push older backups out by repeating a request. A request holds the lock of the stack for the moments of its check, and a real deployment waits up to a minute for it. After a change of the `.env`, or for a repair, an administrator repeats the deployment on the host: `sudo deploy-admin.sh <environment> <stack> again`. It first makes the files of the running release anew from the mirror, so a file that somebody changed there as root is right again. The job does not do that: it makes the files of a new release, and of a directory that these scripts did not create. Containers whose settings have not changed go on running. If a project mounts a file of the release into a container of its own, that container keeps the former file until it is created anew. A deployment that failed or was killed can always be repeated by the job. Hosts with an older set-up deploy the same commit again as before.

Except [after a breaking migration](#after-a-failed-breaking-migration), a failed backup, migration or seed leaves the running containers alone; after a migration or seed failure the script checks that the previous release still answers with its own version and says so. A startup or health failure after the switch restores the previous release and image tag and checks it again. Both exit non-zero. This way back changes neither the database nor the files and never puts a backup back: what visitors, editors and workers wrote while the new release ran, for a few minutes at most, stays. The previous release does not show what it does not know, can drop such fields when somebody saves the record, and moves jobs of a kind it does not know to the failed ones, where the next release can repeat them. Whoever puts a backup back by hand loses everything written since that backup. A first deployment has no candidate, so the failed stack is stopped and its volumes stay. A rerun reuses completed images for that SHA. An older SHA is refused by the origin rule even when retained: to restore earlier behavior, revert it on `develop` and [keep listed migrations](#go-back-to-the-previous-release). Retention protects the current and preceding release; cleanup removes only older release directories and unretained `sha-*` tags of this stack's images. Migrations follow expand/contract; rollback never runs down migrations.

**A cancelled job or a lost connection does not stop the deployment on the host.** The script writes into a file on the host, `<stack-dir>/logs/<time in UTC>-<commit>.log`, and the job only gets a copy. So it runs to its end: the release switches, or a failure is handled as always. The first line of the job names the file, `sudo tail -f` shows it, and the newest 20 stay. When the job was cancelled, look there before you start another deployment. To stop it, run on the host `sudo pkill -TERM -f '<stack-dir>/releases/.*/bin/deploy-host.sh'`. The script acts when its running step has ended: before the switch the running release stays, after it the previous one is restored. Send it once and wait. A second stop changes nothing: once the script goes back or closes the site it finishes that, and a release that has passed its check stays. Do not use `kill -9`. If it happened, or the server went down, start the same deployment again. Then look at `readlink <stack-dir>/current` and `docker compose -p <stack> ps`.

### Go back to the previous release

For a release that is healthy but broken in a way the health check does not see. A failed deployment needs none of this. The previous release and its images are still on the host. An administrator signs in there and runs:

```sh
sudo /usr/local/lib/example-deploy/deploy-admin.sh prod acme-prod back
```

It lists the releases that are still there, with version and date, asks for a number and then for the version as a confirmation. It offers only releases that `deploy-root.sh` created from the repository and that have already run here. Then it makes a backup, switches, checks the health and returns to the newer release if the old one does not answer. If the backup fails and it has to be now, add `--without-backup`.

**Updating the host for maintenance during recovery (#2757).** Repeat [step 2 of host setup](deploy-host-setup.md#step-2-install-the-scripts) before using `again` or `back`. Both commands need a retained deployment script that keeps the page until the public checks pass. They skip earlier scripts even when the running release understands both commands. This also applies after a kill that left `current` pointing at an older release. If no such script is available, the command stops before starting containers. Deploy a new release with this change through the pipeline.

**Interrupted confirmation cleanup.** Update the installed deployment wrappers and their libraries before the first release with fragment support. They block deployments, repeats and returns while the note exists, even when the running release predates the check. Status and backup restore remain available. A restore replaces the database, so leave the note in place. The restore removes it after the previous release passes health checks, the workers start and the current link switches. If recovery stops, fix the reported problem and repeat the same restore command.

Before switching containers or changing `current`, the host records the cleanup image in `.deploy-confirmations` in the stack directory. After health passes, the host checks all containers of the Compose project, including stopped ones. A service missing from the target or a one-off container blocks cleanup. Inspect the stack and retire those containers under the deployment lock before retrying. Keep any writers outside this project stopped through the switch and cleanup.

A successful cleanup or healthy automatic rollback before cleanup removes the note. Once cleanup starts, an error can mean that the database committed but the reply was lost. The host keeps the healthy replacement current if there was a previous release and leaves the note for recovery. If a first deployment fails before passing health checks, the host also removes the note after it successfully removes its own stack and the current link. A failed cleanup on the first deployment still requires recovery. While the note remains, the host refuses another deployment in either direction.

Keep deployments locked and stop all writers, including workers. Check the deployment log and image tag against the note. For `release <commit>`, run `php bin/console app:modules:clear-obsolete-confirmations` against the stack database in that commit's PHP image. For `legacy <commit>`, use the indicated departing image and add `--legacy-release`. If the switch was incomplete or the manifest is uncertain, use the fragment capable image with `--legacy-release` to invalidate all approvals and require fresh confirmation. The command can be repeated safely. Remove the note only after success, then repeat the deployment with the updated host script. Keep the note and investigate if cleanup fails.

**The schema and site content stay in place.** After health checks pass in either direction, the host runs `app:modules:clear-obsolete-confirmations` to forget approvals for missing privacy fragments. For a return to a release without fragment support it uses the departing image with `--legacy-release` to forget all approvals. The module switches and their timestamps stay in place. The command refuses if the newer release lists a migration in `needs-maintenance.txt` and the old one does not have its file; then only the backup from before that migration leads back. It asks the lists of all releases that are still on the host, so a line that was added later counts as well. It cannot see a removal that nobody listed. It also works for a release from before v3.9.0 that this set-up has deployed or taken over: the script of a newer release that is still on the host does the work then.

**A revert keeps the migration.** What has run on the database stays there, also when its file leaves the repository. So a revert of a release with a listed migration keeps the file of the migration and its line in `needs-maintenance.txt`. If the change of the schema itself has to go, a new migration takes it back. A release without the file is refused before anything is built or changed, on every environment, also after `develop` was reset.

**What can be lost when you go forward again.** A migration runs only once. If the newer release has already copied data to a new place, it does not copy again what people change in the old place while the older release runs. Example: `Version20261217120000` moved the module settings. Who goes back over it and changes a setting there finds the former value again after going forward. So go back for hours and not for weeks, and note what was changed.

The pipeline does not bring back the release that you left; it refuses this commit until the next one is released. That holds from the moment in which the older release takes over, also if the command then ends with an error or the server goes down. To go forward again by hand, run the command once more and choose the newer release.

## Stage deployment

`release.yml` rolls a version tag out to the configured stage stack (`basic-stage` in the starter) with the same scripts; a developer never deploys stage by hand. `bin/deploy.sh stage <sha> [--dry-run]` is refused ("stage is release.yml only"), dry run included, unless it runs in the Release workflow context (`GITHUB_ACTIONS=true`, `GITHUB_WORKFLOW=Release`, `GITHUB_REF=refs/tags/vX.Y.Z`) and the local tag resolves to exactly the deployed SHA. Stage uses `DEPLOY_BASSLAB_PATH_STAGE` (absolute, ending in `/<DEPLOY_STACK_STAGE>`) and `DEPLOY_BASSLAB_URL_STAGE` (HTTPS origin) next to the shared host, port, user and retention variables.

`bin/deploy-host.sh <base> <sha> <url> <keep> <version> <dev|stage|prod> <repository-url> <stack> <nginx-port> <caddy-port> <repository> [verified|back]` takes the stack and ports from the repository configuration and refuses a missing one, the starter's names outside `bassix/basic`, and a host `.env` that does not match. Stage requires `DOCKER_MODE=staging` in the host `.env`. It builds the images for the SHA (a completed build is reused, so a rerun converges), backs up, migrates, seeds, starts the stack and verifies page and `/api/health` with the stack's Caddy CA, which must report the tag version and commit. A failing step restores the previous release; the Gitea release is created only after success.

## Production (#2142)

A build-out deploys its production with `.gitea/workflows/production.yml` and the same scripts. The target is off until the repository sets `DEPLOY_ENABLED_PROD=true`, and it changes nothing for dev and stage. The [go-live runbook](go-live.md) covers what a pipeline cannot do (domain, certificate, mail, legal pages, acceptance) and stays the way for a host the pipeline cannot reach.

### From the tag to the live site

1. The release is tagged on `main` as `site-vX.Y.Z` ([Release of a project](build-out-guide.md#release-of-a-project)). Pushing the tag starts a run that says "waits for approval" and does nothing else.
2. A person listed in `DEPLOY_APPROVERS_PROD` opens **Actions > Production > Run workflow**, chooses the tag as the ref and types the tag name into the field. This is the approval. A branch, another tag form, another person or a different typed name is refused. An approval counts for one run: "Re-run" is refused, because it keeps the name of the approver whoever presses it. Start a new run instead. Starting a tag that already runs changes nothing.
3. The job runs `bin/deploy.sh prod <sha> --dry-run` before any secret is written. It checks the context, the approver, the typed name, every variable, that the tag names the commit and that the commit is on `main`.
4. The host fetches the commit and the project tags itself. Only the newest `site-vX.Y.Z` is deployed, only if it is the tag you approved, is annotated (`git tag -a`), is on `main` and contains the running release. An approved older tag ends red and changes nothing, also when both tags name the same commit, because a green "skipped" would look like success.
5. The host works in the [order of the steps](#manual-deployment-and-rollback) that every environment uses: build, backup, migration and base data while the previous release serves, then the switch and the health check. A failed health check restores the previous release. Demo sets are never loaded.
6. `/api/health` reports the whole tag as `version`, for example `site-v1.2.0`. The health check opens `/` and follows the redirect to the start page of the default language, so a site without English passes.

To go back at once, see [Go back to the previous release](#go-back-to-the-previous-release). To go back for good, revert on `main` and release the next patch tag. If the release brought a migration that is listed in `needs-maintenance.txt`, [keep the migration](#go-back-to-the-previous-release) in the revert. An older tag cannot be deployed over a newer one.

### Variables and secrets

Production shares nothing with dev and stage. A missing value is an error, there is no fallback to the `DEPLOY_BASSLAB_*` names.

| Name | Purpose |
| --- | --- |
| `DEPLOY_ENABLED_PROD` | exactly `true` switches the target on; set it last |
| `DEPLOY_APPROVERS_PROD` | logins that may approve, separated by commas, without spaces; empty approves nobody |
| `DEPLOY_HOST_PROD`, `DEPLOY_PORT_PROD`, `DEPLOY_USER_PROD` | SSH host, port and deployment account of the production host |
| `DEPLOY_PATH_PROD` | absolute stack directory, ends in the value of `DEPLOY_STACK_PROD` |
| `DEPLOY_STACK_PROD`, `DEPLOY_NGINX_PORT_PROD`, `DEPLOY_CADDY_PORT_PROD` | Compose project and image repository, and the two host ports |
| `DEPLOY_URL_PROD` | HTTPS origin of the stack's own Caddy for the health check, for example `https://127.0.0.1:30210`; not the public address behind an outer proxy, whose certificate comes from another authority |
| `DEPLOY_KEEP_PROD` | releases to keep, including current and previous; at least two |
| Secrets `DEPLOY_SSH_PRIVATE_KEY_PROD`, `DEPLOY_KNOWN_HOSTS_PROD` | SSH identity and host key of production; never the ones of dev and stage |

`DEPLOY_REPOSITORY_URL` and `DEPLOY_RUNS_ON` are the ones of the repository. The key works only with the present [host set-up](deploy-host-setup.md); the older ways do not exist for production.

### The host environment

Beside `APP_NAME`, `IMAGE_REPOSITORY` and the ports, which must equal the variables, the deployment asks for:

- `DOCKER_MODE=prod`, an HTTPS `APP_PUBLIC_BASE_URL` and real mail settings (`prod` has no mail catcher). To practise without a mail provider, start a mail catcher as a container outside the stack and point `MAILER_DSN` at it, as on the [trial server](setup/trial-server.md#a-stand-in-for-the-mail-provider).
- `APP_PUBLIC_BASE_URL` needs a name. An IP address does not work: no server name is sent for it, Caddy answers with the certificate of `CADDY_DEFAULT_SNI`, and the check of the public host at the end of the deployment fails. `DEPLOY_URL_PROD` and the `URL` in `prod.conf` are something else, the way on which the host asks itself, and stay `https://127.0.0.1:<caddy-port>`.
- `MAIL_FROM_ADDRESS` with an address of the project's own domain. Before backup, production runs `app:mail:check`. It refuses `example.com`, `example.org`, `example.net`, their subdomains and `.invalid` in the sender, bounce and reply addresses. `.test` gives a notice. Before backup the check reads the environment and any stored operator routing, even on a retry without a current release. Only an uninitialized database can defer the operator check until after seeding. A first deployment checks the final record again before startup. Replace reserved addresses in the running installation before deploying.
- For the first deployment set `MAIL_INITIAL_CONTACT_RECIPIENT` and `MAIL_INITIAL_SYSTEM_RECIPIENT` to one monitored mailbox each. Choose a trusted recipient for security notices. The first check requires both before backup. The seed stores these addresses in the operator record. After success clear both settings and manage the lists in Website owner. On an upgrade the check requires usable contact and system recipients in the record itself. Empty moderation uses contact.
- `MAIL_PERSONAS=0`. `bin/setup.sh --secrets-only` skips persona addresses and passwords in production even if the switch is on. Clear any old persona values yourself.
- `NGINX_HTTP_REDIRECT=auto`, so the published HTTP port redirects to HTTPS. The deployment refuses `off` even with a TLS terminator.
- `HSTS_POLICY`, see [operations](operations.md#behind-an-outer-tls-proxy). Empty means one year with all subdomains. The log names the host and the policy that browsers will keep.
- `CADDY_BIND`: empty keeps Caddy on the loopback address for an outer proxy on the same host. Set the address if the proxy runs elsewhere.
- `CADDY_SITE_ADDRESS`: empty, or the value of `.env.dist`, lets the deployment serve `localhost`, `127.0.0.1`, the host of `DEPLOY_URL_PROD` and the public host. A value of your own must contain all of them with port 8443, `127.0.0.1:8443` above all: the maintenance page goes off only when the new release answers there. Before setting the mark on a running Caddy that supports the page, the deployment checks this address. For a listed migration this happens before the migration.
- `NG_ALLOWED_HOSTS` with the public host and the host of `DEPLOY_URL_PROD`. The health check asks this stack for the start page of the public host as well, so a wrong value here or in `CADDY_SITE_ADDRESS` fails the deployment and not the first visitor.
- `BACKUP_TARGET` and `BACKUP_PUBLIC_KEY` for [the copy of the backup outside the host](operations.md#a-copy-outside-the-host-2626). On a new installation the deployment copies a fresh backup after migration and seeding. A required copy failure prevents activation. On an existing installation a required copy failure stops deployment before migration, and a listed migration gets a second backup after the upload. Without them the log says that the backup stays on this host only.
- `EDGE_*`: missing keys, and the values of `.env.dist`, get the block `172.30.252.0/29`. Another production on the same host needs a block of its own.

After the first success the file `.deploy-environment` in the stack directory says `prod`. From then on every dev or stage deployment into this directory is refused, whatever its variables say.

### Set it up once

1. **Production has a machine of its own.** The Compose files of a release run as root, so a commit that was merged into `develop` controls the whole machine on which dev runs. Next to it the project tag, the protected `main` and the approver would no longer count. The host therefore refuses production while it also has a dev or stage stack, and dev or stage beside a production, also beside one that somebody set up by hand without a `prod.conf`. If the stakeholder accepts this risk in writing, the line `PRODUCTION_SHARES_HOST=yes` in `prod.conf` allows it, and every deployment says so in its log.
   DevOps prepares the host: an account of its own, the scripts, `prod.conf`, the read credential, the stack directory, the `sudo` rule and the key ([host set-up](deploy-host-setup.md)).
2. DevOps writes the host `.env` with steps 5 and 6 of [the runbook](go-live.md#prepare-a-private-production-stack). The host has no checkout, so prepare the file on your own machine, in a private folder and never as the `.env` of a checkout. Every command of these steps takes its place from `DOCKER_ENV_FILE`:

   ```sh
   umask 077; mkdir -p ~/private; git fetch origin --tags
   git show site-v1.0.0:.env.dist > ~/private/acme-prod.env
   export DOCKER_ENV_FILE=~/private/acme-prod.env
   # edit the file: DOCKER_MODE=prod, name, ports, address, engine, mail, MAIL_FROM_ADDRESS, MAIL_PERSONAS=0, MAIL_INITIAL_CONTACT_RECIPIENT, MAIL_INITIAL_SYSTEM_RECIPIENT
   bin/setup.sh --secrets-only
   bin/env-check.sh "$DOCKER_ENV_FILE"
   ```

   Give `MEDIA_VOLUME_PATH` and `MAIL_VOLUME_PATH` as absolute paths of the host. Copy the file as `.env` with mode 600 into the stack directory and remove it from your machine.
3. The owner of the repository protects the tag pattern `site-v*` so that only the approvers can create it, next to the protected `main`. **This is a condition for go-live.** The approval in the workflow is organisational only: a person who may push any branch can write a workflow that reads the repository's secrets ([ci.md](ci.md#runner-scopes-and-the-build-out-boundary-1059)). The protected tag, the protected `main` and the checks on the host hold against that. Check it with a login that may not approve: pushing a tag `site-v0.0.1` must be refused.
4. The Product Owner sets the variables and the credential owner the two secrets, `DEPLOY_ENABLED_PROD` last.
5. Deploy the first tag while the outer proxy still keeps visitors away. Then create the first administrator. Before the first visitor enter the site name and the operator data with the addresses for the notifications ([go-live](go-live.md#verify-mail-and-content), number 1): verify both initial recipients and set the moderation list if it differs from contact. Then follow the checks of the runbook. Its commands (`make exec`, `make demo`, `bin/backup.sh`) run on the host in the release that serves, as root, because the `.env` of the stack belongs to root. It lies one level above the release, so name it first, in every new terminal:

   ```sh
   sudo -i
   cd <stack directory>/current
   export DOCKER_ENV_FILE=<stack directory>/.env
   ```

   Without the last line they stop with `environment file not found`. Do not create the file they ask for: a second `.env` in the release belongs to another stack.

   For practice without a public name take one that ends in `.test` and add it to `/etc/hosts` of the host, so that `curl` there finds it: `printf '%s\n' '<address of the host> acme.test' >> /etc/hosts`. The deployment itself does not need this line.

### Adopt a stack that was set up by hand

A production that was built with the runbook has containers but no release of the pipeline. The deployment refuses it: a failed "first" deployment stops its stack, and that must not happen to a live site. (On dev and stage it goes on and takes such containers over when the new release has passed its check. If it fails, it removes none of them.) Give the pipeline the running release as its previous one. Its commit must be tagged and on `main`. Do the [host set-up](deploy-host-setup.md) with the `.env` of the running stack (`MEDIA_VOLUME_PATH` and `MAIL_VOLUME_PATH` as absolute paths, because relative ones now start at the stack directory). Then, as an administrator on the host:

```sh
commit=<full commit of the running tag>; stack=<stack>; base=<stack directory>
for service in php nginx node; do
  sudo docker tag "$(sudo docker inspect --format '{{.Image}}' "${stack}_$service")" "$stack/$service:sha-$(printf %.12s "$commit")"
done
sudo ln -s "$base/releases/$commit" "$base/current"
```

The link points to a directory that does not exist yet. The next deployment creates it from the repository and takes the version from the tag.

Check that `/api/health` reports this tag and commit; a rollback expects both. Then deploy the next tag through the pipeline.

## Security

The deploy key can only ask the host for a deployment; the host fetches and verifies the commit itself ([deploy-host-setup.md](deploy-host-setup.md), R-95-90, R-95-92). An older host works for dev and stage until v4.0.0, with a warning. The deploy key stays in the job container and the host `.env` is never uploaded or printed. Restricted arguments, project and port guards and pinned host keys limit SSH redirection and remote shell injection. `bin/tests/deploy.test.sh` (`bin/tests/run.sh deploy`) covers secrets absent from logs (R-95-36/37) and target guards, rollback and unchanged host environment (R-14-10/11). `image-scan` before the deploy (R-14-19) is a follow-up issue; no registry is used.
