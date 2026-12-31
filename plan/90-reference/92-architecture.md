# 92 · Architecture (Reference)

This file holds the architecture decisions and data contracts that shape the starter; versions are in `docs/versions.md`, security rules in `docs/security.md`, operations in `docs/operations.md`.

## Monorepo with starter and build-out areas

```text
basic/
├── backend/
│   ├── src/Core/            Starter: Shared, Site, Identity, Media, Content, Blog, Comment, Contact, Mail, Newsletter, Customers, Insights, Fixtures
│   ├── src/Project/         Build-out: own contexts, extensions, overrides
│   ├── config/              Starter; config/project/*.yaml are loaded last (build-out)
│   ├── templates/core/      Mail and error templates of the starter
│   ├── templates/project/   a file with the same name overrides the core template
│   ├── migrations/{mariadb,postgresql,sqlite}/{core,project}/
│   └── var/media/{private,public,protected}/   runtime data (volume `media`), never in the repository
├── frontend/
│   ├── apps/public/         SSR + hydration            apps/admin/   Browser build
│   ├── libs/core/{basics,components,templates,features/*,contexts/*,pages-default,api,i18n}/
│   └── libs/project/{pages,components,features,i18n,assets}/
├── content/legal/{en,de,pl,fr,es,nl,it}/   legal page templates (starter), content/project/ (build-out)
├── fixtures/{demo,e2e}/     demo and test content (starter), fixtures/project/ (build-out)
├── design/                  principles.md, tokens.json, tokens.schema.json
├── docker/ · docker-compose.yaml · docker-compose.<service>[.dev].yml · bin/ · Makefile
├── .starter.json            manifest of build-out paths (plan/40-starter/41-build-out.md)
└── plan/ · docs/ · ai-log/ · AGENTS.md · .agents/skills/ · .agents/templates/
```

Everything under `Core`/`core` belongs to the starter and is never edited in a build-out; customization goes through the extension points below and the project areas (`plan/40-starter/41-build-out.md`).

## Internationalization

Website, admin and all mail templates exist in seven languages: English (default), German, Polish, French, Spanish, Dutch, Italian. Visitors are redirected by `Accept-Language` when it is one of the seven, otherwise to English; a manual choice is remembered and wins. `Settings.locales` is a subset containing `defaultLocale`. Route slugs are English for the default language.

## Backend: bounded contexts and layers

Modular monolith. Every context has `Domain`, `Application`, `Infrastructure`, `Presentation`; Deptrac enforces Presentation to Application to Domain and Infrastructure to Application/Domain. Contexts talk through application ports, never entities. Domain has no framework attributes; Doctrine mapping is XML in `Infrastructure/Persistence/Mapping/`. IDs are UUID v7; time via `Clock`, randomness via `RandomPicker`.

| Context | Owns | Use cases |
| --- | --- | --- |
| Shared | value objects (Uuid, Locale, Slug, EmailAddress, PhoneNumber, `MaskedContact`), ports `Clock`, `RandomPicker`, `MarkdownRenderer`, `PlaceholderProvider`, `AntiSpamInterface` (verdict `ok\|spam\|rateLimited\|budgetExceeded\|expired`), `NotificationRequest`, problem-JSON listener, Monolog redaction | cross-cutting |
| Site | `Operator`, `Settings`, `GreetingName`, `SetupState` | read/change site and operator, setup |
| Accounts (`Identity`) | `User`, `Invitation`, `PasswordResetRequest`, port `PermissionCatalog`, one voter per action | login, reset, invitations, profiles, last-admin invariant |
| Media | `MediaAsset`, ports `MediaStorage`, `MediaConverterInterface`, `MediaValidator` | import, upload, process, check, prune, fixtures |
| Blog | legacy `Post`/`PostTranslation`, `Taxonomy`/`Term`, `BlogSettings` | lists, detail, terms, feed |
| Content | v4 `Page` of type `post`, snapshots and language states; published port `CommentPosts` with `CommentPost` | publication and public post projections |
| Comments | `Comment` (`post_comment`), independent of post deletion; XML mapping | moderated submissions and one reply level per post/language (#1968) |
| Contact | enquiry (`ContactRequest`), intents via `MailDispatcher` in the same transaction | accept, deliver, Inbox, release from quarantine |
| E-mail | sole owner of `MailIntent`, `MailAccount`, `MailArchive`, `MailEvent`, `MailSuppression`; ports `MailDispatcher`, `MailTransportFactory`, `MailboxArchive`, `BounceReader`, `DeliveryReportSource` | `plan/30-features/33-communication.md` |
| Statistics | aggregate tables only, ports `VisitorKey`, `UserAgentClassifier`, `TelemetryIngest` | `plan/30-features/34-insights.md` |

Extension points of the backend (the starter provides them, a build-out uses them; each is documented in `docs/extension-points.md`):

- Domain events via Messenger: `ContactRequestReceived`. `CommentSubmitted`, `PostPublished`, `MediaUploaded` and `MediaProcessed` are planned, not available yet.
- Protected media: action `media.protected.read` (starter: `ROLE_ADMIN` only); a build-out replaces the voter.
- Customer profiles and voters via `config/project/permissions.yaml`; existing profiles are never extended and no profile silently gains rights on update. Planned, not available yet.
- Customer accounts share Identity with staff (#1847, 2026-11-26): sign-in and session API paths stay neutral (`/api/login`, `/api/logout`, `/api/me`, `/api/session`), the website links only `/<locale>/login` and `/<locale>/account`, and `/api/session` carries no permissions.
- Service decoration (`#[AsDecorator]`) for mail composition, anti-spam heuristic and placeholder provider.
- `ContactFormExtensionInterface` adds fields and validation; data lands in `ContactRequest.extra` (JSON).
- Template override: Twig loader path `templates/project` before `templates/core`; configuration `config/project/*.yaml` after the core files.

### Architecture gate (`backend/deptrac.yaml`)

`backend/deptrac.yaml` is the single place of the rules; a dependency no rule names is a violation. Vendors are classified (Uid, Framework, Persistence, Http, Utility); an unclassified vendor namespace may not be used by any Core layer. Domain uses no vendor; Application uses Framework, Uid and Utility; Infrastructure adds Persistence and Http; Presentation adds Http. A layer reaches another context only through a named edge and only through the published contract classes of the target context; a new edge needs the Product Owner. Exceptions are listed in the header of `deptrac.yaml`. `backend/tests/Architecture/DeptracGateTest.php` proves the gate against throwaway source trees.

### Site read contracts

Foreign contexts read Site through immutable `final readonly` snapshots, never the `Settings` or `Operator` entities: `SiteBrandReader` (`SiteBrand`), `ContactRulesReader` (`ContactRules`), `MailRoutingReader` (`OperatorMailRouting`), `OperatorMailFooter` (`OperatorFooterSnapshot`). A missing settings row or operator yields `null` and the consumer decides how to fail.

## Data contract Site

`Operator` is an aggregate with field groups (fields are strings except lists and `countryCode`; \* required for every legal form):

| Group | Fields | Visibility |
| --- | --- | --- |
| Company | `legalName`\*, `tradeName`, `legalForm` (enum) | public |
| Person roles | `owner`, `representatives[]`, `contactPerson`, `responsiblePerson` (§ 18 MStV, only if `offering` is editorial); each a `Person { name, address?, email?, phone? }` or `sameAs: owner` | name and role public by allowlist; private `email`/`phone` of a person never |
| Business address | `street`\*, `houseNumber`\*, `addressSuffix`, `postalCode`\*, `city`\*, `region`, `countryCode`\* (ISO 3166-1 alpha-2) | public |
| Public contacts | `publicEmail`\*, `publicPhone`\*, `mobile`, `whatsapp`, `fax`, `website` (HTTPS) | public; e-mail and numbers only as `MaskedContact` in `OperatorPublic.contacts`, `website` as plain text |
| Internal contacts | `contactRecipients[]`\*, `systemRecipients[]`\*, `moderationRecipients[]` | never public, not even encoded; `OperatorAdmin` for `ROLE_ADMIN` only |
| Mail transport | `fromAddress`\*, `bounceAddress`\*, `publicReplyAddress`\* | server-side in `OperatorMailRouting`; `OperatorAdmin` for `ROLE_ADMIN` only |
| Conditional information | `registerCourt`, `registerNumber`, `vatId`, `economicId`, `supervisoryAuthority`, `professionalInfo`, `dpoName`, `dpoEmail`, `responsibleAddress`, `hostingProvider`\*, `hostingCountry`\* | public only what the validation matrix releases; `dpoEmail` never public |

Further obligations depend on `legalForm`, `countryCode` and `offering` (`company|freelance|editorial`); the matrix is `config/operator-rules.yaml`, checked server-side in setup and admin. Legal bases are notes, not legal advice. Three views are separate DTOs with a positive field list: `OperatorPublic` (sole source for `GET /api/operator`, SSR, transfer state, meta and the legal placeholders `operator.public.*`), `OperatorAdmin` (all fields; read and write `ROLE_ADMIN` via `operator.write`, others get 403 without data) and `OperatorMailRouting` (internal, mail use case only). A new field is public only once added to `OperatorPublic`.

The optional website developer group is stored as nullable flat `developerCompany`, `developerStreet`, `developerPostalCode`, `developerCity`, `developerCountryCode`, `developerPhone`, `developerEmail` and `developerUrl` fields. Every member is independently optional; clearing the company keeps the other values and hides the credit; empty strings become null, country codes are ISO alpha-2 and URLs HTTPS only. Admin access remains restricted. `OperatorPublic.developer` is null without a company, otherwise exactly `{company, street, postalCode, city, countryCode, phone, email, url}`, with null empty members. Its phone and e-mail use masked contacts with the same chunk-reverse-base64 encoding as operator contacts and are decoded only after hydration. Sets can seed the flat fields through `operator`; existing installations start empty (#1509).

`Settings`: `siteName`, `defaultLocale` (`en`), `locales`, `theme` { `default` (one of basic|indigo|terracotta|sunset, default `basic`), `seeds` {primary, secondary, tertiary}, `fontPreset` }, `comments` { `defaultOpen` (boolean, true), `customersOnly` (boolean, false), `notifyOperator` (boolean, true) } (#1968 step 5; activation belongs only to module `comments`, unavailable and off by default), `timezone` (`Europe/Berlin`), `contact` { `confirmation` (false), `notifyOperator` (true), `retentionDays` (365) }, `antispam` { `challenge` off|contact|all (off), `spamWords`, `budgets` { `intakePerHour` (50), `queueMax` (250), `mailsPerHour` (25) } } (`ROLE_ADMIN` only), `legal` { `terms` (false), `showTemplateNotice` (true), `retentionDays` (30) }, `media` { `limits` {imageBytes, imagePixels, videoBytes, videoSeconds, documentBytes}, `avif`, `video720`, `dominantColor`, `pdfPreview` (all false) }, `communication` (fields in `plan/30-features/33-communication.md`, `ROLE_ADMIN` only), `insights` (fields in `plan/30-features/34-insights.md`), `features` { `assistant` (from `ASSISTANT_DSN`, read-only) }, `account` { `headerLink` (true) }. Settings are organized by area (R-33-20): `identity`, `communication`, `security`, `content`, `media`, `system`. Legal pages render sections depending on module `comments`, `antispam.challenge` and `features.assistant` and name `hostingProvider`, `hostingCountry` and `retentionDays`.

`SetupState` is the single source of truth about setup (`id = 1`, `completed_at`, `completed_by`); `GET /api/setup/status` always answers 200 `{ required }`, writing setup endpoints answer 410 after completion (`plan/30-features/39-setup-wizard.md`).

## Markdown and placeholders

Only for blog bodies and legal pages: Markdown, then placeholders (`operator.public.*` from `OperatorPublic`, `site.*`, `date.year`; any other `operator.*` key yields no value and logs a warning), then CommonMark with GFM tables, then the Symfony HTML sanitizer (allowlist), giving `bodyHtml`. Legal pages come rendered from `GET /api/legal/{locale}/{slug}`; source `content/project/legal/` before `content/legal/`.

## API contract

OpenAPI is exported to `docs/api/openapi.json`; frontend types are hand-written and checked against it by a contract test. Format `application/json`; errors `application/problem+json` (RFC 9457) with `violations` on 422; rate limit 429 with `Retry-After`. The full operation list is the OpenAPI file; the contracts below are the ones that carry decisions.

Public:

- `GET /api/health`: `{ status, version, database }` plus `mail`, `queue` and `insights` blocks.
- `GET /api/setup/status`: `{ required }`.
- `GET /api/session`: `{ authenticated: false }` or `{ authenticated: true, displayName, email }`, always 200, `no-store`, starts no session for a visitor.
- `GET /api/site`: `{ siteName, defaultLocale, locales[], timezone, theme{seeds}, account{headerLink}, features{comments, legalNotice, challenge, assistant}, insights rates, media{ <key>: MediaRef } }`, cacheable with `ETag`; `media` holds only manifest keys with a `public` and `ready` medium and `alt`/`title` in all languages (language-independent cache).
- `GET /api/operator`: `OperatorPublic` without plain contact values: `contacts: { email?, phone?, mobile?, whatsapp?: MaskedContact }` decoded by the browser after hydration; address and `website` as plain text; cacheable for 60 s.
- `GET /api/greeting` (`no-store`), `GET /api/legal/{locale}/{slug}`, `GET /api/media/{id}` and `/by-key/{key}` (`MediaRef { id, kind, variants[], width, height, durationMs, poster, alt{}, title{}, transcript{}, captions{}, version }`, public and ready only, `ETag`; files are served by nginx under `/media/...`), `GET /api/media/{id}/file/{variant}` (protected media via `X-Accel-Redirect`).
- Blog: `GET /api/blog/posts`, `/posts/{locale}/{slug}` (with `alternates[]`, `seo{...}`), `/resolve?locale=&path=` (post or `{ redirect }`), `/terms/{taxonomy}`, `/settings`, `/feed/{locale}[/{category}]` (Atom); only published content.
- Comments (#1968, v4 only): `GET /api/comments?post=&locale=&comments=1` returns `{state: open|customers|closed, count, page, pages, items[{id,name,kind,createdAt,edited,message,replies[]}]}`, 20 oldest-first threads per page. Only approved replies of approved parents appear. Public read: `public, max-age=60, no-cache`, ETag, `Vary: Accept`; no visitor variant. Guest `POST /api/comments/submissions` accepts `{post,locale,parent?,name,email,message,hp,ts0,ts,nonce,sig,challenge?}` outside the session firewall; customer `POST /api/account/comments` omits e-mail. Both answer 202 `accepted` for ok, spam, honeypot, too-fast and duplicate; 422 for fields, parent or token, 403 for closed or customers-only posts, 429 for limits. Module off, v3, unknown or unpublished post/language: 404; page beyond last: 404, matching the public v4 post listing API. Writes and admin reads: `no-store`.
- `POST /api/contact`: 202 with `{ name, email, subject?, message, consent, locale, hp, ts0, ts, nonce, sig, extra?, challenge? }`; `POST /contact` (no `/api`) is the HTML adapter without JavaScript: form-encoded, stateless Symfony CSRF, `no-store`, 303 to `/:locale/contact/thanks`, same use case.
- `GET /api/forms/token?form=contact|comment|login|forgot|reset|invite[&ts0=&ts=&nonce=&sig=]`: `{ ts0, ts, nonce, sig }`, `no-store`; `ts0` is adopted only with a valid old signature and at most 24 h of age.
- `POST /api/telemetry`, `POST /api/csp-report` (`plan/30-features/34-insights.md`); `GET /m/c/{intent-id}.{sig}` (one-time receipt confirmation of internal mails, no cookie, no tracking pixel); `GET /api/antispam/challenge` (ALTCHA, only if enabled).

Authentication: `POST /api/login` (`json_login`, `{ email, password, hp, ts0, ts, nonce, sig }`, `active` only), `POST /api/logout`, `GET /api/me` (`{ id, email, displayName, locale, profiles[], permissions[] }`), `PATCH /api/me`, `POST /api/me/change-password`, `POST /api/invitations/accept` and `/check`, `POST /api/password/forgot` (always 202), `/check`, `/reset`; the `check` endpoints are read-only, answer 204 or a neutral 410 and share the redemption budget; login, forgot and reset have no minimum time.

Admin (`/api/admin/...`, one action per operation): `users` (list, invitations, invite, revoke, profiles, deactivate), `blog/posts` (CRUD, preview, publish), `blog/terms/{taxonomy}`, `blog/settings`, `comments`, Contact Inbox `contact-requests` (list, detail, status, delete, release), `media` (list, multipart upload 202, `GET/PATCH/DELETE /{id}`, `replace`, `reprocess`, `usages`; delete and key change answer 409 on reference), `operator`, `settings/{identity,communication,security,content,media,system}` (own DTO and voter each), `greeting-names`, `assistant/draft`, `setup`, sender accounts `mail-accounts` (CRUD, `test-smtp`, `test-imap`, `send-test`), `mail/outbox` (role projection, `resend`, `archive-now`, `.eml`), `mail/preview`, `mail-previews`, `mail/suppressions`, `mail/diagnostics`, Statistics `insights/*`. Admin endpoints answer 409 `setup_required` while setup is open.

## Permissions

Four fixed, combinable profiles: `ROLE_ADMIN` (everything), `ROLE_EDITORIAL` (blog, comments, media, greeting names, comment-notification status), `ROLE_CONTACT` (contact requests and contact-mail status), `ROLE_CUSTOMER` (own customer account). An administrator assigns staff profiles and deliberately sets "Customer" on an existing account; staff never receive it automatically. No inheritance between editorial and contact service, no free role construction kit, no rights derived from e-mail domains (#1847, 2026-11-26, Q2).

Staff profiles grant `admin.access`; `ROLE_CUSTOMER` never does. Every `/api/admin/**` route requires `admin.access` as well as its declared action. Customers use the neutral sign-in paths above. While the customers module is active, `ROLE_CUSTOMER` grants `account.access`, `account.export`, `account.close` and the own-account actions `me.read`, `me.update`, `me.password`, `me.email`; while unavailable or off it grants nothing. Staff profiles always grant `me.email` for confirmed address changes. Customer administration uses `customers.read` (list, detail, export), `customers.write` (details, deactivate, reactivate, resend), `customers.invite` and `customers.delete` (trash, restore, permanent deletion). Only `ROLE_ADMIN` holds these admin actions in the starter. An operation on a customer who also has staff rights needs the matching `users.*` action as well (#1847, 2026-11-26, architecture section 11).

Login identifies; only a permitted action grants access. One voter per action checks account status `active`, action and object; new areas stay locked until they appear in the catalog. `GET /api/me` returns the effective `permissions[]`; the UI hides accordingly, voters stay authoritative; lists, counters, exports, pickers, previews and field-wise projections belong to the matrix. Reading, creating, changing, publishing, deleting, releasing and resending are separate actions. The matrix method/path to action to projection is `docs/permissions.md`, generated from controller attributes; a test checks it against the OpenAPI so that every operation under `/api/admin/**` and `/api/me**` carries exactly one action (R-32-39). Unknown profile names are invalid (422). Rights revocation takes effect via `securityVersion` with the next request at the latest (R-32-30).

## Authentication

Sessions in the database (`PdoSessionHandler`) with a `securityVersion` request listener; one origin behind nginx; cookie rules in `docs/security.md`. CSRF matrix (R-95-38): every session-bound mutation (login, logout, all writes under `/api/admin/`) requires `Content-Type: application/json` and an `Origin` matching `APP_PUBLIC_BASE_URL`; a missing or foreign origin answers 403 before the body is read; `text/plain`, form-encoded and GET never change state; CORS grants no `credentials` access to foreign origins. Multipart exception: `POST /api/admin/media` and `.../replace` additionally require the logged-in session, `X-Requested-With: XMLHttpRequest`, matching `Origin` and cookie `SameSite=Strict` (R-95-41). The only HTML form path is `POST /contact` with its own CSRF token. Argon2id, `NotCompromisedPassword` (via `symfony/http-client` at runtime), `login_throttling`, own `Invitation` and `PasswordResetRequest` tokens with one shared helper (R-32-11, R-32-30). Mails go asynchronously via Messenger (`doctrine://default`) and the `worker` container.

## Mail architecture

Three responsibilities, no all-purpose mail service (R-95-50 to R-95-54): (1) the domain occasion creates, in the same transaction as its record, one `MailIntent` per recipient role and address (stable ID, status `queued|sending|accepted|unknown|failed`, `claimedAt`/`claimedBy`, unique) and a serializable `NotificationRequest` (occasion, record ID, role, recipient addresses resolved at creation, locale, branding snapshot); later setting changes do not affect waiting jobs; (2) the worker renders via Twig and Symfony Mime from `templates/core/mail/{base.html.twig, base.txt.twig, _partials/{header,footer,button}.html.twig, _partials/styles.css}` plus leaf templates in the lowercase context folder `<context>/<occasion>.{en,de,pl,fr,es,nl,it}.{html,txt}.twig` (for example `contact-operator`, `contact-confirmation`); `templates/project/mail/` overrides leaves and partials; (3) the mailer delivers via the active verified `MailAccount` (else `MAILER_DSN`); the worker claims the intent (takeover only after `MAIL_CLAIM_TIMEOUT`, 10 min) and sets `accepted` after SMTP acceptance, with exactly one retry after a crash, then `unknown` (no exactly-once promise). Address roles come from `OperatorMailRouting` and `MAIL_FROM_ADDRESS`, `MAIL_BOUNCE_ADDRESS`, `MAIL_PUBLIC_REPLY_ADDRESS`: the visitor address is only the `Reply-To` of the operator notification, confirmations carry `publicReplyAddress`; no recipients or headers from input; plaintext DTO with autoescaping; inline CSS with fixed values; no request, session or entity in the mail context. Snapshot, filing and the independent delivery dimensions are specified in `plan/30-features/33-communication.md`.

The synthetic preview catalogue (`GET /api/admin/mail-previews`, `/{template}/{locale}`, #697) requires `admin.access`, shares the production Twig renderer and project overrides, combines synthetic visitor data and `example.invalid` links with the released public operator footer, and never creates intents, sends, queues or persists anything.

## Module pattern (#2393)

Every module (platform or optional, glossary: [94](94-product-glossary.md)) follows one pattern in backend, admin and website.

- **One id per module.** The id names the frontend context folder, the `module_settings` key, the admin route prefix and the name key `admin.moduleNames.<id>`; backend code uses the id constants of `ModuleRegistry`, never string literals.
- **Backend.** `Core/<Context>/Module/ModuleDefinition.php` declares the module: id, dependencies, settings schema, settings read/write permissions, jobs. Implementing `ModuleProvider` registers it automatically in its declared position; activation is read only through `ModuleGate`. Module-owned classes live in the module's context, not in `Site` or `Identity`; other contexts reach them only through published ports (Deptrac).
- **Frontend.** `frontend/libs/core/contexts/<id>/` with `api/`, `admin/`, `public/`, `descriptor.ts`, `module.ts`, `index.ts`. The build generates the registry from each descriptor’s `registration` and exposes it through `libs/core/module-homes.ts`.
- **Generated, not hand-written.** Admin sidebar, command palette, admin routes, settings links and navigation counts are built from the descriptors; `app.routes.ts` keeps only the frame, sign-in and legacy redirects. The `settings` of a descriptor become the last entry of the module, always called "Settings"; the page title names the module (#2618).
- **Shared code never names a module.** Behaviour that differs per module is a descriptor field, not an `if (id === …)` branch in shared code.
- **One name table.** Module names come from `admin.moduleNames.<id>` in the glossary wording, in all seven languages.
- Build-out modules use the same descriptor mechanism (`docs/extension-points/project-modules.md`).

## Frontend

- Workspace in six layers (`plan/90-reference/93-design-system.md`), prefix `bx`, paths `@basic/<layer>` and `@project/<area>`.
- Public app: routes from `libs/project/pages/routes.ts` and the starter's feature routes; a guard checks the locale against `/api/site`; data via `httpResource()`; all routes `RenderMode.Server` (no prerender); SSR calls the API via `SSR_API_BASE_URL` (relative `/api` URLs remain the cache key), passes `Accept-Language` and `X-Request-Id`, and uses the transfer cache for GET (no repeated GET after hydration). The internal SSR listener `docker/nginx/ssr-api.inc` (port 8081) serves an allowlist of the GET routes SSR renders with and under `/api/forms/` exactly `GET /api/forms/token`. `bodyHtml` is embedded only in `bx-rich-text`.
- Admin app: routes `/admin/login`, `/admin/setup`, `/admin/(dashboard|blog|comments|contact|media|operator|settings|users|greeting-names|assistant)`; guards for auth, role and setup; Signal Forms; Material Table; Markdown editor as textarea with backend preview; HTTP client with `withXhr()` for upload progress, public stays on fetch.
- Media: `bx-logo` (inline brand SVG in brand colours in every theme, optional override by key `logo`/`logo-dark`, never a text wordmark), `bx-picture` (`MediaRef` or `key`, `<picture>` with WebP and fallback, `srcset`/`sizes`, fixed dimensions, lazy), `bx-video` (poster, `controls`, `<track>` from `captions`), `bx-file-link`, `bx-media-picker` (admin). The key manifest is `backend/config/media-keys.yaml` plus the build-out's `backend/config/project/media-keys.yaml`; a generated `media-keys.ts` is planned, not available yet. `site.media` never contains protected media.
- i18n: Transloco with namespaces `core` and `project` (project keys override core keys); content from the API per locale; all seven languages in both apps.
- Extension points: `pageRoutes: Routes` in `libs/project/pages/routes.ts`, `NAV_ITEMS` and `DEMO_LINKS` in `libs/project/site.ts` (constants, not DI tokens), the `CONTACT_FORM_FIELDS` DI token, content projection in templates, `design/tokens.json`, `libs/project/i18n`. `backend/config/project/media-keys.yaml` declares the media keys of a build-out (`docs/extension-points/adding-a-public-page.md`). `FOOTER_SLOTS` is planned, not available yet.

## Multiple databases: MariaDB, PostgreSQL, SQLite

- The engine comes from `DB=mariadb|postgres|sqlite`; entrypoint and `make` derive `DATABASE_URL`. SQLite is fully supported for small websites, not just a test substitute.
- SQLite operation: php-fpm and worker share the file in the volume `data`; a Doctrine `postConnect` listener sets `PRAGMA journal_mode=WAL` and `busy_timeout=5000`; transactions stay short (no mail or media conversion inside); the Messenger Doctrine transport runs with two consumers, `worker` (`async`, `scheduler_default`) and `media-worker` (`media`). The E2E job runs ten parallel contact POSTs while both workers process messages and expects no `SQLITE_BUSY`, all records present and the medium `ready`.
- Locks: `LOCK_DSN` defaults to `%env(DATABASE_URL)%` (DBAL store, table `lock_keys`), identical on all three engines; `flock` only in `dev-native`.
- Portability: only Doctrine types `uuid`, `string`, `text`, `integer`, `smallint`, `boolean`, `datetime_immutable`, `json`; no `jsonb`, arrays, native enums, `ON UPDATE` or DB-specific DQL functions; case-insensitive uniqueness via an extra lowercase column; identifiers `snake_case` up to 30 characters; native SQL only in migrations; row locks via `symfony/lock` instead of `FOR UPDATE`.
- Migrations live per engine in `migrations/<engine>/core/` and `.../project/`; `doctrine_migrations.yaml` selects both via `%env(DB)%`; `make migration` generates diffs for all three engines and aborts if one is missing. SQLite has no `ALTER COLUMN`; migrations use the platform abstraction and accept table rebuilds.
- Tests: unit without DB; functional against SQLite in memory; the CI matrix runs MariaDB 11.4 and PostgreSQL 17 with `doctrine:schema:validate` per engine.

## Observability

Monolog JSON to stdout with a redaction processor (R-95-70: `password`, `token`, `sig`, `authorization`, `cookie`, `*Recipients`, `email`, `message`, `body` become `[redacted]`), `X-Request-Id` from nginx, `/api/health` checking the database and queue backlog (`queue: ok|degraded`). Counters for blocks, delivery failures and authentication failures carry no contents. `Server-Timing` on SSR and API responses carries durations only. The Insights context provides cookieless aggregates (`plan/30-features/34-insights.md`); no tracking of persons, no cookies, no session replay.
