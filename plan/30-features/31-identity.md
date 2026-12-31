# Identity: staff, customers, customer accounts and addresses (#2434)

Approved design for #2434, including the final review corrections in section 24, the Product Owner's decisions on #2506 (2026-12-22) and the customer model of #2860 (2026-12-25): a customer is a person or a company, with persons, contact details and room for several accounts (sections 4 and 25). Sections 17 and 18 describe the transition to the target model. [Product](../90-reference/91-product.md#customer-account-and-frames) retains R-91-102 and R-91-105.

## Until the switch

These rules and AK-91-09 to AK-91-15 apply until #2515.

- **R-91-100** One browser on one host MUST have one current identity through the existing session cookie and firewall (AK-91-09).
- **R-91-101** Successful sign-in MUST revoke the previous device, destroy the previous session id and empty all previous session state before establishing the new identity, without merging permissions (AK-91-10).
- **R-91-103** My account MUST open Profile for authorized accounts including staff without Customer, independently of the Customers module. Changing identity requires explicit sign-out (AK-91-12).
- **R-91-104** Admin sign-in MUST accept fresh staff credentials while a customer is signed in (AK-91-13).
- **R-91-106** Successful identity replacement MUST notify other open tabs through the existing session broadcast; those tabs MUST discard the previous identity's personal views and account controls without a page reload (AK-91-15).

Wording: MUST, MUST NOT, SHOULD and MAY as in RFC 2119. Each `R-31-*` is one obligation. Each `AK-31-*` is an acceptance criterion with its fixture and expected result (section 20). "As today" points at code that already behaves that way, on `develop` at `7c472698e`.

## 1. Stakeholder decisions

Recorded on #2434, 2026-12-20:

1. The model follows WooCommerce (guest orders, the customer is the person who buys, a customer account is optional) and takes in an address book with one default billing and one default shipping address, which may be the same address.
2. Staff and customers sign in to separate areas.
3. Newsletter subscribers, enquirers and comment authors are shown on a customer by e-mail address, to staff only, without merging.
4. Existing customer accounts are not moved. Environments are rebuilt and customers register again (rule of 2026-11-26, "no data migration, rebuild environments").

No question is open.

## 2. Today, from the code

`develop` at `7c472698e`, which includes PR #2494 (#2484) and #2497 (#2487).

| Fact | Where |
|---|---|
| One session firewall `staff` over `login`, `logout`, `me`, `session`, `admin` and `account`, plus the stateless `account_links` for exactly register, confirm and confirm check | `backend/config/packages/security.yaml` |
| Session cookie `__Host-bx_session` (`Secure`, `HttpOnly`, `SameSite=Strict`, path `/`, browser lifetime); dev `bx_session` with `cookie_secure: auto`; the remember cookie `__Host-bx_remember` keeps name and `Secure` in dev | `config/packages/framework.yaml`, `Identity/Presentation/Security/StaffRememberMe.php:20,81` |
| Session rows in `app_session`, read and written by id; a late write after another request's destroy cannot recreate a row | `Identity/Infrastructure/Session/StaffSessionHandler.php:33-45` |
| Ending an account's sessions scans payloads for its id | `Identity/Infrastructure/Session/DoctrineAccountSessions.php` |
| The session remembers the sign-in entry (`admin`, `account`); a session equals its account only while id and security version match | `SessionEntry.php`, `StaffUser.php:44-47` |
| `/api/login` and `/api/logout` are Symfony routes, not in the OpenAPI export | `Identity/Presentation/Security/SessionRouteController.php:12-13` |
| Profiles Admin, Editorial, Contact, Customer; an unknown stored profile throws | `Identity/Domain/Profile.php`, `User::profiles()` |
| `ActionGuard` checks only paths in `ActionMatrix::GUARDED`; `ActionVoter` grants by stored profile; the dump refuses an action no profile grants | `ActionGuard.php:31-47`, `ActionMatrix.php:28,62-68`, `ActionVoter.php` |
| Credential tables `invitation`, `password_reset_request`, `remember_device` carry `entry`; `reset_mail_record` has only `id` and `user_id` | `Identity/Infrastructure/Persistence/Mapping/*.orm.xml` |
| Recovery and password check take the entry from the form token | `PasswordRecoveryProcessor.php:64-69`, `PasswordCheckProcessor.php:42-43` |
| Registration picks its mail by state (`account-confirm`, `account-exists`, `account-exists-staff`, `account-closed`); only task-expired registrations resume; mode `off` refuses registration | `RegisterAccount.php:70-75`, `User.php:104`, `RegistrationPolicy.php` |
| When the mail budget or the queue refuses a registration mail, nothing changes and the previous link stays valid; a new link revokes the old ones in the same admission | `RegisterAccount.php:78-80,95-108` |
| Confirmation, invitation and e-mail change links live 48 h, reset links 1 h | `Identity/Domain/LinkPurpose.php:20-25` |
| A queued link mail is refused at dispatch when its invitation record no longer permits it | `InvitationMailGuard.php:22-41` |
| Two ways to end customer access on a mixed account: `closeCustomerProfile()` for active accounts, keeping the security version; `removeCustomerProfile()` for any status, raising it | `User.php:358-377` |
| A remembered device restores a session after the session row is gone | `RememberTokens.php:30-41` |
| Orphaned reset mail records are found by a join on `app_user` only | `DoctrineResetMailRecords.php:71-94` |
| Each guarded route declares exactly one action and, for writes, an explicit `_fresh_password` | `ActionMatrix.php:62-75` |
| `schema_filter` excludes `customer`, `customer_address` and `app_session` by exact name | `config/packages/doctrine.yaml:6` |
| Customer invitations need the Customers module on and a mode other than `off`; giving the Customer profile needs Customers on | `CustomerInvitationPolicy.php:24`, `StaffAccess.php:71` |
| Sign-in runs one Argon2id check for an unknown address; forgot runs the same steps for every address | `Infrastructure/Security/SymfonyPasswordHasher.php` (`NO_ACCOUNT_HASH`), `RequestPasswordReset.php:77` |
| Closing erases the customer records, removes account-entry devices, revokes open links; a customer-only account goes to trash, a mixed account loses only the Customer profile | `CloseOwnAccount.php:66-82` |
| Permanent deletion appends the ledger, forgets mail records, reset mails and sessions | `EraseAccount.php:23-31` |
| Erasure replay after a restore works by id | `bin/restore.sh:399-401`, `ReplayAccountErasures.php:32-50` |
| Erasing an account anonymises its comments (clears `account_id`, sets a "former customer" name) | `Comment/Infrastructure/Persistence/CommentAccountData.php:89-97` |
| Tables `customer` (key `user_id`) and `customer_address`, created together with their cyclic keys on all engines; DBAL-managed and excluded from the ORM schema tool | `migrations/*/core/Version20261219020606.php:21-39`, `config/packages/doctrine.yaml` |
| Address book: limit 50, ownership and order checked | `Customers/Application/AddressBook.php:19,54`, `AddressBooks.php:34-48` |
| Customers module off keeps only GET list, detail and export, DELETE, trash and bulk trash or delete | `Customers/Module/ModuleDefinition.php:33-36` |
| Module ids: lowercase letters, digits, underscores | `Shared/Infrastructure/Config/ModuleManifest.php:35` |
| Same-origin guard and `no-store` know `/api/account/**`, `/api/me/**`, `/api/login`, `/api/password/*`, `/api/invitations/*`, not `/api/customer/**` or `/api/email/**` | `SameOriginMutationListener.php:34-35`, `NoStoreListener.php:21-33` |
| nginx: forms zone and auth zone | `docker/nginx/default.conf:215,264` |
| Budgets: sign-in per entry, link checks and redemption, forgot, e-mail change, account writes, export | `config/packages/rate_limiter.yaml`, `config/services.yaml`, `AccountExportBudget.php:17-18` |
| Customer admin permissions, including bulk operations | `docs/permissions.md:78-94` |
| Frontend: `contexts/customers` imports `contexts/accounts` 31 times in 24 non-spec files (38 with specs); `account-details.ts` now lives in `contexts/accounts/shared/`; the public shell reads `AdminMe.profiles` | `rg -c "from '(@basic/contexts/accounts\|(\.\./)+accounts)" frontend/libs/core/contexts/customers -g '*.ts' -g '!*.spec.ts'`, `templates/public-shell/account-state.ts` |

## 3. Reference products

| Part | Follows | What we adapt |
|---|---|---|
| Customer is the buyer; account optional; guest orders | WooCommerce | We also keep a customer record for a guest, as Sylius does, so staff can serve the person. |
| One customer per address, existing without a user | Sylius (`Customer`, optional `ShopUser`) | none |
| A new account attaches to the guest with the same address | Sylius | Only data the holder entered or staff shared becomes visible (section 10); uniform 202 instead of Sylius' "e-mail already used". |
| Separate staff and customer users, firewalls and API prefixes | Sylius (`AdminUser`, `ShopUser`, `/api/v2/admin`, `/api/v2/shop`) | Separate session cookies and session tables instead of one shared session. |
| Address book | Sylius | none |
| Default billing and default shipping | WooCommerce (two address slots) | Two pointers into the book, as Shopware 6 and Magento 2 store them; Sylius has one `defaultAddress`. |
| Order keeps a copy of its addresses | Sylius and WooCommerce | The shop (#1848) stores the copy; this design fixes the value. |

## 4. The model

### 4.1 Tables

Since #2860 (stakeholder, 2026-12-25) a customer is the one who buys, a person or a company, and a person is somebody of that customer who can sign in. The row that #2506 called `customer` was one natural person: it is `customer_person` now and keeps its id. Sections 4.1 to 4.3 are rewritten for it, section 25 holds everything else that follows from it, and where another section says "customer" and means the one who signs in, the table of 25.1 says how it reads now.

All ids are UUID v7, except the customer id that the move of records derives (R-31-118).

| Table | Owner | Columns | Notes |
|---|---|---|---|
| `app_user` | Identity | unchanged | Staff only: Admin, Editorial, Contact. |
| `app_session` | Identity | unchanged | Staff sessions only. |
| `customer` | Customers | `id`; `kind` (`person`, `company`); `company_name`, `vat_id`; `source` (`customer`, `staff`) and `shared_at` for kind, company name and VAT id; `main_person_id`; `status` (`active`, `trash`), `trashed_at`; `default_billing_address_id`, `default_shipping_address_id`; `revision`; `created_at`, `updated_at` | The one who buys. Keys `fk_cust_default_billing`, `fk_cust_default_shipping`, `fk_cust_main_person` (all `SET NULL`); `idx_cust_state_created (status, created_at, id)`, `idx_cust_billing`, `idx_cust_shipping`, `idx_cust_main_person` |
| `customer_person` | Customers | `id`; `customer_id`; `email` (unique, normalized like `app_user.email`; null only by R-31-113); `first_name`, `last_name`; `locale`; `profile_source` (`customer`, `staff`) and `shared_at` for the name; `verified_at`; `held_since` (R-31-132); `created_at`, `updated_at` | Somebody of a customer. `uniq_cust_person_email`, `idx_cust_person_customer (customer_id, created_at, id)`, `fk_cust_person_customer` (`CASCADE`) |
| `customer_contact` | Customers | `id`; `customer_id`; `person_id` (null: of the customer as a whole); `kind` (`email`, `phone`, `mobile`, `fax`); `value`; `label`; `source`, `shared_at`; `created_at`, `updated_at` | Contact details. `idx_cust_contact_customer (customer_id, created_at, id)`, `idx_cust_contact_person (person_id)`, `idx_cust_contact_value (kind, value)`, `fk_cust_contact_customer`, `fk_cust_contact_person` (both `CASCADE`) |
| `customer_address` | Customers | `id`, `customer_id`, `source` (`customer`, `staff`), `shared_at`, `created_at`, `updated_at`, `postal` (JSON) | unchanged; the book is the customer's. `idx_cust_addr_customer (customer_id, created_at, id)`, `fk_cust_addr_customer` |
| `customer_account` | Customer account | `id`, `person_id` (unique), `password_hash` (null while invited), `status` (`invited`, `active`, `deactivated`), `deactivated_from`, `security_version`, `version`, `invited_at`, `confirmed_at`, `last_login_at`, `created_at` | The sign-in of one person. `uniq_cust_account_person`, `fk_cust_account_person` (`CASCADE`); e-mail and language are the person's. Nothing limits the accounts of one customer. |
| `customer_registration` | Customer account | `id`, `email`, `pending_email` (equals `email` while pending, else null; unique), `first_name`, `last_name` (both nullable), `locale`, `status` (`pending`, `expired`, `trash`), `generation`, `token_hash`, `expires_at` (both nullable for restoration without a link, otherwise 48 h), `pending_since` (start of the 14 days), `created_at` | unchanged. A self-registration until mailbox proof; no customer, person or account exists for it before. |
| `customer_session` | Customer account | columns of `app_session` | Customer sessions only; the payload names the account, the person and the customer. |
| `identity_cutover` | Identity | `id`, `completed_at`, `counts` (JSON), `run_id` | Not built (section 18). Was to log successful retire runs. |
| `invitation`, `password_reset_request`, `remember_device`, `reset_mail_record` | Identity | `entry` is the area (`admin` staff, `account` customer); `reset_mail_record` gains `entry`; `user_id` is the account id of that area | |
| `post_comment` | Comments | `account_id` holds the person id for comments written in the customer area | |

Types, the same on MariaDB, PostgreSQL and SQLite:

| Columns | Type |
|---|---|
| every `id` and `*_id` | `string(36)`; null for `main_person_id`, `person_id` of a contact detail and the two default addresses |
| `kind` of both tables, `source`, `profile_source` | `string(8)` |
| `company_name` | `string(100)`, null |
| `vat_id` | `string(20)`, null; stored in capitals without separators (R-31-134) |
| `email` | `string(254)`, null |
| `first_name`, `last_name` | `string(100)`, null |
| `locale` | `string(5)` |
| `value` | `string(254)`; an e-mail address normalized like a person's, a number as typed |
| `label` | `string(60)`, null |
| `status` | `string(11)` |
| `revision` | `integer`, default 1 |
| `created_at`, `updated_at` | `datetime_immutable` |
| `shared_at`, `verified_at`, `held_since`, `trashed_at` | `datetime_immutable`, null |

What a company must have and a private customer must not is checked in the domain, not by a check constraint: the schema editor has none that all three engines share.

During the build (#2506 to #2513), today's `customer` and `customer_address` are renamed to `legacy_customer` and `legacy_customer_address` with their constraint names, so the new tables can exist beside them; today's code reads the renamed tables until #2516 removes it; the tables go with the baseline of #1923 (section 18).

Issue #2506 created the person, address and account tables, #2508 the sessions, #2512 the registrations; #2860 changes them by one migration for each engine (25.8). Each migration adds its DBAL tables to the exact-name list in `schema_filter`, including both renamed tables. The ORM cannot retain a foreign key to a filtered table. None of the new tables has an ORM mapping. Both legacy names leave the filter together with their tables.

The rename is an exception to R-94-06. Restore the pre-migration backup when rolling back to the previous release, which expects the old table names.

- **R-31-07** After every migration of this design, `bin/check/backend-schema.sh` MUST pass on all three engines without new exceptions.

### 4.2 Diagram

```mermaid
erDiagram
    APP_USER ||--o{ STAFF_CREDENTIAL : "entry admin"
    APP_USER ||--o{ APP_SESSION : "staff sessions"
    CUSTOMER ||--o{ CUSTOMER_PERSON : "persons: one if private, any number if company"
    CUSTOMER |o--o| CUSTOMER_PERSON : "main person"
    CUSTOMER_PERSON ||--o| CUSTOMER_ACCOUNT : "optional account"
    CUSTOMER_ACCOUNT ||--o{ CUSTOMER_CREDENTIAL : "entry account"
    CUSTOMER_ACCOUNT ||--o{ CUSTOMER_SESSION : "customer sessions"
    CUSTOMER ||--o{ CUSTOMER_ADDRESS : "address book"
    CUSTOMER |o--o| CUSTOMER_ADDRESS : "default billing"
    CUSTOMER |o--o| CUSTOMER_ADDRESS : "default shipping"
    CUSTOMER ||--o{ CUSTOMER_CONTACT : "contact details"
    CUSTOMER_PERSON |o--o{ CUSTOMER_CONTACT : "of one person"
    CUSTOMER_PERSON ||--o{ POST_COMMENT : "signed-in comments by id"
    CUSTOMER_REGISTRATION }o..o| CUSTOMER_PERSON : "same e-mail, resolved at confirmation"
    CUSTOMER_PERSON |o..o| NEWSLETTER_SUBSCRIBER : "same e-mail, shown only"
    CUSTOMER_PERSON |o..o{ CONTACT_REQUEST : "same e-mail, shown only"
    CUSTOMER_PERSON |o..o{ POST_COMMENT : "guest comments, same e-mail"
    CUSTOMER_CONTACT |o..o{ CONTACT_REQUEST : "kind e-mail: same e-mail, shown only"
```

The two credential boxes are the same four tables split by `entry`; each row belongs to one area.

### 4.3 Model rules

R-31-01, R-31-02, R-31-04 and R-31-05 spoke of a customer who is one person. They are replaced by R-31-113, R-31-114, R-31-116 and R-31-117 and are not in force any more.

- **R-31-110** A customer MUST be of the kind `person` (a private customer) or `company`. A company MUST have a company name and MAY have a VAT id; a private customer MUST have neither.
- **R-31-111** A private customer MUST have exactly one person. A company MAY have none, one or several, and MUST NOT go because a person goes.
- **R-31-112** `customer.main_person_id` MUST name a person of that customer whenever it has one, and MUST be null only for a company without a person. When the main person goes, the oldest other person by `created_at, id` MUST become it in the same transaction.
- **R-31-113** (replaces R-31-01) A private customer or company contact MUST have a last name or an e-mail address. Each normalized address MAY belong to at most one person across all customers. An account, invitation or registration still requires an address.
- **R-31-114** (replaces R-31-02) A person MAY have at most one customer account. A customer has as many accounts as its persons have.
- **R-31-115** A person MUST belong to exactly one customer; there is no table of memberships. Whoever buys privately and for an employer uses two addresses. `customer_person.customer_id` MUST change only through the move by staff of the later package "several people for one customer" (#2862); no step of #2860 changes it, and none relies on it never changing (R-31-122).
- **R-31-03** A staff account and a customer or one of its persons MUST NOT be linked; the same address MAY exist in both.
- **R-31-116** (replaces R-31-04) Staff with `customers.write` MAY change the e-mail address of a person without account, and of one whose account is `invited`: nobody has accepted it, so nobody else could correct a typing error. The change MUST end the invitation link in the same transaction (decided with #2513 on 2026-12-25).
- **R-31-117** (replaces R-31-05) The e-mail address of a person whose account was accepted once MUST change only through the confirmed e-mail change of the customer area.
- **R-31-118** The id of a customer and the id of a person MUST NOT be the same value, also where a customer has one person: with one value every wrong id would pass until the second person arrives. A person that comes from an older record MUST keep the id of that record, in the migration of #2860 and in the move of records, because the erasure ledger, comments and mails name that id and mean the person. Its customer gets an id of its own: a new one in the migration, which runs once, and in the move the one derived from the person's id, so that a second import finds the same customer. The import MUST refuse a file in which one id names two records, with the id and both records, before a mail or a comment changes its owner and before an erasure is applied, because these know only the id. One register holds the kind and the owner of every id of somebody (`RecordIds`, kinds in `IdKind`). It names the few kinds that may share an id and refuses every other pair, in whatever order the rows come.
- **R-31-119** A contact detail MUST be of one of the kinds `email`, `phone`, `mobile`, `fax`, belong to one customer and MAY name one person of that customer. The limit is 100 across the customer and all its persons, including hidden details. Staff keep up to 50 postal addresses (R-31-63). Neither list nor the list of persons needs separate paging. A contact detail MUST NOT sign anybody in, decide who a customer or a person is, or receive a mail of the customer area. A contact detail has no main flag: the oldest of a kind comes first, and a column can come later without touching a row.
- **R-31-120** The name of a customer MUST be the company name; without one the first and last name of the main person; without these that person's e-mail address. One function in the backend and one in the frontend give it, and the list, the command palette, the related records, the dialogs and the messages use them.
- **R-31-06** A registration MUST NOT create, reserve or modify a customer or a person before its link is redeemed.
- **R-31-08** Before redemption, registration MAY look up under the address lock only whether a person with the address exists, whether its customer is in `trash`, whether that customer has another person, and the status of the person's account. It MUST read this with the same statements for every state, and MUST NOT read any other field of a customer or a person, nor a contact detail.

A person has no status of its own: closing and deactivating belong to the account, and an erasure is final (decided 2026-12-25). The trash belongs to the customer.

## 5. Two areas

### 5.1 Firewalls

| Firewall | Path | State | Provider | Order |
|---|---|---|---|---|
| `dev` | profiler, assets | off | none | 1 |
| `customer_links` | exactly the eight rows "anonymous, stateless" of section 6.1 | stateless | none | 2 |
| `customer` | `^/api/customer(?:/\|$)` | session in `customer_session` | customer accounts | 3 |
| `staff` | `^/api/(?:login\|logout\|me\|session\|admin\|email)(?:/\|$)` | session in `app_session` | staff accounts | 4 |
| `main` | everything else | stateless | none | 5 |

- **R-31-10** The `customer` firewall MUST load only `customer_account` rows, and the `staff` firewall only `app_user` rows.
- **R-31-11** Firewalls, cookie choice, `ActionGuard`, `SameOriginMutationListener` and `NoStoreListener` MUST classify a path with one shared function on the decoded path with segment boundaries.
- **R-31-12** A customer principal MUST NOT hold a staff profile or `admin.access`.
- **R-31-13** `ActionVoter` MUST grant a customer principal exactly the actions the `customer_account` module declares, and only while the account is `active` and the module is on.
- **R-31-14** The permission dump MUST list customer routes with the principal "customer account" and MUST fail on a customer route that has no action and is not in the anonymous, discovery or firewall-handled rows of section 6.1.

Built in #2508: the shared function is `RequestArea`. It splits the path at its slashes and decodes each segment, which gives the answers of AK-31-05. The router decodes the whole path, so `/api/customer%2Flogin` would still reach a customer route from outside the customer firewall; such a path answers 404 (`CustomerAreaGate`). The `staff` firewall keeps its `pattern` until #2515 (section 17), and `/api/customer/**` matches neither spelling of it.

### 5.2 Cookies and sessions

| Cookie | Area | Production | Development | Cleared on |
|---|---|---|---|---|
| `__Host-bx_session` | staff | as today | as today (`bx_session`) | staff sign-out, session end |
| `__Host-bx_customer` | customer | `Secure`, `HttpOnly`, `SameSite=Strict`, host-only, path `/`, browser lifetime; row 12 h after the last request | `bx_customer`, `Secure` over HTTPS | customer sign-out, session end |
| `__Host-bx_remember` | staff | as today | as today: same name and flags, HTTPS only | staff sign-out, device end, theft response, password change or confirmation of a new email address in the same account's session |
| `__Host-bx_customer_remember` | customer | flags of `__Host-bx_remember`, expiry from `Settings.security.rememberDays` | same name and flags, HTTPS only | customer sign-out, device end, theft response, and a change of password or address that keeps the browser signed in without its remembered sign-in |

- **R-31-15** The session storage factory (`framework.session.storage_factory_id`) MUST choose cookie and table from the path classification alone.
- **R-31-16** An id under one area's cookie MUST be looked up only in that area's table, and a row of the other table MUST NOT be read, written, regenerated or destroyed.
- **R-31-17** The customer session handler MUST keep the late-write protection of `StaffSessionHandler.php:33-45`.
- **R-31-18** Ending an account's sessions MUST touch only its own area's table.
- **R-31-19** A request outside both areas MUST NOT start a session (R-32-15, as today).
- **R-31-20** Each area's remember-me service MUST read only its own cookie and use its own logout route.
- **R-31-21** Every device and credential lookup, rotation, listing, count, revocation and theft response MUST be scoped by `entry` and account id.

Built in #2509 (design check: the theft response per area and the remember lifetime). Each area has its own instance of the remember-me handler and of the token store: the customer one reads `__Host-bx_customer_remember`, loads accounts through the customer provider and works on the device store of the entry `account`, which joins `customer_account` for every read. The staff store finds a series only when its account is in `app_user`. A cookie of one area under the name of the other is therefore an unknown series there: no sign-in, no rotation, no theft response. A replay inside an area removes the devices of that account in that area only. The lifetime is the one setting `security.rememberDays` for both areas. Every sign-in of a customer has a device row, also without "stay signed in", and every request of a signed-in customer needs it (`CustomerDeviceGuard`), so ending a device ends its session at the next request. `POST /api/admin/customers/{id}/end-sessions` answers 204 and is served by the customer area. A new password and a confirmed new address keep the session of the browser that made them for exactly the security version their write produced and with the device that session had: the device moves to the new version in one compare-and-set statement inside the transaction, and the account is not read again (decided 2026-12-25 after the attack on the finished build). Staff who end all sessions right after the change, and a sign-out of the same browser while the change is on its way, have the last word.

### 5.3 Answers across areas

- **R-31-22** An authenticated row of section 6.1, or a staff route that needs a principal, MUST answer 401 without data when no valid credential of its area is present.
- **R-31-23** An authenticated principal without the route's action MUST get 403 without data.
- **R-31-24** A route of a module that is unavailable or off MUST get 404 before hashing, budgets or a session, except a route listed as exempt in the module's definition (as today, `ModuleDefinition.php:33-36`); the exempt routes with Customers off and those with Customer account off are the "allowed" cells of section 6.3.
- **R-31-25** Signing in or out of one area MUST leave the other area's session, cookies and devices unchanged.
- **R-31-26** The admin MUST read only `GET /api/session`, and the website only `GET /api/customer/session`.
- **R-31-27** Each area MUST have its own session broadcast channel, and a tab MUST drop personal state only on its own area's sign-in or sign-out.

| Browser state | `/api/admin/*` | `/api/me` | `/api/customer/me` | `/api/customer/session` |
|---|---|---|---|---|
| no cookie | 401 | 401 | 401 | 200 `{authenticated:false}`, no cookie set |
| customer cookie only | 401 | 401 | 200 | 200 signed in |
| staff cookie only | 200, or 403 without the action | 200 | 401 | 200 `{authenticated:false}` |
| both cookies | as staff alone | 200 | 200 | 200 signed in |

## 6. Routes

### 6.1 Customer area `/api/customer/**`

| Method | Path | Kind | Action | Fresh password | Form purpose | Limiter | Issue |
|---|---|---|---|---|---|---|---|
| POST | `/api/customer/register` | anonymous, stateless | none | n/a | `register` | L-REG | #2512 |
| POST | `/api/customer/confirm/check` | anonymous, stateless | none | n/a | `confirm` | L-CHECK | #2512 |
| POST | `/api/customer/confirm` | anonymous, stateless | none | n/a | `confirm` | L-REDEEM | #2512 |
| POST | `/api/customer/password/forgot` | anonymous, stateless | none | n/a | `account-forgot` | L-FORGOT | #2513 |
| POST | `/api/customer/password/check` | anonymous, stateless | none | n/a | `account-reset` | L-CHECK | #2513 |
| POST | `/api/customer/password/reset` | anonymous, stateless | none | n/a | `account-reset` | L-REDEEM | #2513 |
| POST | `/api/customer/invitation/check` | anonymous, stateless | none | n/a | `invite` | L-CHECK | #2513 |
| POST | `/api/customer/invitation/accept` | anonymous, stateless | none | n/a | `invite` | L-REDEEM | #2513 |
| GET | `/api/customer/session` | discovery: customer firewall, no access rule, restores an existing session, starts none (like `/api/session` today) | none | n/a | none | none | #2508 |
| POST | `/api/customer/login` | firewall-handled | none | n/a | `account-login` | L-SIGNIN | #2508 |
| POST | `/api/customer/logout` | firewall-handled | none | n/a | none | none | #2508 |
| POST | `/api/customer/email/check` | discovery: customer firewall, no access rule; 401 `sign_in_required` without a session of the account that asked; read-only | none | n/a | `email-change` | L-CHECK | #2510 |
| POST | `/api/customer/email/confirm` | discovery: customer firewall, no access rule; 401 `sign_in_required` without a session of the account that asked | none | n/a | `email-change` | L-REDEEM | #2510 |
| POST | `/api/customer/login/confirm` | authenticated | `account.access` | no | none | L-STEPUP | #2509 |
| GET | `/api/customer/me` | authenticated | `account.access` | read | none | none | #2510 |
| PATCH | `/api/customer/me` | authenticated | `account.update` | no | none | L-WRITE | #2510 |
| POST | `/api/customer/change-password` | authenticated | `account.password` | no, checks the current password | none | L-STEPUP | #2510 |
| POST | `/api/customer/email` | authenticated | `account.email` | no, checks the current password | none | L-EMAIL | #2510 |
| GET | `/api/customer/devices` | authenticated | `account.access` | read | none | none | #2509 |
| POST | `/api/customer/devices/{id}/end` | authenticated | `account.update` | yes | none | L-WRITE | #2509 |
| POST | `/api/customer/devices/end-others` | authenticated | `account.update` | yes | none | L-WRITE | #2509 |
| GET | `/api/customer/addresses` | authenticated | `account.access` | read | none | none | #2826 |
| POST | `/api/customer/addresses` | authenticated | `account.update` | no | none | L-WRITE | #2826 |
| PATCH, DELETE | `/api/customer/addresses/{id}` | authenticated | `account.update` | no | none | L-WRITE | #2826 |
| POST | `/api/customer/addresses/{id}/default` | authenticated | `account.update` | no | none | L-WRITE | #2826 |
| GET | `/api/customer/contacts` | authenticated | `account.access` | read | none | none | #2860 |
| POST | `/api/customer/contacts` | authenticated | `account.update` | no | none | L-WRITE | #2860 |
| PATCH, DELETE | `/api/customer/contacts/{id}` | authenticated | `account.update` | no | none | L-WRITE | #2860 |
| GET | `/api/customer/export` | authenticated | `account.export` | read | none | L-EXPORT | #2511 |
| POST | `/api/customer/close` | authenticated | `account.close` | no, checks the current password | none | L-STEPUP | #2511 |
| POST | `/api/customer/comments` | authenticated | `account.access` plus the Comments rules | no | `comment` | comment budgets, as today | #2511 |

- **R-31-30** Every route under `/api/customer/**` MUST appear in exactly one row of this table.
- **R-31-31** `CustomerAreaRouteTest` MUST compare the Symfony route collection, the OpenAPI export and the `.http` collection with this table and fail on a missing, extra or doubly classified route.
- **R-31-32** The `customer_links` firewall MUST match exactly the eight "anonymous, stateless" rows and MUST NOT restore a session or remembered device.
- **R-31-33** A form token of another purpose than its row MUST get 422 `token_invalid` with no side effect.
- **R-31-34** Customer recovery and invitation MUST take the area from the path, never from the form token.
- **R-31-35** An account link MUST bind area, purpose, account id and security version, and an e-mail change link also the target address (as today, R-95-35b7).
- **R-31-36** A registration link MUST bind the registration id and its `generation`; a new registration for the same address MUST raise `generation` and replace the hash.
- **R-31-37** A link check MUST be read-only and consume nothing; a redemption MUST consume the link once, under the owner's lock (as today, `docs/security.md` R-95-34/35).
- **R-31-38** A link that fails its binding or is expired, replaced, consumed or no longer permitted MUST get the neutral 410 without side effect.
- **R-31-39** `POST /api/customer/email/confirm` MUST reissue a session only for a session of the same account. `POST /api/customer/email/check` and `/confirm` MUST answer 401 `sign_in_required` without a customer session and for a live link of another account than the one signed in, and MUST leave the link live (decision of 2026-12-25, #2510: a stranger can ask for the address of somebody who expects a mail of this site, and a click in the wrong mail must not hand the address over). The staff area keeps the behaviour of today (R-95-35b9).

Built in #2510 (design check: the mail texts and the neutral answers). The mails are the occasions and texts of today's account area in seven languages (`account-email-change`, `account-email-changed`, `password-changed`); no new text was written. The request answers 202 without a body for a free address and for one another customer holds. For a held address a record without a target is stored and no link goes out; in the place of a token hash it holds a keyed digest of the address bound to that record (`LinkTokens::mark`), so no token matches it and the address of another customer is not stored. `emailChangePending` says that the customer has asked, not that a link exists: the same value and the same end for a free address, a held one and one whose mail window was spent (decided 2026-12-25 after the attack on the finished build). A second request for the same address within the quarter of an hour of its mail window stores nothing, so the one mailed link keeps working; a request for another address replaces the one before at once. The holder gets the notice `account-exists` of today, as in today's account area (Product Owner, 2026-12-23): it names nobody, goes out at most once a day per address (`RegistrationBudgets::holderNotice`, beside the quarter of an hour of every mail to one address), and its private mail record carries the entry `account`, so the orphan check looks in `customer_account`. Only a holder with an active account is told, because the text says "you already have an account"; a guest, an invited, a deactivated and a trashed holder get nothing. Both windows are asked for every address, taken or free, so the requester sees the same answer after the same work. A staff account with the same address is not looked at (R-31-03). The link is a row of `invitation` with `entry = account`; it binds area, purpose, account id, security version and target by that row, and the mail guard cancels a queued link mail once its row is replaced. Own details: `GET` and `PATCH /api/customer/me` go through Customers (`OwnProfile`), with `version` required on a change; an own edit of the name that staff had entered without sharing replaces first and last name, so nothing hidden becomes visible. Since #2860 the telephone is a contact detail with routes of its own, and kind, company name and VAT id follow the same rule as the name (25.6, R-31-131).

### 6.2 Staff paths

| Path | After the switch |
|---|---|
| `/api/login`, `/api/logout`, `/api/login/confirm`, `/api/session`, `/api/me/**`, `/api/password/*`, `/api/invitations/*`, `/api/admin/users/**` | same paths, staff only |
| `GET /api/account/export` (staff use) | `GET /api/me/export`, action `me.export` |
| `POST /api/account/email/admin/check`, `/confirm` | `POST /api/email/check`, `/confirm`; staff firewall, anonymous allowed, purpose `email-change` |
| `/api/me/addresses/**`, `/api/account/**` | removed; 404 |

- **R-31-40** `POST /api/login` MUST accept only the form purpose `login`; `account-login` MUST get 422 `token_invalid`.
- **R-31-41** `/api/password/forgot` and `/api/password/reset` MUST accept only `forgot` and `reset`; `account-forgot` and `account-reset` MUST get 422 `token_invalid`.
- **R-31-42** `/api/password/check` MUST accept only the form purpose `reset` when a form guard is sent, answer 422 `token_invalid` for `account-reset`, and without a form guard keep selecting the staff area (as today, `PasswordCheckProcessor.php:42-43`).

### 6.3 Admin customer paths

Since #2860 the bodies, the actions on an account and the contact details are those of 25.6: no body has `phone`, a customer carries `kind`, `companyName`, `vatId` and `mainPerson`, the routes `invite`, `invite/resend`, `deactivate`, `reactivate` and `end-sessions` name the person as `/api/admin/customers/{id}/persons/{personId}/…`, and the share body is the one of 25.6. The columns of the table below hold for them unchanged; "Guest" and "With account" speak of the named person.

Columns "Guest", "With account" and "Trashed" give the outcome by state of the named customer, rechecked under the customer lock. Request bodies of the bulk routes stay as today (`Identity/Presentation/Api/Resource/CustomerBulk.php`); the other bodies accept only `firstName`, `lastName`, `phone`, `locale`, `email` (guest or `invited` account only, R-31-116) and the postal fields of 8.3; `verified_at`, `shared_at`, `profile_source`, `source`, `status` and `revision` are set by the server, and a body that sends them gets 422. The share body is `{"revision", "person": bool, "addressIds": [...]}`. Trash of a trashed and restore of an active customer or registration get 409. The body of `invite` is `{"version", "share": bool}`, that of `invitations` the fields of a new customer and `share`: with `share` name and phone number become visible to the customer, without it they stay hidden (R-31-73); addresses are shared by the share action (built in #2513).

| Method | Path | Action | Fresh password | Guest | With account | Trashed | Customers off | Customer account off | Issue |
|---|---|---|---|---|---|---|---|---|---|
| GET | `/api/admin/customers` | `customers.read` | read | listed | listed with account state | Trash filter | allowed (`ModuleDefinition.php:33`) | allowed | #2506 |
| POST | `/api/admin/customers` | `customers.write` | no | creates | 409 | 409 | 404 | allowed | #2506 |
| GET | `/api/admin/customers/{id}` | `customers.read` | read | yes | yes | yes | allowed | allowed | #2506 |
| PATCH | `/api/admin/customers/{id}` | `customers.write` | no | writable fields | 422 on `email` | 404 | 404 | allowed | #2506 |
| GET | `/api/admin/customers/{id}/addresses` | `customers.read` | read | yes | yes | yes | 404 | allowed | #2507 |
| POST, PATCH, DELETE | `/api/admin/customers/{id}/addresses[/{addressId}]` | `customers.write` | no | yes | yes | 404 | 404 | allowed | #2507 |
| POST | `/api/admin/customers/{id}/addresses/{addressId}/default` | `customers.write` | no | yes | yes | 404 | 404 | allowed | #2507 |
| GET | `/api/admin/customers/{id}/contacts` | `customers.read` | read | yes | yes | yes | 404 | allowed | #2860 |
| POST, PATCH, DELETE | `/api/admin/customers/{id}/contacts[/{contactId}]` | `customers.write` | no | yes | yes | 404 | 404 | allowed | #2860 |
| POST | `/api/admin/customers/{id}/share` | `customers.write` | no | shares person or address at the sent `revision`; 409 when stale | same | 404 | 404 | allowed | #2507 |
| POST | `/api/admin/customers/invitations` | `customers.invite` | yes | no customer with the address: creates customer and invited account; a guest: 409 (use `{id}/invite`) | 409 | 409 | 404 | 404 | #2513 |
| POST | `/api/admin/customers/{id}/invite` | `customers.invite` | yes | creates the invited account | 409 | 404 | 404 | 404 | #2513 |
| POST | `/api/admin/customers/{id}/invite/resend` | `customers.write` | no | 409 | resends while `invited`; 409 when `active` or `deactivated` | 404 | 404 | 404 | #2513 |
| POST | `/api/admin/customers/{id}/deactivate`, `/reactivate` | `customers.write` | no | 409 | on the account; 409 when already in the target state | 404 | 404 | 404 | #2513 |
| POST | `/api/admin/customers/bulk/deactivate`, `/bulk/reactivate` | `customers.write` | no (as today, `permissions.md:79,81`) | skipped | on the accounts | skipped | 404 | 404 | #2513 |
| POST | `/api/admin/customers/{id}/end-sessions` | `customers.write` | yes | 409 | ends sessions and devices | 404 | 404 | 404 | #2509 |
| POST | `/api/admin/customers/{id}/trash`, `/restore` | `customers.delete` | yes | on the customer | customer and account | restore | trash allowed | allowed | #2506 |
| DELETE | `/api/admin/customers/{id}` | `customers.delete` | yes | trash first | trash first | erases customer and any account | allowed | allowed | #2506 |
| POST | `/api/admin/customers/bulk/trash`, `/bulk/restore`, `/bulk/delete` | `customers.delete` | yes (as today, `permissions.md:80,82,83`) | as single | as single | as single | trash and delete allowed | allowed | #2506 |
| GET | `/api/admin/customers/{id}/export` | `customers.read` | read | staff projection | staff projection | yes | allowed | allowed | #2511 |
| GET | `/api/admin/customer-registrations` | `customers.read` | read | n/a | n/a | n/a | 404 | allowed | #2512 |
| POST | `/api/admin/customer-registrations/{id}/trash`, `/restore` | `customers.delete` | yes | n/a | n/a | n/a | 404 | 404 | #2512 |
| DELETE | `/api/admin/customer-registrations/{id}` | `customers.delete` | yes | n/a | n/a | n/a | 404 | allowed | #2512 |
| GET | `/api/admin/customers/{id}/related` | `customers.read` plus each source's read action | read | yes | yes | no | 404 | allowed | #2517 |

- **R-31-43** In person mode each admin customer route MUST keep the action and step-up of this table, and the permission dump MUST match it. Until the switch the committed dump follows today's handlers.
- **R-31-44** A staff-initiated invitation that creates the first account of a customer MUST require `customers.invite` and a fresh password, also for an existing guest; self-registration (section 8.1) is not covered by this rule.
- **R-31-49** A resend MUST NOT share additional data, and first invitation and resend MUST be separate routes, each with one action and one `_fresh_password` value (`ActionMatrix.php:62-75`).

## 7. Limiters

- **R-31-45** A rejecting window MUST answer 429 problem JSON with `Retry-After`.
- **R-31-46** A mail cooldown or mail allowance MUST suppress the mail silently and keep the answer unchanged (as today, R-95-35b4).
- **R-31-47** An unavailable limiter store MUST answer 503 `store_unavailable` for sign-in, registration, recovery, link and e-mail windows (as today); comment windows keep failing open (as today, R-95-12).
- **R-31-48** Customer application windows MUST use the namespace `account` and MUST NOT be spent by staff requests, nor the other way round; the nginx zones stay shared per location (as today).

Built in #2508, accepted by the Product Owner on 2026-12-23: until #2515 the customer sign-in spends the windows of today's account sign-in (namespace `account_login`), which `POST /api/login` with an `account-login` token spends too. The staff windows of the admin sign-in (`login`) are separate in both directions. A refused customer sign-in is logged as `customer_login_budget_exceeded`. #2515 removes the account entry of the staff path, and the windows are then the customer area's alone.

| Id | Routes | Kind | Windows (as today unless stated) |
|---|---|---|---|
| L-SIGNIN | customer sign-in | reject | `app.account_login.budgets`: client 25/min, account and client 5/min, account 20/h with backoff, global 300/h |
| L-STEPUP | step-up, password change, closing | reject | the account's L-SIGNIN windows |
| L-REG | register | reject 5/h per client, 3/h per address; silent one mail per address per 15 min and 50 mails/h | the window of the address belongs to the registration alone: nothing else asks for it or spends it, so nobody holds a registration back by asking for the address elsewhere (the change of an address has windows of its own, L-EMAIL) |
| L-FORGOT | customer forgot | reject 10/h per client, 3/h per address; silent 15 min cooldown and two notices per day | |
| L-STAFFMAIL | staff send the invitation again or the notice of a reactivation (built in #2513) | reject 1 per 15 min per account and kind of mail, with the time left; `skipped` in a bulk request; the first invitation does not wait, nor does the next mail after one that failed or was cancelled, an invitation whose link has ended or a notice that still waits | |
| L-CHECK | link checks | reject 60/h per client, reset 30/h | |
| L-REDEEM | link redemption | reject 10/h per client, reset 5/h | |
| L-EMAIL | e-mail change request | L-STEPUP, reject 3/h per account, then silent mail windows of its own, the size of L-REG's: one mail per address per 15 min and 50 mails/h (#2832) | |
| L-WRITE | profile, address, device writes | reject 60 per 10 min per account | |
| L-EXPORT | customer and admin export | reject 5/h per acting account | |
| edge | `/api/customer/{login,login/confirm,password/*,invitation/*,confirm*,register,change-password,email*,close}` and `/api/email/*` join the auth location; `/api/customer/comments` joins the forms location | shared nginx zones | `docker/nginx/default.conf:215,264` |

## 8. Lifecycles

### 8.1 Registration

| Step | Effect |
|---|---|
| Register, mode `open` | creates the registration with `pending_since` now, or for a pending one raises `generation` and replaces the hash; both only when the mail is admitted, in the same admission (as today, `RegisterAccount.php:95-108`) |
| Register, mode `invitation` or `off` | 202, nothing stored, no mail |
| Check | read-only; answers the names and the language of the registration to the holder of a live link |
| Redeem | takes `firstName`, `lastName` and `locale` beside the password; under the address lock, then the registration lock: rechecks, then one transaction |
| 14 days after `pending_since`, and not before the link of the last mail has ended | the task sets `expired` and revokes the link (as today, `TrashPendingRegistrationsTask`) |
| Staff | list, trash, restore, permanent deletion; expired and trashed registrations stay until staff delete them |

- **R-31-50** Redemption MUST recheck under lock that the mode is `open`, the registration is `pending` and unexpired, no account exists for the address, no invitation is open for it, no customer of a person with the address is in `trash`, and any existing person belongs to a private customer (R-31-125).
- **R-31-51** A failed recheck MUST answer the neutral 410 and change nothing: no customer, account, verification, restore or mail.
- **R-31-52** A successful redemption MUST create the private customer and its person when nobody holds the address (`source` and `profile_source` are `customer`), create the `active` account with the password, set `verified_at` and delete the registration (R-31-98), in one transaction. Who proves the mailbox decides the name: `firstName`, `lastName` and `locale` of the redemption MUST win over the ones of the registration, which anybody can have typed; one that is left out stays as stored. The check of a live link MUST return the stored ones, so the page can show them for correction.
- **R-31-53** Registering again MUST resume only a task-expired registration; a staff-trashed registration MUST NOT be resumed (as today, `User.php:104`). A second request inside the mail window MUST change nothing, neither link nor name; after it the newest request counts.
- **R-31-95** When the silent mail window or the mail queue refuses the confirmation mail, registration MUST store nothing, keep `generation` and hash, and leave the previous link valid (as today, `RegisterAccount.php:78-80,95-97`).
- **R-31-96** A queued confirmation mail MUST be refused at dispatch unless its registration has the same `generation` and its link could be redeemed at that moment, by the one rule that the check and the redemption ask (R-31-50), and while the area is on; trash and restore MUST raise `generation`.
- **R-31-97** Staff restore of a trashed registration MUST answer 409 while another pending registration or an account exists for the address; otherwise it MUST set `pending` and restart `pending_since`, and MUST NOT issue or revive a link (the holder registers again for a new link).
- **R-31-98** Redemption MUST delete the registration, forget its mail records and append the registration id to the erasure ledger in its transaction, so a restore from before redemption does not bring the registration back.
- **R-31-99** Permanent deletion of a registration MUST append its id to the erasure ledger first, and replay MUST delete it and forget its mail records. Permanent deletion of a customer MUST delete the registrations of the address of each of its persons in the same transaction, each with its own entry, so a link that was dead because of the customer stays dead (R-31-129).

Registration answers the same empty 202 with the same headers and spends the same L-REG windows in every state; the mail differs as today (`RegisterAccount.php:70-75`), except for staff addresses. The state is found with the lookup of R-31-08.

| State of the address | Stored | Mail (subject to the silent cooldown) |
|---|---|---|
| unknown, or used only by staff | new registration | confirmation |
| pending registration | `generation` + 1, new hash | confirmation |
| private customer without an account | new registration | confirmation |
| company contact without an account or with an invitation (R-31-125) | nothing | `account-closed` in its neutral form |
| only a contact detail of a customer (#2860) | as unknown: new registration | confirmation |
| task-expired registration | resumed | confirmation |
| staff-trashed registration | nothing | `account-closed` |
| invited private customer | a fresh link of the invitation, nothing else | `account-invitation` again, without a name (built in #2513) |
| active account | nothing | `account-exists` |
| deactivated account or trashed customer | nothing | `account-closed` |

Built in #2512 (design check: the ordered decision for overlapping registrations). The first row that holds decides: customer in the trash, then the state of the account, then a company contact (R-31-125), then a pending registration inside its 14 days, then a trashed one, then an expired one, then a new registration. A pending registration beside a trashed one goes on, because its earlier link still works; a trashed one wins over an expired one, because staff decided it. An overdue pending registration counts as expired before the daily task has run. The lookup reads `customer_person.id`, `email` and `customer_id`, `customer.status` and the number of persons of that customer (#2860); the person's id is the only way to the account. The window of 50 registration mails an hour is silent here, as R-31-46 asks; today's registration answers 429. The confirmation mail greets nobody: the name comes from an unproven form. The links carry the addresses of today's pages, which keep them at the switch (#2515). Registrations do not travel with the records move (#2600).

The review of #2512 settled four points. A link that is refused because the customer lies in the trash, because the mode is not `open` or because an account exists is refused and not ended: once the reason is gone, for example after a restore of the guest, it works again until its 48 hours are over; R-31-58 speaks of what was ended. The check of a link and the first look of a redemption read the state without the address lock; they answer only the bearer of a live token, and the redemption reads everything again under the locks. The names of the redemption reach an existing guest only when the guest has neither a name nor a phone number, and `profile_source` becomes `customer` then. The ledger entry of a redemption waits three seconds at most for the lease of the mail volume and then answers 503 with nothing changed; the mail files are deleted by the job of every minute.

An attack on registration and invitation together (2026-12-25) found no way for two people to get one address. It led to the name of the redemption (R-31-52), the one rule for a waiting mail (R-31-96), the invitation again for an invited person, the end of the registrations with their customer (R-31-99) and the window of L-REG for the registration alone. An address with a quoted local part is refused with 422 wherever an address is typed in for a customer (registration, change, entry and invitation by staff), because one mailbox would have any number of spellings, each with windows of its own; sign-in and staff accounts take it as before. Accepted: a full mail queue spends the 15 minutes of the address.

- **R-31-54** Registration MUST answer an identical 202 and spend identical L-REG windows for every state of this table.
- **R-31-55** An address used only by staff MUST behave in the customer area exactly like an unknown address.
- **R-31-56** Customer sign-in MUST run one Argon2id check for an unknown address, and forgot MUST run the same steps for every address (as today, `NO_ACCOUNT_HASH`, `RequestPasswordReset.php:77`).

Built in #2513: "forgot" goes further than today. The request spends the windows, looks the address up once and queues one message with an account id, or with an id that never exists; the worker decides about link and mail on the state it finds. So the statements of the request are the same for every address. A newer reset link ends the older one.

"Forgot" has no window for the whole site: one attacker could use it up and so switch the reset off for everybody. The windows per client and per address stay, and the shared queue bears the rest. Measured on 2026-12-25 with 1,000 waiting requests for unknown addresses in front of one for a customer and one worker: 3.4 to 5.8 seconds on SQLite, 1.1 on MariaDB and 4.0 on PostgreSQL (both with their data in memory) until the customer's mail was queued. A transport of its own is worth it from 30 seconds on. A request that waited longer than 60 minutes is dropped (`too_old`).

The 15 minutes between two reset mails count only while the last link is open. One that ended early, by a new password, a new address, staff or its use, holds nobody back.

### 8.2 Customer and account

| Event | Customer | Account | Also | Rules |
|---|---|---|---|---|
| Staff create | `active`, `source = staff`; its person, if one is given, with `profile_source = staff` | none | | R-31-110, R-31-113 |
| Registration redeemed | `active`, `verified_at` set | `active` | | R-31-50 to R-31-52 |
| Invitation sent | unchanged | `invited` | staff confirm what will be shared | R-31-44, R-31-49, R-31-73 |
| Invitation accepted | `verified_at` set | `active` | | R-31-100 |
| Deactivate | unchanged | `deactivated`, `deactivated_from` | | R-31-57 |
| Reactivate | unchanged | back to `deactivated_from` | | R-31-58 |
| Close my account | `trash` | status kept | the addresses they see erased, hidden ones stay for staff | R-31-101, R-31-102 |
| Staff trash | `trash` | status kept | | R-31-103, R-31-59 |
| Staff restore | `active` | status before | | R-31-58 |
| Permanent deletion | erased after the ledger entry | erased | comments anonymised (as today, `CommentAccountData.php:89`) | R-31-60, R-31-99 |

"Unchanged" in this table speaks of the facts about the customer: every staff action on the account compares `customer.revision` and raises it in its transaction, because the revision is the one number staff changes are compared by (built in #2513).

- **R-31-57** Deactivation MUST end the account's sessions and remembered devices and revoke its open links.
- **R-31-58** Reactivation MUST set the status from `deactivated_from`; a restore or reactivation MUST NOT revive a session, device or link ended before.
- **R-31-59** A customer in `trash` MUST NOT sign in.
- **R-31-60** Replaced by R-31-129 (#2860): one ledger line for each person and one for the customer; the replay passes each line to the erasers of both areas as before (`ReplayAccountErasures.php:32-50`).
- **R-31-100** Accepting an invitation MUST recheck under the account lock that the account is `invited`, the customer is not in `trash` and the mode is not `off`, then set the password and `active` once; otherwise the neutral 410.
- **R-31-101** Closing by a private customer MUST erase the addresses the customer area shows to them and put the customer in `trash` in one transaction. An address that staff entered and did not share MUST stay for staff (decided on 2026-12-26): closing is no erasure, and nobody deletes what they never saw. The permanent deletion by staff takes everything. A person of a company closes by R-31-127 and takes neither the book nor the company along.
- **R-31-102** Closing MUST end the account's sessions and remembered devices and revoke its open links.
- **R-31-103** Staff trash MUST end the account's sessions and remembered devices and revoke its open links.

### 8.3 Address book

- **R-31-61** Every read, write, default change and copy MUST check that the address belongs to the named customer; a foreign id MUST get 404 (as today, `AddressBook.php:54`).
- **R-31-62** Every write MUST compare the customer's `revision` and answer 409 when it is stale.
- **R-31-63** A customer MUST have at most 50 addresses (as today, `AddressBook.php:19`).
- **R-31-64** Replaced by R-31-137 (#2860): one of `company` and `lastName` is required instead of `lastName`; the rest holds.
- **R-31-65** The first address MUST become default billing and default shipping.
- **R-31-66** `POST …/default` MUST take `{"for": [...]}` with `billing`, `shipping` or both, and answer 422 for an empty, unknown or repeated value.
- **R-31-67** Removing a default address MUST move each affected role to the oldest other address by `created_at, id`, or to none (as today, `AddressBooks.php:34-48`).
- **R-31-68** `CustomerAddresses::copy(customerId, addressId, viewer)` MUST return a `PostalAddress` value, with the viewer `self` or `staff`, and a later edit or deletion MUST NOT change a copy.

Decisions of #2507 (2026-12-25). It delivers the staff side and the rules of both sides; the routes of the signed-in customer are #2826.

Hidden addresses never show through: what the customer does follows what the customer sees.

- **R-31-63** counts for the customer the addresses the customer sees and nothing else, for staff all of them. So staff
  never add beyond 50 rows, and hidden rows are never a reason to refuse the customer.
- **R-31-65**: an address the customer adds also takes each default in which the customer sees none, also when a hidden address holds it. Staff see the change, and the security log names it.
- **R-31-67**: the oldest address the customer sees follows a removed default, only without one the oldest of all, no
  matter who removes it.

Postal codes: a code is required and its format checked only for the countries the table knows a format for; everywhere else it is optional and checked for characters and length. The check runs only when the postal code or the country changes.

| Countries | Format |
|---|---|
| DE ES FI FR IT | five digits |
| AT BE CH DK HU LU NO SI | four digits |
| NL | `1234 AB`, the space optional |
| PL | `12-345` |
| PT | `1234-567` |
| CZ GR SE SK | `123 45`, the space optional |
| GB | outward and inward code, such as `SW1A 1AA` |
| IE | Eircode, such as `D02 X285` |
| US | ZIP or ZIP+4 |
| CA | `A1A 1A1` |
| every other | optional; letters, digits, spaces and hyphens |

## 9. Modules

| Module | Id | Kind | Requires | Owns |
|---|---|---|---|---|
| Accounts | `admin` (code `Identity`) | platform | none | staff accounts and flows, Users, permission catalogue, `ActionGuard`, credential tables, `app_session`, erasure ledger, credential ports |
| Customers | `customers` | optional | none | customers, address books, admin Customers, the address copy |
| Customer account | `customer_account` | optional | `customers`, `email` | accounts, registrations, the customer firewall, `customer_session`, customer mails (kinds 7, 8, 9, 13, 15), registration mode, header link |

| `customers` | `customer_account` | Effect |
|---|---|---|
| off | off | `/api/customer/**` 404; admin keeps only the exempt routes of `ModuleDefinition.php:33-36`; sessions, devices and links stay stored and unusable; queued mails are sent |
| on | off | staff manage guests and address books; account routes of 6.3 404; `/api/customer/**` 404; sessions, devices and links stay stored and work again when switched on and still valid; queued mails are sent |
| on | on | everything |
| off | on | refused |

| Registration mode | Register | Redeem | Staff invitation | Sign-in |
|---|---|---|---|---|
| `open` | stored, mailed | yes | yes | yes |
| `invitation` (default) | 202, nothing | 410 | yes | yes |
| `off` | 202, nothing | 410 | refused (as today, `CustomerInvitationPolicy.php:24`) | yes |

- **R-31-69** `customer_account` MUST be off by default and MUST keep `settings.identity.read` and `settings.identity.write` for its settings.

## 10. What an account holder sees

A confirmed mailbox proves control of an address now. It does not prove that records typed earlier under that address by staff belong to the holder.

- **R-31-70** The self projection (customer area, self-export, address list, defaults, `copy` with viewer `self`) MUST include person fields and addresses with source `customer`, and those with source `staff` only when `shared_at` is set. Since #2860 the same holds for kind, company name and VAT id and for contact details, and R-31-131 says who of several persons sees what.
- **R-31-71** A default that points at a hidden address MUST appear as no default in the self projection.
- **R-31-72** Hidden data MUST NOT appear in the self projection as a field, id or count.
- **R-31-73** Staff MUST set `shared_at` only through the share action or the invitation dialog, which show the data shared.
- **R-31-74** Replaced by R-31-132 (#2860).
- **R-31-104** A staff edit of person fields or of an address MUST set that item's source (`profile_source` or `source`) to `staff` and clear its `shared_at` in the same transaction, so the item stays hidden from the holder until staff share it.
- **R-31-105** The share action MUST carry the `revision` the dialog showed and answer 409 when it is stale.
- **R-31-75** The admin detail MUST mark data that is not shared.

## 11. What stays in Identity

Identity keeps staff accounts, the three staff profiles, Users, staff flows, the permission catalogue with `ActionGuard` and `ActionVoter`, credential tables and mechanics. The `customer_account` module uses Identity's published ports for password hashing and policy, link tokens, remembered devices, sign-in budgets, mail admission and session ending.

- **R-31-76** After the switch, Identity MUST NOT contain a class that names Customers or Customer account (deptrac).
- **R-31-77** The `customer_account` module MUST use only Identity's published application ports.

Built in #2509 and #2510: the published ports are the classes of `App\Core\Identity\Application\Area` (session device, devices of an account, e-mail change links with their windows, account mails, the rules of a new password) beside `PasswordHasher`, `LoginBudgets` and `PrincipalActions` of #2508. deptrac keeps the customer area to these (`IdentityAreaContract`). The wiring binds them to the entry `account` and the table `customer_account`, so no class of Identity names the customer area in its code. Customers publishes `OwnProfile` for the self projection (`CustomersSelfContract`). Built in #2512: Identity also publishes the registration links with their windows, the mail record id that names a record and its generation (`LinkRecord`), the erasure of a record with its mails (`AreaErasures`) and the replay for areas with records of their own (`ErasesOnReplay`); Customers publishes `ConfirmedMailbox`, what a proven mailbox does to the customer of its address. Built in #2513: Identity also publishes the invitation and password reset links with their windows; Customers publishes `InvitedPerson`, what an invitation does to the customer, and calls the port `CustomerAccess` when staff move a customer to the trash, which the customer area implements (`CustomersRecordsContract`, R-31-103).

## 12. Subscribers, enquiries and comment authors

| Source | Shown on the customer, and the customer on the source, when the viewer holds | Records |
|---|---|---|
| Newsletter subscriber | `customers.read` and `newsletter.subscribers.read` | not trashed; at most one |
| Contact enquiry | `customers.read` and `contact.read` | not trashed; count to 99, then "99+"; list in the Contact inbox |
| Guest comment | `customers.read` and `comments.read` | counted: waiting and published; count to 99, then "99+" |

A number counts what its link opens (decision of the Product Owner, 2026-12-25). For comments these are the waiting and the
published ones: spam is not counted and alone makes no line, while a spam comment itself still names the customer.

- **R-31-78** Matching MUST compare normalized addresses at read time.
- **R-31-79** A link MUST NOT be stored, and a source record MUST NOT be merged into a customer or create one.
- **R-31-80** A line or link MUST be left out, without id, count or sign of existence, when the viewer lacks either permission or the source module is off.

## 13. Privacy

| Person | Export | Erasure |
|---|---|---|
| Customer with account | self: `GET /api/customer/export` (self projection); staff: `GET /api/admin/customers/{id}/export` (staff projection) | close; staff permanent deletion |
| Guest customer | staff export | staff trash and permanent deletion |
| Person of a company | self: the person, the account, the own comments and contact details (R-31-130); staff: with the customer | closing ends the account only (R-31-127); staff erase the person (R-31-128) |
| Subscriber, enquirer, comment author | the module's own export and deletion (as today) | the module's own (as today) |
| Staff | `GET /api/me/export` | Users permanent deletion (as today) |
| Registrant before confirmation | staff list of registrations | deleted at confirmation (R-31-98); staff permanent deletion with ledger entry (R-31-99) |

- **R-31-81** Replaced by R-31-130 (#2860): `CustomerRecords` is keyed by the person id. `AccountRecords` of #2494 stays for staff.

Built in #2511 (design check: the export format and the providers). `CustomerRecords` has `export(customerId, viewer)` and `erase(customerId)`; it is joined by Customer account (state, devices and mails, and the registrations of the address, R-31-99) and Comments. Newsletter and Contact stay outside: their records hang on an address and a consent of their own. Both projections have the same keys. The self projection leaves out who entered a record and when it was made or changed, because that alone would tell of an entry by staff. An export hands out everything about a person at once, so whoever asks for it is looked at again under the lock, before anything is read: the customer and the member of staff, each with the state, the session and the right of that moment. Other reads of staff check the right at the start of the request. The permanent deletion and the module data run one erasure, all of it or nothing: the ledger entry, every provider, the mails, the customer last. A provider whose records have ids of their own in the ledger, such as the registrations, says so through `LedgerIds`; only the permanent deletion asks for them. The replay goes the same way without a new entry, but there every part stands alone (#2811): a failure in one provider, one area or one id stops no other, and the command ends with an error. The rows of the customer stay until every provider is done, because the way to the records of the account leads through them; otherwise the next replay would find nothing and report success. The replay takes the id of the ledger as it is. A second id, which the move of the records gives to somebody who was staff and customer, is not tried: the two are separate records without a link (R-31-03), and it could erase a living customer.

The "Same e-mail elsewhere" panel of section 12 lets staff find a person's other records; each module keeps its own export and erasure. A combined request across modules is not part of this design.

## 14. Permissions

| Action | Granted to |
|---|---|
| `admin.access`, `me.read`, `me.update`, `me.password`, `me.email` | staff profiles, as today |
| `me.export` | Admin, Editorial, Contact (staff use of `account.export` today) |
| `account.access`, `account.update`, `account.password`, `account.email`, `account.export`, `account.close` | every active customer account while `customer_account` is on |
| `customers.read`, `customers.write`, `customers.invite`, `customers.delete` | Admin, as today; use per section 6.3 |
| `users.*`, `modules.*`, `settings.*` | as today |

## 15. Frontend

| Today | After |
|---|---|
| shared account forms (moved to `contexts/accounts/shared` by #2497) | one feature library used by both areas |
| `AdminSession` in admin customer screens | the admin layout's published session contract |
| website account pages on `AdminSession` and `/api/me` | `CustomerSession` on `/api/customer/session` and `/api/customer/me` |
| public shell reads `AdminMe.profiles` | public shell reads `CustomerSession` only |

- **R-31-82** Customer code MUST NOT import `contexts/accounts`, and the import check of #2062 MUST fail on a new import.
- **R-31-83** The website MUST render signed-out on the server and load personal state after hydration (as today).

## 16. Security review against `docs/security.md`

| Rule | Change | Checked by |
|---|---|---|
| R-95-30 sessions | cookie and table per area | AK-31-03 to AK-31-06 |
| R-95-38 CSRF | same-origin and content type for `/api/customer/**` and `/api/email/**` | AK-31-10 |
| R-95-11 form tokens | one purpose per route; staff paths refuse customer purposes | AK-31-11 |
| R-95-15/16 enumeration | registration table of 8.1; staff addresses like unknown | AK-31-12, AK-31-13 |
| R-95-12, R-95-39 limits | section 7; nginx locations extended | AK-31-14 |
| R-95-34/35 links | R-31-35 to R-31-38; registration links by id and generation | AK-31-11, AK-31-15 |
| R-95-35a authorization | customer principal without profile | AK-31-07, AK-31-08 |
| R-95-35b e-mail change | customer path; session rule as today | AK-31-16 |
| R-95-36/37 token pages | new paths in `no-store` and log redaction | AK-31-10, AK-31-17 |
| Logging rule under "Secrets and logs" (its id R-95-70 is also used at line 27 and needs a new number) | security events carry area and account id | AK-31-17 |
| Provenance | section 10 | AK-31-20 |
| Linking by e-mail | R-31-80 | AK-31-21 |
| Clean cut | section 18, not built: the rebuild of v4.0.0 takes its place | void |

Accepted residual risk: on a shared computer a customer stays signed in after a staff sign-out, because each area has its own sign-out.

## 17. Delivery order

| Step | What happens | After each merge |
|---|---|---|
| Build, v3.9.0 (the tables of #2506) and v3.10.0 (the rest of #2506 to #2511) | #2506 renames today's customer tables to `legacy_*` and points today's code at them; the new tables and the `customer_account` module arrive unavailable; new behaviour is reachable only with the module made available (host key `APP_MODULES_AVAILABLE` on Dev after #2506 slice 3, a test kernel overriding `installationModules()` and `getCacheDir()` in tests) | today's customer flows unchanged |
| Retire step (#2514) | not built, closed on 2026-12-22 (section 18) | nothing to do |
| Customer model, v3.10 (#2860, packages M1 and M2) | the unreleased tables of #2506 change by one migration: a customer is a person or a company with persons and contact details; the routes of the unavailable module follow (section 25). The pages of the customer area that show it (M3) come in v4.0.0 with #2515 and #2862 | today's customer flows unchanged |
| Finish, v3.10 (#2512, #2513, #2517) | registration, invitation and reset; the same address elsewhere | today's customer flows unchanged |
| Switch, v4.0.0 (#2515, #2516, #2518) | the new model goes live in a new database, today's customer code and paths go | new model only |

- **R-31-84** After every merge, the smoke journey MUST pass in the nightly full run and in PRs with the full browser suite (tag `@smoke`): before the switch, today's customer journey (sign in from the home page, open My account and Addresses, sign out); after it, the same journey in the customer area; in both, sign in to the admin and open Customers.
- **R-31-85** Before the switch, every `/api/customer/**` route MUST answer 404 while `customer_account` is unavailable. Customers alone MUST provide the staff database without E-mail. Ordinary creation MUST NOT create access or send mail. Account actions, columns, settings and copy for the new area MUST be absent without that area.
- **R-31-106** Register each method and path once. The combined directory at `/api/admin/customer-records` MUST search, count, sort and page database customers and Customer profiles together. Each owner appears once. Use the pair of source and ID for links and writes. Identity keeps existing credentials, sessions and address books under `/api/admin/legacy-customers`. Availability selects the compatibility handler for `/api/admin/customers` only. The move belongs to #2515.

Firewalls before the switch: #2508 adds `customer_links` and `customer` ahead of `staff`; they match only `/api/customer/**`, which no route of today uses. The `staff` pattern keeps `account` until #2515 changes it to the pattern of section 5.1.

## 18. The clean cut

**Not built (decision of 2026-12-22, #1556, #2514).** v4.0.0 is one rebuild. Every installation starts with a new, empty database, and no database with `legacy_*` tables is upgraded in place. No release contains the retire command, the table `identity_cutover`, the lock of the Customers module or a switch migration. What holds instead:

- The `legacy_*` tables go with the baseline of #1923.
- The records of a live site come over with `app:records:export` and `app:records:import` (#2600, [guide](../../docs/records-carry-over.md)). A customer arrives with name, address book and comments, but without the password of the account of v3. How customers get back in is described in [Tell your customers](../../docs/records-carry-over.md#tell-your-customers).
- Void are R-31-86 to R-31-92, R-31-107, R-31-108 and AK-31-22 to AK-31-24.
- Three rules of this section still hold. R-31-93 and R-31-109 are built with #2506; `reset_mail_record.entry` also knows `person` and `signup` since then. R-31-94 is a task of #2516; that no stored row holds `ROLE_CUSTOMER` follows from the new database and from the import, which leaves this profile out of every staff account, and no longer from R-31-91.

Everything below is the record of the design, not an instruction.

Customer accounts are not carried over (stakeholder, 2026-12-20). Nothing is removed by a silent rule: removal is one explicit operator step, or a rebuild.

### 18.1 What happens to today's customer data

| Today | Fresh install or rebuilt environment | Upgraded build-out, through the retire step |
|---|---|---|
| `app_user` rows with only the Customer profile, any status | none exist | erased by today's permanent deletion (ledger entry first, `EraseAccount.php:23-31`, then the rows) |
| `app_user` rows with staff profiles and Customer (mixed), any status | none | `removeCustomerProfile()` (`User.php:368-377`): Customer profile removed, security version + 1, staff status unchanged; customer records erased, comments anonymised (`CommentAccountData.php:89-97`), `entry = account` devices removed and links revoked, the account's reset mail records forgotten |
| `customer`, `customer_address` (renamed `legacy_*` in v3.9) | empty | rows erased; the tables are dropped by the switch |
| Sessions in `app_session` of customers and mixed accounts | none | customer-only: removed with the erasure; mixed: invalid through the new security version (`StaffUser.php:44-47`); the switch then empties `app_session` |
| Staff remembered devices (`entry = admin`) | none | kept; after the switch they restore a staff session as today (`RememberTokens.php:30-41`); for a mixed account that session holds the staff side only |
| Remembered devices and open links with `entry = account` | none | removed with the erasure or the mixed step; the step removes any remaining `entry = account` row |
| Comments with `author_kind = customer` | none | anonymised with the erasure (`CommentAccountData.php:89-97`) |
| Reset mail records | none | of customer-only accounts: forgotten with the erasure (as today); the rest carry `entry = admin` since #2506 |

### 18.2 The retire step

`bin/console app:customers:retire-accounts` was to ship in v3.9 (#2514).

- **R-31-86** Without `--execute` the command MUST write nothing, including `identity_cutover`, and print the counts of section 18.1 by status.
- **R-31-87** `--execute` MUST refuse unless the Customers module is off and the registration mode is `off`, so that no customer account can be created during the run (registration, invitation and the Customer profile are refused then, as today: `RegistrationPolicy.php`, `CustomerInvitationPolicy.php:24`, `StaffAccess.php:71`).
- **R-31-88** Each account MUST be handled in one transaction under its account lock, and a rerun MUST handle only what is left.
- **R-31-89** Output MUST hold counts and ids only; the exit code MUST be 0 when nothing is left, 1 when accounts are left, and 2 on refusal or failure, with and without `--execute`.
- **R-31-90** Only a run with `--execute` that ends with exit 0 MUST append a record to `identity_cutover`.
- **R-31-107** In v3.9, while `identity_cutover` holds a record, switching the Customers module on and setting a registration mode other than `off` MUST be refused with a message naming the v3.10 update; #2516 removes this lock with today's customer code.

An upgrade note was planned and never published, because the command does not exist: before the update the operator was to rebuild the environment, or to back it up, switch registration and Customers off and run the command, first without and then with `--execute`; both were to stay off until the update was installed.

### 18.3 The switch as a migration

- **R-31-91** The switch MUST be one migration that takes the lock `identity-cutover` in the DBAL lock store (`lock_keys`) before its first check and holds it until its last step ends, because `bin/db-migrate.sh:13` runs migrations in a one-off container beside the running application and workers. Under that lock it MUST check the database itself, whether or not `identity_cutover` holds a record: no decoded stored profile array of `app_user` contains `ROLE_CUSTOMER` or an unknown value, no `legacy_*` row and no `entry = account` credential row whose `user_id` is an `app_user` row exists; otherwise it MUST refuse and name the retire command. v3.9 takes the same lock when it changes the Customers module or the registration mode and when it creates a customer account.
- **R-31-92** The switch MUST then drop the `legacy_*` tables and empty `app_session`.
- **R-31-93** The new default-address keys MUST use names distinct from `fk_customer_default_address` and `idx_customer_address_owner`, and MUST be created together with their tables on every engine, as today (`Version20261219020606.php:21-39`).
- **R-31-94** After the switch, `Profile` MUST NOT contain `Customer`; R-31-91 guarantees that no stored row holds `ROLE_CUSTOMER`.
- **R-31-108** The switch migration MUST run its steps in this order: drop `fk_customer_default_address`, drop `legacy_customer_address`, drop `legacy_customer` (on SQLite by table rebuild, as DBAL alters tables there), empty `app_session`; each step MUST be safe to rerun after an interruption (drop only what exists). The backup of the upgrade note is the fallback.
- **R-31-109** #2506's migration MUST add `reset_mail_record.entry` and give every existing row `entry = admin`; orphan detection MUST join `app_user` for `admin` rows and `customer_account` for `account` rows. An unknown entry MUST be left alone. While customers live in `app_user`, their mail records MUST use `admin` even for reset requests carrying `account`.

## 19. Rules this replaces at the switch

R-91-100, R-91-101, R-91-103, R-91-104 and R-91-106 (the last rewritten per area as R-31-27); R-95-30 (cookie and table per area); the customer rows of "Customer entry cases" in `docs/security.md` and "Session and administration boundary" in `docs/customer-account.md`; the Customer exceptions of R-95-35a3 and #1966; R-95-35b1 and R-95-35b2 (the path is the area); the registration text of R-95-15/16.

## 20. Acceptance criteria

| AK | R | Fixture | Expected result |
|---|---|---|---|
| AK-31-01 | R-31-113, R-31-03 | three engines: two persons with one address, at one customer and at two; a staff account and a person with one address | second person 409; staff and person both stored |
| AK-31-02 | R-31-06, R-31-50, R-31-51 | guest customer; registration for its address not redeemed; then the guest trashed and the link redeemed | customer row unchanged byte for byte; redemption 410; no account, no restore, no mail intent |
| AK-31-03 | R-31-16, R-31-17 | staff session id sent as `__Host-bx_customer` and the reverse; both cookies at once; concurrent requests; logout and regeneration in one area | wrong area 401; the other row unchanged in data, time and existence |
| AK-31-04 | R-31-18, R-31-25 | both areas signed in; then sign-out, password reset and deactivation in one | the other area's row, cookies and devices unchanged |
| AK-31-05 | R-31-11, R-31-19 | `/api/customers`, `/api/customer%2F..`, `/api/%63ustomer/me`, `/api/forms/token` | first two: `main`, 404; third: `customer`, 401; fourth: no `Set-Cookie` |
| AK-31-06 | 5.2 | Playwright over HTTPS and dev HTTP | `Set-Cookie` for the four cookies as tabled, on set and clear |
| AK-31-07 | R-31-12, R-31-22 | customer session only, every `/api/admin/**` and `/api/me/**` route | 401, body without data |
| AK-31-08 | R-31-14, R-31-30, R-31-31, R-31-43 | `CustomerAreaRouteTest`, permission dump | each route in one row; dump equals tables 6.1 and 6.3 |
| AK-31-09 | R-31-22 to R-31-24 | the browser-state table of 5.3 and each module combination of section 9 | answers as tabled |
| AK-31-10 | R-95-38, R-95-36/37 | `CsrfMatrixTest`, `NoStoreListenerTest`, `bin/tests/nginx-edge.test.sh` on every row of 6.1 and 6.2, plain and percent-encoded, success and error | POST, PATCH, DELETE from a foreign origin: 403 before the body is read; GET rows: no origin check, answer as without the header; every row and its errors: `Cache-Control: no-store`; each path served by the nginx location of section 7 |
| AK-31-11 | R-31-33 to R-31-38, R-31-40 to R-31-42 | `account-login` on `/api/login`; `account-reset` on `/api/password/reset` and on guarded `/api/password/check`; `reset` on `/api/customer/password/reset`; expired, replaced and consumed links; a registration link of an older generation | form purposes: 422 `token_invalid`; links: 410; in both cases no record, mail intent or session change |
| AK-31-12 | R-31-08, R-31-54, R-31-55 | each row of the registration table of 8.1, with the SQL log on | identical status, body, headers and L-REG counters; mail intent as tabled; no customer change; on `customer` only the columns of R-31-08 are read |
| AK-31-13 | R-31-56 | unknown, wrong password, invited, deactivated, trashed, staff-only address at customer sign-in | identical 401; one Argon2id check each; L-SIGNIN spent |
| AK-31-14 | R-31-45 to R-31-48 | each limiter exhausted; forged `X-Forwarded-For`; store down; concurrent requests | 429 with `Retry-After`, or silent 202 for mail windows; same key; 503 except comments; staff windows untouched |
| AK-31-15 | R-31-35 | two parallel resets of one customer; a staff account with the same address | one change; the customer's other sessions and links end; the staff account unchanged |
| AK-31-16 | R-31-39 | e-mail check and confirmation with no session, the same account's session, another customer's, a staff session | same account: address changed, session reissued; the other three: 401 `sign_in_required`, nothing changed, the link still works for its account |
| AK-31-17 | logging | canary run with a customer address, a staff address and tokens through every route of 6.1 and 6.3 | no canary in any Monolog channel configured in `config/packages/monolog.yaml`, nor in the nginx access and error logs |
| AK-31-18 | R-31-61 to R-31-67 | foreign address id; stale revision; 51st address; invalid role arrays; concurrent default change and deletion | 404; 409; 422; 422; fallback by `created_at, id` |
| AK-31-19 | R-31-68 | copy, then edit and delete the address | copy unchanged |
| AK-31-20 | R-31-70 to R-31-74, R-31-104, R-31-105 | guest with a staff-entered address as default; holder registers and redeems; self-export and `copy` as `self`; staff share; staff edit the shared address; staff edit an address the holder entered; staff share again with a stale `revision`; the holder changes the e-mail address in the customer area | before sharing: address, id, count and default absent; after sharing: present; after each staff edit: that address absent until shared; stale share: 409; after the e-mail change: every shared item absent |
| AK-31-21 | R-31-78 to R-31-80 | viewer without `newsletter.subscribers.read`; without `customers.read`; source module off | no line, id or count in `/related` or the source views |
| AK-31-22 | void (section 18): R-31-86, R-31-87, R-31-89 | empty database: dry run; v3.8-shaped fixture with customer-only and mixed accounts in every status, address books, comments, devices, links: dry run, then `--execute` with Customers on, then with mode `invitation` | empty dry run: exit 0, `identity_cutover` unchanged; fixture dry run: exit 1, full row checksums and counts of mail intents, sessions and queue rows unchanged; both executions refused |
| AK-31-23 | void (section 18): R-31-88 to R-31-90, R-31-107, 18.1 | same fixture, Customers off, mode `off`, `--execute` stopped after N accounts, then rerun; then try to switch Customers on and to set mode `open` | every row as tabled in 18.1; each mixed account keeps its staff status with security version + 1, its old session cookie sent alone gets 401, its staff remember cookie sent alone restores a session with staff profiles only; exit 1, then 0 with one `identity_cutover` record; both changes refused |
| AK-31-24 | void (section 18): R-31-07, R-31-91 to R-31-94, R-31-107, R-31-108 | switch on three engines: fresh install; the fixture before the retire step; after it; after it with `ROLE_CUSTOMER` written into an `app_user` profile array by SQL; after it, with a concurrent v3.9 settings change waiting on the lock; after it, interrupted after each step and rerun | fresh and retired: completes, `legacy_*` gone, `app_session` empty, `bin/check/backend-schema.sh` passes; before retire and with the written row: refuses naming the command, no table changed; interrupted: the rerun completes; after it, Customers and Customer account switched on, mode `open`, a registration redeems |
| AK-31-25 | R-31-84, R-31-85 | smoke journey after every merge | passes; `/api/customer/**` 404 before the switch |
| AK-31-26 | R-31-82 | import check | no import of `contexts/accounts` from customer code |
| AK-31-27 | R-31-60 | restore a backup taken before a customer deletion, replay the ledger | the customer stays erased; staff accounts unchanged |
| AK-31-28 | R-31-95, R-31-96 | a pending registration; register again with the address mail window spent, then with the queue refusing; then register again normally while the first mail is still queued | spent and refused: no row change, the earlier link still redeems; the earlier queued mail is refused at dispatch |
| AK-31-29 | R-31-96 to R-31-99 | restore a trashed registration while another one is pending, then after it expired, with its old mail still queued; redeem a registration with a canary address; permanently delete a never-confirmed registration with another canary; restore a backup taken before both and replay | first restore 409; second: `pending`, new `pending_since`, the old link 410, the queued mail refused; after redemption and after replay: no registration row or mail record for either canary; the redeemed canary appears only in its `customer` row, the deleted one nowhere |
| AK-31-30 | R-31-57, R-31-100 to R-31-103 | an invited account whose customer is then trashed, or with mode `off`, accepts; an active account is deactivated, closed, staff-trashed, each with sessions, devices and links; closing with a failure injected after the book is erased | acceptance 410 with no change; each event ends sessions and devices and revokes links; the failed closing leaves book and status unchanged |
| AK-31-31 | R-31-44, R-31-49 | first invitation without `customers.invite`, without a fresh password; resend with `customers.write` only for an invited and an active account; anonymous registration and redemption | 403; the step-up answer of today; resend 202 and 409; registration and redemption need no staff permission |
| AK-31-32 | R-31-106 | route dump and the identity test suite with `customer_account` unavailable and available, before the switch | one route per method and path in each configuration; both suites pass; the combined directory includes both owners in either configuration |
| AK-31-33 | R-31-111, R-31-112, R-31-126, R-31-128, R-31-129 | three engines: a company with two persons, both with account, session, device, comment and a contact detail of their own, and a book and contact details of the company; one person is erased by staff, by the replay after a restore and by the import of the move | in every table the other person, its account, session, device, comment and contact detail, the company, its book and its contact details are unchanged; the erased one is gone, its comment anonymised, the main person is the other; in all three ways the revision of the company is one higher, also for a person who was not the main one, and a change that read the company before gets 409 |
| AK-31-34 | R-31-08, R-31-125, R-31-129, 8.1 | three engines: the tests of registration, invitation, trash, deletion and replay with a second person beside the first, in both orders, one of them with an account; every row of 8.1 with "company contact" and "only a contact", with the SQL log on; processes of their own for the trash and the deletion against a registration of the second person's address | the same statements, status, body, headers and windows for every row; no stranger gets into a customer with several persons; after the trash and the deletion no link of any person works, also not after a restore. As done: `SecondPersonTest`, `MovedPersonTest`, the new states in `SelfRegistrationTest` and the races of `CustomerCredentialConcurrencyTest` are the lasting proof. The whole functional suite of the customer area (469 tests) ran with a colleague beside every customer only once, as a trial, in both orders: 43 and 42 tests were red. The first failure of each was read; all came from the set-up of the test (it reads the only row, or expects a private customer or the decision for a guest without colleagues), none from the product (accepted by the Product Owner, 2026-12-25) |
| AK-31-35 | R-31-114, R-31-122, R-31-126 | two persons with two accounts at one customer; one asks for the address of the other as the own new address; staff correct the address of one while it is only invited | each signs in with its own address and password, has its own sessions, devices and details; deactivating, closing or a new password of one leaves the other signed in; the request answers as for a held address and no link goes out; the correction leaves sessions, devices and links of the other; the trash of the customer ends both |
| AK-31-36 | R-31-07, R-31-118, R-31-140 | three engines: the migration on an empty database, and on one with a guest, a customer with account, telephone, address book with defaults, comment and session | empty: the tables of 4.1; with rows: every person has the old id and a customer with another id, the account, the comment and the defaults point as before, the telephone is a contact detail, no session is left; `bin/check/backend-schema.sh` passes |
| AK-31-37 | R-31-131, R-31-132 | a guest company with company name, VAT id and contact details entered by staff; the person registers; staff share; staff edit; the person moves to an address of their own by the confirmed link | before sharing the person sees a private customer without company and contact details; after it all of them; after the staff edit that item is hidden; after the new address every share is withdrawn |
| AK-31-38 | R-31-110, R-31-133, R-31-134 | kind changes by staff and by the signed-in person with none, one and two persons; VAT ids of every prefix of the table, right and wrong, and of an unknown prefix | private to company with a name works; company to private only with one person and empties both fields, else 409; a wrong format gets 422 `vat_format`; stored in capitals without separators |
| AK-31-39 | R-31-130 | self export of a private customer and of a person of a company with a colleague; export by staff | private: everything as before #2860; person of a company: no book, no contact detail of the company or of the colleague, no comment of the colleague; staff: everything, both persons |
| AK-31-40 | R-31-120, R-31-141 | a company with and without person, a private customer with and without name; searches for company name, VAT id, the name of a second person and a contact value | the same name in list, palette, related records and dialogs; each search finds the customer once, a name with accents too, and one customer with many matches hides no other in the palette. M1 shows the name in `/related`; every address and every contact detail there (R-31-135) is accepted with M2 |
| AK-31-41 | R-31-119, R-31-136 | contact detail routes of both areas: a foreign id, a stale version, the 101st, a hidden one in the customer area, each kind with a wrong value; a blocked address that is only a contact detail, then removed | 404, 409, 422 `limit`, 404, 422; the block keeps the name while the contact detail exists and loses it after |
| AK-31-42 | R-31-124, R-31-126 | seen red first: `app:customer:grant-account` for the second person of a customer; the deletion of a customer whose two persons both have a registration | the grant changes only that person's account; the deletion ends both registrations on every engine |
| AK-31-43 | R-31-142 | a private customer and the only person of a company that staff keep hidden, with the same ids and the same address, send the same requests: session, own details, seven changes of the kind, address book, devices, export, a held new address, closing, sign-in and a new password after it | status, headers and bodies are equal apart from times and new ids, and so are the fields of the closing mail; company and book are still there |
| AK-31-44 | R-31-132 | three engines: somebody entered name, company, VAT id, address, contact details of both kinds and a comment; staff give the address to a new person, or correct it, or take it from a contact detail, at a company and at a private customer from the import; then a registration or an invitation leads to an account. Apart from that: a colleague with an active, invited, deactivated or no account; closing by the new holder; the same person at the same address, after a changed name and after an own move | the complete answers of details, address book and export and every mail to the address hold nothing of the former holder; own records of later appear; staff still see everything and share it again, except the comment; the staff export of a company holds everything, the one of a private customer or of one person follows the rule and says how much is missing (#3050); the answers of the active colleague are the same byte for byte; closing leaves hidden addresses to staff, also after a hidden company was made private; whoever stays the holder keeps everything |
| AK-31-45 | R-31-129, R-31-140 | the move of records: an old customer account has the address of a person of a company; the account is active or blocked, the person has an account of the customer area or none, with an address book | the company keeps its state and its colleagues their sign-in; a blocked account becomes a deactivated one of the person, an account that is there stays; the addresses arrive entered by staff and hidden, never as a default; the output names each case. If the person or the old account was erased after the export, the import takes these addresses along and leaves the book of the company as it was; a line of the log that names only a customer reaches the mails of all its persons (`RecordsCarryOverErasureTest`). After its last step the import compares the finished customers with R-31-61, R-31-111, R-31-112, R-31-115 and R-31-119 once and refuses the file with the ids, in a dry run too; the limit counts all contact details of the customer and its people together. A file with one id for two records is refused at the row that brings the second, for every kind against every kind and in both orders, and no mail changes its owner (R-31-118, `RecordsCarryOverIdsTest`, `RecordIdsTest`) |
| AK-31-46 | R-31-85, R-31-106, R-31-139, R-31-143 | Customers alone, three engines, existing profiles and a company with three people, three addresses and six details | find each value, export, trash, restore and erase without mail or access, verify sign-in continuity and retired numbers after replay |

## 21. Answers to the decision-page questions 4 to 6

- **Question 4:** separate areas, customer before account, guest possible: decided yes.
- **Question 5:** shown by e-mail address to staff, not merged: decided yes (section 12).
- **Question 6:** no move; environments are rebuilt. The retire step for an upgraded build-out was dropped (section 18).

## 22. Issue cut

Each issue is one vertical slice with backend, frontend, handbook and docs. Risk issues follow Definition of done item 8 (invariants and negative cases in the issue before coding, their results before review, deep review by the other vendor). An issue that reaches 400 changed lines without tests splits into slices that each work on their own, or records the exception. The #2506 design check divides the work into three slices of three points each.

| # | Title | SP | Release | Risk | Depends on |
|---|---|---|---|---|---|
| #2506 | Customers: a customer is a person, with or without an account (new tables, `legacy_*` rename, guest create and edit, route selection before the switch, behind the unavailable module) | 9 | v3.9 (tables), v3.10 | yes | approval |
| #2507 | Customers: address book with default billing and shipping, sharing and projections, copy for orders | 5 | v3.10 | yes | #2506, #2508 |
| #2508 | Customer area: sign-in, sign-out and session state with its own cookie and session table | 5 | v3.10 | yes | #2506 |
| #2509 | Customer area: stay signed in, step-up, devices; staff end a customer's sessions | 3 | v3.10 | yes | #2508 |
| #2510 | Customer area: details, password and e-mail change | 5 | v3.10 | yes | #2508 |
| #2511 | Customer area: export, closing and comments; erasure replay for both areas | 5 | v3.10 | yes | #2507, #2510 |
| #2514 | Retire step: `identity_cutover`, `app:customers:retire-accounts` with dry run, the module and mode lock, the upgrade note | 5 | not built (section 18) | yes | #2506 |
| #2512 | Customer area: registration with its own record until mailbox proof; registrations in the admin | 8 | v3.10 | yes | #2506, #2508 |
| #2513 | Customer area: invitation, password reset, deactivation | 5 | v3.10 | yes | #2508, #2512 |
| #2515 | Switch: the new model goes live; staff area staff-only | 8 | v4.0.0 | yes | #2506 to #2513, #2517, #2860 |
| #2516 | Remove today's customer code and paths from Identity; module ownership | 5 | v4.0.0 | yes | #2515 |
| #2517 | Same e-mail elsewhere: subscriber, enquiry, comment author | 3 | v3.10 | yes | #2506 |
| #2518 | Frontend: customer code stops importing Accounts | 5 | v4.0.0 | no | #2515, #2062 import check |
| #2860 | Customers: a customer is a person or a company, with contact details and room for several accounts (packages M1 to M3 of 25.10) | 13 | v3.10 | yes | #2511, #2513; before #2515 |

Totals: v3.9 and v3.10 61 points, v4.0.0 18 points, 79 in all with #2860, without the 5 points of #2514 (before #2860 and with #2514: 71; revision 3: 60; revision 2: 77 over four trains). The third review added the module and mode lock and the restartable switch steps, which are void with section 18, the dual-area replay, the registration mail guard and restore conflicts.

### Invariants (inv) and negative cases (neg)

The lists of the issues built before #2860 keep the numbers they were built with; R-31-01, R-31-02, R-31-04, R-31-05, R-31-60, R-31-64 and R-31-81 read as their replacements (4.3, 25.1).

- **#2506** inv: R-31-01, R-31-03 to R-31-05, R-31-07, R-31-84, R-31-85, R-31-106, R-31-109. neg: duplicate address; staff change the address of a customer with account; today's flows on the renamed tables on three engines; AK-31-32.
- **#2507** inv: R-31-61 to R-31-68, R-31-70 to R-31-75, R-31-104, R-31-105. neg: AK-31-18 to AK-31-20.
- **#2508** inv: R-31-10, R-31-11, R-31-15 to R-31-19, R-31-22 to R-31-27, R-31-32. neg: AK-31-03 to AK-31-07, AK-31-13. Usable result: a seeded customer signs in and out on Dev with the host key.
- **#2509** inv: R-31-20, R-31-21, step-up rows of 6.1 and 6.3. neg: one area's remember cookie on the other; replay after rotation with both areas signed in; device end without a fresh password.
- **#2510** inv: R-31-05, R-31-35, R-31-37 to R-31-39. neg: AK-31-16; e-mail change to an address used by staff (neutral); wrong current password spends L-STEPUP.
- **#2511** inv: R-31-58, R-31-60, R-31-70, R-31-81, R-31-101, R-31-102. neg: export of another customer; hidden data in self-export; closing with a wrong password; comment with Comments off; AK-31-27; the closing rows of AK-31-30.
- **#2514** not built (section 18).
- **#2512** inv: R-31-06, R-31-08, R-31-36, R-31-50 to R-31-56, R-31-95 to R-31-99. neg: AK-31-02, AK-31-12, AK-31-28, AK-31-29; mode changed between register and redeem; an open invitation at redemption.
- **#2513** inv: R-31-04, R-31-34, R-31-44, R-31-49, R-31-57, R-31-73, R-31-100, R-31-103. neg: AK-31-11, AK-31-15, AK-31-31; the invitation, deactivation and trash rows of AK-31-30.
- **#2515** inv: R-31-40 to R-31-42, the browser-state table of 5.3. neg: AK-31-09.
- **#2516** inv: R-31-76, R-31-77, R-31-94; audit per #2393 with a must-not-change list.
- **#2517** inv: R-31-78 to R-31-80. neg: AK-31-21.
- **#2518** inv: R-31-82, R-31-83; refresh the dependency inventory first. Checks: two tabs per area, stale responses after sign-out, signed-out SSR.
- **#2860** inv: R-31-110 to R-31-142. neg: AK-31-33 to AK-31-45; the first package starts with AK-31-33 and AK-31-34, and with the two faults of AK-31-42 seen red.

Settled at the issue's own design check before development (from the review of revision 4): #2508 states separately what nginx rejects and how the firewall classifies a malformed path (AK-31-05); #2512 gives the ordered decision table for overlapping registration states under the address lock (which record resumes, when a new one is allowed); every issue names the verification method of each of its AKs.

## 23. Existing issues

- #1847: close after approval with a pointer here; its slice 5 (account block on managed pages) becomes its own issue after v4.
- #1945 (merged as #1952): remaining points fold into #2510; close with #2510.
- #2484 and #2494: merged; R-31-81 builds on them.
- #1848 (shop): receives R-31-68, R-31-70 to R-31-72 and the rule that a guest checkout must not reveal whether an account exists.
- #1851 (groups): not touched.

## 24. Review answers

Earlier reviews led to the removal of the move in revision 3 (B4 to B6, M13, M16 and the move findings).

Third review, changed in this revision:

| Finding | Where it is settled |
|---|---|
| N1 dry-run completion | R-31-86, R-31-89, R-31-90; AK-31-22 |
| N2 writes after retirement | R-31-107 locks Customers and the mode; R-31-91 checks the database itself under one lock held through the whole switch migration, the record is a log only; AK-31-23, AK-31-24 |
| N3 mixed-account operation | 18.1 uses `removeCustomerProfile()` (`User.php:368-377`) for every status, with each cleanup named; AK-31-23 |
| N4 staff remember devices | 18.1 keeps them on purpose and no longer promises a new staff sign-in; AK-31-23 |
| N5 registration lookup | R-31-06 narrowed, R-31-08 added; AK-31-12 |
| N6 registration lifecycle and mail | `pending_since`, R-31-95 to R-31-97, 48 h link in 4.1; AK-31-28, AK-31-29 |
| N7 first account | R-31-44 limited to staff invitations; AK-31-31 |
| N8 invitation actions | separate `invite` and `invite/resend` routes, R-31-49 |
| N9 retire prerequisites | #2514 owns `identity_cutover`, depends on #2506, runs against #2506's schema |
| N10 switch recovery | R-31-108; AK-31-24 |
| N11 routes before the switch | R-31-106 and the firewall note in section 17; AK-31-32 |
| N12 registration data | R-31-98, R-31-99, privacy row in 13; AK-31-29 |
| B7 sharing after staff edits | R-31-104, R-31-105; AK-31-20 |
| M3 reset mail area | R-31-109; AK-31-24 |
| M5 suppressed registration | R-31-95; AK-31-28 |
| M10 module combinations | R-31-24 names the exemptions; column "Customer account off" in 6.3 |
| M14 admin contracts | state column text in 6.3, bulk bodies as today, N8 split |
| M17 schema tooling | paragraph after 4.1, R-31-07, drop order in R-31-108 |
| M20 transitions | "Rules" column in 8.2, R-31-57 split into R-31-57, R-31-102, R-31-103, R-31-100 added; AK-31-30 |
| Dual-area replay before the switch | R-31-60 and AK-31-27 moved to #2511 (v3.9) |
| Minors | R-31-42 and AK-31-11 (guarded check), AK-31-10 (mutations and GET), AK-31-17 (log sources), AK-31-20 (staff edit and e-mail change separated), section 22 and this section (the record is not mandatory) |

Review of revision 4: N13 R-31-107 holds in v3.9 only, AK-31-24 reopens registration after the switch; N2 and N18 R-31-91 under one lock with `ROLE_CUSTOMER`; B7 R-31-104 (a staff edit makes the item staff-originated); M14 bodies in 6.3; M20 R-31-58 and the design-check list in 22; N6 R-31-96; N12 and N19 R-31-98, R-31-99; N15 `entry` moves to #2506 (R-31-109); N16 R-31-106; N17 #2507 depends on #2508; N14 to #2512's design check; minors in 4.1, R-31-89, R-31-108, AK-31-23.

Rejected in part: M13's request for durable ledger provenance outside the database. Customer and staff ids are distinct UUIDs, each created once, and replay passes every ledger id to both areas' erasers (R-31-60), so the ledger format stays as today (`ReplayAccountErasures.php:32-50`).

## 25. A customer is a person or a company (#2860)

The stakeholder on 2026-12-25: a user registers with an e-mail address and a password and is then linked to a customer. A customer is a person or a company, has one or several postal addresses and several contact details such as e-mail, telephone, fax and mobile. Later a customer has several employees, who can be users with data of their own. The design of #2506 knew one natural person and called it the customer; a company was a line in a postal address. Nothing of it is released: the module `customer_account` is unavailable in every installation, so the tables change freely (25.8).

References: in Shopware 6 an employee is a login of its own within the same business partner, and the company and its VAT ids belong to the customer, not to the login. Sylius and WooCommerce know one login per customer; from them stay the guest, the address book and the two defaults (section 3).

In v3.11.0 staff manage private customers and companies with several contact persons in Customers (#2905). Website pages and the move follow in #2515. Invitations beside colleagues, membership changes and ordering rights remain with #2862.

### 25.1 How the other sections read

| Where | Reads now |
|---|---|
| R-31-08, R-31-50 to R-31-52, 8.1 | the person of the address; R-31-125 requires a private customer |
| R-31-57, R-31-58, R-31-100, R-31-102 | the account of one person; nothing of a colleague ends (R-31-126) |
| R-31-59, R-31-103 | no person of a customer in `trash` signs in; the trash ends every account of the customer |
| R-31-60, R-31-99, R-31-81, section 13 | replaced by R-31-129, R-31-130 and 25.5 |
| R-31-61 to R-31-63, R-31-65 to R-31-68 | unchanged: the book is the customer's |
| R-31-64 | replaced by R-31-137 |
| R-31-70 to R-31-75, R-31-104, R-31-105 | "person fields" are the name of a person; R-31-131 and R-31-132 add the company, the contact details and the persons of one customer |
| R-31-101 | holds for a private customer; a person of a company closes by R-31-127 |
| R-31-78 to R-31-80 | the addresses of every person, and contact details of the kind e-mail (R-31-135) |
| 6.1, 6.3 | changed by 25.6 |
| 8.2 | "customer" is the customer for trash, restore and permanent deletion, and the person with its account for every other row |

### 25.2 Which id is used where

- **R-31-124** Each place MUST use the id of this table.

| Id | Used by | Why |
|---|---|---|
| customer | `customer_address.customer_id` and both defaults; `customer_contact.customer_id`; `customer_person.customer_id`; `revision`, `status`; the lock `customer-<id>`; the path `{id}` of `/api/admin/customers/**`; the security log member `customerId`; `customerId` of the answer `customer_exists`; one line of the erasure ledger when a customer is deleted | what is bought, owed and kept belongs to the one who buys |
| person | `customer_account.person_id`; `customer_contact.person_id`; the path `{personId}`; the session principal beside the account id and the customer id; `post_comment.account_id`; the key of `CustomerRecords` (R-31-81); the owner of a mail to somebody without account, and `reset_mail_record.user_id` with the entry `person`; a line of the erasure ledger | a comment, a mail, a sign-in and the right to be erased are one human's. With the customer id the erasure of one colleague would anonymise the comments of all, and would sign all of them out |
| account | `invitation`, `password_reset_request`, `remember_device`; `reset_mail_record.user_id` with the entry `account`; the owner of a mail to an account; the session identifier | unchanged |
| registration | its link, its mails, `reset_mail_record.user_id` with the entry `signup`, its line of the erasure ledger | unchanged |
| staff account | `reset_mail_record.user_id` with the entry `admin`, and everything of the staff area | unchanged |

No line of an older ledger means the customer: until #2860 every line named a staff account, a customer account of today, a person of #2506 or a registration. So the person inherits the id (R-31-118), and neither comments nor mails are rewritten.

### 25.3 Locks and transactions

- **R-31-121** Every step MUST take its locks in this order: the addresses (`customer-email-<key>`) sorted by key; the registration; the customers (`customer-<id>`) sorted by id. There is no lock of a person: every write to a person, a contact detail or an account happens under the lock of its customer, also one that raises no revision (R-31-123), so a second level would win no race and add an order to get wrong.
- **R-31-122** A step that reaches the customer from an account, a person or an address MUST read the customer id again under the customer lock and compare it with the one it locked; a difference is a refusal for a visitor (the neutral answer of the step) and a new attempt for staff. This holds also where today nothing can change it, because a later package lets staff move a person (R-31-115): sign-in, the change of the password, closing, the request and the confirmation of a new address; registration, invitation and the staff steps compare already. The same holds for the session: every writing route of the signed-in area and the self export MUST, under that lock and before anything is read or compared, ask again whether the account is still active, of the same person and customer and at the security version of the session (`StillSignedIn`), or ask for the password there; the holder version does not show that a person of a company closed the account. Ending one device raises no security version, so a request that waits at that moment still goes through once and the next one is refused; that is accepted and no gap (Product Owner, 2026-12-26).
- **R-31-123** `customer.revision` MUST stay the one number staff changes are compared by. Every write that staff compare, or that changes who may do what, MUST first raise it by compare and set and then write its own row, in one transaction: a write to the customer, a person, a contact detail or an address, and the steps of an account (registration, invitation and its acceptance, deactivation, reactivation, a new address, closing, erasure). Sign-in, a new password and ending sessions raise nothing; every sign-in would refuse the open form of a staff member otherwise.
- The trash, the permanent deletion and the erasure of one person take the address locks of every person concerned before the customer lock, and read again when the set of addresses changed meanwhile (as `ManagePeople::lockedWithAddress` does today for one). A person without an address has no address lock.
- Contact details take the customer lock only.
- A step on two customers at once, the move of the later package, takes both customer locks sorted by id, after the addresses.

### 25.4 Flows

| Flow | Stays | Changes |
|---|---|---|
| Registration | the record until the mailbox is proven, the uniform 202, the windows, the mails, the locks | redemption creates a private customer with its person, both with new ids, or attaches to the guest person of the address only for a private customer (R-31-125). The names of the redemption fill a guest person without first and last name; contact details play no part |
| Invitation, resend, corrected address | actions, step-up, mails, the link | they name the person in the path (R-31-138); `share` shares the name and the contact details of that person, and kind, company name and VAT id; the correction changes `customer_person.email` (R-31-116) |
| Sign-in, sessions, devices | one Argon2id check, the neutral 401, cookie and table | credentials by `customer_person.email`; the last compare asks the status of the person's customer; the session names account, person and customer (R-31-122) |
| Reset | request, worker, link | by the person's address; the lock is the customer's |
| Own details | `version` over what the person sees | name and language are the person's; kind, company name and VAT id the customer's; no telephone, contact details have routes of their own (25.6) |
| Change of the address | request, link, 401 without the session of the account | moves `customer_person.email` and withdraws every share of the customer (R-31-132) |
| Deactivation, reactivation | status, `deactivated_from`, what ends | on the account of the named person; a bulk action on customers means all their accounts |
| Trash, restore | on the customer, compare of the revision | the trash raises the security version of every account of the customer and ends devices and links of each (R-31-126) |
| Permanent deletion | after the trash, ledger first, all or nothing | one line for each person and one for the customer (R-31-129) |
| Erasure of one person | | new: a person of a company, with its own line (R-31-128) |
| Closing by the customer | password check, mail, what ends | a private customer as today; a person of a company loses only the account (R-31-127) |
| Export | window, security log, same keys for both viewers | R-31-130 |
| Replay after a restore | every part alone, the rows stay until every provider is done | a line is tried as a person, as a customer and as a registration (R-31-129) |
| Move of records | the person keeps the id of the old account or its second id | the customer's id is derived from the person's; one map for persons (comments, mails) and one for customers (addresses); a person of the erasure log goes, its private customer with it, a company stays |
| Address book | limits, defaults, `revision`, copy | `company` or `lastName` (R-31-137); what a person of a company enters is seen by all its persons (R-31-131) |
| Blocked addresses | a block names an address only while somebody has a reason to know it | the reasons are `customer_person.email` and contact details of the kind e-mail (R-31-136) |
| "Also with this e-mail address" | read at the time, nothing stored, both permissions | every address of the customer; the way back by a person's address only (R-31-135) |
| List, search, sort, palette | views, paging, counts | the name of R-31-120, the kind as column and filter, the search of R-31-141 |
| Seeds and QA data | | a private customer and a company with one person and two contact details; `app:customer:grant-account` grants to the person of the address |
| Ports in `deptrac.yaml` | the layers and contracts | Customers publishes `OwnContacts` beside `OwnProfile` and `OwnAddresses`; `CustomerAccess` ends by person and by customer; `CustomerRecords` is keyed by the person |

- **R-31-125** Registration MAY attach only to a private customer. For any company contact without an active sign-in, even the only contact or an invited contact, registration MUST NOT create a registration or renew an invitation. Keep the neutral 202 and notice, the same windows and lookup. Recheck under lock at redemption and refuse with neutral 410. Staff invitations and their redemption require a sole contact until #2862.
- An address that is only a contact detail of a customer is unknown to the registration: it creates a private customer of its own, and nothing of the contact detail is read before the redemption. Staff find both through "Also with this e-mail address". Many people read such a mailbox, so it proves nobody.

The table of 8.1 has the two new rows; they are decided after the state of the account and before a pending registration.

### 25.5 Privacy

- **R-31-126** Ending access MUST search by account or by person, never by customer: deactivation, closing, the erasure of one person, a new password and "end sessions" touch one account. Only the trash and the deletion of the customer end every account of it, one by one.
- **R-31-127** A private customer who closes the account is closed as R-31-101 and R-31-102 say. A person of a company who closes it MUST lose the account with its sessions, devices, links and mails, and nothing else: the person, its name and contact details, the company, the address book and the company's contact details stay, and staff see the person without account.
- **R-31-128** Staff with `customers.delete` and a fresh password MAY erase one person of a company. It MUST write the person's line to the ledger first and then remove, in one transaction, what the providers keep of the person, its mails, its contact details, its account and the person, and raise the revision. The person of a private customer goes only with the customer. An address with the complete name of that person as recipient, which no colleague shares, MUST lose the name in the same transaction, also in the replay and in the import of a record file (#3050); without a company of its own it gets the name of the company, because an address needs a last name or a company. What is cleared MUST have the very name: only case, spaces and the encoding of a letter may differ, never an accent. A comparison that ignores accents MAY only suggest. Every other text that names the person, also by a name of one letter, by e-mail address or by number (company name, every field of an address, contact details of the company and of colleagues, functions of colleagues) MUST be listed in the dialog and MUST NOT be changed: a name in a text can as well be a street, a firm or somebody else.
- **R-31-129** (replaces R-31-60 and the second sentence of R-31-99) The permanent deletion of a customer MUST write one ledger line for each of its persons and one for the customer before anything goes, and delete the registrations of every person's address in the same transaction, each with its own line; the erasure of one person of a company does the same for that person. The replay MUST NOT write a line, and it MUST try every line as a person, as a customer and as a registration and pass it to the erasers of both areas: a person's line erases the person, and its customer with it when that is private; a customer's line erases the customer with every person found. Ids are distinct (R-31-118), so no line means two records.
- **R-31-130** (replaces R-31-81) `CustomerRecords` (tag `app.customer_records`) MUST be keyed by the person id, each provider giving a staff and a self projection. The export by staff is of one customer and holds everything, all its persons included. Staff can also export one contact person alone (#3050): name, language, the own e-mail addresses and telephone numbers, sign-in, registrations and comments. Text that the person wrote is in the file; text that staff or somebody else typed about the person or the company is not, and is listed beside the download (#3060); no comparison of texts MUST decide what the file holds. A section of another context is in it only when its provider declares that it holds nothing but typed fields and the person's own words (`PersonFacts`). What stands beside the download is there to be copied, so it ends where the file ends (R-31-132) and MUST say since when and how many entries it leaves out; the search before the removal has no such limit. Every export by staff MUST name the version of the customer on the screen and the file that was confirmed (`company`, `person` or `contact_person`): without them 400, with another version or for another file 409. Right, session check, window and audit entry are those of the export of the customer, the entry also names the person. That file and the one of a private customer are handed to the person who asked, so what was created before `held_since` stays out of both, whoever changed it later (R-31-132), except the name, which was entered for this record (#3050), and the file MUST say since when and how many records; the file of a whole company holds everything. The self export holds the person, the account, the own comments and the person's contact details; for a private customer also the address book and what else the customer has, as today; for a person of a company neither the address book nor the company's contact details, because they hold data of others. While staff keep the company hidden, its only person gets the export of a private customer (R-31-142); beside colleagues the two parts stay out.
- **R-31-131** Sharing is with the customer, not with one person. What staff share of the customer (kind, company name, VAT id, an address, a contact detail of the customer) and what one of its persons entered there MUST be seen by every account of the customer. The name and the contact details of a person are seen by that person and by staff only. A staff edit of kind, company name, VAT id or of a contact detail MUST hide the item again (as R-31-104), and the share action and the invitation dialog MUST name everything they share (R-31-73).
- **R-31-132** (replaces R-31-74; decided by the Product Owner on 2026-12-26 after an attack) **An address gets a new holder** whenever staff give a person an address: a new person of an existing customer, or a corrected address of a person without an accepted account, also when the address was a contact detail or the customer came with the import. The mailbox may belong to a stranger, so in the same transaction, under the lock of the customer and with one revision:
  1. What belongs to the person MUST be hidden: the name and the contact details of this person become `source = staff` and `shared_at = null`, whoever entered them.
  2. What belongs to the customer (kind, company name, VAT id, address book, contact details of the customer) MUST be hidden the same way, unless another person of the customer has an **active** account and would lose sight of it.
  3. What was written before belongs to the former holder. The person MUST keep the moment (`customer_person.held_since`, null for since ever). The self export holds only records created after it (`>`, the times have whole seconds): comments, registrations, devices and mails of the account and what a project keeps through `CustomerRecords`, which gets the moment as a parameter. A later change MUST NOT make an older record count, and a record without a moment of creation stays out (#3050). The account itself stays, without its dates from before. The export by staff of a whole company holds everything; the file of one person follows this rule (R-31-130). Closing needs no date: what is hidden stays for staff (R-31-101).
  4. A mail MUST NOT say more than the page: the invitation greets by name only when the person would see the name after the sign-in.

  Two consequences are accepted (Product Owner, 2026-12-26) and are no gaps. The origin of the hidden entries is `staff` afterwards, so after several corrections staff cannot tell any more who had entered what. And when staff gave a person an address and the import then brings an old account of exactly this mailbox, its comments from before `held_since` are missing in the self export; staff have them in theirs and hand them over.

  Staff see the hidden state and share again (R-31-73); what somebody else wrote is never shared. **No new holder** is a person who registers or is invited again at the unchanged address, an imported customer at the unchanged address, and somebody who moves to an address by the confirmed link of the customer area. `verified_at` says nothing about it, only the moment counts. For that own move the older rule stays: every `shared_at` of the customer is cleared, and what the person entered stays theirs. With several persons (#2862) the question has to be asked again when an account is opened.
- **R-31-142** While staff keep a company hidden, every answer of the customer area to its only person MUST be the one a private customer gets, byte by byte (R-31-72): own details, the change of the kind and its refusals, the address book, the export, the closing and its mail. The company, its book and its contact details stay all the same (R-31-127), unless the person changes it: a company or a private customer they enter replaces name and VAT id of staff at once, which is accepted for the reasons in R-31-133. The rule for closing (R-31-101) protects the rows nobody has replaced: after such a change every hidden address still stays for staff, but not the former name and VAT id. One difference follows from that and is accepted: after the closing this person can register again and sees the own addresses, while a closed private customer gets the mail of a closed account. Neither names a company.
- **R-31-136** `HeldAddresses` of Customers MUST answer for `customer_person.email` and for contact details of the kind `email`. Removing or changing such a contact detail, and erasing a person or a customer, MUST ask whether a block of the address still has a reason for its name.

| Data | Whose | Self export | Goes with |
|---|---|---|---|
| name, address, language, proof of the mailbox | the person | yes | the person |
| contact details with `person_id` | the person | yes | the person |
| account, devices, links, mails | the person | yes | the person; the account alone on closing |
| comments written while signed in | the person | yes | anonymised with the person |
| registrations of the address | the person | yes, those created after `held_since` (R-31-132) | the person |
| kind, company name, VAT id | the customer | yes | the customer |
| address book, contact details without `person_id` | the customer | private: yes; person of a company: no, except the only person of a hidden one (R-31-142) | the customer; a private customer's book also on closing |

A company whose only person is erased stays with its book and contact details and has no main person. If that person only closes the account, the person stays, and stays the main person. A private customer goes with its person. An address with the erased person as recipient loses the name; other texts that name them are shown to staff, who decide (R-31-128).

### 25.6 API

- **R-31-138** Every action on an account MUST name the person in the path, also while a customer has one. A bulk action on customers means every account of each.
- **R-31-139** Staff MAY add, edit and remove up to 50 contact persons of a company, choose the main contact and record a function of up to 100 characters. Neither the function nor main contact status grants rights. The first person becomes the main contact. Apply R-31-112 on removal. Adding a colleague ends pending invitations. With several persons only staff may edit shared company data until #2862. Preserve existing access and the holder boundary of R-31-132.

Changed and new routes of 6.3; actions, step-up and module columns as before unless named. A `{personId}` or `{contactId}` that is not of `{id}` gets 404.

| Method | Path | Action | Fresh password | Notes |
|---|---|---|---|---|
| GET | `/api/admin/customers` | `customers.read` | read | new filter `kind`; `q` by R-31-141, names with accents on every engine as they are typed; sort `name` as in a directory, not as the name of R-31-120 is written: the company name, else the last name, else the first name, else the address; the same then by first name and address, and what is still equal by id, so that no row is on two pages |
| POST | `/api/admin/customers` | `customers.write` | no | `kind`, `companyName`, `vatId`, `mainPerson` (`email`, `firstName`, `lastName`, `locale`); required for a private customer, optional for a company |
| PATCH | `/api/admin/customers/{id}` | `customers.write` | no | `version` and any of `kind`, `companyName`, `vatId`, `mainPerson`; `mainPerson` at a company without person adds it |
| DELETE | `/api/admin/customers/{id}/persons/{personId}` | `customers.delete` | yes | R-31-128; 409 `state_conflict` for a private customer |
| GET | `/api/admin/customer-records/{id}/persons/{personId}/export` | `customers.read` | read | R-31-130, one contact person alone (#3050); also with Customers off, as the list of the persons |
| GET | `/api/admin/customer-records/{id}/persons/{personId}/mentions` | `customers.write` | read | `{items, version}`: where the company names the person, and what the removal clears (R-31-128) |
| POST | `/api/admin/customers/{id}/persons/{personId}/invite` | `customers.invite` | yes | was `/{id}/invite` |
| POST | `/api/admin/customers/{id}/persons/{personId}/invite/resend` | `customers.write` | no | was `/{id}/invite/resend` |
| POST | `/api/admin/customers/{id}/persons/{personId}/deactivate`, `/reactivate` | `customers.write` | no | was `/{id}/deactivate`, `/reactivate` |
| POST | `/api/admin/customers/{id}/persons/{personId}/end-sessions` | `customers.write` | yes | was `/{id}/end-sessions` |
| GET | `/api/admin/customers/{id}/contacts` | `customers.read` | read | `{items, total, max, version}` |
| POST, PATCH, DELETE | `/api/admin/customers/{id}/contacts[/{contactId}]` | `customers.write` | no | `version`, `personId` (null: the customer's; fixed after creation), `kind`, `value`, `label`; 404 in the trash |
| POST | `/api/admin/customers/{id}/share` | `customers.write` | no | `{"revision", "personIds": [...], "company": bool, "addressIds": [...], "contactIds": [...]}` |
| GET | `/api/admin/customers/{id}/related` | as before | read | groups by address: `[{"address", "items": [{"kind", "count", "view"}]}]` |

A customer in the administration: `id`, `kind`, `companyName`, `vatId`, `source`, `sharedAt`, `name` (R-31-120), `status`, `trashedAt`, `createdAt`, `updatedAt`, `version`, and `mainPerson`, null or `{id, email, firstName, lastName, locale, profileSource, sharedAt, verifiedAt, account, lastLoginAt, invitedAt, invitationDelivery}`. A contact detail: `id`, `personId`, `kind`, `value`, `label`, `source`, `sharedAt`, `createdAt`, `updatedAt`. No answer and no body has a member `phone` any more; nothing is released, so none stays for compatibility. `email` in `mainPerson` is refused for a person with an accepted account (R-31-117).

Changed and new routes of 6.1, all authenticated with the limiter L-WRITE for writes:

| Method | Path | Action | Notes |
|---|---|---|---|
| GET | `/api/customer/me` | `account.access` | `id`, `email`, `firstName`, `lastName`, `locale`, `displayName`, `emailChangePending`, `version`, and `customer`: `{kind, companyName, vatId, name}` |
| PATCH | `/api/customer/me` | `account.update` | `version` and any of `firstName`, `lastName`, `locale`, `customer` (`kind`, `companyName`, `vatId`) |
| GET | `/api/customer/contacts` | `account.access` | `{items: [{id, of, kind, value, label}], total, max, version}`; `of` is `person` or `customer` |
| POST | `/api/customer/contacts` | `account.update` | `version`, `of`, `kind`, `value`, `label` |
| PATCH, DELETE | `/api/customer/contacts/{id}` | `account.update` | `version`, `kind`, `value`, `label`; a foreign or hidden id gets 404 |

- **R-31-133** Staff, and a signed-in person for the own customer, MAY change the kind. A private customer always becomes a company once a company name is given. A company becomes private only with exactly one person, and the change MUST empty company name and VAT id; with none or several it gets 409 `state_conflict`. What a person sends replaces the entry of staff at once, also one that staff keep hidden: company name and VAT id together (`Customer::changedByHolder`), and in the same way a hidden first and last name (`Person::changedByHolder`). That is accepted and no gap (Product Owner, 2026-12-26): it is the person's own statement about themselves, staff see the origin `customer` afterwards, and any other answer would tell the person that something is hidden.
- **R-31-134** A VAT id MUST be stored in capitals without spaces, dots and hyphens, begin with two letters and have 4 to 20 letters and digits. For the prefixes of the table its format MUST match; no outside service is asked.

| Prefix | Format after it |
|---|---|
| `AT` | `U` and 8 digits |
| `BE` | 10 digits, the first 0 or 1 |
| `BG` | 9 or 10 digits |
| `CY` | 8 digits and a letter |
| `CZ` | 8 to 10 digits |
| `DE`, `EE`, `EL`, `PT` | 9 digits |
| `DK`, `FI`, `HU`, `LU`, `MT`, `SI` | 8 digits |
| `ES` | a letter or digit, 7 digits, a letter or digit |
| `FR` | 2 letters or digits, 9 digits |
| `HR`, `IT`, `LV` | 11 digits |
| `IE` | a digit, a letter or digit, 5 digits, 1 or 2 letters |
| `LT`, `GB`, `XI` | 9 or 12 digits |
| `NL` | 9 digits, `B`, 2 digits |
| `PL`, `SK` | 10 digits |
| `RO` | 2 to 10 digits |
| `SE` | 12 digits |
| `CH` | `E`, 9 digits, optionally `MWST`, `TVA` or `IVA` |
| `NO` | 9 digits, optionally `MVA` |

- **R-31-137** (replaces R-31-64) The postal value MUST hold `firstName`, `lastName`, `company`, `street`, `line2`, `postalCode`, `city`, `region`, `country` (ISO 3166-1 alpha-2) and `phone`, with `street`, `city` and `country` required, one of `company` and `lastName` required for both kinds, and `postalCode` required where its format is known (8.3). The full name of an address shows both when both are there.
- **R-31-143** Both sources MUST share one number register. Assign decimal numbers from 10001, skipping reserved values. Staff with `customers.write`, the current version and a fresh password MAY replace a number with one to twenty ASCII letters, digits or hyphens. Store capitals and audit the change. Trash preserves ownership. Correction and deletion permanently reserve the previous number without an owner. Backups and records transfer MUST preserve reservations. An invoice keeps its issued details under #1848.
- **R-31-141** The search of the list and of the command palette MUST find the customer number, the company name, the VAT id, first name, last name and e-mail address of every person, and the value of every contact detail. The directory also searches postal address values.
- **R-31-135** `/related` MUST count for the address of every person and for every contact detail of the kind `email`, one group for each address, by one call for each to the ports of today; R-31-80 holds for every group. The way back from a record to a customer MUST go by a person's address only: a contact detail is typed, unproven and not unique, so it never says who a customer is. Customers itself MUST add the line `customer` to a group whose address another customer has too, as a person's address or as a contact detail of the kind `email`: it counts every customer with the address, this one included, opens the list searched by the address and needs `customers.read` only. So staff see at somebody who registered with `info@` of a company that the address is a contact detail of that company.

Validation errors are those of today (`required`, `invalid`, `too_long`, `digits`), with `vat_format` for R-31-134, `limit` for the 101st contact detail and `has_account` for R-31-117. A telephone, mobile or fax number follows the rule of a postal telephone (at most 30 characters); an e-mail value the rule of a person's address (at most 254, no quoted local part).

### 25.7 Administration

No new screen. Words: "Kunde" (customer) is the one who buys, "Privatkunde" (private customer) or "Firma" (company); "Ansprechpartner" (contact person) is a person of a company; "Kontaktdaten" (contact details) are the list; "Kundenkonto" (customer account) is what a person signs in with. "Benutzer" (user) stays the word for staff and is never used for a customer or a person.

- List: the name (R-31-120) with the e-mail address of the main person below it, a column and a filter "Art" (kind), the customer number, and account state only where available. A company without a person shows no address.
- Page of a customer: the head shows the name and the kind. A private customer shows name, e-mail address and language as today. A company shows its name, VAT id and a list of contact persons with name, function, e-mail and the main contact marked. Staff can add, edit and remove people and choose the main contact. Account actions appear only when available. "Kontaktdaten" is an editable list in the frame of the address list (version, locked state, reload, share dialog): kind, value, label, for a company whose it is. Addresses and "Also with this e-mail address" follow as built; the latter shows a heading for each address only when there are several.
- "Add customer" and the invitation: the form of today with the kind first; for a company the company name is required, the VAT id optional and the contact person optional. The invitation needs a person with an address.
- Phone and desktop use the layouts of today: the list of contact details wraps like the address list.

| Key | German | English |
|---|---|---|
| kind | Art | Type |
| kind `person` | Privatkunde | Private customer |
| kind `company` | Firma | Company |
| company name | Firmenname | Company name |
| VAT id | USt-IdNr. | VAT ID |
| contact person | Ansprechpartner | Contact person |
| add contact person | Ansprechpartner hinzufügen | Add contact person |
| remove contact person | Ansprechpartner entfernen | Remove contact person |
| contact details | Kontaktdaten | Contact details |
| add contact detail | Kontakt hinzufügen | Add contact detail |
| kinds | E-Mail, Telefon, Mobil, Fax | E-mail, Phone, Mobile, Fax |
| label | Bezeichnung | Label |
| of the company, of the contact person | der Firma, des Ansprechpartners | of the company, of the contact person |
| change to private customer | Firmenname und USt-IdNr. werden entfernt. Als Privatkunde weiterführen? | Company name and VAT ID will be removed. Continue as a private customer? |
| after an erasure | Bitte prüfen Sie Kontaktdaten und Adressen der Firma auf den Namen dieser Person. | Please check the company's contact details and addresses for this person's name. |

### 25.8 Migration

- **R-31-140** One migration for each engine MUST turn the tables of #2506 into those of 4.1 and carry the rows of development databases: every row of `customer` becomes a private customer with a new id and one person that keeps the old id, is its main person and has the address, the name, the language, the source and the proof; a telephone becomes a contact detail of that person with the source and sharing of the name; `customer_account.customer_id` becomes `person_id` with its values; `customer_address.customer_id` follows the new customer id; `customer_session` is emptied. It MUST be safe on an empty database, and its `down()` MUST refuse a populated table. The move of records (`app:records:*`) maps the rows by the same rules and trusts its file: the export alone writes it, sealed with the key of the operator, so its rows are the state of one installation with everything the domain guarantees there; the register of ids (R-31-118) and the check of the finished customers (AK-31-45) protect from a mistake of our translation, not from a file made by hand (decided by the Product Owner on 2026-12-26).

`post_comment.account_id`, the owners of mails and the ledger are not touched: they name the id the person keeps. The tables are in no released version, so no upgrade note is needed. `customer_person.email` is nullable from this migration on; the first package still refuses an empty address, and the package of the contact details opens it for a person of a company (R-31-113).

### 25.9 The shop (#1848)

An order refers to the customer who buys and to the person who ordered, both by id, and keeps copies of its billing and shipping address (R-31-68) and of the name of both, so that it stays readable when a person is erased or a customer changes. Nothing else of the shop is decided here.

### 25.10 Packages

| Package | What | Depends on |
|---|---|---|
| M1 Model | migration, stores, every built flow on the new rows, the guards for a second person, ledger, replay, move of records, the account actions by person, kind, company name and VAT id | the stack of #2511 and #2513 |
| M2 Contact details and administration | contact detail routes of both areas, `contactIds`, `/related` by address, a person of a company without an address, the administration, the handbook for staff | M1 |
| M3 Customer area, v4.0.0 | the pages: own details with kind, company name and VAT id, the list of contact details, the closing of a person of a company in words | M1, M2; built with #2515 and #2862 |

The pages of the customer area (#2515, #2862) build on this. A session names an account, its person and its customer. `GET /api/customer/me` gives the person (address, name, language) and the block `customer` (kind, company name, VAT id, name); `PATCH` takes both and has no telephone. Contact details are `/api/customer/contacts`, each `of` the person or of the customer. The address book is the customer's, and every account of the customer sees and changes it. The header and a comment show the name of the person, never the company's. Before the password is asked, the page of closing says which of the two happens: a private customer is closed with the address book as before, a person of a company loses only the own access and the company stays. The only person of a hidden company reads the words for a private customer (R-31-142), so these words MUST be true for both: they say what ends for the person and do not promise that every address is deleted. The change from company to private asks first (text in 25.7) and is refused with 409 beside a colleague. The download of a person of a company has neither the book nor the company's contact details. The switch itself (R-31-91, R-31-92, R-31-108) checks and drops what it did before, the `legacy_*` tables and the stored profiles; it does not touch the tables of #2860.

### 25.11 Acceptance

AK-31-33 to AK-31-45 in the table of section 20. M1 is accepted with AK-31-33 to AK-31-36, AK-31-39, AK-31-40, AK-31-42 to AK-31-45, the backend half of AK-31-38 and the company block of AK-31-37; M2 with AK-31-37, AK-31-41 and the screens of AK-31-38 and AK-31-40. The pages of v4.0.0 show AK-31-39 in the download and AK-31-38 in the own details.
