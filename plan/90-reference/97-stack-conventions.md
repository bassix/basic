# 97 · Stack conventions (Reference)

This file points to the configuration files that enforce the stack and quality rules of this repository; the files are the source of truth, and versions are fixed in `docs/versions.md` (no new dependency without the Product Owner's decision). The skills `backend`, `frontend` and `docker` under `.agents/skills/<name>/SKILL.md` condense the rules for daily work.

`make check` runs every area below without Docker and without network (`bin/check/run.sh`); `make check-audit` adds the network-dependent audits.

## Backend (`backend/`)

| File | Enforces |
|---|---|
| `phpstan.dist.neon` | PHPStan level 8 with the strict, Doctrine, Symfony and deprecation rules, PHP 8.5; no baseline, no ignored errors |
| `.php-cs-fixer.dist.php` | `@PER-CS2x0` and `@Symfony`, `declare_strict_types`, `strict_comparison`, risky rules allowed |
| `phpunit.dist.xml` | Suites Unit, Integration, Functional and Architecture; fails on deprecations, notices, warnings, skipped, incomplete, risky tests and empty suites |
| `deptrac.yaml` | Layers Presentation, Application, Domain, Infrastructure per context; Core never uses Project (R-11-06) |
| `rector.php` | PHP 8.5, dead code, code quality and type declarations, checked in `composer lint` |
| `composer.json` | Scripts `lint`, `analyse`, `deptrac`, `cs:check`, `cs:fix`, `fix`, `test`, `test:compat`, `check` |

Architecture: `plan/90-reference/92-architecture.md`. Skill: `.agents/skills/backend/SKILL.md`.

### Migrations

`MigrationMemory` bounds Doctrine Migrations 3.9's retained state at each version boundary. Real executions replace
the unused result schema snapshot with an empty schema; SQL, status, timing and migration metadata remain available.
Dry runs preserve their schema snapshots because the next version uses them. Query/backtrace profiler history is
cleared between versions in both modes; normal HTTP profiling is unchanged. This keeps fresh installs within the
default 128 MiB CLI limit without changing migration SQL or raising the memory limit.

Per engine one file per version under `backend/migrations/{mariadb,postgresql,sqlite}/{core,project}/`; version numbers, class names, directories and the order (Core before Project) never change for an executed version. `bin/backup.sh` precedes every deploy that carries a migration.

| Case | Way |
|---|---|
| Ordinary structure change (create or drop a table, add or drop a column or index) | Schema API: the class extends `SchemaMigration` (`backend/src/Core/Shared/Infrastructure/Persistence/SchemaMigration.php`) and calls `$this->applySchema($schema, $schema->edit()->...->create())`; the helper emits the platform statements through `addSql()` in call order. |
| Backfill in the same version | `addSql()` after `applySchema()`. |
| Statistics cleanup in version 20261228215932 (#2972) | Exception to `addSql()`: Doctrine retains every queued query and its parameters. `StreamingMigration` executes parameterized statements directly inside the migration transaction and releases profiler history after each 200 row page. A dry run counts the statements without executing or printing them. The released version 20261223180000 still queues its SQL. A missing table is reported as unavailable. |
| Anything else (tables outside `$schema`, `IF NOT EXISTS`, a column default dropped again in one version, data-only changes, statements the comparator cannot express) | Plain SQL in `addSql()`; every such statement carries a `// SQL: <reason>` comment. |

Rules: only non-deprecated DBAL 4.5 calls (`Schema::edit()`, `Table::editor()`, `Column::editor()`, `Index::editor()`; never `createTable`, `addColumn`, `setPrimaryKey` and similar mutators); PHPStan analyses `migrations/`, so a deprecated call fails `composer analyse`. Engine options go on the editor (MariaDB `charset`, `collation`, `engine`), the platform guard (`abortIf`) stays in every file. A rewritten executed version is proved against the old chain on throwaway databases on all three engines (same schema on an empty database, an intermediate state with data continues, a migrated installation reports up to date with the same executed count, `down()` with data and up again).

Known limits: `migrate --dry-run` over several pending schema-API versions that depend on each other fails because doctrine/migrations 3.9 forwards the unchanged schema; real runs and a dry run of one version are not affected. Preview a chain on a disposable database copy, never with `migrate --write-sql`, which in 3.9.8 executes the migrations before it writes their SQL. The deliberate `utf8mb4_bin` collation of `app_user.email` on MariaDB is not part of the XML mapping and is pinned by `UsersTest::testTheMigratedTableMatchesTheXmlMapping`; a migration written from `doctrine:migrations:diff` or `schema:update` output must drop the `ALTER TABLE app_user CHANGE email ...` statement on MariaDB.

## Frontend (`frontend/`)

| File | Enforces |
|---|---|
| `eslint.config.mjs` | Typed ESLint with angular-eslint, import boundaries, no hand-written `/api` literals, no browser globals in shared SSR code, no Tailwind utilities in templates |
| `biome.json`, `.prettierrc` | Formatting: Biome for TypeScript, Prettier for HTML, SCSS, JSON and Markdown |
| `.stylelintrc.json` | Component stylesheets contain `@apply` only; arbitrary `@apply` values are rejected by `bin/tests/no-arbitrary-apply.sh` |
| `jest.config.mjs` | Unit tests with jest-preset-angular, one workspace project |
| `e2e/playwright.config.ts` | Browser smoke tests against a running stack |
| `package.json` | Scripts `lint`, `lint:styles`, `format:check`, `test`, `check`, `e2e`, `tokens:build`; Yarn 4 through Corepack (`.yarnrc.yml`) |

Design layers and tokens: `plan/90-reference/93-design-system.md`. Skill: `.agents/skills/frontend/SKILL.md`. Deviations and rationale: `docs/quality-tooling.md`.

## Docker (`docker-compose*.yml`, `docker/`)

| File | Enforces |
|---|---|
| `docker-compose.yaml` | Networks, volumes and reference values only |
| `docker-compose.<service>.yml` and `.dev.yml` | Production-ready defaults per service; development extras in the overlay; read-only containers where the service allows it, dropped capabilities, `no-new-privileges`, required values as `${VAR:?required}`, external images pinned by digest |
| `bin/docker-list.sh` | The only place that selects Compose files (`--mode`, `--db`, `--with-tools`, `--with-worker`) |
| `docker/**` | Dockerfiles, nginx includes, Caddyfile and database init scripts |

Operations: `docs/operations.md`, `docs/docker.md`. Skill: `.agents/skills/docker/SKILL.md`.

## Scripts (`bin/`)

Bash scripts source `bin/_base.sh`, `bin/_project.sh` (environment reader that never sources or evaluates values) and `bin/_docker.sh`. Each has a self-test under `bin/tests/*.test.sh`, run with `bash bin/tests/run.sh`. `bin/check/<job>.sh` implement the jobs of `make check`.

## CI (`.gitea/`)

`workflows/ci.yml` runs on pull requests to `develop` and `main` and nightly (a full run) and manually; `workflows/cd.yml` deploys `develop` to the development host. `scripts/*.sh` hold the setup, install and retry helpers. Details and deliberate choices: `docs/ci.md`, `docs/cd.md`; requirements: `plan/10-foundation/14-pipeline.md`.
