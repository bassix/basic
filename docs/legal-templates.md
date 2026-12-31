# Adapting the legal templates

This document tells an operator what to decide and verify before publishing the legal page models; it is not legal advice. Review baseline: 3 November 2026. The models fit an operator established in Germany under German provider law and EU data protection law; seven translations do not create seven national legal opinions, and qualified review of the actual operator and service is required.

The runtime files are `content/legal/<locale>/{legal-notice,privacy,terms}.md`. `terms` is served only while the setting `legal.terms` is on (see the [template instructions](../content/legal/README.md)); it covers a website with a contact form and is not sufficient once a shop, paid services or customer accounts exist. Adapt through `content/project/legal/`. Complete every visible bracketed instruction before production, remove inapplicable sections only after assessment, keep all published languages consistent, and do not hide the template notice.

## Mail footer and samples

Every new mail snapshots the public operator's legal name/form, postal address, registered office, representatives, released register fields, VAT ID and public contact channels; unset values are omitted and internal or private contact fields never fill gaps. Legal notice and privacy URLs use `APP_PUBLIC_BASE_URL`. Queued payloads keep their original footer.

The style guide at `/<locale>/styleguide/templates#shells-email` renders the production Twig preview through the admin API (`admin.access`) for six templates and seven languages; previews never send, queue or persist anything (R-95-52). For sample files run from `backend/` without a database:

```sh
mkdir -p ../tmp/mail-samples
MAIL_SAMPLES_DIR=../tmp/mail-samples \
  php vendor/bin/phpunit --bootstrap vendor/autoload.php tests/Unit/Mail/MailPreviewsTest.php
```

This writes 84 HTML/text files with a synthetic operator; generated evidence stays outside Git. Compare the preview at 390 px and at least 600 px, light and dark, with a real mail in smtp4dev. The baseline uses a fixed light palette; clients that recolour mail need their own check.

The starter seed supplies a complete fictional demo operator (all four public contact kinds, illustrative register and tax details). DEMO identifiers and the fictional trade name are not real registrations; replace them before publishing a real service. A repeated seed repairs only a recognized, unchanged demo and preserves edited profiles.

## Operator decisions before publication

1. Establish the full legal identity, service address, representative and jurisdiction. The public profile must contain every mandatory disclosure; never publish internal contacts to fill a gap.
2. Verify registers, VAT/economic IDs, authorisation, professional rules and capital, liquidation or audiovisual-media disclosures. Owner, general contact, editorially responsible person and data protection officer are different roles.
3. Decide whether journalistic-editorial content requires the section 18(2) MStV notice; section 18(1) duties can also apply outside DDG's commercial scope.
4. Confirm complete e-mail and rapid direct communication details through the public operator model. Electronic contacts are masked in responses and shown after hydration; a no-JavaScript path is excluded by stakeholder decision (2026-11-03), so add no plain-text fallback. Verify keyboard and assistive-technology access; additional consumer-contract communication duties remain the operator's assessment.
5. If a DPO is appointed, publish direct DPO contact details from an approved public source. The model fills only the public DPO name and must not expose the private `dpoEmail`.
6. Identify hosting and mail providers, sub-processors, locations, support access and contracts; add the actual external password-check configuration and any offered messenger.
7. Inventory logs at proxy, web server, application, container platform and host (fields, necessity, access, retention, deletion). The standard deployment establishes neither IP truncation nor a seven-day limit, and a keyed hash is not anonymous merely because it is not a raw address.
8. Establish a deletion schedule for contact messages, mail states, accounts, used/expired links, sessions, mailbox copies and backups; `contactRetentionDays` does not implement deletion. Reconcile restored backups with deletion requests.
9. Assess every cookie/local-storage operation: section 25 TDDDG is separate from the GDPR basis, first-party or cookieless operation is no exemption by itself, and one-year preference persistence needs a service-specific assessment.
10. Align the contact form's required "consent" wording with the chosen legal basis; a compulsory acknowledgement or checkbox is not a lawful basis. Advertising permission is separate. Do not change this wording inside another package's UI files.
11. Provide invited staff with the Article 14 information at the proper time, including the source of initial details and the contractual/employment basis.
12. Assess transfers outside the EEA, including provider support; a hash prefix alone does not settle identifiability. Identify an adequacy decision or lawful instrument and do not claim SCCs or certifications the recipient lacks.
13. Before switching `legal.terms` on, complete the terms' liability, governing-law and services fields and check them against the actual offer.
14. Select an actual consumer-dispute participation statement and check sector-specific consumer information, distance-contract duties and BFSG applicability; automated accessibility checks are no certification.

## Dispute-resolution decision

Section 36 VSBG distinguishes the participation-status notice from naming a body where participation is required or committed to; the exception for undertakings with at most ten employees on the preceding 31 December concerns section 36(1) no. 1 only. Section 37 separately requires text-form information after an unresolved consumer-contract dispute. Replace the model's instruction with the applicable statement: neither obliged nor willing (say so); voluntarily committed (name the body, postal address, website and the commitment); legally obliged (name the body, address, website and explain participation). The EU ODR platform was discontinued by Regulation (EU) 2024/3228; do not restore its link or confuse that with removal of VSBG duties.

## Verified implementation and limits

| Topic | Evidence | Consequence |
|---|---|---|
| Placeholders | `Placeholders` resolves only public operator/site fields; `ContactSpans` inserts masked markers | No private contact is published |
| Access logging | `docker/nginx/default.conf`: raw connection address, method, query-free path, status, bytes (behind Caddy the proxy address) | No claim of truncated IPs; operator completes the inventory |
| Log retention | Compose bounds file sizes and counts, not a seven-day lifetime | Hosting-specific retention statement required |
| Preferences | `bx_scheme`, `bx_theme`, `bx_lang` for one year after a choice | Listed without a blanket consent exemption |
| Account sessions | `framework.yaml`: `__Host-bx_session`, server idle limit twelve hours | Do not claim only three cookies exist |
| Customer area | `framework.yaml`: parameter `app.customer_session.cookie`, `__Host-bx_customer` (`bx_customer` in `dev`); `security.yaml`: `remember_me.name` of the firewall `customer`, `__Host-bx_customer_remember`, for a customer who chose "stay signed in". All three are set only where the module `customer_account` is available and switched on ([customer-account.md](customer-account.md#the-customer-area-of-the-person-model)) | The three rows are part of every shipped template and say "where the website offers one"; a project without the customer area may remove them in its override |
| Admin local storage | Full browser storage inventory below, including account/list families | Purposes, triggers, audiences and persistence listed |
| Contact intake | `SubmitContactRequest`: message fields, keyed client/content hashes, queued notifications, visitor Reply-To | Describe without promising anonymity |
| Cleanup | `TrashSpamContactRequests` (spam moved to trash after 30 days from receipt or the last staff restore), `RetainMailRecords` (mail content after 90 days, metadata after 365 days) | Only staff permanently delete contact requests from Trash; verify the scheduler |
| Password check | `NotCompromisedPasswordCheck`: server-side prefix-range query, no password, full hash or address sent; provider Superlative Enterprises Pty Ltd, Australia | Disclose; transfer assessment still required |
| Audience measurement | The usage statistics (`docs/insights.md`) are off by default; the templates say that there is no audience-measurement service | Before switching them on, add the privacy text of `docs/insights-privacy-text.md` to the project override and make your own legal assessment (including section 25 TDDDG) |
| Unimplemented features | No error groups, Web Vitals or other measurement | Do not describe planned Insights, Media or News as processing data |

Infrastructure minimisation, deletion automation, a dedicated public DPO contact and form improvements are operational work beyond this text; record remaining gaps in the release work before production.

## Browser storage inventory (#2106)

The shipped templates use this inventory; project overrides need their own assessment.
A wildcard denotes the entire family: account suffixes for hints and media preferences,
list plus account suffixes for admin list sizes. Local storage has no automatic expiry.

| Name | Storage, trigger, purpose and audience | Lifetime |
|---|---|---|
| `bx_scheme` | Cookie; visitors choosing light or dark; remembers appearance (system removes it) | 1 year |
| `bx_theme` | Cookie; visitors choosing a colour theme; remembers appearance | 1 year |
| `bx_lang` | Cookie; visitors choosing a website language; remembers language | 1 year |
| `bx_consent` | Cookie; visitors saving the notice; remembers notice version and external-media choice | 180 days |
| `__Host-bx_session` | Cookie; accounts signing in; maintains authorised access | Until the browser session ends; server idle limit 12 hours |
| `bx_session` | Cookie; development alias of __Host-bx_session for accounts signing in over HTTP; maintains authorised access | Until the browser session ends; server idle limit 12 hours |
| `__Host-bx_remember` | Cookie; accounts choosing “remember me” at sign-in; restores authorised access | Operator-configured duration, 14 days by default; renewed on use |
| `__Host-bx_customer` | Cookie; customers signing in to the customer area, where the website offers one; maintains authorised access | Until the browser session ends; server idle limit 12 hours |
| `bx_customer` | Cookie; development alias of the cookie of the customer area, for customers signing in over HTTP; maintains authorised access | Until the browser session ends; server idle limit 12 hours |
| `__Host-bx_customer_remember` | Cookie; customers choosing “stay signed in” at sign-in to the customer area; restores authorised access | Operator-configured duration, 14 days by default; renewed on use |
| `bx_admin_lang` | Local storage; admin visitors choosing a language or following a website link with a language; remembers admin language | Until removed or browser storage is cleared |
| `bx_admin_sidebar:*` | Local storage; admin visitors collapsing the sidebar; remembers navigation layout | Until removed or browser storage is cleared |
| `bx_admin_hints:*` | Local storage; signed-in staff opening or closing hints; remembers expanded hints per account | Until removed or browser storage is cleared |
| `bx_media_view:*` | Local storage; signed-in staff choosing media grid or list; remembers view per account | Until removed or browser storage is cleared |
| `bx_media_page_size:*` | Local storage; signed-in staff choosing media page size; remembers items per page per account (legacy Media key) | Until removed or browser storage is cleared |
| `bx_admin_list_page_size:*` | Local storage; when signed-in staff change list settings; remembers page size and, for lists that offer them, row density and hidden columns per list and account | Until removed or browser storage is cleared |
| `bx_listing_view` | Local storage; visitors choosing Blog or News grid or list; remembers listing layout | Until removed or browser storage is cleared |

Implementation references (under `frontend/libs/core/` unless stated otherwise):

- `components/theme-toggle/{cookie,scheme,theme,theme-service}.ts`: appearance cookies, one year; system expires the scheme cookie.
- `i18n/src/locales.ts` and `components/{language-switch,language-menu}/`: language cookie after a choice, one year.
- `components/cookie-notice/{consent-cookie,consent-state}.ts`: notice save, 180 days; the row remains conditional on the notice being enabled.
- `backend/config/packages/framework.yaml`: session name, browser-session expiry and twelve-hour server idle limit; `when@dev` uses `bx_session`. The parameter `app.customer_session.cookie` in the same file names the cookie of the customer area, `__Host-bx_customer` (`bx_customer` in `when@dev`), with the same expiry and idle limit; `tools/storage-disclosure.mjs` reads the parameter. The firewall `customer` in `backend/config/packages/security.yaml` names `__Host-bx_customer_remember` under `remember_me`, with the lifetime of the staff cookie.
- `backend/config/packages/security.yaml`, `backend/src/Core/Identity/Presentation/Security/StaffRememberMe.php`, `RememberTokens.php` and `backend/src/Core/Site/Domain/Settings.php`: Secure remembered-device cookie, operator-configured lifetime (default 14 days), renewed on use.
- `features/admin-language/{admin-locale,admin-language}.ts`: admin language, including the website's language handover.
- `templates/admin-layout/admin-layout.ts`: collapsed sidebar and expanded navigation groups.
- `features/admin-layout/admin-hints.ts`: opened hints per staff account.
- `features/admin-layout/admin-list-preferences.ts`: page size per list and account; the optional view preferences store row density and hidden columns under the same key family with a `:view` suffix. Media preserves its legacy page-size key.
- `contexts/media/admin/media/media-preferences.ts`: media view per account.
- `contexts/blog/public/listing-view.ts`: public Blog/News view choice.

The three preference cookies carry `Secure` on HTTPS, including scheme expiry; HTTP development still works.
The standard notice describes deliberate appearance/language choices without deciding a blanket storage exemption.
Standard copy version 2 invalidates previously saved notice versions without changing the content-addressing contract.

Wording reference: GitHub's Cookies page (`https://docs.github.com/en/site-policy/privacy-policies/github-cookies`),
for naming the storage, its purpose and expiry. No text is copied, and its legal assessment is not adopted.
This offline task did not fetch or verify that reference.

`frontend/tools/storage-disclosure.test.mjs` derives keys from production declarations and writers
and compares complete sets in both directions for every shipped language and this inventory.
It reads `content/legal/` explicitly; project overrides cannot hide a deficient starter template.

## Primary sources

[GDPR](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX%3A32016R0679) (Articles 5–6, 12–14, 15–22, 28, 37, 44–49, 77), [supervisory guidance on Articles 13 and 14](https://www.lfd.niedersachsen.de/dsgvo/informationspflichten_auskunftsrechte/informationspflichten-aus-art-13-und-14-ds-gvo-165813.html), [DDG section 5](https://www.gesetze-im-internet.de/ddg/__5.html), [MStV section 18](https://www.gesetze-bayern.de/Content/Document/MStV-18), [VSBG](https://www.gesetze-im-internet.de/vsbg/BJNR025410016.html), [ODR repeal](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX%3A32024R3228), [TDDDG section 25](https://www.gesetze-im-internet.de/ttdsg/__25.html), [EDPB Guidelines on Article 5(3)](https://www.edpb.europa.eu/documents/guideline/guidelines-22023-on-technical-scope-of-art-53-of-eprivacy-directive_en), [CJEU C-673/17 Planet49](https://eur-lex.europa.eu/legal-content/EN/ALL/?uri=CELEX%3A62017CJ0673), [CJEU C-582/14 Breyer](https://eur-lex.europa.eu/legal-content/EN/ALL/?uri=CELEX%3A62014CJ0582), [CJEU C-298/07](https://eur-lex.europa.eu/legal-content/EN/ALL/?uri=CELEX%3A62007CJ0298) and [Article 246a EGBGB](https://www.gesetze-im-internet.de/bgbeg/art_246a__1.html), [BFSG section 1](https://www.gesetze-im-internet.de/bfsg/__1.html) and [section 3](https://www.gesetze-im-internet.de/bfsg/__3.html), [Pwned Passwords API](https://haveibeenpwned.com/API/v3#PwnedPasswords) and [privacy notice](https://haveibeenpwned.com/Privacy). Reassess the text whenever the operator, hosting, providers, purposes or functions change.

## Newsletter availability

The privacy templates in all seven languages carry a conditional newsletter section (R-30-14).
`<!-- section:newsletter -->` … `<!-- /section:newsletter -->` encloses it. Public rendering,
published revisions and admin previews use the same `NewsletterAvailability` check as the public
sign-up: the verified SMTP account must be neither paused nor held. Rendering strips the markers,
retains their content only while sending is available, then resolves placeholders and sanitizes Markdown.
Unmarked project overrides remain untouched. Runtime revisions must preserve the marker pair to
retain the condition. Review the visible completion fields for the actual mail processor, transfer
safeguards, consent-evidence retention and cleanup scheduler before publishing.

## Starter tests and project overrides

`LegalTemplatesRenderTest`, `LegalCanaryMatrixTest`, the privacy marker check in `CustomerRegistrationTest`
and the template checks in `UsageSettingsTest`
explicitly select the shipped Markdown and labels in `content/legal/`. They keep their full
seven-language rendering, switch and canary assertions when a build-out supplies its own legal
texts. Runtime reads still prefer `content/project/legal/<locale>/`, including its labels;
`FilesystemLegalContentTest` checks that precedence and the explicit starter-source selection.
The `german-legal` conformance profile exercises the effective project source through the public
endpoint beside those starter-template contracts.

A project adapting a shipped template should keep its public-placeholder rows for the disclosures
it still uses, including optional contact channels. Empty values remove their rows at render time;
removing a row prevents a later operator value from appearing. Inapplicable sections may be removed
after assessment. An independently written replacement has no requirement to reproduce the starter's
rows or all four demo contact channels. The starter assertions apply only to its shipped templates.
Project tests in `backend/tests/Project/` must request the effective legal endpoint and assert their
own required disclosures and completion rules, masked contacts and absence of unresolved placeholders.
Keep privacy switches and conditional section markers for any starter features the replacement uses.
