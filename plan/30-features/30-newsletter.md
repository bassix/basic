# 30 · Newsletter

This file states the requirements for the newsletter module of the starter: sign-up, subscriber management, campaigns and aggregate click measurement. **Status: decided by the stakeholder on 2026-11-13 (epic #1018, comment 30452), target v3.0.0, after the content model (v2.2.0); nothing is built and the packages below are not yet Gitea issues.**

Stakeholder decision of 2026-11-12: newsletter sign-up and management are a common need, so the module belongs in the starter. It reuses what exists: `MailIntent` and the outbox (R-95-51, 33), the seven-language mail templates and previews, the anti-spam chain of the contact form (R-95-10..18), the Markdown content editor with its sanitizer (R-95-70), the action catalogue (`docs/permissions.md`) and the aggregate-only principle of Insights (34, R-95-80..86). Legal frame: GDPR (consent, access, erasure), UWG §7 (double opt-in for advertising mail), TDDDG §25 (consent for the click counts). The plan is a technical design, not legal advice; the operator's privacy text is reviewed by the operator.

**Standards:** `List-Unsubscribe` and one-click `List-Unsubscribe-Post` (RFC 2369, 8058), DSN (RFC 3464), Gmail/Yahoo bulk sender rules (SPF, DKIM, DMARC alignment, one-click unsubscribe, spam rate below 0.3 %). **Not in the starter (v3.0.0):** automations and drip sequences, A/B tests, behavioural segments, open tracking (no pixel in version 1), per-recipient click profiles, a block/drag-and-drop mail builder, RSS-to-mail, SMS, referral or lead-scoring features, provider API adapters (CleverReach, Brevo and similar; the extension port exists), multi-sender or multi-account sending, paid-subscription or gated content, a public archive of campaigns (web view only by signed link, MAY).

## Decisions taken in this plan (confirmed by the stakeholder, see the end)

- Subscribers, lists and campaigns are a new context `Core/Newsletter`; sending goes only through `MailIntent`, one intent per recipient, so budgets, claim, pause, suppression and the outbox keep working. Campaign mails get their own Messenger transport `newsletter` and rate (`Settings.newsletter.ratePerHour`) so a campaign never starves reset, invitation or contact mails.
- Campaign recipients are materialised in chunks by a scheduler job with a cursor (unique per campaign and subscriber), never as one huge transaction; `.eml` snapshots and IMAP sent copies are off for campaign mails (kind `newsletter`, like token kinds in R-33-03); the campaign body is rendered once per language and stored as the immutable campaign snapshot.
- The campaign editor is the existing Markdown editor with a stricter mail renderer profile in the existing mail layout; no second editor, no block builder.
- Own SMTP through the verified `MailAccount` is the default transport; a provider's SMTP relay works with the same account. API adapters are out of scope.
- Version 1 has no open-tracking pixel. Click counts are off by default, aggregate only and recorded only with the subscriber's consent; this document amends R-33-32 (no opening proof) for newsletter click counts with consent, and nothing else. R-95-55..58 ("no tracking pixel") stay unchanged.

## Requirements part A: prerequisites (33 Part B, deliverability)

- **R-30-01** Bounce matching, `MailSuppression` and lifting follow R-33-30/31 unchanged. The newsletter MUST read the suppression list at recipient selection and at send time; a suppressed address is set `bounced` (hard) and no longer receives campaigns. Soft/transient failures (`4.x.x`) never change the status.
- **R-30-02** DSN request (R-33-33) and diagnostics (R-33-35) are required for newsletter sending. The diagnostics card additionally warns that bulk senders need an aligned DKIM signature that covers the `List-Unsubscribe` headers and a DMARC record; the starter cannot sign, the operator's MTA does (documented in `docs/communication-mail-account.md`).
- **R-30-03** Every newsletter mail MUST carry `List-Unsubscribe: <https://…/unsubscribe/<token>>` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058) plus a visible unsubscribe link in the footer; a `mailto:` target MAY be added when a bounce mailbox exists. Both headers are added by the mail composer for kind `newsletter` only.
- **R-30-04** The sending pause `communication.paused` (R-33-07) stops campaign sending too; a campaign shows "paused by the operator" and resumes where it stopped. The bounce rate, a suppression burst or an unsubscribe spike above `Settings.newsletter.safetyStop` (default: 5 % hard bounces in a running campaign, evaluated per 200 sent) MUST pause the running campaign and notify `systemRecipients`.
- **R-30-05** Operator footer (R-33-07) and the sender identity MUST appear on every newsletter; the `Reply-To` follows `communication.replyMode`.

## Requirements part B: sign-up and consent

- **R-30-10** Entities: `Subscriber` (address, normalised lower-case, `locale`, `status` `pending|confirmed|unsubscribed|bounced|blocked|trash`, timestamps), `NewsletterList` (name per locale, `visibility` public|private, default list), `Membership` (subscriber, list), `ConsentRecord` (subscriber, purpose `newsletter|measurement`, event `requested|confirmed|withdrawn|imported`, `textVersion`, `locale`, `source` form|admin|import, timestamp, no IP hash). Records are append-only.
- **R-30-11** Public `POST /api/newsletter/subscribe` accepts `{ email, locale, lists?, consent, measurement?, hp, ts0, ts, nonce, sig }` and runs the contact chain in the same order (honeypot, form token `form=newsletter`, minimum time, rate limits, budgets, double POST, validation); every verdict answers the identical 202, so the endpoint cannot be used to learn whether an address is subscribed. `POST /newsletter/subscribe` is the HTML adapter without JavaScript (stateless CSRF, `no-store`, 303 to a neutral "check your mail" page).
- **R-30-12** Limits (all in `Settings.antispam.budgets`, nothing hard-coded): sign-up 5/h per client, at most one confirmation mail per address per 24 h (further attempts are accepted silently and send nothing), a global confirmation-mail budget per hour, fail closed when the limiter store is down. A confirmation mail goes only to the submitted address, never to any request-supplied recipient (R-95-50).
- **R-30-13** Double opt-in is mandatory and not switchable: the subscriber stays `pending` until the link in the confirmation mail (kind `newsletter_confirm`, a token kind per R-33-03) is used. Token: 128 CSPRNG bits, stored hashed, single use, valid 7 days; `GET` shows a page with a "Confirm" button, only `POST` confirms, so mail scanners and link prefetchers cannot confirm. Never-confirmed `pending` rows are moved to the trash 14 days after their last confirmation mail; unmailed web sign-ups after 7 days, unmailed imports after 56 days. The link is revoked; the prior status, consent records and memberships remain. Only the operator permanently deletes subscribers from the trash.
- **R-30-14** Consent text: the form shows the legal text from the content settings (per language) and the confirmation stores its `textVersion` (hash of the exact text shown). The privacy page template gets a "Newsletter" section in seven languages (purpose, data, revocation, measurement if enabled, provider if a relay is used).
- **R-30-15** Unsubscribe: a random per-subscriber token (128 bits, stored hashed, valid until erasure) opens `/:locale/newsletter/unsubscribe/<token>` with a confirm button (`GET` changes nothing) and accepts `POST` with `List-Unsubscribe=One-Click` directly (RFC 8058) without a session, cookie or CSRF token; answer `200`, idempotent, unknown token gives the identical answer. Unsubscribing sets `unsubscribed` for all lists, writes a `withdrawn` record and takes effect before the next recipient selection (at most one minute).
- **R-30-16** Preference centre `/:locale/newsletter/preferences/<token>` (separate token kind, same properties) lets the subscriber change lists, language and the measurement consent and unsubscribe; it shows the address masked (`a***@example.com`), never other subscribers' data.
- **R-30-17** Frontend: a sign-up component usable in the footer slot or any page template (Signal Form, honeypot, token, consent checkbox, optional unchecked measurement checkbox, accessible errors), the confirm, unsubscribe and preference pages, all texts and mail templates in the seven languages with previews (`mail-previews`), SSR-safe, `noindex` on token pages, `Referrer-Policy: no-referrer` and `no-store` on every token page.
- **R-30-18** Tests: sign-up chain (identical 202 for new, existing, suppressed, honeypot, too-fast, rate-limited), one mail per address per 24 h, confirm via POST only, token reuse/expiry/forgery, one-click unsubscribe without cookies, scanner GET changes nothing, consent record with text version, seven-language templates and previews with CRLF/HTML canaries.

## Requirements part C: subscriber management (admin)

- **R-30-20** `/admin/newsletter` with Subscribers, Lists, Campaigns and Settings tabs; list with search, filters (status, list, language, source, date), pagination, detail with the consent timeline and the mail history; actions: add (creates `pending` and sends the confirmation), change lists, set `blocked` (manual, with a reason), delete (see R-30-24).
- **R-30-21** Lists are named per language and can be public (offered on the sign-up form) or private. Segments are saved filters (list, language, status `confirmed`, signed-up-between, source); no behavioural segments in v3.0.0. A campaign targets one or more lists and optionally a segment; only `confirmed` subscribers are ever selected.
- **R-30-22** CSV import: admin action `newsletter.import`, upload through the existing media-upload safeguards (UTF-8, at most 5 MB and 50,000 rows, extension and content check, no formulas executed, control characters stripped); columns `email`, optional `locale`, `list`, `consented_at`, `source`, `evidence`. Imported addresses start `pending` and receive a confirmation mail; an import as `confirmed` additionally needs the separate action `newsletter.import.confirmed` (administrator only), a stored attestation text and per-row `consented_at` plus `source` as evidence, recorded as `ConsentRecord(imported)`. Rows with an invalid, role-based (`info@`, `noreply@`), suppressed or already unsubscribed address are skipped and listed in the report; the import runs as a job with a downloadable result report.
- **R-30-23** CSV export (`newsletter.export`, `no-store`): the subscriber fields and consent summary of the current filter; every cell that starts with `=`, `+`, `-`, `@`, TAB or CR is prefixed with `'` and quoted (formula injection), the file is built from the validated DTO only, and the export is journaled with filter and row count.
- **R-30-24** GDPR: `GET /api/admin/newsletter/subscribers/{id}/export` returns the subscriber's data, memberships, consent records and mail log as JSON (Art. 15); erasure (Art. 17, `newsletter.erase`, administrator only) deletes the subscriber, memberships, consent records and the matching `MailIntent` metadata and keeps only an HMAC hash of the address in a suppression table so an erased or unsubscribed person is not re-imported by accident (legitimate interest, documented in the privacy section). Erasure is idempotent and applies the deletion ledger after a restore (R-33-40).
- **R-30-25** Permissions (new rows in the action catalogue, `docs/permissions.md`): `newsletter.subscribers.read`, `.write`, `newsletter.import`, `newsletter.import.confirmed`, `newsletter.export`, `newsletter.erase`, `newsletter.campaigns.read`, `.write`, `.send`, `newsletter.stats.read`, `newsletter.settings`. Administrator: all. Editorial: `campaigns.read/write` and `stats.read` (draft and test, not send, not subscriber data) unless the stakeholder decides otherwise (decision 5). Contact service: none. Every unauthorised call is 403 without data, also counters and pickers.
- **R-30-26** Tests: lists and segments select only `confirmed`; import skips and reports as specified, canaries `=cmd|…` and CRLF are neutralised in the import and the export; permission matrix incl. 403 without data; export/erasure idempotent; Jest for filters and the import report; Playwright: import, filter, export, erase.

## Requirements part D: campaigns

- **R-30-30** A `Campaign` has a name, per-language `subject`, `preheader` and Markdown body, target lists/segment, status `draft|scheduled|sending|paused|sent|cancelled`, `scheduledAt` and a snapshot. Languages follow the product rule: each subscriber gets their own language, falling back to the default language when the campaign has no version for it; the admin shows how many recipients fall back.
- **R-30-31** The body uses the existing Markdown editor and the backend preview endpoint with the `mail` renderer profile: CommonMark and tables, links only per R-95-70, images only from the media library (absolute `https` URLs of public variants), no raw HTML, no scripts, no remote CSS, no user templates. Rendering happens in the worker into the mail layout (inline CSS, plaintext alternative generated); placeholders from an allowlist only (`{{subscriber.firstName}}` with fallback text, `{{unsubscribeUrl}}`, `{{preferencesUrl}}`), always escaped; the subject allows no placeholders and rejects CR/LF (header injection).
- **R-30-32** Preview per language in the admin (sandboxed `iframe` with its own CSP as for the outbox), narrow and wide, light and dark, plus the plaintext alternative; the existing template preview endpoints are reused. A test send goes to selectable internal addresses (not subscribers), is marked "[Test]" and carries a test unsubscribe link that does nothing; at least one test send of the current content is required before `schedule` (SHOULD, switchable).
- **R-30-33** Scheduling in the site time zone (`Settings.timezone`); `schedule` freezes the snapshot (a later edit returns the campaign to `draft` and cancels the schedule), shows the exact recipient count and the estimated duration, and needs the explicit confirmation "Send to N subscribers". Only `newsletter.campaigns.send` may schedule, pause, resume or cancel.
- **R-30-34** Sending: a scheduler job creates `MailIntent`s in chunks of at most 200 (unique per campaign and subscriber, so a crash repeats nothing), the transport `newsletter` is consumed at `ratePerHour` (default 600, a warm-up ramp MAY be configured), each mail has its personalised unsubscribe headers, and re-selection at send time drops subscribers who unsubscribed, bounced or were suppressed meanwhile. `communication.paused`, a missing verified account or an exceeded safety stop (R-30-04) pause the campaign visibly; resume continues without duplicates.
- **R-30-35** Sending log: the campaign page shows counters (selected, queued, accepted, failed, suppressed, skipped), the failed list with the reason and a retry; the Mail workspace outbox shows campaign mails as one aggregated row per campaign (kind `newsletter`) instead of thousands of rows; per-recipient intents follow the metadata retention of R-33-06.
- **R-30-36** Campaign copy/duplicate and cancel; a sent campaign is read-only. Web view by signed link is MAY and out of the first package.
- **R-30-37** Tests: chunk idempotency across crash and redelivery, rate limit, pause/resume, unsubscribed-meanwhile is not sent, snapshot immutability, header canaries (CRLF in subject/name), HTML canaries in the body, permission matrix, preview in seven languages; Playwright against smtp4dev: write, preview, test send, schedule, one subscriber receives the mail with working one-click unsubscribe, pause and resume.

## Requirements part E: measurement (aggregate only)

- **R-30-40** `Settings.newsletter.tracking` is `off|clicks`, default `off`, `newsletter.settings` only. Tracking applies per recipient only when the subscriber has an active `measurement` consent (separate, unchecked, withdrawable in the preference centre); everyone else gets plain links. No newsletter mail contains a tracking pixel. The campaign page states which mode was in force.
- **R-30-41** Click tracking via redirect `GET /n/c/<campaign>/<link>.<sig>`: `sig = HMAC-SHA256("click|campaign|link", APP_SECRET)` and the target is read from the campaign's stored link table, never from the URL (no open redirect); only `https` or site paths are stored; answer `302` with `Referrer-Policy: no-referrer`, `no-store`; a bad signature or unknown link is `404`. The URL carries no subscriber identifier.
- **R-30-42** Out of scope in version 1 (decision 2): no open-tracking pixel and no image-load counter. Open rates are unreliable (Apple Mail Privacy Protection), legally sensitive and extra effort. The logo stays embedded and is never a tracker.
- **R-30-43** Counting follows R-95-80..86: only `newsletter_stats_daily(campaign, kind click, link, date, count)` is incremented with an atomic `UPDATE`; no IP, user agent, token, per-recipient row or timestamp finer than a day is persisted, not even hashed; `Sec-GPC: 1`/`DNT: 1` requests are not counted; known bot user agents are not counted; rate limits sit at the edge (`LIMIT_*`); nothing waits for the database to answer the redirect.
- **R-30-44** The admin shows per campaign: selected, accepted, bounced, unsubscribed, and clicks per link (if enabled), with the limits note: click counts include security scanners that follow links, and no open rate is shown. Counters for fewer than 10 selected recipients are hidden (SHOULD, identifiability).
- **R-30-45** The privacy text names measurement only when `tracking` is not `off`; `docs/newsletter.md` explains method and limits and the amendment of R-33-32 (click counts for newsletter mails with consent; still no pixel).
- **R-30-46** Tests: forged signature and unknown link give 404; no redirect target from the query; stored rows hold no personal data (schema canary: no IP, UA, token, address); GPC/DNT not counted; no `Set-Cookie`; subscribers without consent get plain links, and no mail contains a pixel; counters under concurrency.

## Threat model (R-30-50)

Who abuses what, with the limit and the observing test (skill `security`; details in `docs/security.md` after the packages).

| Threat | Limit | Observed by |
|---|---|---|
| List bombing: a third party signs a victim's address up repeatedly or in bulk to flood them with confirmation mail | identical 202, one confirmation per address per 24 h, client limit, global mail budget, double opt-in, unconfirmed rows purged | SMTP acceptance in smtp4dev stays at one mail for 50 submissions, `MailIntent` count |
| Enumeration of subscribers | identical responses for new, known, suppressed and unsubscribed addresses; preference centre masks the address | response diff test |
| Link scanners confirm or unsubscribe | `GET` changes nothing, `POST` required, one-click only for the RFC 8058 `POST` | scanner GET leaves status unchanged |
| Unsubscribe or preference link forgery | 128-bit random tokens stored hashed, constant-time compare, unknown token identical answer, no address in the URL | forged and swapped token tests |
| CSV injection and malicious import | UTF-8, size and row caps, formula neutralisation on export, import as `pending` unless evidence, role addresses skipped | formula (`=cmd`) and CRLF canaries through import and export |
| Header injection | CR/LF rejected in subject, name and address; subscriber data only in the escaped body; recipients only from the subscriber record | CRLF canaries in `.eml` headers |
| XSS and content injection in campaigns | Markdown `mail` profile, link allowlist R-95-70, no raw HTML, sandboxed preview | HTML/script canaries in preview and sent mail |
| Hijacked admin session sends spam | send permission separate from write, confirmation of the count, rate and safety stop, journaled actions | permission matrix, safety stop test |
| Open redirect via click tracking | target from stored link table, signed URL | tampered signature and parameter tests |
| Click-count privacy | opt-in consent, aggregate daily counters, no IP/UA/ID, GPC/DNT, documented limits; no open pixel | schema canary, consent test |
| Reputation loss (bounces, complaints) | suppression, safety stop, throttling, diagnostics, one-click unsubscribe | bounce-burst test pauses the campaign |
| Data leak of subscriber lists | 403 without data, `no-store`, allowlist DTOs, canaries across API, SSR, logs (redaction of `email`) | canary run |

## Packages (proposal, no Gitea issues yet)

Feature-sized and ordered by dependency (#914: journeys, not layers). Story points are a first estimate for refinement. Each package owns its seven-language texts, tests, security section and abuse-matrix cases; there is no separate "tests" or "docs" package. Package 1 is pulled forward for everyone because it also protects contact mail. The first build-out gets packages 1 to 3 early only if it needs a newsletter (collect and manage a legally clean list) and package 4 once it wants to send from the admin; package 5 is optional.

### Package 1 · Deliverability foundation (8 SP, no dependency)

Goal: bounces are understood, bad addresses stop receiving mail, and the operator can see whether the domain is set up for bulk mail. Protects contact and system mail as well. Covers R-30-01..05 (R-33-30, 31, 33, 35 and the `List-Unsubscribe` composer support).

- **AK-30-01** A mail to a non-existent own-domain address shows `bounced` with the status code; a second matched `5.1.x` report blocks the address and the next attempt ends `suppressed`; a policy error blocks nothing; lifting works.
- **AK-30-02** The diagnostics card shows SPF, DKIM, DMARC and MX with explanations and the DKIM-covers-List-Unsubscribe warning.
- **AK-30-03** A mail of kind `newsletter` built in a test carries both unsubscribe headers; other kinds do not.
- **AK-30-04** The sending pause holds all queued mail and releases it; the safety stop pauses on a bounce burst (R-30-04).

### Package 2 · Sign-up and consent journey (13 SP, needs package 1 for suppression and headers)

Goal: a visitor can subscribe, confirm, change preferences and leave, in seven languages, without a way to abuse the form. Covers R-30-10..18.

- **AK-30-05** Submitting the form yields the neutral page, one confirmation mail in smtp4dev, and after the POST on the confirm page the subscriber is `confirmed` with a consent record holding the text version; 50 repeated submissions send one mail.
- **AK-30-06** One-click `POST` unsubscribes without cookies; a `GET` by a scanner changes nothing; the preference centre changes lists and language.
- **AK-30-07** All newsletter pages and mails render in seven languages with previews; the forged-token, enumeration and rate-limit cases of R-30-18 are green.
- **AK-30-08** The privacy section "Newsletter" exists in seven languages; the sign-up component works without JavaScript and passes the UI checklist at 390, 1024 and 1440 px.

**Built (issue 1247, consent core):** sign-up with the contact chain's order (honeypot, token with minimum time, limits per client and address, validation) and the identical 202, double opt-in with the hashed single-use token (POST only), consent records with the text version and no IP, signed per-subscriber one-click unsubscribe (`POST /newsletter/unsubscribe/<token>`, GET changes nothing), the token pages and the opt-in `bx-newsletter-signup` component in seven languages, erasure and the 14-day purge of unconfirmed rows. **Deferred:** the no-JS HTML adapter (R-30-11), the privacy-page section, the measurement consent and the admin erasure endpoint and export (package 3).

### Package 3 · Subscriber management (8 SP, needs package 2)

Goal: the operator finds, imports, exports and deletes subscribers with the evidence the law asks for. Covers R-30-20..26.

- **AK-30-09** Lists, segments, filters and the consent timeline work in the admin; editorial staff and contact service see nothing, 403 without data.
- **AK-30-10** An import of 1,000 rows with duplicates, role addresses, a formula cell and CRLF yields `pending` subscribers and a report; a `confirmed` import without evidence is refused.
- **AK-30-11** Export neutralises formula cells; access export and erasure remove or return exactly the subscriber's data and leave only the hash.

**Built (issue 1248):** the list with filters (status, language, consent source, sign-up dates, search), counts per status, detail with the consent timeline, import, CSV export, access export and erasure, all Administrator-only (`docs/newsletter.md`). **Deferred:** lists, saved segments and list memberships (they come with the campaigns), adding a single subscriber, the manual `blocked` action, the result report as a separate download (the import answers with it) and the Playwright journey.

### Package 4 · Campaigns (13 SP, needs packages 1 to 3)

Goal: write a campaign in the existing editor, preview and test it, schedule it and watch it being sent safely. Covers R-30-30..37.

- **AK-30-12** An administrator writes a two-language campaign, previews both, sends a test, schedules it with the confirmation of the count, and the subscribers receive it in their language through smtp4dev at the configured rate.
- **AK-30-13** Pause and resume produce no duplicates; a subscriber who unsubscribed meanwhile gets nothing; editing a scheduled campaign unschedules it.
- **AK-30-14** The outbox shows one aggregated row per campaign; header and HTML canaries are neutralised; editorial staff can draft but not send (unless decision 5 changes this).

**Built (issue 1249, part 1 backend and part 2 admin pages):** campaign entity and records, the `mail` Markdown profile, preview, test send, scheduling with the confirmed count, the sending job with the hourly rate, pause/resume/cancel, the consent check at send time, the aggregated outbox row, `newsletter.campaigns.read|write|send` (docs/newsletter.md). **Deferred:** images from the media library, lists and segments, the retry list of failed mails, the Playwright journey.

### Package 5 · Click measurement (3 SP, was 5 SP before open tracking was dropped; needs package 4; optional for a first customer)

Goal: honest aggregate click numbers per campaign, with consent and visible limits. Covers R-30-40..46 and the amendment of `docs/security.md`.

- **AK-30-15** With `tracking = off` no mail contains a rewritten link; no mail ever contains a pixel; with `clicks` consenting subscribers get signed redirect links and the counters per link increase by day.
- **AK-30-16** A consenting subscriber's links are signed redirects and a non-consenting one's are plain; no stored row holds an IP, user agent, token or address (schema canary).
- **AK-30-17** The campaign page shows the click numbers with the limits note; GPC/DNT requests are not counted; forged signatures give 404.

Not a package but part of release: the abuse matrix cases above joined into `docs/security.md` (R-95-62/63) and the release test, a demo fixture set (`make fixtures-demo`: lists, subscribers, one sent campaign) and `docs/newsletter.md`.

## Decisions (stakeholder, 2026-11-13)

Decided in chat; recorded in the issue comment #1018 comment 30452. The stakeholder followed the plan's recommendations with one deviation (decision 2).

1. **Double opt-in:** mandatory and not switchable. Decided.
2. **Tracking (deviation from the draft):** no open-tracking pixel in version 1. Only aggregate click counts, and only with the subscriber's consent. Open rates are unreliable (Apple Mail Privacy Protection), legally sensitive and extra effort. All open-tracking requirements, acceptance criteria and story points were removed (package 5: 5 SP to 3 SP, plan total 47 SP to 45 SP).
3. **Editor:** shared with Blog (Markdown editor plus a stricter mail renderer), no block builder. Decided.
4. **Sending infrastructure:** own SMTP through the `MailAccount` is the only built-in transport; provider relays work through it. Scale ceiling about 10,000 subscribers and 600 mails per hour. Decided.
5. **Who may send:** administrator only schedules and sends; editorial staff draft, preview and test. Decided.
6. **Languages per campaign:** a missing version falls back to the default language. Decided.
7. **CSV import:** always re-permissions through double opt-in; a confirmed import only for the administrator with per-row evidence. Decided.
8. **Consent proof:** timestamp and text version, no IP hash. Decided.
9. **Erased subscribers:** an HMAC of the address is kept so the address is not re-imported. Decided.
10. **Release cut:** package 1 (deliverability) is pulled forward because it also protects contact mail; the build-out gets packages 1 to 3 early only if it needs a newsletter. The newsletter (v3.0.0) follows the content model (v2.2.0). Decided.
11. **Legal review:** the review of the consent text, privacy section and tracking wording is the customer's task (operator and data-protection officer); the starter ships defaults only. Decided.
