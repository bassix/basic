# API collection

This collection of `.http` files covers every endpoint for PhpStorm's HTTP client and its command-line version; each `client.test` starts with one of five group tags and names what it proves.

| Folder    | Content                                                                                                                               |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `public/` | Endpoints without an account: health, site, greeting, operator, legal pages, form tokens, contact form, newsletter sign-up            |
| `auth/`   | Session, sign-in, sign-out, own account, password change, forgot and reset, accepting an invitation                                   |
| `admin/`  | Users, invitations, operator, settings, contact requests, blog and media; each needs a signed-in account with the action's permission |

## Set up

```sh
cp docs/api/http/http-client.private.env.json.dist docs/api/http/http-client.private.env.json
```

Fill in `email` and `password` per environment; the file is ignored by Git and is the only place for credentials. `local` is the Docker development stack, `dev` and `stage` are the deployed stacks ([cd.md](../../cd.md#configuration): `DEPLOY_BASSLAB_URL_DEV`, `DEPLOY_BASSLAB_URL_STAGE`); each environment's mail sink is `{{mail}}` in `http-client.env.json`. The CLI needs Python 3 and Docker (`jetbrains/intellij-http-client`, pinned by digest in `bin/http-check.sh`). The target needs migrated and seeded data, a QA administrator, a running mail worker and a reachable smtp4dev; for an isolated native stack override `base` and `mail` in the private file. In PhpStorm choose the environment, run `auth/login.http` first (the client keeps the cookie across files) and run only against a test environment.

Scripted sign-ins (`curl`, other clients) follow `auth/login.http`: `POST /api/login` needs the `Origin` header, the form token from `GET /api/forms/token?form=login` (`ts0`, `ts`, `nonce`, `sig`) and the empty honeypot field `hp`.

## Groups

The CLI runs all groups in dependency order. To run one group in PhpStorm, run its tagged sections in file order after the prerequisites, including complete write/replay chains.

| Tag          | What it proves                                                                                | How to run                                                                                                                                                                                                                                                                                                           |
| ------------ | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `[smoke]`    | Reads, response shape, session and rendering                                                  | `public/*.http`, `auth/session.http`, `auth/login.http`, `admin/users.http`, `admin/operator-rules.http` and the `admin/legal-*.http` read files; sign in for admin reads; logout last                                                                                                                               |
| `[write]`    | Exact success status and a GET proving persistence; reversible mutations restored and checked | Sign in, then the tagged chains in `admin/operator.http`, `admin/legal-drafts.http`, `admin/settings-*.http`, `auth/me.http`; user writes need the fixture from `admin/users-invitations.http` first; contact writes: `public/contact.http`, then `admin/contact-requests.http` and `admin/contact-requests-id.http` |
| `[negative]` | Exact refusal status and problem type/code; fails on 429                                      | Tagged sections after their file's setup (login and contact need a fresh form and the minimum wait; profile refusals need the invited account)                                                                                                                                                                       |
| `[replay]`   | A fresh link is consumed once; reuse is exactly 410 `link_invalid`                            | After sign-in: `admin/users-invitations.http`, `admin/users-invite.http`, `auth/invitations-accept.http`, `auth/invitations-check.http`, `auth/password-reset.http`, in that order, before budget probes                                                                                                             |
| `[budget]`   | Refusal set under active limits: wrong password 401 or 429; missing message 422 or 429        | `auth/login-budget.http` and `public/contact-budget.http` last; the only cases that may accept 429                                                                                                                                                                                                                   |

Fresh form or link tokens do not reset the backend's IP budgets. Replay needs two free redemption slots per purpose, so plan about two full runs per hour on a shared target; repeated runs wait for the window or use a clean isolated stack. No expectation is relaxed for exhausted budgets or invalid stored data.

Two edge rules shape the order of the files. The form-token budget of nginx (60 a minute, burst 5, zone `token`) is shared with the newsletter links, the preference centre and the public lists, so `auth/password-forgot.http` waits 12 seconds before its token instead of relying on the files before it. Every mutation, a `DELETE` without a body included, needs `Content-Type: application/json` and an `Origin` of the site, otherwise it is refused with 403 before the action runs.

Media: sign in as Admin or Editorial and run `admin/media.http`. `[write]` uploads the synthetic 8 × 8 PNG `fixtures/media.png` with Origin and X-Requested-With, checks Location, polls the item, deletes only that upload and confirms a final 404; `[negative]` cases use the non-UUID ID `qa-http-missing-media` and expect 404 with problem type `about:blank`. No existing media is mutated.

## From the command line

```sh
bin/http-check.sh stage
```

The script runs every file in order in the pinned client, requests JUnit XML and prints counts per group and every PASSED/FAILED assertion name. Infrastructure failures and skipped cases also fail the run; reports are private and removed on exit; the exit is non-zero on client failure, capture failure, a failed case or no recognized case. `python3 bin/lib/http-check-summary.py <report-directory>` is the standalone parser (without the argument it reads marker lines from stdin). There is no CLI group filter, because selecting files would omit shared setup and cleanup. `bash bin/tests/http-collection.test.sh` checks the collection and parser offline; never run a forced-failure probe on dev or stage.

## Opt-in v4 editor collection

For a disposable, migrated test stack compiled with `app.content_model: v4`, run:

```sh
HTTP_CONTENT_MODEL=v4 bin/http-check.sh local /absolute/path/to/private.env.json
```

This selects health/site, sign-in/session, `admin/editor-pages-v4.http` and sign-out. The default selector is `v3` and keeps the existing full collection. Invalid selectors are refused before Docker starts. The v4 file verifies Structure, the neutral block catalogue, atomic Page/content Save, reads, picker search, stale-version refusal, multi-content preview and public draft exclusion. N5a adds filtered Pages reads, mixed bulk results, trash, draft restoration, permanent deletion with retained contents, address-change confirmation and the public former-address read. N5b adds standalone content create/save, stored block-text search shared with the picker, validation and stale-save refusal, independent copy, trash-check, per-item bulk trash/delete, restore as draft and permanent deletion. Its standalone fixtures and copies are read back and deleted by ID; they never delete another content found by search. Use only a disposable test database; named synthetic contents remain after their Page is permanently deleted. A v4 runtime must be selected explicitly; a default v3 run must not execute these operations.

## What a run changes

- `admin/newsletter-campaigns.http` creates and changes two synthetic drafts (they stay drafts) and proves the refusals of scheduling, pausing, resuming and cancelling; it never sends mail.
- `public/newsletter.http` changes nothing: it refuses a sign-up without consent and answers unknown confirmation and unsubscribe tokens, so it is safe on any target.
- `public/contact.http` creates a contact request with a run-unique address; `admin/contact-requests-id.http` adds a note, changes the status, restores it to `new` and deletes exactly that request (final GET 404). Outbox action cases use an absent synthetic ID and never resend a real message.
- `admin/users-invitations.http` and `admin/users-revoke-invitation.http` create `qa-http-…@example.org` accounts. `admin/users-deactivate.http` walks the life cycle of the invited (active) account: deactivate, reactivate to the state it had, and the refusals (the own account is 409 `own_account`, reactivating an account that is not deactivated is 409 `state_conflict`); it does the same for the revoked, passwordless account, which returns to `pending` with its invitation still revoked. `admin/users-delete.http` refuses the direct deletion of a live account (409 `state_conflict`), moves the invited account to the trash, restores it, trashes it again, refuses the deletion of the own account and deletes it for good from the trash; only the revoked invitation account stays (#592, #1852). Account lists are read unpaged here (no `page` or `size`), so a longer list cannot hide a fixture.
- Settings files change `legalName`, `accountHeaderLink`, `antispam.spamWords` and `legal.showTemplateNotice`; each PUT returns 200, a GET proves the change, then a PUT and GET restore the original. `auth/me.http` and `admin/users-profiles.http` change and restore a display name and the fixture's profiles. User reads use `GET /api/admin/users` (no detail GET).
- Invitation acceptance and reset consume fresh links and set only the generated QA account's password; those accounts stay as lifecycle fixtures, mails stay in the sink. `auth/me-change-password.http` runs only refusals.

If a run is interrupted, complete the pending restores using the captured original bodies in the client's globals before the next run.
