---
name: docker
description: Docker Compose rules for basic - one Compose file per service, production-ready with a dev overlay, networks, health checks, read-only roots, secrets in .env, bin/docker-up.sh modes, port blocks, with the enforcing test per rule, and cleaning up what a task started. Use when adding or changing a docker-compose*.yml, a Dockerfile under docker/, .env.dist, bin/docker-*.sh, when a stack does not start or is unhealthy, or when a task started containers of its own. Not for application code (see backend, frontend) or deployment (docs/cd.md).
---

# docker

Reference: `docs/docker.md` (stack, TLS, mail sink, media) and `docs/operations.md` (ports, modes, services). Check the daemon first (`docker info`). Run Compose through `make` or `bin/docker-*.sh`, never a bare `docker compose`: the base file declares no services, only the scripts know which files belong together.

## Rules (enforcing test: `bin/tests/compose-stack.test.sh` unless noted)

- One file per service, `docker-compose.<service>.yml`, production-ready as it stands: pinned image, health check, restart policy, bounded logs, memory limit. `docker-compose.<service>.dev.yml` adds only development extras. `docker-compose.yaml` holds only networks, volumes and shared anchors.
- File selection exists only in `bin/docker-list.sh` (`bin/tests/docker-list.test.sh`); never list files elsewhere.
- Every service has a health check, a restart policy and `json-file` logging (`max-size: 10m`, `max-file: 5`); dependencies use `condition: service_healthy`.
- Core services run `read_only: true` with sized `tmpfs` or named volumes for writable paths, `cap_drop: [ALL]`, `no-new-privileges:true`. Exceptions are explicit `cap_add` lists with a comment.
- External images carry tag plus digest (`image: mariadb:11.4.13@sha256:...`), also in Dockerfile `FROM` and `COPY --from`; record them in `docs/versions.md` (`docker buildx imagetools inspect <image>:<tag>`).
- Required values are `${VAR:?required}`; no default for a secret. Host ports bind to `127.0.0.1` (`*_BIND`); dev ports are published only by `.dev.yml` files and follow the port scheme.
- Networks: `internal` for service-to-service traffic; `external` only for services that need egress or a published port; `edge` joins only Caddy and nginx on a fixed subnet (`EDGE_*`) so nginx trusts `X-Forwarded-For` from Caddy alone; `media-internal` is `internal: true`. Databases and php-fpm are never published in prod.
- Configuration comes from environment variables, state from named volumes or ignored `docker-data/`; the `media` volume is `noexec,nosuid`.

## Environment and secrets

- `.env.dist` is the template with placeholders only; `.env` (ignored) has the same keys in the same order (`bin/env-check.sh`, `bin/tests/env-sync.test.sh`). Never commit values, print `.env` or `source` it; `bin/_project.sh` reads single keys.
- `make setup` creates `.env` and fills empty secrets without displaying them. A new variable goes into `.env.dist` (own comment line, no inline comments) and the Compose file that uses it.

## Modes (`bin/docker-list.sh`, `DOCKER_MODE` or `--mode`)

`prod` (default: base, php, worker, nginx, node, caddy plus the database file for `DB=mariadb|postgres`), `staging` (prod plus smtp4dev), `dev` (all `*.dev.yml`, both databases, mail sink; Adminer and phpMyAdmin with `--with-tools`), `minimal` (databases and mail sink for native work), `e2e` (needs `docker-compose.e2e.yaml`, absent). Flags of `bin/docker-up.sh` / `make up ARGS="..."`: `--mode`, `--db`, `--env-file`, `--with-tools`, `--without caddy`. Inspect a selection: `bin/docker-list.sh --mode dev --files|--services|--compose-args`.

## Ports

Dev block 102xx, stage 202xx; the table is in `docs/operations.md`. A new port takes the next free ending in its block, a variable in `.env.dist` and a table entry; `compose-stack.test.sh` checks the scheme and loopback binding. A second stack on one host also needs its own `EDGE_*` block.

## Commands

`make setup`, `make up`, `make dev` (builds, installs dependencies, waits up to 180 s for health), `make ps`, `make logs ARGS="php"`, `make build`, `make exec ARGS="<service> <command>"`, `make migrate`, `make seed`, `make down` (keeps volumes; `ARGS="--volumes"` removes named volumes only), `make caddy-trust`. Without Docker: `make dev-native`.

Clean up what your task started (#1355): stop a stack you started with `make down`, remove your temporary containers and the images you built for a test, and name what is left in your report. Leave another lane's running stack alone, and never remove a data volume or `docker-data/` on a guess: look first (`docker volume inspect`), then ask.

Validation without a daemon: `bin/tests/run.sh docker-list env-sync compose-stack docker-scripts`; all self-tests: `bash bin/tests/run.sh` (part of `make check`, job `scripts`).

## Common failures

- `required variable ... missing a value` or `environment file not found`: run `make setup`; never paste values into Compose files.
- `docker compose ps` shows nothing: use `make ps`.
- "Read-only file system": add a sized `tmpfs` or named volume for that path; do not remove `read_only`.
- `unhealthy` or `--wait` timeout: `make ps`, `make logs ARGS="<service>"`, check the health command, the `depends_on` chain and `start_period`.
- `port is already allocated`: stop the other stack (`make down`, `make dev-native-stop`) or pick another port of your block.
- `Pool overlaps`: a second stack reuses `EDGE_SUBNET`; give it another block.
- Digest test fails: pin tag plus digest and update `docs/versions.md`.
- `refusing: not the basic checkout` on `make down ARGS="--volumes"`: run from the project root with the right `.env`.
- TLS warning on `https://localhost:10210`: `make caddy-trust`; trusting the CA in the browser is the human's step.
