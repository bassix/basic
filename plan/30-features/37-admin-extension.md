# 37 · Admin extension

This file states the requirements for the admin areas beyond the first settings and contact lists: blog and comment management, shared building blocks, greeting names, backup operations and data subject rights.

No universal table or form engine: areas are built vertically, and a building block is extracted only when at least two areas need it.

## Areas

- **Blog** (`admin-blog`, #660): posts via `GET/POST/PUT/DELETE /api/admin/blog/posts`, publish/withdraw, `POST /api/admin/blog/posts/preview`; list with language, title, primary category, status, date, search, filters and pagination; form with language tabs, Markdown textarea with preview, term selection, teaser image via `bx-media-picker`, `commentsEnabled`, slug suggestion; deletion with confirmation. Terms of every registered taxonomy have translations, slug, parent, order and "show in navigation"; deleting a term in use asks for a replacement. Blog settings (R-36-05) live in the Content settings area.
- **Comments** (`admin-comments`): list by status (`pending` first), approve/reject/spam/delete, post and excerpt visible, bulk spam action; dashboard cards "Comments in moderation" and "Recently published posts".
- **Building blocks** (`libs/core/components`, `libs/core/templates`): page header, loading indicator, empty state, problem-JSON error, confirmation dialog, form footer, status badge, language tabs, status filter chips; each with spec and style guide entry.
- **Users:** filter and search, last login and open invitations per account, security events per account (R-32-36); reactivation and permanent deletion from the trash are in force (#1821, R-91-40). Account anonymisation remains a non-goal until commerce brings retention holds; erasure on request uses manual permanent deletion from the trash (plan 91, Non-goals; #1847, 2026-11-26).
- **Greeting names:** maintain the list (at most 12 characters, duplicates rejected).
- **Backup operations:** `docker-compose.backup.yml` checks that `BACKUP_TARGET` is reachable and the last backup is younger than `BACKUP_INTERVAL`, otherwise the dashboard warns; `docs/operations.md` is the guide; the E2E job runs a restore test (backup, empty database and media, `bin/restore.sh`, post with teaser image present).
- **Data subject rights:** search by e-mail address, display (contact requests, comments, outbox metadata), JSON export, deletion with log; also deletes the `.eml` files of the address, cancels pending send and filing jobs, anonymizes `MailIntent` to a hash and writes `deletion_log`; no promise that everything is deleted while copies exist in mailboxes or backups; `ROLE_ADMIN` only.

## Requirements

- **R-37-01** Each area has backend endpoints with functional tests (happy path, 401/403, 422, visibility rule), frontend against a fake API first, then the HTTP adapter, Jest for forms and states and one Playwright flow.
- **R-37-02** Permissions follow the action catalog (`docs/permissions.md`): blog, comments and greeting names for `ROLE_EDITORIAL` and `ROLE_ADMIN`, backup operations `ROLE_ADMIN` only; one voter per action, tested for all three profiles.
- **R-37-03** Lists deliver `total`, `page`, `pages`; sorting and filters are query parameters in the OpenAPI.
- **R-37-04** Actions with external effect (deactivate user, delete) have a confirmation dialog naming the object. Approving one comment needs no dialog: its text is on screen and the action is reversible; bulk comment actions still confirm their count (#1968).
- **R-37-05** Every admin area has a manual chapter `docs/handbook/<area>.md` (R-91-98).
- **R-37-06** The table `deletion_log` (hash of the e-mail address with `APP_SECRET`, time, scope, actor) is created by a migration; every data subject deletion writes an entry and `bin/restore.sh` applies all entries again (`app:privacy:replay-deletions`) so deleted data from an older backup does not reappear; entries are kept for `BACKUP_KEEP` days plus 30. Evidence: delete a canary record, restore an older backup, the record stays missing.

## Acceptance

- **AK-37-01** Editorial staff can edit blog posts, terms and comments, contact service cannot (403 without data); the style guide's admin section is complete.
- **AK-37-02** CI is green including the E2E restore test in three engines.
- **AK-37-03** The areas are released per the release flow in `plan/00-way-of-working.md`.
