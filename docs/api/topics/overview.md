# Overview

This document describes the public and admin API contracts of the backend, its seeding and persistence patterns, and the tests that guard them. The API can be tried endpoint by endpoint with the collection in [`http/`](../http/README.md).

Customer administration reads use `customers.read` plus `admin.access`: `GET /api/admin/customers`
always returns `items`, `total`, `page`, `pages`, `size` and state `counts`; its default size is 25.
`GET /api/admin/customers/{id}` returns private facts for customer and mixed accounts only.
`GET /api/admin/customers/{id}/export` streams the slice 3 account allowlist as a JSON attachment.
These access-request routes remain authorised while the module is off for holders of the erasure permission.
All three are `no-store`; the export also sends `nosniff`. See [Customer account](../../customer-account.md#customer-administration-read-api).
The [customer administration API](../customer-administration.md) documents single/bulk mutations, invitation
conflicts, the confirmed module switch, row revisions, mail, erasure and restore replay.

`bin/http-check.sh stage` runs the full collection and prints passed/failed case names and counts for `[smoke]`, `[write]`, `[negative]`, `[budget]` and `[replay]`; run one group with its named request sections ([prerequisites](../http/README.md#groups)). Writes read back controlled changes and restore mutable values; runs also create QA accounts and a contact request. Only `[budget]` probes may accept 429. Empty results or any failed case fail the runner.

`GET /api/health` returns `status`, `version`, `commit`, `database` and `queue` (`ok`, or `degraded` when queued mail intents reached the queue budget; HTTP 200 stays, see `docs/operations.md`). Deployment embeds the version and the 12-character commit SHA in the PHP image; native development defaults both to `dev`.

`GET /api/admin/schedule` (`modules.read`, `no-store`) returns `{running, lastRun, jobs: [{name, every, lastRun, state}]}` for the jobs that run by time: `name` the class as in the log, `every` in seconds, `lastRun` null while no run is known, `state` one of `ok`, `waiting`, `late`, `never` and `failed`. `running` tells whether any of them came in the last minutes. `/api/health` does not mention them (#3055).

`GET /api/greeting` returns `{ "name": "…" }` (1–12 Unicode characters) chosen from the stored international first names, `Cache-Control: no-store, private`, no ETag; an empty list returns a generic RFC 9457 404.
