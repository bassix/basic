# Tests and OpenAPI

PHPUnit's bootstrap runs the selected engine's migrations once before DAMA starts per-test transactions and never drops the database; use a dedicated test database. SQLite defaults to `backend/var/test.db`; `composer test:compat` requires `DB=mariadb|postgres` and a matching `DATABASE_URL` and refuses SQLite. Migration/schema parity, seed preservation, HTTP headers and the lock store are exercised on all three engines. Media migrations are covered by `MediaMigrationTest` and `MediaFollowupsTest` (all engines via `test:compat`) and `media-restore.test.sh` (real SQLite round trip).

Export the contract after any endpoint change. Encoding the full schema can exceed the PHP default of 128 MB. Give only the export command the same 512 MB as PHPUnit.

```sh
cd backend
php -d memory_limit=512M bin/console api:openapi:export --output=../docs/api/openapi.json
```

`OpenApiTest::testCommittedOpenApiMatchesAFreshExport` compares the committed document with a fresh export. A build-out (it has a `.starter.lock`) cannot change the starter file when its contact form extension adds fields to the schema, so it commits its own export, a build-out path, and the test compares against that file (red when it is missing or stale):

```sh
cd backend
php -d memory_limit=512M bin/console api:openapi:export --output=../docs/project/api/openapi.json
```

Automatic ETags are disabled globally; cacheable endpoints declare them explicitly. The shared Problem-JSON listener runs before API Platform so debug mode cannot expose traces; future validation endpoints must add safe `violations`.
