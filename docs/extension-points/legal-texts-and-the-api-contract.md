# Legal texts and the API contract

Place legal replacements in `content/project/legal/<locale>/<slug>.md`, with optional project
`labels.json`. Starter render and canary tests select the shipped templates, so a replacement is
not required to reproduce their rows. A project tests its own disclosures through `/api/legal/…`
in `backend/tests/Project/`. When adapting the shipped templates, retain the placeholder rows for
the disclosures still used; empty values remove their rows automatically. See the
[legal template rules](../legal-templates.md#starter-tests-and-project-overrides).

Initialization copies the release's exported `docs/api/openapi.json` to
`docs/project/api/openapi.json`: a pristine build-out has the same schema and needs no installed
backend dependencies for this seed. `OpenApiTest` still compares the project file with a fresh
export, even without project routes. After adding backend extensions or updating the starter,
export and commit the effective project contract from `backend/`:

```sh
php -d memory_limit=512M bin/console api:openapi:export --env=test --output=../docs/project/api/openapi.json
```

Existing build-outs missing that file use the same command once. The starter export remains
owned by the starter.
