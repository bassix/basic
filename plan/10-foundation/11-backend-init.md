# 11 · Backend foundation

This file states the binding requirements of the Symfony backend scaffold, its structure and its quality tooling.

## Requirements

- **R-11-01** `docs/versions.md` MUST list every main dependency (package, exact version, license, reason, documentation link); a dependency outside the matrix needs a Product Owner decision. If a version is unavailable or incompatible, stop and report.
- **R-11-02** Agents work from the documentation of the version in use (link in `docs/versions.md`), not from memory.
- **R-11-04** The package set is the one in `backend/composer.json` and `docs/versions.md`; `deptrac/deptrac` ^4.7 replaces the abandoned vendor package.
- **R-11-05** Structure: `src/Core/<Context>/{Domain,Application,Infrastructure,Presentation}`, `src/Project/`, `config/project/`, `templates/{core,project}/`, `migrations/{mariadb,postgresql,sqlite}/{core,project}/`; autoload `App\Core\` and `App\Project\` (details: `plan/90-reference/92-architecture.md`).
- **R-11-06** Deptrac enforces contexts and layers; `App\Project\*` may use `App\Core\*`, `App\Core\*` MUST NOT use `App\Project\*`.
- **R-11-07** Twig loads `templates/project` before `templates/core`; `config/project/*.yaml` is loaded after the Core files.
- **R-11-08** `.env.test` uses SQLite; `DATABASE_URL` otherwise comes only from the environment; `doctrine_migrations.yaml` takes both directories per engine via `%env(DB)%`.
- **R-11-09** The quality rules are binding and live in `phpstan.dist.neon` (level 8, strict, doctrine, symfony, deprecation rules, empty `ignoreErrors`), `.php-cs-fixer.dist.php`, `phpunit.dist.xml` (suites `Unit`, `Integration`, `Functional`, `Architecture`) and `.editorconfig`; deviations are justified in `docs/quality-tooling.md`.
- **R-11-10** Composer scripts: `lint`, `fix`, `test`, `test:compat`, `check`, plus `cs:check`, `cs:fix`, `analyse`, `deptrac`, `rector:check`.
- **R-11-11** `GET /api/health` is an API Platform resource without an entity in `Core/Shared/Presentation/Api/`, returns `{ status, version, database }` (`degraded` instead of `failed` for an unconfigured or paused mail account) and errors as problem JSON (RFC 9457).
- **R-11-12** `bin/check/backend-quality.sh` and `bin/check/backend-test.sh` call exactly the Composer scripts; CI jobs call the same scripts; `make doctor` checks the PHP extensions `pdo_sqlite`, `intl`, `gd`, `sodium` and `imap`.

## Acceptance

- **AK-11-01** `composer lint` and `composer test` are green; `GET /api/health` returns 200 `application/json`; `make check` is green.
- **AK-11-02** `deptrac` reports the Project to Core rule as present (a test violation is detected).
