# Usage statistics (Insights)

Cookieless, aggregate-only visit statistics for the admin dashboard (issue 973; contract: [`plan/30-features/34-insights.md`](../plan/30-features/34-insights.md), rules R-95-80..86 in [`security.md`](security.md)). What this release builds is the visit counting. Error groups, Web Vitals, CSP reports, a queue, complete lists and the CSV export of the plan are not built.

## On by default

The Statistics module is on by default (`statistics: { default: true }` in `backend/config/modules.yaml`), and counting follows the module. A stack without stored module state starts counting. An administrator switches it on or off on the **Statistics** card in **Modules**. Both directions ask for confirmation, and switching on reminds the administrator to check the privacy policy first. The operator makes the legal assessment; the template promises neither anonymity nor exemption from consent. The retention and the privacy signal are set in **Statistics › Settings**.

After switching off, the next telemetry request answers 404 and the website stops sending after its next page load. **Switching off deletes nothing.** The stored numbers remain available when the module is switched on again; scheduled retention continues to fold and remove older days.

The switch is `PUT /api/admin/modules/statistics` with `{"active":true,"confirmed":true}`. A Security PUT that tries to change `usage.enabled` is refused with 422 and code `module_command_required`. The settings PUT requires request-only `confirmPrivacySignals: true` when turning privacy-signal respect off. Missing acknowledgement returns 422 `validation` with code `confirmation_required`, and the whole area stays unchanged. The browser sends the member only from its confirmation dialog.

While the module is on, the dashboard shows the **Website usage** tile to accounts with `insights.visitors`; nobody else requests the summary. While it is off, there is no tile, `/statistics` says that the module is off, and it is switched on again in **Modules**.

## Page and tile

`frontend/libs/core/contexts/statistics/admin/` holds the page **Statistics** (`statistics-page`) and the tile (`statistics-tile`). Both read the same summary through `UsageFeed` and form their figures with the pure functions of `usage-figures.ts`, so they cannot disagree.

- The range starts with 30 days. A longer range can be chosen once it shows more than the shorter one: 30 days from the eighth counted day, 90 days from the 31st. The legend of the chart names the day of the next one, because a disabled button takes neither the focus nor a tap. A younger website starts with seven days.
- While another range loads, the figures of the last one stay in place at reduced opacity. If it cannot be loaded, they stay as well, the choice goes back to their range and a card above them says what failed, with the HTTP status and **Try again**. Every failure and every new period is announced; after a successful retry the focus moves to the figures. A shorter list keeps the height of five lines. Nothing on the page moves.
- Each change compares the full days of the range, without today, with `previous`. Without `previous` there is no change; the legend names the first day with a comparison (`resumed` or `since` plus two ranges less one day), or says that days are not kept long enough for one. After a pause of the module it says so.
- Both series differ without colour, because a brand can have two colours that look alike: page views are a solid line with filled points, visitors a dashed line with rings. The admin area follows the theme chosen in **Settings › Design**.
- A loss is 99 % at most while anything was counted, and an average below 0.1 a day is "less than 0.1". A day on which only missing pages were requested is not marked as empty.
- A ranking shows five lines and all of them, at most ten, in a dialog. Names are text that anyone can send through the public endpoint. They are only interpolated, never a link or markup.
- `quiet` puts a hint above the figures. A website that was never visited gets a sentence and a link to itself instead of zeros.

The shipped privacy template shows “Audience measurement” only while the Statistics module is on. Its wording follows the retention and privacy-signal settings in all seven languages. Published privacy revisions and project overrides are the operator’s own text and are never changed; **Statistics › Settings** reminds the operator to add the section there. See [the complete privacy proposal](insights-privacy-text.md).

Build-outs should remove `app.insights.enabled`. The container warns about it and ignores both values. Before upgrading, save the desired Statistics state in **Modules**, especially if a legacy setting kept counting off. Without a saved module choice, the manifest default applies.

A fresh settings row uses `app.insights.retention_days` (400) and `app.insights.respect_gpc` (true). Saved preferences take precedence. Older clients that omit `usage` preserve it. The Security section still requires `settings.security.read/write` (administrator only). Successful saves are recorded in the security log with the actor id.

An open tab keeps the counting policy it read from `GET /api/site` until reload. Switching off therefore does not immediately stop that tab from sending telemetry on later navigation. The server checks the module state on every request and returns 404 before counting, so those requests add no views or visitors. A reload reads the disabled policy and stops the sender.

Retention accepts 1–3650 days. Turning off “Respect the browser’s privacy signal” requires a second explicit confirmation; both the browser sender and the server then count requests carrying DNT/GPC. No other limits or collection fields change.

## What is counted

The public app sends one message per page: `POST /api/telemetry` with `{ "event": "pageview" | "notfound", "path": "/en/about", "referrer": "search.example" }`. The path is the route path without query string and fragment; the referrer is a bare host name and only sent for the first page of a visit. A page that shows the not-found page counts as `notfound` (a 404), not as a page view. Nothing is sent from the server render, before the app is stable, for the style guide, or when the browser sends Global Privacy Control or Do Not Track and the saved privacy-signal setting is on.

| Counter (`insights_daily`: `day`, `metric`, `bucket`, `hits`) | Bucket                                                                             |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `visitors`                                                    | `all`: the first page of the day for a pseudonym                                   |
| `views`                                                       | `all`: every counted page                                                          |
| `page`, `referrer`, `notfound`                                | the path or host name; at most 500 buckets per metric and day, the rest is `other` |

`bucket` and `hits` are the column names because `key` and `value` are keywords on MariaDB and PostgreSQL. Days are UTC. `visitors` summed over a range is the sum of the daily estimates, not the number of different people (a person who returns on another day counts again; a cleared cache can count a person twice in a day). On MariaDB the unicode collation merges buckets that differ only in case (`/en/About` and `/en/about`); that is harmless.

## What is never stored

No IP address, User-Agent, query string, cookie, user or session identifier is written to the database, a queue, a log or a backup, not even hashed. The visitor pseudonym is `HMAC-SHA256(daily salt, network part of the IP | device class)` (IPv4 /24, IPv6 /48, device class `desktop` or `mobile`; the User-Agent is read once to tell bots from browsers and then dropped). The 32-byte salt is created per UTC day and, with the pseudonyms seen that day, lives in the cache pool `insights.dedupe` (`config/packages/cache.yaml`, the application cache directory of the php container, a tmpfs). The client rate limit uses a pseudonym of the same salt in `cache.rate_limiter`, not in `rate_limit_states`.

Expiry is real: the salt and every pseudonym expire at the end of the UTC day, and the first request of each ten-minute slot prunes both pools (`CacheDailyVisitors`; a filesystem pool deletes expired files only when pruned, and it must happen in the container that owns the pool, which is why it is not a task of the worker). From midnight on yesterday's salt and pseudonyms are expired and unreadable, and the first request of the new day deletes their files (`DailyVisitorsTest`); on a site without visitors the expired files stay until the next visit. A day records at most 20,000 pseudonyms; later visitors count as page views without a visitor count, so rotating addresses cannot fill the tmpfs. `cache:clear` wipes the pools. `TelemetryTest` searches every table, the log and the pool files for an address, a User-Agent and query strings after a run.

## Limits

- Edge: nginx caps the body of `/api/telemetry` at 8k (413) and limits 120 requests a minute per client before PHP (`docker/nginx`, `bin/tests/nginx-edge.test.sh`). The application refuses a declared or actual body above 4 KiB (413), accepts `application/json` only and requires the site as `Origin` (403, the CSRF listener); no `Set-Cookie`, the answer is `no-store` and has no body (202).
- Closed schema: an unknown field, a path with `?` or `#`, a path without a language prefix (a missing page may omit it), more than seven segments or 200 characters, a referrer that is not a bare host name of at most 200 characters are refused with 422 and nothing is repaired. Segments that look like tokens or ids (long hex or base64url runs, UUIDs) are stored as `:token`. So is a segment that names a person: it is decoded twice, because the browser encodes once and a link may have been encoded before, and then masked if it holds an at sign or a telephone number that the website would hide (`ContentContacts::omit()`). Ordinary encoded letters stay readable. `Version20261223180000` applies the same rule to stored paths and adds their counts to the masked path of the day.
- 120 messages a minute per client (429 with `Retry-After`), 600 a minute for the site, checked in that order of cost: the site budget first.
- `Sec-GPC: 1` or `DNT: 1` is answered with the same 202 and not counted, bots are not counted at all. Counts can be inflated by anyone who can reach the endpoint (any path with a language prefix is accepted); they are indicative, not evidence.

## Aggregation and retention

The worker runs two daily database tasks on `scheduler_default`. When statistics are on, `CompactUsageTask` folds each finished day to its 100 largest buckets per ranked metric and sums the rest into `other`. `PurgeUsageTask` deletes days older than the saved retention (initially 400 days), even when statistics are off. Neither task changes today's counts.

## Rights and API

`insights.visitors` (administrators and editorial staff) for `GET /api/admin/insights/summary?range=7d|30d|90d` (default `7d`); the contact service gets 403. `GET /api/site` carries `insights.enabled` for the public app.

The summary holds the figures of the range and what is needed to judge them:

- `daily`: visitors, page views and missing pages of every day of the range, oldest first, today included. `visitors`, `pageViews` and `notFoundTotal` are its sums; the folded rest (`other`) counts in them.
- `pages`, `referrers`, `notFound`: the ten largest of each, without the folded rest.
- `previous`: the sums of the full days exactly one range earlier, six days for `7d`, 29 for `30d` and 89 for `90d`. Today is not over, so its counterpart is left out, and a comparison sets the full days of the range against these. It is `null` until all of these days were counted without a pause.
- `since`: the first day with a count, `null` without any. The retention moves it forward.
- `resumed`: the UTC day on which the module was last switched on, if days before it were counted; otherwise `null`. Days with the module off have no row and would read as days without a visit, so `previous` and `quiet` start here. The day comes from `module_state.updated_at`. Saving the state a module already has does not move it, a first choice that confirms the default stores a date before every record, and the row that the upgrade migration `Version20261119000100` wrote gets the same early date (`Version20261223170000`), if its time lies within the recorded run of that migration. A row that could also be a switch of the operator keeps its time. Everything before the last switch is left out, so an earlier pause needs no record; a short switch off and on starts the comparison anew as well.
- `retentionDays`: how long a day is kept. A comparison over 90 days needs at least 179.
- `quiet`: the first day of a silence and the usual page views a day before it. It is set after three full days without a page view if the website had five or more a day on average in up to 30 days before; otherwise it is `null`. It does not depend on the range, because a silence longer than the range would hide its own reason.
- `enabled`: whether visits are counted.

The sums are formed in the database, per day and metric and per bucket; 90 days can hold about 27,000 bucket rows, and none of them is loaded.

## Deviations from plan 34

Named so that nobody searches for them: direct counter increments instead of a queue and a worker (R-34-04, R-34-09); referrers reduced to the host name, not the registrable domain (no new dependency); no route-pattern allowlist (R-34-05), so any path with a language prefix is accepted; no SSR counting path (R-34-04); no `app:insights:purge` command and no `insights` block or row-count warning in `/api/health` (R-34-09); no error groups, Web Vitals, CSP reports or CSV export (parts of A and B).

## Admin browser journey

`frontend/e2e/native/usage-statistics.spec.ts` belongs to the existing serial `admin` project. It checks acknowledgement and focus, switches on, opens the core privacy page in the configured default language, observes the real 202, finds the same increase on the tile and on the page, reads the table, switches off and proves 404 with preserved counts. It restores the prior settings and module state. It is content agnostic and therefore carries no `@starter-demo` tag. On the prepared native E2E stack, run from `frontend/`: `E2E_NATIVE_MAIL=1 corepack yarn e2e --project=admin --no-deps native/usage-statistics.spec.ts`.
