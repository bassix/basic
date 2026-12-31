---
name: security
description: Security and abuse-protection stance for basic - threat first, compact checklist, canary method, no silent green. Use when writing or reviewing anything that accepts input, authenticates, sends mail, processes files, publishes data (API, SSR, meta, logs) or configures nginx, Docker, CI or secrets, and when writing or reviewing the PR section "## Security". Not for design or workflow questions.
---

# security

The rules, with their identifiers and evidence, live in `docs/security.md`; data contracts in `plan/90-reference/92-architecture.md`; operations in `docs/operations.md`. This skill is the stance and a checklist, not a copy of the rules. It promises no freedom from spam or defects; it makes every package name its threats and show what it does about them.

## Threat first, then code

Before the first line, answer in three lines: **Who** abuses this (scraper, bot, relay abuser, credential stuffer, foreign site, insider)? **How** (entry point, data, repetition)? **What** limits it, and **which test** observes the side effect (record, `MailIntent`, SMTP acceptance, session), not only the status code? These lines go into the PR text, usually under `## Security`; "not affected" needs a reason.

## Checklist (rule details: `docs/security.md`)

- **Input**: bounded length and charset before expensive work; no CR/LF in address or header fields; strict `Content-Type`; no state change via GET; honeypot, form token, limits, validation in that order.
- **Output**: public responses only from allowlist DTOs; new fields are non-public by default; contacts only masked; internal addresses, tokens and hashes in no channel (API, SSR HTML, transfer state, meta, problem JSON, OpenAPI, logs, media metadata).
- **Encoding and queries**: autoescaping, no `raw` or `bypassSecurityTrust*` outside the sanitized rich-text component; parameterized queries only; no user input in file names, paths, shell arguments or headers.
- **Authentication**: uniform responses for unknown, wrong and deactivated accounts; limits with backoff; single-use reset and invitation tokens, stored hashed; sessions rotated on login and revoked on deactivation, deletion, role or password change; origin check on every mutation; authorization per action, 403 without data (also lists, counters, pickers, paths).
- **Mail**: recipients from `OperatorMailRouting`, the visitor address only as `Reply-To`; `MailIntent` in the same transaction; plaintext DTO, no `raw`; dev and staging mail only to smtp4dev.
- **Uploads**: check content (`finfo` plus format checker), re-encode rasters, sanitize SVG, documents as download only, converters without network and with limits, originals never public.
- **Telemetry**: aggregates only; no IP, user agent, query or user identifier; redact error texts; honor GPC/DNT.
- **Secrets and logs**: secrets only in `.env` (ignored) or Gitea secrets, never in versioned files, issues, `ai-log/`, commits or prompts (`bin/check/secret-scan.sh`); no tokens in logs, referrers or error responses.
- **Infrastructure**: `TRUSTED_PROXIES` strict; rate and connection limits before PHP; read-only containers; security headers and CSP with nonce; no `.git`, `.env` or backups in the web root; `composer audit` and `npm audit` (`make check-audit`) with the [goals for security fixes](../../../plan/00-way-of-working.md#goals-for-security-fixes); `make doctor` for required configuration.

## Canary method

Find the channels first: `bin/graphify.sh query "<Resource or entity>"` shows what reads a class, `rg` the literal uses of a field (skill `graphify`); the graph is a hint, the canary is the proof. Give each field group a unique value (for example `canary-intern-7f3a@example.invalid`) and search all channels, also Base64 and reversed: public API, SSR HTML, `ng-state`, meta, problem JSON, OpenAPI, logs of the whole run, mail headers, HTML and text. Internal canaries appear nowhere, except the `To` header of the operator notification and `From`/`Return-Path` technical addresses (never in mail content or mails to visitors); public contact canaries only masked; allowed fields must appear. For mail also feed HTML, script and CRLF canaries.

## No silent green

Every condition that blocks a merge in a review that loads the review prompt is stated once in `.agents/codex/review-pr.md` ("No silent green" and Verdict); this skill adds none.

## `## Security` table in the PR

Columns: **Security rule** (from `docs/security.md`), **Test** (method or Playwright case), **Evidence** (command output, smtp4dev screenshot, log excerpt) or "n/a because ..." (the form `bin/pr-merge.sh:190–211` checks; the review prompt decides what blocks). Checklist for the author before the PR: threats named, inputs bounded, outputs from allowlist, canaries checked, limits tested with concurrency and forged headers, sessions and tokens invalid after reset, `make check` green including `secret-scan`.
