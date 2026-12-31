# 91 · Product and Scope (Reference)

The product description, scope, non-goals and acceptance criteria of the starter `basic`; shipped behaviour is described by the code, its tests and `docs/`.

## What the starter is

`basic` is the starter for a headless website: Symfony API, Angular website with SSR, Angular admin, Docker operation. A customer project is a build-out that adopts the starter, sets its foundations (colours, typeface, operator, texts) and adds its own pages and features without modifying the starter (`../40-starter/41-build-out.md`). Page content is managed through the one Pages structure and the existing content editor, with no website builder (#914).

## Languages

The website, the admin and all mail templates are available in seven languages: English (default), German, Polish, French, Spanish, Dutch and Italian. The language is in the URL prefix; without one the visitor is redirected by `Accept-Language` (one of the seven, otherwise `en`), and a manual choice is remembered and wins. Numbers, dates and times follow European conventions in every language; English formats with `en-GB`, never `en-US`.

## Public website

- **R-91-01** The header logo is the brand logo (inline SVG, original brand colours in every theme); a build-out replaces it with the media keys `logo` and `logo-dark`. The starter generates no logo during seeding and never shows a text wordmark.
- **R-91-02** Navigation comes from the project's route configuration, with `aria-current` on the active route, full keyboard operation and a full-screen overlay menu on mobile.
- **R-91-03** The language switch leads to the same page in the other language.
- **R-91-04** The light/dark toggle (System/Light/Dark) and the theme switcher (four themes) persist in cookies so that SSR renders the chosen scheme and theme without flicker; invalid values are ignored.
- **Optional cookie notice (#1964):** off by default in Contact and legal settings. When enabled, visitors choose external media through equally weighted controls and can change their choice from the footer. The first-party `bx_consent` cookie holds only a policy version and category bit for 180 days; changed copy asks again. No provider frame is created before consent. Starter privacy templates show its row only while enabled; custom privacy text requires operator adaptation. See `docs/security.md` for verification.
- **R-91-05** Account entry: a silhouette icon at the far right of the header. Signed out it links to the sign-in page; signed in it opens a menu with the person's name, "My account", "Administration" and "Sign out". The same entries are in the mobile overlay. The setting `account.headerLink` (area Identity, default on) hides the entry; the sign-in page stays reachable.
- **R-91-06** Legal pages are templates in `content/legal/<locale>/{legal-notice,privacy,terms}.md` with placeholders from an allowlist (`{{operator.public.*}}`, `{{site.*}}`, `{{date.year}}`). They are placeholders, not legal advice: a template notice shows on the page (switchable in the settings), and with operator data entered they must yield a complete legal notice and a privacy policy that names hosting, server logs, contact form, comments, cookies (session, theme and the strictly necessary `__Host-bx_remember` cookie for remembered sign-in, set only on opt-in since #1849; see `docs/security.md`) and the services used. Terms are optional and not linked by default.
- **R-91-07** Markdown is used only for blog posts and legal pages (CommonMark and GFM tables, HTML sanitiser); other page texts are translation keys.
- **R-91-08** The footer shows operator data from `GET /api/operator` (positive field list; public e-mail and phone as `MaskedContact`); internal recipients and transport addresses never appear.
- **R-91-09** The footer links the legal pages, the language and theme switches and `© {{date.year}} {{operator.public.name}}`.
- **R-91-10** `<title>`, meta description, `<html lang>`, `hreflang`, canonical and Open Graph basics come from page and operator data; blog posts add `article:published_time` and `article:section`.
- **R-91-11** `public` uses SSR with hydration; `admin` has none.
- **R-91-12** Lighthouse (mobile, median of three runs against the local prod stack) on home, blog post and contact: Performance >= 90, Accessibility 100, Best Practices >= 95, SEO 100; axe without violations in both themes.

Images, videos and documents in pages come from the media library by key (`<bx-picture key="...">`); brand assets and abstract SVG compositions are source material under the binary-file rule.

## Blog and contact

- **R-91-20** A post has per language title, slug, teaser, Markdown body, optional teaser image, publication time, status `draft|published`, at least one category and any number of tags. Categories, tags and further taxonomies are runtime data the operator manages, never fixed in Core. See `../30-features/36-blog.md`.
- **R-91-21a1** Each comment MUST carry an author name (#1968).
- **R-91-21a2** Comment messages MUST be plain text.
- **R-91-21b1** Guest comments MUST retain a guest e-mail address.
- **R-91-21b2** Public responses MUST NOT expose guest e-mail addresses.
- **R-91-21c** Visitor submissions MUST enter moderation without automatic approval.
- **R-91-21d1** Module `comments` MUST be unavailable by default.
- **R-91-21d2** Module `comments` MUST be off by default.
- **R-91-21e1** Comment activation MUST require Blog.
- **R-91-21e2** Comment activation MUST require content model v4.
- **R-91-21f** Disabled public comment routes MUST answer 404.
- **R-91-21g** Authenticated admin reads MUST require `comments.read` even while the module is disabled.
- **R-91-21h** Permanent deletion MUST require `comments.delete` even while the module is disabled.
- **R-91-21i** Content settings MUST expose boolean `comments.defaultOpen`, defaulting to true.
- **R-91-21j** Content settings MUST expose boolean `comments.customersOnly`, defaulting to false.
- **R-91-21k** Content settings MUST expose boolean `comments.notifyOperator`, defaulting to true.
- **R-91-21l** Closing a post MUST keep its approved comments publicly visible.
- **R-91-21m** A closed post MUST refuse new submissions with 403 (R-95-22).
- **R-91-22** Unpublished posts are not publicly reachable (404), not even through comments.
- **R-91-30** The contact form has name, e-mail, optional subject, message and a required consent with a link to the privacy policy; validation is identical on client and server.
- **R-91-31** A request is stored (`ContactRequest`) and mailed asynchronously to the internal recipients (`Reply-To` = sender, at least once with a dedup window, R-95-51). A confirmation to the sender is off by default and, when enabled, neutral, without echo, with cooldown and send budget (R-95-19). The success page names no operator data in plain text.
- **R-91-32** Protection follows R-95-10 to R-95-14.

## Admin

- **R-91-40** Sign-in with e-mail and password (8 to 128 characters, `NotCompromisedPassword`, R-95-31), forgotten-password reset (R-95-34) and logout, reached from the website. There is no self-registration of staff; customer registration is available only with the `customers` module (R-95-15/16). Staff accounts are personal, invited by mail, with status `pending|active|deactivated|trash`. Accounts have four combinable profiles: `ROLE_ADMIN`, `ROLE_EDITORIAL`, `ROLE_CONTACT` and `ROLE_CUSTOMER` (see [Permissions in plan 92](92-architecture.md#permissions)). Operator, settings, users, mail accounts and backup are admin only; deactivation and trash revoke all sessions and access links; the last active admin remains. Own-account refusals follow R-95-35a3. The delete permission covers trash, restore and permanent deletion (only from the trash). Restore returns the prior state and role without reviving sessions or links or sending mail; there is no automatic emptying. An administrator may reactivate a deactivated account with its existing profiles and password; old sessions and links stay invalid, and no mail is sent.
- **R-91-41** Areas: dashboard, blog, comments, contact requests, media, operator, settings, users, greeting names and, behind a flag, the assistant.
- **R-91-42** The admin adopts the website's foundations, is denser, multilingual and has no hero dramaturgy.
- **R-91-50** While `SetupState` is incomplete, website and admin redirect to `/admin/setup`, reachable only with the `SETUP_TOKEN` from `make setup`. Completion is a single transaction under lock; afterwards `GET /api/setup/status` answers `{ required: false }`. Demo content is an option, default off, and never creates users.
- **R-91-60** Design: scale, typography, space and one colour world; motion limited to a one-time letter reveal (500 ms), state changes up to 200 ms and continuous motion inside `bx-motion` scenes (R-93-30); `prefers-reduced-motion` switches everything off. All design-system values come from the tokens that a build-out defines once (`93-design-system.md`); a motion score holds the drawing's choreography within starter limits.
- **R-91-70** The assistant is a port `AssistantInterface` with adapters `Null` (default) and `Ollama` (`ASSISTANT_DSN`); drafts only, never automatic sending, visible only with an active adapter.

## Communication, insights and media

- **R-91-90** The operator maintains the SMTP and IMAP account in the admin, tests it and sends a test mail; `.env` is only the bootstrap. Every system mail appears in the Sent folder (security mails with tokens excluded) and in the admin outbox with independent evidence. Limits: SMTP acceptance is not an inbox, no tracking pixel (R-95-56), delivery is recognisable only through reports (`../30-features/33-communication.md`).
- **R-91-91** Settings are organised by area: operator, identity, Communication, security, content, media, system (R-33-20).
- **R-91-95** The dashboard shows visitors, page views, popular pages and open client errors. Counting is cookieless, without fingerprinting and without recognition beyond the day; GPC and DNT are honoured and the privacy policy describes it (`../30-features/34-insights.md`).
- **R-91-96** The apps report errors, API errors, CSP violations and Web Vitals without personal data to `/api/telemetry`; they are condensed into error groups, never stored as single events and deleted after fixed periods.
- **R-91-80** The media library takes images, videos and documents, checks them by content, converts them to web formats, delivers them with immutable addressing and references them by key. Files are never in the repository or the database (`../30-features/35-media.md`).
- **R-91-81** Media scope in the starter: upload, conversion, admin management and demo fixtures.
- **R-91-82** Demo content (`fixtures/demo/`) is part of the repository, imported only by explicit operator action or the wizard option, and obeys the size rules R-35-50/51.

## Privacy and go-live

- **R-91-97** Retention follows the data lifecycle below; the admin offers "show and delete data for an e-mail address" (contact requests, comments, outbox metadata), which also deletes the affected `.eml` files and cancels pending send and filing jobs. Nothing promises "everything deleted" while copies exist in the mailbox or backups. `docs/privacy-operations.md` is the operator's checklist (access requests, deletion, breach notification, processing agreements; not legal advice).

  | Data class | Period | Deletion | Responsibility |
  |---|---|---|---|
  | Contact request | `contact.retentionDays` (365) | Record and `.eml` deleted; `MailIntent` anonymised to a hash | Application |
  | Mail snapshot (`.eml`) | `communication.retention.contentDays` (90) | File deleted, metadata kept to `metadataDays` (365) | Application |
  | Sent copy in the mailbox | none | Not deleted by the application (no IMAP delete right) | Operator |
  | Backups | `BACKUP_KEEP` | Rotation; `deletion_log` is reapplied after every restore | Operator, application |

Comments, including guest e-mail addresses, remain until the operator deletes them. No IP or IP hash is stored with a comment. Spam may move to trash automatically, but no rule deletes comment data (#1968).
  | Insights | R-34-09 | Aggregates without personal reference | Application |

- **R-91-98** Every admin area ships a short guide `docs/handbook/<area>.md` (English, Playwright screenshots) with its feature.
- **R-91-99** `docs/go-live.md` lists domain and DNS, SPF/DKIM/DMARC, HTTPS and HSTS, redirects of old URLs, reviewed legal pages, backup target, external monitoring and Search Console verification.

## Customer account and frames

The starter stays a website without a shop. Until the switch in #2515, staff and customers share one account with rights and one auth feature. "Customer" is a profile an administrator sets deliberately on an existing account, never automatically because it has staff rights. The module `customers` is off by default. When enabled, registration defaults to "by invitation only"; its modes are defined in R-95-15/16 (#1847, 2026-11-26, Q2 and Q3).

The [current identity rules](../30-features/31-identity.md#until-the-switch) R-91-100, R-91-101, R-91-103, R-91-104 and R-91-106 remain in force through the transition. AK-91-09 to AK-91-15 still cover this behaviour.

- **R-91-102** Customer invitation checks and password setup MUST preserve an unrelated signed-in identity and MUST NOT sign in the invited account (AK-91-11).
- **R-91-105** “Commenting as” MUST use the current customer identity; staff rights alone MUST NOT confer a customer identity (AK-91-14).

The customer account offers registration with double opt-in, invitation, sign-in and sign-out, password reset and change, own details, confirmed e-mail change and data export. Every account, staff included, can change its login address through confirmation at the new address and a notice to the old one (Q8). Every deactivated account can be reactivated (Q4). "Close my account" moves a customer-only account to the account trash and erases nothing; erasure is a manual permanent deletion by staff on request. Closing an account with staff rights removes only its customer profile (Q6 and Q10; R-95-35a3). Users and Customers each show the trashed accounts of their kind; an account closed by its owner uses the same trash as #1821 (#1847, 2026-11-26).

Sign-in, registration and "My account" have fixed application routes. An editor cannot move or unpublish them. An optional `account` block can be placed on a managed page and links to those routes (Q1). "My account" uses the standard website frame; task pages use the focused frame (R-93-26). The admin keeps its own sign-in shell (#1847, 2026-11-26, Q7).

See [Identity](../30-features/31-identity.md) for separate staff and customer accounts, the [delivery order](../30-features/31-identity.md#17-delivery-order) and the [implementation issues](../30-features/31-identity.md#22-issue-cut).

## Non-goals

No shop (e-commerce, catalogue, payments, orders), no website builder or WYSIWYG, no image editing or rights management (media folders are supported), no multi-tenancy, no plugin system, no full-text site search, no self-registration of staff, no freely configurable roles, no permissions derived from e-mail domains, no anonymisation of accounts (until commerce brings retention holds; erasure on request uses manual permanent deletion from the trash, #1847, 2026-11-26), no external identity system, no tracking, no chunked upload, no virus scan (extension point), no MFA, no exactly-once mail delivery (R-95-51), no secrecy of publicly displayed contact data (masking is a hurdle, R-95-05a), no multiple instances or multi-host operation, no third-party content such as YouTube or maps in the starter (extension point with a 2-click solution), no operations monitoring and alerting.

## Acceptance of the starter

- **AK-91-01** Fresh clone, `make setup && DOCKER_MODE=staging make up`, wizard with the token and demo content ticked: home page with hero and library logo, the blog with demo categories, posts and comments, contact form with mail in smtp4dev, filled legal pages, seven languages, both themes.
- **AK-91-02** The same on `DB=mariadb`, `postgres` and `sqlite`.
- **AK-91-03** Sign-in, reset and logout; the staff flow from invitation to offboarding on three engines; throttling and budgets effective; abuse matrix R-95-62, canary matrices R-95-60/61 passed; logs without tokens or internal addresses (R-95-70).
- **AK-91-04** R-91-12 met, all quality commands green, core functions tested.
- **AK-91-05** A build-out adopts two consecutive starter updates without conflict.
- **AK-91-06** README to the GitHub standard, MIT licence, CHANGELOG, `UPGRADING.md`.
- **AK-91-07** Image, video and PDF upload; variants appear; backup, empty stack and restore bring back all media and references; no binary file over 2 MB and no uploaded or generated media in the repository (CI test).
- **AK-91-08** All mail occasions render in seven languages as HTML and text with inline CSS and no unresolved variables; a project override of a partial takes effect; a visual check in named clients (Outlook, Gmail, Apple Mail) is documented; `MailIntent` states and SMTP acceptance are observed in smtp4dev.
- **AK-91-09** R-91-100: functional test `CustomerSignInTest::testOneBrowserReplacesItsIdentityWithoutCarryingPrivileges` verifies the single current identity in both sign-in orders.
- **AK-91-10** R-91-101: the same functional test seeds build-out attributes, CSRF and flash state; verifies their removal, the new identity's permissions and device, and rejection of the old session and remembered cookies in both orders, with and without remembered sign-in.
- **AK-91-11** R-91-102: functional test `CustomerSignInTest::testCustomerInvitationAndPasswordSetupLeaveTheStaffIdentityUntilExplicitSignOut` verifies preserved staff state during redemption and clean customer state after explicit sign-out and sign-in.
- **AK-91-12** R-91-103: Playwright `customer-account.spec.ts` and `customer-admin-journey.ts` verify staff access, explicit sign-out and subsequent customer sign-in.
- **AK-91-13** R-91-104: Playwright `customer-account.spec.ts` verifies fresh staff sign-in over a customer session and the resulting staff identity.
- **AK-91-14** R-91-105: browser verification with the comments module enabled checks “commenting as” after each sign-in order and refusal for staff without Customer.
- **AK-91-15** R-91-106: Jest `admin-session.spec.ts` and `account-entry.spec.ts` verify replacement broadcasts and stale-response rejection in both directions; Playwright `customer-account.spec.ts` verifies two pages sharing a browser context discard personal views without reloading.
