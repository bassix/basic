# Private QA accounts

The agreed local store is `.accounts.json` in the observed project's root. The file and its backups are excluded from Git and Docker build contexts; `.accounts.json.dist` is an empty versioned template. Secret-scan also rejects a private account filename in the index or history, including a forced add. Ignoring a file does not remove it from the history of a repository.

The file is optional. Missing, unreadable or invalid data disables only the account feature. It never blocks MCR startup or substitutes fabricated accounts. Use owner-only permissions (`0600`, or read-only `0400`); do not relax them to make a container read the file. The existing read-only project mount provides Docker access, without copying credentials into an image or requiring a missing-file bind mount. MCR runs as the `node` user in Docker, so a `0600` host file is readable only when its owner UID maps to the container's `node` UID. Otherwise, the account feature stays unavailable; do not broaden permissions to work around the mapping.

## Schema

Git and Docker exclude the complete `.accounts.json*` filename prefix, including editor temporary files and backups. Git allows only the exact empty `.accounts.json.dist` template; Docker excludes that template too. These rules do not rely on a developer's global Git configuration.

The root object contains exactly `version: 1` and `accounts`, an array of at most 64 objects. Each account contains these fields only:

| Field | Contract |
|---|---|
| `id` | unique, 1–64 ASCII letters, digits, `_` or `-` |
| `environment` | `local-native`, `local-docker`, `dev` or `stage`; production is rejected |
| `label` | non-empty display label, at most 80 characters, no CR/LF |
| `username` | login identifier, at most 254 characters, no CR/LF |
| `role` | display profile, at most 64 characters, no CR/LF; grants no application permission |
| `password` | 8–128 characters; kept private, never used by health probes |

The reader rejects extra fields, malformed JSON, duplicate IDs, symlinks, nonregular files, loose permissions and files larger than 64 KiB. Reads themselves are bounded. Validation errors reveal neither contents nor parser errors. Nothing is cached in snapshots, events, logs or browser storage.

For a new local file, copy the empty template and set private permissions before entering values locally. Existing private source data should be imported directly into an ignored destination without printing passwords or overwriting another private file. Preserve a private backup; Git and the disposable cache do not back up these values.

## Role accounts per environment (#941)

Every non-production environment (`local-native`, `local-docker`, `dev`, `stage`) has one active account per role: ROLE_ADMIN, ROLE_EDITORIAL and ROLE_CONTACT. `bin/ensure-role-accounts.sh` (`make accounts`, and `make demo`) creates a missing account with `app:staff:ensure` and registers it here through `mcr/server/qa-registry.mjs`, which replaces the earlier unreviewed script. The helper takes the registry path explicitly (never a default inside the code), validates every read and every candidate with the reader above, replaces the file atomically with mode `0600` after a private backup, keeps working credentials, never prints a password, and refuses production. The self-tests use temporary registry files only.

## Local API boundary

`GET /api/qa-accounts` returns `{ accounts, signIn }`, where `accounts` holds only `id`, `environment`, `label`, `username` and `role`, and `signIn` maps configured environments to their `<origin>/admin/login` URL. `POST /api/qa-accounts/{id}/reveal` returns the selected password only after an explicit Show or Copy action. `POST /api/qa-accounts/{id}/check` runs an explicit sign-in check for a website account and returns `{ id, result, checkedAt }` (or `400` for a mailbox, `404` for an unknown id, `409` while busy, `429` within 60 seconds after the last check). A GET cannot reveal a password or trigger a check. All responses use `Cache-Control: no-store, private`; automatic service responses and collector snapshots contain no credentials.

An installation can open the control room to a network it trusts (#680). Everybody who reaches it there may use these non-production accounts without authentication. QA routes use the same explicit Host allowlist as other MCR routes; unknown Host returns 421. Reveal and sign-in check still need exact Origin and `X-MCR-Request: 1`, accept no request body and cannot be performed with GET. Merely opening metadata never reveals a password or tests a sign-in. Native/Docker/edge LAN exposure no longer disables QA accounts. Listening still defaults to loopback and LAN hosts must be explicitly configured.

MCR remains a local development tool. The account feature never signs in automatically and does not change product users or authorization; sign-in checks run only when requested for one non-production website account at a time.

## UI lifecycle

The Services view lists Local, Local Docker, Dev and Stage as closed environment panels; no environment opens by itself, and only the name of the last opened environment is remembered in `localStorage`. Above the environments, a one-sentence note reminds users that Dev and Stage share a browser session and to use a private window for one of them (tracked for removal in #2802). Inside an opened environment panel, a `Sign-in page` link opens the configured `<origin>/admin/login` URL in a new tab (`rel="noopener"`). Below it sits the website accounts table (`Who`, `Address`, `Password`, `Sign-in test`), with Administrator, Editorial, Contact requests and any other website accounts one per row, followed by a closed `Mailboxes, for a mail program only` disclosure with its own `Who`, `Address`, `Password` table so a row never holds two password controls.

Website rows whose address also exists in another environment show `Same address as <Environment>, other password` under the address. Copying an address or password switches the button text to `Copied` for two seconds while keeping the button's full accessible name, and announces `<Environment>, <Who>: <kind> copied.` in the status line. Each website account row offers a `Test sign-in` button that runs `POST /api/qa-accounts/{id}/check` and displays the in-memory outcome (`Works`, `Refused`, `Locked for some minutes`, or `Not reachable` with the check time, or a plain sentence for `409`/`429`) using both text/symbol and colour.

Show and Copy each issue a POST for the selected account; metadata loading and service checks remain independent. Show writes the password only to a selectable text node. Copy uses the Clipboard API where available. Plain-HTTP LAN pages use a temporary selected textarea and the browser copy command; the textarea is cleared and removed and focus restored immediately. A refused Clipboard API is not bypassed. Copy failure shows a generic message without displaying the password. The UI does not place passwords or check results in snapshots, persistent browser storage, logs, titles or error messages.

Displayed passwords expire after 60 seconds in both website and mailbox tables. Leaving Services, hiding the browser tab, collapsing an environment panel or collapsing a mailbox panel clears displayed passwords and cancels pending reveal requests. Manual Check now and global refresh also clear passwords immediately. Automatic service polling rechecks account metadata; unchanged metadata preserves a displayed password until its timeout or another clearing event. Changed metadata clears displayed passwords before refreshing account rows; a failed metadata request clears displayed passwords and removes the account rows. Responses from inactive routes, hidden tabs, aborted requests, closed panels or detached account rows are ignored. Clipboard contents remain under the user's control.

A successful Copy preserves the exact password, including whitespace. The legacy browser fallback refuses CR or CRLF values that a textarea would normalize; it reports the limitation and offers Show instead of claiming a changed value was copied. A denied Clipboard API request remains a visible failure. No password schema or trust-policy restriction is added.

## Implementation stage

Issue #506 provides the private loader, guarded HTTP routes, schema and exclusion checks; #526 adds the classic UI's explicit Show/Copy controls in the same UI lane. No production credential handling is included. The isolated browser regression uses synthetic accounts and an explicitly supplied installed Playwright package: `MCR_PLAYWRIGHT_PACKAGE=/path/to/@playwright/test/package.json node mcr/tools/qa-accounts-browser.mjs`. It starts and cleans up its own temporary MCR process and observed project, with no product runtime or real account source.

## Local container trust decision

The current MCR has no authentication. In local Docker mode, another container able to reach the MCR can forge Host, Origin and request headers. These checks protect against foreign browser requests; they do not authenticate a same-host process or container. The private JSON file permissions do not prevent access through an enabled reveal endpoint. Do not describe this as container isolation.

The trust model is the local workstation and its containers (#546), and a network only when the operator opens the control room to it (#680): anyone or any process able to reach the MCR can explicitly request a selected non-production password. Keep it on loopback unless you trust everybody on that network. Host/Origin checks are not authentication. No authentication layer is requested now. This internal development tool still does not belong on public, stage or production product stacks; Dev and Stage are account target environments, not authorization to deploy MCR there. The Docker MCR overlay is selected only in development Compose mode. CI, independent review, and the explicit release go remain required before activation.

The history guard checks available local refs. A shallow clone cannot prove the absence of older private filenames; CI fetches full history.
