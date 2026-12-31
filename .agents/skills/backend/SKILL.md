---
name: backend
description: Backend rules for basic - PHP 8.5, Symfony 8.1, API Platform 4.4, Doctrine ORM 3 on MariaDB/PostgreSQL/SQLite, Messenger, PHPUnit, with the enforcing file and check command per rule. Use when writing or reviewing anything under backend/ (entities, API resources, providers/processors, migrations, validators, mail, tests) or when a backend check is red. Not for frontend, design or Docker.
---

# backend

Architecture: `plan/90-reference/92-architecture.md`. Stack conventions and migration policy: `plan/90-reference/97-stack-conventions.md`. Versions: `docs/versions.md`. Tool settings: `docs/quality-tooling.md`. Security: skill `security`. If a rule and its enforcing file disagree, the file wins. Run composer in `backend/` after `composer install` (in your own worktree, never a borrowed `vendor`). Before adding a port, handler or helper, look for the existing one: `bin/graphify.sh query "<Symbol>"` (skill `graphify`), literal text with `rg`.

## Rules (enforcing file)

- `declare(strict_types=1);` in every PHP file; PER-CS 2.0 + Symfony style (`backend/.php-cs-fixer.dist.php`).
- Fully typed: PHPStan level 8 with strict rules, empty `ignoreErrors`, no `@phpstan-ignore` (`backend/phpstan.dist.neon`). Rector keeps code modern (`backend/rector.php`).
- Layers Domain, Application, Infrastructure, Presentation; Domain uses no vendor namespace; Core never imports `App\Project` (`backend/deptrac.yaml`, proved by `backend/tests/Architecture/DeptracGateTest.php` and `CoreIndependenceTest.php`). Fix a violation with a port in Application, never by widening a rule.
- Doctrine mapping is XML, one `<Entity>.orm.xml` per entity under `src/Core/<Context>/Infrastructure/Persistence/Mapping/`; a new context needs its own `mappings:` entry (`backend/config/packages/doctrine.yaml`). Domain classes carry no Doctrine or framework attributes.
- Tests must assert; deprecations, risky, skipped and empty suites fail (`backend/phpunit.dist.xml`). DAMA rolls back every test.
- Container, YAML, Twig and mapping stay valid (`lint` script in `backend/composer.json`). HTML Twig formatting uses the existing frontend Prettier command with its Twig parser; see `docs/quality-tooling.md` for whitespace preservation and the explicit formatting exclusions.
- Licences stay on the allowlist; no new package without the Product Owner (`bin/check/license-check.sh`).

## Commands

In `backend/`: `composer lint` (cs, PHPStan, deptrac, lint, schema validate, Rector dry run), `composer fix` (cs:fix plus Rector; review the diff), `composer analyse` (use it instead of calling PHPStan directly, it warms the test container), `composer test` (SQLite), `composer test:compat` (needs `DB=mariadb|postgres` and `DATABASE_URL`), `composer check`. Single run: `vendor/bin/phpunit --filter <Name>`.

From the root: `make check-fast` (changed PHP files, seconds), `make check` (full jobs of touched areas, `bin/check/backend-quality.sh`, `bin/check/backend-test.sh`), `make check-audit`, `make migrate`, `make seed` (explicit, never automatic).

Common reds: a `cs:check` diff means `composer cs:fix`; missing types need real types, no ignores; "Risky / no assertions" needs a concrete assertion; `backend/vendor is missing` needs `composer install`; "Test schema migrations failed" in `tests/bootstrap.php` means a migration is broken for the selected engine; a `doctrine:schema:validate` error means the `*.orm.xml` or the `mappings:` entry does not match.

## Structure

- `src/Core/<Context>/{Domain,Application,Infrastructure,Presentation}`; `src/Project/` belongs to the build-out. Value objects for Uuid (v7), Locale, Slug, EmailAddress, PhoneNumber. Time via `Shared\Application\Clock`, randomness via `RandomPicker`, deterministic in tests (`tests/Support/FixedClock.php`).
- Contexts talk through application ports; domain events via Messenger. Mail: other contexts hand a `NotificationRequest` to `MailDispatcher` inside their transaction; mail templates under `templates/core/mail/*.{lang}.html.twig` with a text alternative, `templates/project/` overrides by name.
- Modules: definition, registry, gate, id constants and where module-owned classes live follow the [module pattern](../../../plan/90-reference/92-architecture.md#module-pattern-2393).
- Mail layout is one design: an HTML mail extends `templates/core/mail/base.html.twig`, fills its `content` block and takes header, footer, button and salutation from `_partials/`; colours and fonts come from `design/tokens.email.json` through `mail.*` (`MailMessageBuilder`), never as literals in a leaf template. A new mail layout needs a design spec; a change inside the existing layout reuses its patterns (skills `design-spec`, `webdesign`).
- Uploads and converted files never in the repository or the DB (binary-file rule in `plan/00-way-of-working.md`, Technology rules); converters behind `MediaConverterInterface` with fixed arguments and no network; always re-encode rasters.
- Messenger transport `doctrine://default`; `worker` consumes `async scheduler_default`, `media-worker` consumes `media` without internet.

## API Platform

- No entities as resources: DTOs in `Presentation/Api/Resource/` with `#[ApiResource]`, read through a state provider calling a query handler, write through a state processor calling a command handler; collections return `items`, `total`, `page`, `pages`, with sorting and filters as query parameters in the OpenAPI (R-37-03); a list that can grow is paged on the server, because the admin list pattern relies on it.
- Errors are RFC 9457 `application/problem+json` (`ProblemJsonListener`): 422 with `violations`, 429 with `Retry-After`, never stack traces. Public endpoints return only published data.
- Cache headers: `public, max-age=60` + `ETag` for public read endpoints, `no-store` for `/api/admin/*`, `/api/me` and form tokens (`EtagListener`, `NoStoreListener`); one header test per endpoint.
- After any endpoint change: `php -d memory_limit=512M bin/console api:openapi:export --output=../docs/api/openapi.json` (`docs/api/README.md`); every endpoint has a request in a `.http` file under `docs/api/http/` that `bin/http-check.sh` names (`bin/tests/http-collection.test.sh`).

## Doctrine, three engines

- Portable types only: `uuid`, `string`, `text`, `integer`, `smallint`, `boolean`, `datetime_immutable`, `json`. No `jsonb`, native enums, engine-specific DQL or native SQL outside migrations; identifiers `snake_case`, at most 30 characters; locks via `symfony/lock`, never `FOR UPDATE`.
- Raw DBAL queries and engine-sensitive values, especially booleans, need explicit typed parameter bindings; do not rely on SQLite coercion. PR CI into `develop` tests SQLite only, so run affected tests locally on both MariaDB and PostgreSQL (`composer test:compat`) before handing off such changes.
- `DB=mariadb|postgres|sqlite` selects the engine and the folder `migrations/{mariadb,postgresql,sqlite}/{core,project}/` (`config/packages/doctrine_migrations.yaml`); a schema change needs one migration per engine; Core runs before Project.
- Ordinary structure changes extend `App\Core\Shared\Infrastructure\Persistence\SchemaMigration` and use `$this->applySchema($schema, $schema->edit()->...->create())`, never the deprecated `Schema`/`Table` mutators (PHPStan checks `migrations/`). Other statements stay SQL in `addSql()` with a `// SQL: <reason>` comment. Executed versions are never renamed and an executed `up()` never changes its resulting schema. Preview a chain on a disposable database copy, never with `--write-sql`. Never take the `app_user.email` collation `ALTER` of a generated diff into a migration.

## Tests

Suites `Unit`, `Integration`, `Functional`, `Architecture` under `tests/<Suite>/<Context>/`, helpers in `tests/Support/`. Functional tests extend `ApiTestCase` on SQLite; the MariaDB/PostgreSQL compat matrix runs on schedule, manual runs and PRs to `main`, not PRs to `develop` (`.gitea/workflows/ci.yml`). Per endpoint: happy path, 401/403, 422, visibility. Mail via `MailerAssertionsTrait`.
