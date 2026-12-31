# Customer account

Slice 1 (#1925) supplies website sign-in, registration without a password, address confirmation with password
setup, sign-out and password recovery. Task pages use the focused website frame. The signed-in header shows
initials or an account icon, the optional name and Sign out, never the address. Customers › Settings offers
Customer registration while the module is active. Staff authentication keeps its existing pages and behaviour.

- Slice 2 adds My account, details, e-mail and password changes, devices and public remembered sign-in.
- Slice 3 adds personal-data export and account closing.
- Slice 4 adds customer administration, invitations, the module switch and general availability.
- Slice 5 adds the optional account block for managed pages.

## Customer administration read API

The first slice 4 checkpoint exposes `GET /api/admin/customers`, `GET /api/admin/customers/{id}` and
`GET /api/admin/customers/{id}/export` to staff with `customers.read`. The starter grants this permission
only to administrators. Customer-only accounts receive 403 without data. Staff-only targets receive 404.
Mixed accounts appear in both directories with their profile names; the Users directory remains staff-only.

The customer collection always uses server paging (default 25; 20, 25, 50 or 100), with `q` (at most 200
characters), `locale`, `status`, `sort` and `direction`. Search is literal text, never a SQL pattern. Counts
obey search and language, cover every state, and exclude Trash from All. Rows with equal sort values use
the account id to break ties. SQLite retains its native ASCII-only case folding, as in Users and Contact.
Detail includes registration origin, confirmation, last sign-in, invitation delivery and restorable state;
an expired registration remains marked as registered and unconfirmed in Trash.

The export reuses the own-account allowlist and streamed mail/device readers. Its five-per-hour budget belongs
to the requesting staff account across target customers. The attachment name is fixed, responses are
`no-store` with `nosniff`, and the security audit contains account and actor ids without addresses or names.

Read access and export remain available while the module is off for staff whose grants include
`customers.delete`, matching the access/erasure exception. Data and staff sign-in are preserved. Feature
paths remain gated. The module is available and off by default. The backend mutation and recovery contracts
are documented in [the customer administration API](api/customer-administration.md).

## Your data (slice 3)

The account menu, overview and section navigation include **Your data**. Download my data requests
`GET /api/account/export`: one streamed JSON attachment named `account.json`, with `no-store` and
`nosniff`. The account comes exclusively from the authenticated customer session; query parameters cannot
select another person. The allowance is five downloads per account per hour and fails closed if its store is down.

The export explicitly selects e-mail address, optional name, language, profile names, creation, confirmation
and last-sign-in dates; signed-in device labels and dates; and accepted mail kinds and sending dates.
It also streams owned `comments[]` through Identity's `AccountComments` port: post title, language, text,
creation time and a publication boolean. Spam and trash expose no moderation label, only `published: false`.
Replies by other people are excluded. Closing preserves published comments. Permanent deletion detaches
comment ownership and changes the retained author name to Former customer without erasing comment text.
It excludes credentials, tokens, session and device identifiers, mail bodies, subjects and transport metadata.
Confirmation is null for accounts without a retained accepted invitation or confirmation link.
The browser saves indented JSON with consistently ordered object keys. Mail kinds use the Outbox display
names in the account's language, independently of the current page language; an unknown kind uses that
language's generic mail label. The metadata API keeps its canonical kind identifiers.
Account mails record their owner independently of the address: changing an address does not transfer mail
history to the next holder. Historical link mails are associated through their link record. Historical messages
without provable account ownership remain outside this export; no association is guessed from an address.
The ownership marker is plain metadata in the queued payload and `mail_intent.account_owner_id`, retained after
payload disposal. It is not rendered into the mail, projected into the admin outbox or included in mail logs.
Forgot-password links and neutral account-exists, staff-account-exists and account-closed notices carry no marker.
Recovery mail remains exportable through its retained reset record, including after an address change; messages
already carrying an owner marker are not counted twice. Neutral registration and operator recovery notices use
private erasure evidence only and remain outside the export. The explicit close confirmation, identified by its closing date, retains ownership.
An address-change mail appears only after its recipient address was confirmed. Otherwise the export would
reveal whether a requested address was free despite the neutral address-change response.

Close my account checks the current password with the session entry's existing sign-in budgets under the
shared account lock. A customer-only account moves to the existing trash with its prior status and password
intact. Every session and remembered device ends, and open invitation, e-mail-change and reset links become
unusable. Restore uses the existing admin API and prior state; old sessions and links stay ended.
Nothing in this action erases account data or mail history. `ForgetMailRecords` remains an explicit erasure
boundary, invoked only by permanent deletion or erasure replay, never by closing.

A person with staff rights instead ends customer access: only Customer is removed, with the staff profiles,
status and security version intact. Customer devices end while other staff devices stay valid. The closing
browser always ends. Device records retain their entry, including remembered restoration. Legacy devices
of mixed accounts without a recorded entry are conservatively classified as customer devices.
The existing `account-closed` mail is queued after the account transaction commits; its text distinguishes
closing now, ending customer access, and a later registration attempt. Subject and heading differ for the three in
all seven languages. After a registration attempt the mail says that somebody entered this address and that the request
could not be completed with it; it does not speak of an account, because there may never have been one. A full or
unavailable mail queue cannot undo a committed close. Security audits contain event, result, account and actor IDs only.

The closed page accepts a single in-memory receipt from the immediately preceding close in this tab.
It holds no account data, uses no browser storage or URL parameters, and a fresh visit redirects to Sign in.
The native C1 journey extends through export, close, refusal and API restore, retaining its `@starter-demo`
classification because its existing locale and module setup belongs to the starter fixture.

## Availability and activation today

See the [upgrade instructions](../UPGRADING.md) before deploying v3.11.0. `backend/config/modules.yaml` ships `customers` with
`available: true` and `default: false`. Switching it on requires `modules.write` and explicit confirmation
in the API. The public account area is independent of customer management.

A build-out opts in through **`backend/config/project/modules.yaml`**:

```yaml
modules:
  customers: { available: true, default: false }
```

Retain any other build-out overrides. This is "Build-out data, not container configuration. Only available and default
may be overridden." Rebuild the application's configuration cache (`APP_ENV=prod APP_DEBUG=0 php bin/console cache:clear`
from `backend/` in the deployment environment), then restart the PHP/SSR processes and worker after changing deployment configuration.
For a running native test installation, use `bin/dev-native-console.sh cache:clear` from the repository root.

A test installation uses **`APP_MODULES_OVERRIDE`**, an absolute path to a readable YAML file with the same shape and
limits as the project file. The loader applies it after the project data; only `available` and `default` of existing
modules may change. An unset or empty value preserves the normal manifest. Relative, missing or unreadable files fail
the container build; a non-empty override is refused in `APP_ENV=prod`. The value is read at container compilation, so
changing it requires a cleared cache.

For native end-to-end runs, start `bin/dev-native.sh --e2e --detach`. CI uses that same flag; `--gate` shares its setup.
They write `var/dev-native.modules.yaml` under the **repository root**, alongside `backend/` (not inside it),
with `modules: { customers: { available: true } }`. Backend, console and worker processes receive its absolute path.
The file exists before Composer's Symfony auto-scripts can build a container on a fresh installation. Composer
receives the override path and its ordinary installer environment, without backend secrets. The launcher
clears the cache in the HTTP server's debug mode before migrations, including when dependencies are already installed.
`bin/dev-native-stop.sh` removes the file, including crash leftovers without a PID file. An abrupt crash can leave
ignored runtime state but cannot alter a tracked manifest. An ordinary native restart removes a leftover override and
clears the cache too. Ordinary `make dev-native`, Compose, images and build-outs do not set this switch.

Availability alone does not activate the module. An administrator with `modules.write`
activates it through the existing authenticated, same-origin JSON operation:

```http
PUT /api/admin/modules/customers
Content-Type: application/json
Origin: <the configured public origin>

{"active": true, "confirmed": true}
```

To obtain that session in the browser, open **Administration → Sign in**, enter the administrator's **E-mail address**
and **Password**, and choose **Sign in**. On the native stack, open `http://localhost:10253/admin/login` directly
(the pipeline's built admin uses `http://localhost:10244/admin/login`). The account must have `modules.write`.
After signing in with a password, a same-origin request in that browser uses the session cookie automatically.
A remembered session first needs **Confirm your password**; this operation has no dedicated activation screen yet.

A script signs in with its own cookie jar and a fresh `login` form token, then activates with that session.
The login body combines `email`, `password`, `hp: ""` and **all four returned token members** (`ts0`, `ts`, `nonce`, `sig`);
an empty `hp` is the honeypot. Supply credentials privately; do not put real passwords in shell history or tracked files.
For the native stack, the requests are:

```http
GET http://localhost:10201/api/forms/token?form=login
Accept: application/json

POST http://localhost:10201/api/login
Content-Type: application/json
Origin: http://localhost:10253

{"email":"<administrator address>","password":"<password>","hp":"","ts0":0,"ts":0,"nonce":"<from token>","sig":"<from token>"}

PUT http://localhost:10201/api/admin/modules/customers
Content-Type: application/json
Origin: http://localhost:10253
Cookie: <session cookie returned by POST /api/login>

{"active": true, "confirmed": true}
```

Replace the example timestamps with the token response too. Keep the cookie jar private and delete it afterwards.
The module PUT needs the session and Origin; it does not take another form token.
`GET /api/admin/modules` reports `available` and `active`. There is no customer module switch in the UI until
slice 4. With `default: true` instead, a stack with **no stored module state** starts active; an existing stored
state takes precedence, so use the PUT above for an existing stack. Never edit the core manifest in a build-out.
Then open **Customers › Settings**, set **Customer registration** to **Open** and choose Save. The default is
Invitation only. Have the privacy wording reviewed before a build-out offers customer accounts.

## Registration policy

| Mode                           | Register and confirmation                                                            | Existing customer sign-in and recovery   |
| ------------------------------ | ------------------------------------------------------------------------------------ | ---------------------------------------- |
| `open`                         | Form and Create an account link; explicit confirmation POST may activate             | Available                                |
| `invitation` (default)         | No Create link; Register explains that an invitation is needed; confirmation refused | Available                                |
| Closed (`off`)                 | No Create link; Register explains that new accounts are closed; confirmation refused | Available                                |
| Module unavailable or inactive | The stored registration mode still applies.                                          | Available                                |

Invitations use the slice 4 administration API. Changing the mode is effective at submission and again
inside the confirmation lock; loading a page while registration was open grants no right to redeem later.
Neutral `/<lang>/login` and `/<lang>/account` lead to the localized public sign-in and profile
respectively, even with Customers off. English, Italian and Dutch use `account` as the localized root.
Signed-out visitors continue to sign-in with the profile as their return address. Customers and signed-in
staff without a Customer profile see their own account. The admin sign-in remains at `/admin/login`.

The [one-current-identity rule](../plan/90-reference/91-product.md#customer-account-and-frames) uses the existing
`__Host-bx_session` cookie (`bx_session` in dev) and `staff` firewall for both entries. Sign out of staff before
customer sign-in, or use separate browser profiles for simultaneous identities. Invitation checks and password
setup preserve the current staff identity until sign-out. A fresh admin sign-in replaces a customer identity;
its session id rotates and the old row is destroyed. No staff permissions pass to a customer sign-in.

## Localized addresses

Each task address is `/<language>/<root>/<task>`. Both current and former roots stay reserved. Old links redirect with HTTP 308, preserving the task and query.
Mail links use the configured public origin and the account's stored language, never a request-supplied host.

| Language | Root    | Sign in        | Register      | Confirm             | Forgot               | Reset                      |
| -------- | ------- | -------------- | ------------- | ------------------- | -------------------- | -------------------------- |
| en       | account | sign-in        | register      | confirm-address     | forgot-password      | reset-password             |
| de       | konto   | anmelden       | registrieren  | adresse-bestaetigen | passwort-vergessen   | passwort-zuruecksetzen     |
| fr       | compte  | connexion      | inscription   | confirmer-adresse   | mot-de-passe-oublie  | reinitialiser-mot-de-passe |
| es       | cuenta  | iniciar-sesion | registro      | confirmar-direccion | olvide-mi-contrasena | restablecer-contrasena     |
| it       | account | accedi         | registrazione | conferma-indirizzo  | password-dimenticata | reimposta-password         |
| nl       | account | inloggen       | registreren   | bevestig-adres      | wachtwoord-vergeten  | wachtwoord-herstellen      |
| pl       | konto   | logowanie      | rejestracja   | potwierdz-adres     | nie-pamietam-hasla   | zresetuj-haslo             |

## Account and mail results

For valid registration in open mode, every address state receives the **same empty 202** and the same Check
your mail screen. A full queue or a mail cooldown silently sends nothing. No branch hashes a password or
creates a session. The table applies when the request and mail budgets admit delivery.

| Address state                                             | Account result                                                              | Queued mail                                         |
| --------------------------------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------- |
| Person address already entered by staff, no Identity account | No account or link created. Staff can invite the person when eligible. | None |
| New                                                       | Pending, no password, Customer profile only; confirmation link              | `account-confirm`                                   |
| Pending public registration                               | Same account, name and language retained; fresh link revokes previous links | `account-confirm`                                   |
| Active customer, including a mixed staff/customer account | Unchanged                                                                   | `account-exists` (sign-in link and forgot guidance) |
| Staff-only, including pending staff                       | Unchanged, no customer access added                                         | `account-exists-staff` (no button)                  |
| Customer deactivated or manually trashed                  | Unchanged; never reactivated by registration                                | `account-closed` (contact link)                     |
| Pending registration moved to trash by the daily task     | Same account resumes pending, with a new 14-day period and link             | `account-confirm`                                   |

`POST /api/account/confirm/check` checks read-only. `POST /api/account/confirm` sets the password and activates
atomically, consumes the link and creates **no session**; the visitor must sign in. The confirmation link lasts
48 hours. A missing, used, expired or unknown link has the same neutral 410. A failed check offers retry rather
than claiming expiry. The browser removes the token from the address bar before checking it.

| Recovery request                                                      | Result and mail                                                                                                 |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Website forgot for an active customer                                 | `password-reset` with a localized website reset link, once per 15-minute cooldown                               |
| Website forgot for unknown, pending, deactivated, trash or staff-only | Same empty 202, no reset mail, no activation                                                                    |
| Admin forgot for an active account with staff access                  | Existing `password-reset` with the admin reset link                                                             |
| Reset succeeds                                                        | Password changed; sessions/devices and other reset links invalidated; `password-reset-notice` sent              |
| Repeated eligible forgot requests                                     | Existing `password-reset-requests` operator notice after the two free requests per day, independently per entry |

Reset links last 60 minutes, work once and are bound to the entry that requested them. HTML and plain text
ship in all seven languages. Token-bearing payloads are sealed in the mail queue and excluded from Sent filing.
Confirmation sends no password-change notice and no session cookie.

## Limits and retention

Registration allows 5 requests per client per hour and 3 per address per hour, one mail per address per 15
minutes, and 50 registration mails per hour inside the site's outgoing-mail budget
(`Settings.antispam.budgets.mailsPerHour`). Keys are HMACs. Store failures refuse with 503; exhausted request
windows return 429 with Retry-After. Confirmation allows 60 checks and 10 redemptions per client per hour.
Sign-in has separate admin and website budgets: 25 attempts/minute/client, 5/minute/account and client,
20 failures/hour/account with backoff, 300 failures/hour globally. Each recovery entry has 10 forgot requests
per client/hour, 3/address/hour, 30 link checks/client/hour and 5 reset attempts/client/hour. Stateless form
tokens last two hours. The nginx auth zone additionally covers the customer endpoints.

An address already entered for a customer person spends the same registration cooldown and site allowance
as a new address. Both requests check queue capacity before deciding whether to save the account and send mail.
After request admission, both take at least 100 ms under normal operation. Any remaining wait follows lock release.

Registration waits for its budget, address, account and mail admission locks. Registration only queues the mail
intent on the asynchronous transport: SMTP delivery and Sent filing run in the worker, never in the request.

`TrashPendingRegistrationsTask` runs daily, even with the module off. It moves only customer-only, publicly
registered accounts still pending at least 14 days after `registeredAt` to trash and revokes their links. It skips
young registrations, confirmed accounts, staff invitations and mixed accounts. It is idempotent and deletes
nothing. Restoring a pending registration restarts its 14 days from restoration; old links remain invalid.
Only task-expired registrations can resume by registering again. Manual trash and deactivation stay closed.

Operator erasure is a deliberate permanent deletion from Trash, never a scheduled rule. Customer-only
accounts stay outside Users; the customer API exposes their Trash and the daily task's registration mark.
Permanent erasure and restore replay follow [the API recovery contract](api/customer-administration.md#erasure-and-restore).

### Address inventory and permanent erasure

Deletion and ledger replay identify owned mail by account IDs and mail record IDs. Suppressions of the
account's current address and of every other address its mails in the outbox went to are replaced with the existing
keyed suppression identifier, unless the site still has a reason to know that address, for example a subscriber (#2848).
So the account and its links are removed first, then its mails, and then the addresses are asked about. A confirmed
change of the address does the same for the former address at once, and a block that arises later out of a mail to it
does not name it either, whichever report comes last (#2827).
Deletion takes the global last-admin invariant lock, then the current address lock (`register-<emailKey>`),
then the account lock (`user-<id>`); replay takes the same address-before-account order without the global lock.
Neither acquires an address lock while holding an account lock. Both re-read the account under these locks
and release/retry if its address changed while waiting. The locks remain held through the erasure transaction
and narrow the admission race; they do not prevent every interleaving. A notice captured for address A can still
be admitted after the account changes to B and is permanently deleted. That race can create a short-lived record.
The mail worker is the last guard: before any delivery it checks that the privately associated account still
exists by ID, never by address. If the account is missing, it performs the same erasure as permanent deletion,
including the private association and payload, sends nothing and writes one audit line without content.
This check runs before transport pauses or budget waits and again immediately before sending, so a raced record
survives at most until the worker's next turn. Ledger replay applies the same missing-account check and erasure
before traffic and workers resume, including associations whose account row is already absent.
The private `reset_mail_record` association also covers newly queued neutral registration and occupied-address
notices and the operator's repeated-reset notice. It contains only record/account IDs, survives trash and
deactivation, and is never read by exports, outbox projections, logs or mail rendering. Queue admission and
association creation commit together. Historical unmarked mail without provable ownership stays under ordinary
mail retention; the upgrade only recovers associations proved by surviving reset credentials.

| Record                                                                                                                                                                                                              | Holds the address                                                                                                                                                                                          | Erased by permanent deletion (and ledger replay)                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Account, invitation/confirmation/e-mail-change links, resets, devices and stored sessions                                                                                                                           | Account address; e-mail-change links also hold the proposed new address; sessions can hold authentication data. Device rows and reset credentials contain IDs, not addresses.                              | Yes: `StaffAccess::delete` / `ReplayAccountErasures` remove account and links; `AccountSessions::removeFor` removes devices and stored sessions.                                                                                                                                                                                                  |
| Marked identity mail: registration confirmation, invitations, access/reactivation/contact-assignment notices, old/new address-change mail, password-change/reset-completion notices and explicit close confirmation | Recipient address/name and queued payload; a new-address change mail goes to the proposed address, its completion notice to the old address. Sign-in itself sends no alert mail; its audit holds IDs only. | Yes: `ForgetMailRecords::forgetAccount` follows `account_owner_id` across address changes, anonymises metadata, removes events/reports and schedules local content cleanup.                                                                                                                                                                       |
| Unmarked identity mail: password-reset link, operator `password-reset-requests`, `account-exists`, `account-exists-staff` and registration `account-closed`                                                         | Recipient address/name; the operator notice additionally carries the customer's plaintext address in `fields.account`. An occupied-address notice belongs to the existing recipient, never the requester.  | Yes for privately associated records: `ResetMailErasures` uses `reset_mail_record`, then removes the association. Queued/sending mail is cancelled; failed/accepted metadata is anonymised. No owner marker is added to mail or outbox; private evidence is excluded from export. Legacy unproven records cannot safely be associated by address. |
| Notices to the editors about the account's comments (`comment-notification`) | Name and text of the comment, in the payload and the stored `.eml`; the recipient is an editor. | Yes: `CommentNotices` empties them with the author or the comment and cancels a waiting one. The entry keeps recipient, time and state. Notices from before #2827 follow through its daily task and the ledger replay. |
| Contact requests and their operator/confirmation/reply mail, including the same address                                                                                                                             | Contact sender address, message, reply address and mail payload.                                                                                                                                           | No: independent contact records, not account-owned data. Account erasure removes only staff assignment associations. Contact erasure has its own deliberate action and ledger.                                                                                                                                                                    |
| Newsletter subscribers, consent/membership/campaign-recipient records and confirmation/campaign mail, including the same address | Subscriber address, consent evidence, recipient selection and mail metadata/payload. | No: independently subscribed data with its own consent and erasure ledger; use subscriber erasure from Trash. |
| Mail suppressions, including bounces of identity mail | Recipient address and delivery prohibition. | Active suppressions for the current account address and for the addresses of all its mails in the outbox, as far as nobody else has them, retain only the existing keyed identifier until explicitly lifted; lifting drops that key and keeps ID/actor audit metadata. Already lifted entries for such an address are deleted during erasure. The block continues to apply across all mail purposes; account deletion does not grant delivery permission. |
| Installation operator routing, mail-account/campaign test recipients, upstream error logs and external mailbox copies                                                                                               | May independently contain the same address; error logs may include a failed request line. Access logs omit query strings and security audits contain IDs only.                                             | No: configuration and explicit test mail have no account ownership; upstream logs follow operational retention. Already delivered external copies cannot be recalled. No association is guessed from a matching address.                                                                                                                          |

Already delivered copies in recipient/provider mailboxes cannot be recalled by local erasure. Identity mail content
is excluded from local snapshot retention and Sent filing; any retained local content uses the durable mail eraser.

## Session and administration boundary

The three exact anonymous endpoints `/api/account/register`, `/api/account/confirm` and
`/api/account/confirm/check` use the stateless `account_links` firewall, outside the session firewall.
They never restore a session or remembered device, so debug-mode stateless requests cannot accidentally use
a session. Other account paths stay in the stateful firewall. Module availability, same-origin checks,
`no-store`, form tokens and request budgets still apply because they protect the paths independently of the firewall.
`CustomerStatelessFirewallTest` walks the whole route collection: every declared stateless route must match a
stateless firewall (if one matches); conversely, every route matched by `account_links` must declare itself stateless.
The converse applies only to `account_links`; probes and near-match account paths must use the stateful firewall.

`GET /api/session` always returns 200 with `Cache-Control: no-store`: anonymously `{authenticated:false}`;
signed in `{authenticated:true,displayName:null}` or the optional name. It contains no address, id, profiles or
permissions. Personal state loads only after hydration, with no account data in SSR HTML or transfer state.
The focused frame contains no navigation or account entry. Sign-out and successful identity replacement propagate
across tabs through the same session channel; receiving tabs discard personal views and controls without a reload.
A late response from an older session cannot restore signed-in state.

A signed-in account with the Customer profile and without `admin.access` opening a protected `/admin` address
(start or a deep link) returns to the website's home page in the current language. `/admin/login` instead
offers fresh staff sign-in, replacing the shared identity only after successful authentication.
Staff lacking a page's permission still see **No access**. The guard requests no admin data for a customer.
Direct `/api/admin/**` calls return generic 403 problems without resource
data. A mixed account can use its explicit staff rights with the same password session. Customer profiles
can be assigned through the staff profiles API while the module is active.

## Regression contracts

The slice spans backend Identity/Site/Shared/Mail, three matching engine migrations, mail templates and
fixtures; frontend auth/customer/settings, public routes and shell, catalogues and style-guide examples;
edge rules, contracts and documentation. No test is removed: generic auth helpers and their return-path
spec move together into `features/auth`. The old admin auth catalogue groups are gone in all seven
languages. The auth barrel no longer re-exports the shared feature repeatedly.

Existing staff sign-in, invitation, recovery, remembered-device and fresh-password behaviour is preserved.
The intentional existing-test changes are `SessionStateTest` and `api/session.spec.ts` (the session no longer
contains an address); `admin-auth-page.spec.ts`, `admin-link-pages.spec.ts`, `admin-language.spec.ts` and
`styleguide-form-examples.spec.ts` read the moved `auth.*` catalogue while keeping the visible wording.
`SetDemoTest` expects four additional mail examples; its occasion coverage is retained. Other additions
extend the contract, module and security matrices rather than weakening them.

The approved spec's slice 1 state rows map to these components and behaviour tests. PHPUnit names below
are in `backend/tests`; Jest names refer to the co-located feature or shell spec.

| Spec state row                                                                | Component                                 | Proof                                                                                                                                                                                         |
| ----------------------------------------------------------------------------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Register: loading, errors, identical sent state                               | `CustomerRegister` / `CustomerForm`       | `customer-account.spec.ts`: registers without a password; invalid registration; token refresh; `CustomerRegistrationTest::testAddressStatesHaveTheSameAnswerAndOnlyTheirSpecifiedSideEffects` |
| Registration closed: loading and failed policy fail closed, sign-in reachable | `CustomerRegister` / `CustomerPolicy`     | `customer-account.spec.ts`: policy invitation/off; failed public policy; C1 native journey                                                                                                    |
| Link: skeleton, dead link, retry, password rejection, success without session | `CustomerSetPassword` / `SetPasswordFlow` | `customer-account.spec.ts`: labelled skeleton; link check 410/429/503; compromised password; redemption states; strips token and redeems explicitly                                           |
| Sign-in: refusal, unavailable, return path                                    | `CustomerSignIn` / `CustomerForm`         | `customer-account.spec.ts`: sign-in 401/503/429; return cases; `CustomerSignInTest::testEntryRightsAndAccountStates`                                                                          |
| Forgot: invalid input, sent state, errors                                     | `CustomerForgotPassword` / `CustomerForm` | `customer-account.spec.ts`: forgot 202/429/503; `CustomerRegistrationTest::testForgotEntryMatrixAndSeparateBudgets`; C1                                                                       |
| Header: signed out, load failure, menu, sign-out failure, cross-tab state     | `AccountEntry` / `AccountState`           | `account-entry.spec.ts`: failed session; no address fallback; customer menu; failed sign-out; late session response; cross-tab change                                                         |
| Identity: settings skeleton, permissions, conflicts, save                     | `SettingsIdentity` / `SettingsPage`       | `admin-settings.spec.ts`: module-on registration, inactive omission; `admin-settings.spec.ts`: loading/failed read and retry, save refusal 409/503; C1 saves all modes                        |

| Brief case → result                                                                            | Proof                                                                                                                                                                                                                                                                                   |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Each sign-in entry × profile × account state → counted refusal or shared session               | `CustomerSignInTest::testEntryRightsAndAccountStates`, `testMissingEntryRightsSpendTheFailureBudgetAndRememberIsIgnoredAsAnUnknownMember`; `CustomerLoginBudgetTest::testLockingOneEntryLeavesTheOtherEntryUsable`                                                                      |
| New/pending/active/mixed/staff/closed/task-expired/manual-trash registration → table above     | `CustomerRegistrationTest::testAddressStatesHaveTheSameAnswerAndOnlyTheirSpecifiedSideEffects`, `testCooldownRenewalAndSingleUseConfirmationWithoutASession`                                                                                                                            |
| Open/invitation/off × module active/off × check/redeem → form, closed or 404                   | `CustomerRegistrationTest::testClosedModesUnknownMembersAndInvalidInputWriteNothing`, `testModuleOffHidesSettingSiteFieldAndRoutesAndRefusesTheUnknownSettingMember`, `testConfirmationRechecksPolicyAfterTakingTheAccountLock`; `ModuleOffContractTest`; `customer-routes.spec.ts`; C1 |
| Name/no name, customer/staff/mixed, failed session/logout, cross-tab/late reply → header state | `account-entry.spec.ts`, `customer-account.spec.ts`: late sign-in reply; C1                                                                                                                                                                                                             |
| Old/young/confirmed/invited/restored/resumed → trash or unchanged                              | `CustomerRegistrationTest::testRetentionMovesOnlyOldRegisteredPendingCustomersAndIsIdempotent`, `testTrashTaskUsesTheCurrentConfirmationPeriod`                                                                                                                                         |

| Threat                                    | Answer                                                              | Test                                                                                                                                                                             |
| ----------------------------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Registration enumeration                  | Empty 202, no hashing; mail kind only varies privately              | `CustomerRegistrationTest::testAddressStatesHaveTheSameAnswerAndOnlyTheirSpecifiedSideEffects`                                                                                   |
| Forgot enumeration                        | Same 202 and work class, no mail for ineligible accounts            | `CustomerRegistrationTest::testForgotEntryMatrixAndSeparateBudgets`                                                                                                              |
| Confirmation enumeration                  | Same neutral 410; no GET effect; locked, single-use POST            | `CustomerRegistrationTest::testExpiredAndUnknownConfirmationLinksHaveTheSameNeutralResponse`, `testCooldownRenewalAndSingleUseConfirmationWithoutASession`                       |
| Customer enters admin                     | `admin.access` on every admin route, localized home redirect        | `CustomerReachesNoAdminTest`; admin guards Jest; C1                                                                                                                              |
| Entry confusion or stuffing               | Signed purpose and separate windows                                 | `CustomerSignInTest`; `CustomerLoginBudgetTest`; `CustomerLoginBudgetsTest`                                                                                                      |
| Cross-site account mutation               | Same-origin JSON plus signed form token                             | `CsrfMatrixTest`; `CustomerRegistrationTest::testTrapAndFormTokenRunBeforePolicyValidationAndBudgets`                                                                            |
| Token in URL, referrer or logs            | Replace URL, no-referrer, no access log query, redaction            | `customer-account.spec.ts`; `token-page-headers.spec.ts`; `nginx-edge.test.sh`; existing `LogCanaryTest`                                                                         |
| Anonymous account link restores a session | Exact stateless firewall boundary, no session or device restoration | `CustomerStatelessFirewallTest`: route walk in both directions, near-match paths and debug-mode requests without cookies or session rows                                         |
| Registration mail bombing                 | Address cooldown, client/address/global caps, outgoing queue budget | `CustomerRegistrationTest::testRegistrationMailBudgetCapsFiftyAndFailsClosedAtTheHttpBoundary`, `testBudgetsAndStoreFailureLeaveNoAccountOrMailBeyondTheLimit`; `MailBudgetTest` |
| Open redirect                             | Localized relative return path allowlist                            | `customer-account.spec.ts`: sign-in return cases; `return-to.spec.ts`                                                                                                            |
| Personal data in SSR or transfer state    | Anonymous SSR and allowlisted session DTO                           | `customer-account.spec.ts`: renders anonymously; `customer-routes.spec.ts`; `SessionStateTest`; C1 HTML canary                                                                   |
| Module off                                | 404 before password work and account calls                          | `CustomerModuleOffTest`; `ModuleOffContractTest`; `customer-account.spec.ts`; `customer-routes.spec.ts`                                                                          |

Timing-class assertions cover no hashing in registration and exactly one verification in sign-in; they do not
claim constant database latency. New-address insertion is an accepted timing difference. C1 also checks customer token-page headers, referrers and application-log canaries. Its real-stack run,
responsive geometry, all themes and cross-tab browser behaviour
remain part of independent QA; the native C1 journey is not a substitute for that walk. C1 is registered in the
native `admin` project without a customer-specific switch. It requires `E2E_NATIVE_MAIL=1`,
the test installation setup above and the mail worker. Selecting C1 without that setup fails its modules-API precondition
with a message naming `--e2e`, `APP_MODULES_OVERRIDE` and this document; it never silently skips the journey.
It restores the previous module state and registration mode. It repeats steps 1–2 in German and Polish, with
only English repeating recovery, duplicate registration, admin refusal and closed-policy cases.

## The customer area of the person model

A customer is who buys, a person or a company. A person of the customer signs in, and each person has an account of their
own (#2860). A private customer has one person. A company can have up to 50. Every step below
knows already which person it means. Where this section says "the customer" of a sign-in, a link or a mail, it is the
person.

This section describes what exists where the module `customer_account` is available
([plan 31](../plan/30-features/31-identity.md), #2506 and #2508). The starter does not make it available: every path
under `/api/customer/**` answers 404 there, no customer route is registered, and everything above this section stays
as it is. A host makes the module available with `APP_MODULES_AVAILABLE=customer_account`, a project with
`customer_account: { available: true }` in `config/project/modules.yaml`. It is then off until an administrator
switches it on under **Modules**, and it needs Customers and E-mail.

**Customers works independently.** Staff can add private customers with a surname or an e-mail address and
companies with no contacts. The [combined directory](api/customer-administration.md#combined-directory) shows
existing Customer profiles alongside these records. Both have a number. Existing customers keep their credentials,
sessions and address book. Enabling the customer area does not move anyone. The website switch belongs to #2515.

Staff may keep up to 50 contact persons and 50 postal addresses, with 100 contact details across owners. A function
and the main contact designation confer no rights. Registration can join only a private customer. Staff cannot invite
someone alongside colleagues. Adding a second person ends an open invitation. With several people, staff manage
shared company details. The customer area still protects each person's own information.

### Two areas, two sessions

Staff and customers sign in separately. Each area has its own firewall, account table, session cookie and session
table:

| Area     | Paths                                   | Accounts           | Cookie                                  | Session rows       |
| -------- | --------------------------------------- | ------------------ | --------------------------------------- | ------------------ |
| Staff    | `/api/login`, `/api/me`, `/api/admin/**` and the other paths of today | `app_user` | `__Host-bx_session` (`bx_session` in dev) | `app_session` |
| Customer | `/api/customer/**`                      | `customer_account` | `__Host-bx_customer` (`bx_customer` in dev) | `customer_session` |

Both cookies are `Secure`, `HttpOnly`, `SameSite=Strict`, host-only with path `/` and live until the browser closes;
a row ends 12 hours after the last request. The cookie and the table are chosen from the request path alone
(`AreaSessionStorageFactory`), so a session id sent under one cookie is looked up only in that area's table. A
customer cookie on a staff path gives no session, and a staff cookie gives none in the customer area. Signing in or
out of one area does not read or change the session, the cookies or the devices of the other.

One function decides whether a path belongs to the customer area (`RequestArea`): the path is split at its slashes
and each segment is decoded, so `/api/%63ustomer/session` is in the area and `/api/customers` is not. A path that
would reach a customer route only through an encoded slash (`/api/customer%2Fsession`) is outside the area and
answers 404. The edge sees the same thing from the other side: nginx decodes and normalizes the path before it
chooses a location, so its limits apply to the encoded spelling as well, while PHP classifies the path as sent.

### Routes of #2508

| Method and path             | Who                      | Answer |
| --------------------------- | ------------------------ | ------ |
| `GET /api/customer/session` | everybody                | 200 `{"authenticated": false}` for a visitor, with no cookie set; `{"authenticated": true, "displayName": …}` for a signed-in customer |
| `POST /api/customer/login`  | everybody                | 200 with the body of the session answer and a new session id; 401 for every refusal |
| `POST /api/customer/logout` | everybody                | 204, with or without a session |

The website reads only `GET /api/customer/session`, the admin only `GET /api/session`. `displayName` is the
name the customer entered or one that was shared with them; a name that only staff typed stays `null`. The sign-in body is
`{email, password, hp, ts0, ts, nonce, sig}` with the form token of `GET /api/forms/token?form=account-login`; a
token of another purpose is 422 `token_invalid` with no side effect. The checks run in a fixed order: honeypot, form
token, sign-in limits, credentials.

Every refusal is the same 401 with the same headers: an unknown address, a wrong password, an address that only a
staff account or a guest holds, an invited or deactivated account, an account in a state this version does not
know, a customer in the trash. Each of them costs
exactly one Argon2id comparison, and no lock is held or waited for while it runs. So no state answers faster than
another, alone or when several attempts for one address arrive at the same instant. A malformed address or a
password outside 8 to 128 characters is refused before any lookup. Only a correct password reaches the customer lock
that staff changes take: under it the account is read again and must still be the same active account with the same
password and security version. The statement that records the sign-in compares once more (active account, this
security version, customer outside the trash) and a sign-in it does not record is refused, so the check holds also
where the lock ran out.

The limits are the sign-in windows `app.account_login.budgets`: 25 a minute per client, 5 a minute per account and
client, 20 failures an hour per account with backoff, 300 failures an hour overall. A spent window answers 429 with
`Retry-After`, an unavailable limiter store 503 `store_unavailable` before any password is checked. Staff sign-in
windows are separate and are not spent. At the edge the sign-in path shares the `auth` zone of nginx; its own 429 is
problem JSON with `Retry-After: 6`, the time after which one request of that zone is free again.

A signed-in customer is reloaded from `customer_account` on every request. A deactivated or deleted account, a
customer moved to the trash or a raised security version ends the session at that request, and the stored row is
destroyed. With the module switched off the paths answer 404 again; stored sessions stay and work when it is
switched on and they are still valid. A switched-off area gets no request that would collect its expired rows, so
the daily run of the scheduler deletes them (`SessionRows::removeExpired`, for the staff table as well).

### What a customer account may do

A customer account holds `account.access`, `account.update`, `account.password`, `account.email`, `account.export`
and `account.close`, and only while the account is active and the module is on. It has no staff profile, so it never
holds `admin.access` or any other staff action. Every route under `/api/customer/**` is either one of the open rows
of plan 31, section 6.1 (the eight anonymous link routes, the three discoveries, sign-in and sign-out) or declares
exactly one of these actions; a route without one is refused. `bin/console app:permissions:dump` lists the area in
a section of its own once the module is available; the committed `docs/permissions.md` has no such section.

Mutations in the area need a JSON content type and the `Origin` of the site, and every answer of the area, errors
included, is `Cache-Control: no-store`.

The security log names `customer_login`, `customer_logout` and `customer_session_end` with the account id. It
never holds an address, a password or a session id.

### Trying the area on a development or stage host

Staff invite a customer under **Customers** ([Invitation](#invitation-password-reset-and-deactivation-2513)). The page
behind the link comes with the switch (#2515). To try the area before that, give a person whom staff added a
sign-in from the console, on a host where the area is available:

```bash
read -rs PW && printf '%s' "$PW" | bin/console app:customer:grant-account customer@example.invalid --confirm-non-production
```

The password comes on standard input and is never an argument. The answer is one JSON line: `created`, `updated`
(the password of the active account was replaced, which ends its sessions), `invited` or `deactivated` (the person
has an account in that state; it stays exactly as it is, the command accepts no invitation and undoes no
deactivation), `unknown_state` (the account is in a state this version does not know and stays as it is), `unknown_customer` (nobody of a customer outside the trash holds the address), `invalid_email`,
`invalid_password` (outside 8 to 128 characters), `unavailable` (the area is not available on this installation) or
`production` (a production-mode build without `--confirm-non-production`). Only the first two write anything. The
line names no address. Every answer that found or created an account writes `customer_account_granted` with the
account id and the outcome to the security log. Another person of the same customer keeps account and password.

No content set brings a sign-in that works: the customers of the demo set and of the QA volume have no password, and
none is kept in the repository (#2868). On a host with the QA volume, two of its customers are meant for this command.
`qa-volume-v1-customer-1@example.invalid` is a private customer, `qa-volume-v1-customer-2@example.invalid` a company
with one person and two contact details. Choose the password yourself at the prompt of `read -rs`; where the area is
not available the command answers `unavailable` and writes nothing.

### Staying signed in, devices and the step-up (#2509)

| Method and path                         | Needs                                | Answer |
| --------------------------------------- | ------------------------------------ | ------ |
| `POST /api/customer/login/confirm`      | a customer session                   | 204, the session is fully signed in under a new id; 422 for a wrong password |
| `GET /api/customer/devices`             | a customer session                   | `{items: [{id, label, createdAt, lastUsedAt, rememberedUntil, current}], total, page, pages}`, this device first, 20 a page |
| `POST /api/customer/devices/{id}/end`   | a customer session, fresh password   | 204; 404 for a device that is not the account's |
| `POST /api/customer/devices/end-others` | a customer session, fresh password   | 204, this device stays |

A sign-in with `"remember": true` sets `__Host-bx_customer_remember` beside the session cookie, with the flags of
the staff cookie (`Secure`, `HttpOnly`, `SameSite=Strict`, path `/`) and the lifetime of **Settings > Security >
Stay signed in** (`security.rememberDays`). The cookie restores a session when the session cookie is gone. Such a
session is not fresh: before it ends a device it confirms the password once with `POST /api/customer/login/confirm`,
otherwise the answer is 403 `password_confirmation_required`. A wrong password there spends the sign-in windows of
the account.

Every sign-in has a device, also one without "stay signed in". The devices live in Identity's table
`remember_device` under the entry `account`, with the id of the customer account. The customer area reads, counts,
rotates and removes only rows of that entry whose account is in `customer_account`; the staff area finds a remembered
token only when its account is in `app_user`. So the cookie of one area sent under the name of the other signs
nobody in and changes no row, and a replayed token ends the devices of its own account in its own area only.

A device that was ended signs its browser out at the next request. Sign-out removes the device and clears the
remember cookie, and so does the answer that ends the device of the browser it comes from. A new password and a
confirmed new address keep the browser signed in and end its remembered sign-in, so their answer clears the cookie
too. A sign-in without "stay signed in" also ends a remembered sign-in the browser still carries.

Staff end every session, remembered device and open link of an active account with
`POST /api/admin/customers/{id}/persons/{personId}/end-sessions`
([Customer administration](api/customer-administration.md#with-the-customer-area-available)).

### Own details, password and e-mail address (#2510)

| Method and path                      | Body                                             | Answer |
| ------------------------------------ | ------------------------------------------------ | ------ |
| `GET /api/customer/me`               | none                                             | `{id, email, firstName, lastName, locale, displayName, customer: {kind, companyName, vatId, name}, emailChangePending, version}` |
| `PATCH /api/customer/me`             | `{version, firstName?, lastName?, locale?, customer?: {kind?, companyName?, vatId?}}` | the details after the change; 409 `version_conflict` when what the person sees has changed, 409 `state_conflict` for a company with several persons that is to become private |
| `POST /api/customer/change-password` | `{currentPassword, newPassword}`                 | 204; this browser stays signed in, every other session and device ends |
| `POST /api/customer/email`           | `{newEmail, password}`                           | 202 without a body |
| `POST /api/customer/email/check`     | `{token, hp, ts0, ts, nonce, sig}`               | 200 `{newEmail}`; 401 `sign_in_required`; 410 `link_invalid` |
| `POST /api/customer/email/confirm`   | `{token, hp, ts0, ts, nonce, sig}`               | 204; 401 `sign_in_required`; 410 `link_invalid` |

`GET /api/customer/me` shows the person what they may see of themselves: the address and the language always,
the name only when they entered it or staff shared it. `id` is the id of the account.
`PATCH` takes no `email`; a body that sends it is 422 `invalid_request`. When the person changes the name,
it becomes their own entry. Where staff had entered it without sharing, the person saw nothing, so what they
send replaces both names and nothing hidden becomes visible by the edit. The language alone changes
nothing about that.

`customer` is who buys: `kind` is `person` or `company`, `name` the company name or the name of the person. A company
that staff entered and did not share reads as a private customer. Whoever gives a private customer a company name makes
it a company. A company becomes private only with exactly one person, and that empties company name and VAT id. The VAT
id is stored in capitals without separators; a wrong format is 422 `vat_format`. Telephone numbers and further addresses
are contact details with routes of their own (#2860).

`version` is a number over what the person sees in this answer (`email`, `firstName`, `lastName`, `locale`, and `kind`,
`companyName` and `vatId` of `customer`) and nothing else. It is no counter and not the revision that staff name; a client sends it back as it
came. When staff write something the customer cannot see, a company name that is not shared for example, the
number stays, the customer's next change is accepted and leaves that write as it is. When something the customer
sees has changed since they read it, the change answers 409 `version_conflict` with the `currentVersion` of what
they see now. A revision sent as `version` matches nothing. The own address book builds its number the same way
(`Customers\Application\Person\HolderVersion`).

A new password passes the rules of every password first (8 to 128 characters, the leak check), then the current
password is checked. A wrong current password, here and in the request for a new address, spends the sign-in
windows of the account, so guessing through these forms and guessing at the sign-in share one budget. The change
raises the security version and removes every device but the one of this browser. That also ends "stay signed in"
of this browser: its session goes on, and when that session ends the customer signs in again. The notice
`password-changed` goes to the address of the account.

This browser stays signed in for exactly the security version the change wrote, and with the device its session
had. The device moves to the new version inside the transaction of the change, in a statement that also decides
whether it is still there; the account is not read again afterwards. So two things have the last word. When staff
end all sessions of the customer right after the change, the session names a version that is over and the next
request answers 401. When the browser signs out while its change is on its way, the device is gone: the change
counts, and the browser is not signed in again. The confirmed new address below follows the same rule.

The address of a customer with an account changes only through the confirmed link. `POST /api/customer/email`
checks the current password and allows three requests an hour per account. For a free address a link of 48 hours
goes to the new address; the address of the account stays until the link is confirmed. For an address another
customer holds the answer is the same 202 after the same work; a record without a target is stored and no link is
sent. `emailChangePending` says that this customer has asked, never that a link exists: it is `true` for a free
address, for a taken one and for one whose mail window was spent, from the request until it is confirmed, replaced
or 48 hours old, and it does not name the new address. Nothing else a customer can read after the request differs
between these addresses either. The holder of that address gets the notice `account-exists`, as in today's account
area, when they have an active account: somebody asked to use the address, here is where to sign in. It says
nothing about who asked, and it goes out at most once a day per address, however often somebody asks. A holder
without an active account (a guest, an invited or deactivated account, a customer in the trash) gets nothing,
because the notice speaks of an account. A staff account with the same address plays no part: the two are never
linked, and the staff account is neither told nor changed.

A second request for the same address, while the quarter of an hour of its mail window runs, leaves the request of
before in place: nothing new is stored, the answer and the windows spent are the same, and the one link that was
mailed keeps working. A request for another address replaces the one before at once, also within that time,
because the first address can have been a slip. A record without a target stands for its address as a link does:
in the place of a token hash it holds a keyed digest of the address, bound to that one record, so the address of
another customer is never stored and no token matches the record.

A link counts only in a session of the account that asked for it. Somebody else can ask for the address of a person
who expects a mail of this site, a registration for one, and a click in the wrong mail must not hand that address
to the one who asked. So both link routes answer 401 `sign_in_required` to a visitor and to a staff member, before
anything is read or a window is spent, and to a customer who is signed in to another account and sends a live link.
Nothing is used up: after signing in to the account that asked, the same link works. The page that says "sign in
first" comes with #2515.

In such a session the two routes take the form token of `GET /api/forms/token?form=email-change` and the link. The
check reads and uses nothing up (60 an hour per client); which of the two a request is, its operation says, so
another spelling of the path such as `/email/%63heck` is the check too. The confirmation uses the link once (10 an
hour per client): the address moves and counts as proven, what staff had shared is hidden again until they share it
anew, the security version rises and every other session and every device of the account ends. The browser that
confirmed stays signed in, under a new session id. The notice `account-email-changed` goes to the old address and
does not name the new one.

A link that is unknown, used, replaced or expired, a link of the staff area, a link whose account got a new
security version, and a target another customer took in the meantime all get the same 410 `link_invalid` without
any change. An account that was deactivated or whose customer is in the trash has no session to confirm in.

The mail with the link waits in the queue like every mail. Right before it is sent the worker asks the rule the
confirmation asks (`EmailChangeLinkRule`): a mail whose link would be refused is cancelled unsent, with the reason
in the mail record. That holds for a new password and "End all sessions" (`email_change_version`), a deactivated
account or a customer in the trash (`email_change_account`), another customer who took the address meanwhile
(`email_change_taken`), a replaced or expired link (`invitation_ended`) and the customer area switched off
(`email_change_area_off`).

The mails are those of today's account area, in seven languages: `account-email-change`,
`account-email-changed` and `password-changed`. Nobody has proven the new address yet, so the mail to it names
nobody: no greeting by name and no name next to the address. It says first what it is and that it confirms no
registration. The mail has the window of a change of address, one mail per address in a quarter of an hour and 50
an hour, shared with the changes of the staff area and apart from the window of a registration, so a change and a
registration for the same address never keep each other's mail back (#2832).

The security log adds `customer_password_confirmed`, `customer_device_revoked`, `customer_sessions_ended`,
`customer_password_changed` and `customer_email_changed`, each with the account id and never with an address, a
password or a token.

### The own address book (#2826)

| Method and path                             | Answer |
| ------------------------------------------- | ------ |
| `GET /api/customer/addresses`               | 200 `{items, total, max, version}`, oldest first, each with its two default flags |
| `POST /api/customer/addresses`              | 201 `{id, version}` |
| `PATCH /api/customer/addresses/{id}`        | 200 `{id, version}`; what is not sent stays |
| `DELETE /api/customer/addresses/{id}`       | 204; the body is `{"version": …}` |
| `POST /api/customer/addresses/{id}/default` | 200 `{id, version}`; the body names `for`: `billing`, `shipping` or both |

The customer is the one of the session. An address of another customer and an address that staff entered and did not
share answer 404, and `max` (50) counts what the customer sees. Writes count against the write budget of the account
(60 in ten minutes). A write whose session ends on its way, because staff end all sessions or deactivate the account,
answers 401 `sign_in_required` and changes nothing. The security log names the event, the account, the customer and
the address, never a postal value.

`version` is a number over what the customer sees: the visible addresses and their default flags. It is not the
customer's revision, which staff name. A change that is hidden from the customer leaves it as it is, so their write
goes through and nothing of either side is lost; a change they can see answers 409 `version_conflict` with
`currentVersion`. Treat it as opaque: it does not count up.

### Registration (#2512)

| Method and path                    | Body                                                          | Answer |
| ---------------------------------- | ------------------------------------------------------------- | ------ |
| `POST /api/customer/register`      | `{email, firstName?, lastName?, locale?, hp, ts0, ts, nonce, sig}` | 202 without a body |
| `POST /api/customer/confirm/check` | `{token, hp, ts0, ts, nonce, sig}`                            | 200 `{firstName, lastName, locale}`; 410 `link_invalid` |
| `POST /api/customer/confirm`       | `{token, password, firstName?, lastName?, locale?, hp, ts0, ts, nonce, sig}` | 204; 410 `link_invalid`; 422 for a refused password or name |

None of them needs a session. The form tokens come from `GET /api/forms/token?form=register` and `?form=confirm`.

Until the mailbox is proven, a registration is a row of its own in `customer_registration` with the address, the
names somebody typed, the language and the hash of the link. No customer is created, reserved or changed before the
link is used, so nobody can block an address or alter a customer by typing it into the form.

Anybody can type an address together with a name of their choice. So the check of a live link shows the names and the
language that stand in the registration, and what the holder of the mailbox sends with the password counts. What they
leave out stays as stored, `null` clears a name. An address with a quoted local part (`"ann"@example.org`) is refused
with 422 for a registration, for the change of an address and when staff enter a customer: one mailbox would have any
number of spellings. Sign-in is not concerned.

The request answers the same empty 202 for every address, spends the same windows and does the same amount of work.
What the mail says depends on the address:

| State of the address                                   | What happens                                            | Mail              |
| ------------------------------------------------------ | ------------------------------------------------------- | ----------------- |
| registration is not open                               | nothing                                                 | none              |
| a customer in the trash, or a deactivated account      | nothing                                                 | `account-closed`  |
| an active account                                      | nothing                                                 | `account-exists`  |
| an invited private account                                     | the invitation again with a fresh link, without a name  | `account-invitation` |
| a company contact without an account or with a pending invitation | nothing                                          | `account-closed`  |
| a registration that waits                              | a new link replaces the one before; the 14 days go on   | `account-confirm` |
| a registration in the trash                            | nothing                                                 | `account-closed`  |
| a registration that expired                            | it goes on with a new link and new 14 days              | `account-confirm` |
| unknown, used by staff only, only a contact detail of a customer, a private customer without an account | a new registration | `account-confirm` |

The first row that fits decides. Registration never attaches to a company. Staff can invite a company contact only while they are the sole person. Only Identity users with the Customer profile count, including those who also work as staff.
An active holder receives the sign-in notice. Other existing holders receive the closed notice.
Neither notice starts a registration. An outstanding registration link fails if an Identity customer now holds the address. An address gets one mail in a
quarter of an hour; a request inside that time, or while the mail queue is full, stores nothing, and the link of the
mail before stays valid. A full mail queue spends the quarter of an hour too: it is rare, the operator sees it, and the
visitor gets the mail with the next try after it. The limits are those of [today's registration](#limits-and-retention). The only difference
is the limit of 50 registration mails an hour for the whole site: here it is silent, as the plan asks.

**For operators:** when that limit is spent, visitors still see "Check your mail" and get none until the hour is over.
Only the security log tells: a warning `customer_registration_requested` with `result` `site_allowance`. Look for a
script behind it; a real person can register again after the hour. The other results are `mailed`, `cooldown` (this
address got a mail in the last quarter of an hour), `queue_full` and `conflict`.

A link works for 48 hours, once, and only for the newest mail. Its use checks everything again under a lock: that
registration is open, that the registration still waits, that the address has no account, that no customer with
it is in the trash and that an existing person belongs to a private customer. Then a private customer is created
with its person, or the person staff added gets the account and counts as proven; what
staff entered about them stays as it is, and only a person without a name takes the names of the
registration. The registration and its mails are deleted in the same step, and its id goes
into the erasure ledger, so a restore from a backup does not bring it back. The files of the mails follow within a
minute. Nobody is signed in by the link. A link that is unknown, used, replaced or expired and one that fails such a
check get the same 410 `link_invalid`, and nothing changes. A refused password leaves the link usable. So does a 503
`store_unavailable`: the ledger lies on the mail volume, and while a backup copies that volume the redemption waits
three seconds at most. The visitor tries again a minute later.

A mail that still waits in the queue is refused at dispatch when its link would be refused by the check at that moment:
the registration has a newer link, has ended or is gone, registration is closed, the address was invited or has an
account, its customer is in the trash or has got other persons. The same holds while the customer area is off. The mails name nobody and repeat nothing from the form.

**Do not make the area available on a site with visitors before v4.0.0.** The links lead to the pages of today,
`account/confirm` and `account/sign-in` in the language of the mail. Until the switch (#2515) the confirmation page
asks the account area of today, which does not know the link: the page calls it invalid or expired. Nothing is used
up by that, and a link sent before the switch works after it as long as its 48 hours last.

The daily task `ExpireRegistrationsTask` ends registrations that have waited 14 days, also while the area is off. One
whose link still works, because the person asked again on the last days, ends when that link does. Staff see
registrations, move them to the trash, restore and delete them under
[Customer administration](api/customer-administration.md#registrations).

**Delete data…** of the module Customer area on the Modules page deletes every registration, whatever its state, each
after its entry in the erasure ledger. It also works while Customers and the customer area are off and the list is gone.
It does not touch accounts: they go with their persons. The other way round, deleting a customer for good
deletes the registrations of the address of each person in the same step, so a link that was dead because of the customer stays dead,
also after a replay of the erasure ledger. The page and its route answer only while the module is
available, so delete the registrations before you take `customer_account` out of `APP_MODULES_AVAILABLE`.

The security log adds `customer_registration_requested`, `customer_registration_confirmed`,
`customer_registration_trashed`, `customer_registration_restored`, `customer_registration_deleted` and
`customer_registration_expired`, with ids and never with an address, a name or a token.

### Invitation, password reset and deactivation (#2513)

| Method and path                         | Body                                         | Form token       | Answer |
| --------------------------------------- | -------------------------------------------- | ---------------- | ------ |
| `POST /api/customer/invitation/check`   | `{token, hp, ts0, ts, nonce, sig}`           | `invite`         | 204; 410 `link_invalid` |
| `POST /api/customer/invitation/accept`  | `{token, password, hp, ts0, ts, nonce, sig}` | `invite`         | 204; 410 `link_invalid`; 422 for a refused password |
| `POST /api/customer/password/forgot`    | `{email, hp, ts0, ts, nonce, sig}`           | `account-forgot` | 202 without a body |
| `POST /api/customer/password/check`     | `{token, hp, ts0, ts, nonce, sig}`           | `account-reset`  | 204; 410 `link_invalid` |
| `POST /api/customer/password/reset`     | `{token, password, hp, ts0, ts, nonce, sig}` | `account-reset`  | 204; 410 `link_invalid`; 422 for a refused password |

None of them needs a session, and nobody is signed in by a link. The path decides about the area and the kind of
link. A form token of another purpose is 422 `token_invalid` before a window is spent or anything about an address or a
link is read. `account-forgot` and `account-reset` belong to the customer area; the purpose `invite` is the one of the
staff area's invitation too, so a form token of either form fits both. It proves only that a form was loaded: the link
itself belongs to one area.

**Invitation.** Until the website can open customer area links, staff can keep customers without an account and
edit existing invited customers. The administration hides all three invitation actions. The API returns 409
`customer_pages_unavailable` before any write or mail. Correcting an address still ends the old invitation and
sends nothing. The shared service `CustomerAccountPages` changes with the website in #2515.

Once the pages are available, staff invite a person without an account, or somebody they have not entered yet
([Customer administration](api/customer-administration.md#invitation-deactivation-and-reactivation)). The account is
`invited` until the person sets a password with the link of the mail `account-invitation`. The link works once
within 48 hours; a new invitation ends the one before. The acceptance checks everything again under the locks: the
account still waits, the customer is not in the trash and registration is not `off`. Then the account is active and
the mailbox counts as proven. Issuing, resending and accepting invitations require a single person. What staff typed and did not share stays hidden
from the person.

An invited private customer who registers instead gets the invitation again: a new link of 48 hours in the language of the
request, no name in the mail, and the link before is dead. For staff nothing changes; `invitedAt` stays the date of
their own invitation.

A mistyped address is corrected by staff while the account is `invited`, with the rules for a person without an
account. The link that went to the old address ends in the same transaction, its mail is cancelled if it still waits, and
the next invitation needs no pause. The change holds the locks of both addresses, so a registration for the old one
cannot renew the invitation at that moment. After the acceptance only the customer changes the address.

Staff read what became of the mail of the newest invitation, as for the accounts of today: `queued`, `sending`,
`accepted`, `unknown`, `failed`, or `cancelled` when its link was ended.

**Forgotten password.** The request answers the same empty 202 for every address, also for input that is none. It
spends the windows (ten an hour per client, three per address), looks the address up once and queues one message for
the worker, with the id of the account or an id that never exists and a keyed hash of the address. The worker decides,
so neither the answer nor its headers, the limits or the time tell a visitor whether an address has an account:

| State of the address when the worker looks                               | Mail |
| ------------------------------------------------------------------------ | ---- |
| active account                                                           | `password-reset` with a link of 60 minutes and the minute it ends, at most one in 15 minutes while the last link is open |
| active account, from the third request of a day on                       | also `password-reset-requests` to the system recipients, once a day, with the text about a customer account |
| everything else: unknown, staff only, waiting registration, no account, invited, deactivated, in the trash, moved to another address | none |
| any, but the request waited longer than 60 minutes                       | none; the log names `too_old` |

A new link ends the one before. A message that is delivered again sends nothing. A full mail queue stores nothing, and
the earlier link lives. When the queue takes no message at all, the answer is 503 `store_unavailable` for every address.
A password set with the link ends every session, every remembered device and every open link
of the account; the address gets the notice `password-reset-notice`. A staff account with the same address is another
account and is not touched. The worker drops waiting messages while the area is off.

**Deactivation.** Staff deactivate an `invited` or `active` account. Its state is kept in `deactivated_from`. In the
same transaction the security version rises, which ends every session, and every remembered device and open link
ends. Other persons of the customer stay signed in. Moving the customer to the trash ends the same things for every
person. Reactivation gives the state back and nothing else: the
customer signs in again, and somebody who had not accepted needs a new invitation. A reactivated customer is told by
mail (`account-reactivated`) when staff ask for it. The mail is cancelled at dispatch when the account was shut again,
the customer is in the trash or the area is off by then (`account_inactive`). It belongs to its own reactivation: when
the security version has risen since, for example because staff shut the account and opened it again without a notice,
it stays unsent as well (`account_changed`).

Between two mails of the same kind that staff send to one account, the invitation again or this notice, lie 15 minutes.
Staff see the time left. For invitations they also see when they can send again and that the first link still works ([Customer administration](api/customer-administration.md#invitation-deactivation-and-reactivation)).
The first invitation does not wait. Nor does the next one after an invitation that reached nobody (`failed`) or whose
link was ended, and the next notice after one that failed, was cancelled or still waits. An invitation the person got
through a registration counts.

Whatever raises the security version of an account ends its devices and open links in the same transaction: a new
password, a confirmed new address, "End all sessions", deactivation and the trash. Somebody whose link ended this way
gets the next one at once. A link that is unknown, used, replaced or expired, one of another purpose or of the staff
area, and one whose account no longer permits it get the same 410 `link_invalid`, and nothing changes. A refused
password leaves the link usable.

What may be used is one rule for each link (`InvitationLinkRule`, `PasswordResetLinkRule`), asked by the check, by the
use under its locks and by the worker right before it sends the mail. A mail whose link would be refused is cancelled
unsent with the reason in the mail record: `invitation_` or `password_reset_` with `ended` (used, replaced or expired),
`version` (the security version rose), `account` (no active account for a reset), `state` (not invited any more),
`trash`, `closed` (registration is `off`) or `area_off`.

Until #2515 the website still checks links against the accounts of today. It cannot redeem a customer area token.

The security log adds `customer_invited`, `customer_invitation_resent`, `customer_invitation_accepted`,
`customer_password_forgot`, `customer_password_reset`, `customer_deactivated` and `customer_reactivated`, with ids and
never with an address, a name, a password or a token.

### Export, closing and comments (#2511)

| Method and path                | Password asked | Answer |
| ------------------------------ | -------------- | ------ |
| `GET /api/customer/export`     | no             | The attachment `account.json`: `customer` with kind, company name and VAT id, and under `persons` the own person with `contacts`, `comments`, `account` with state, times, devices and the kind and date of the mails, and `registrations`, what somebody typed in with the address and never confirmed. A private customer also gets `addresses` and the `contacts` of the customer; a person of a company does not, because they hold data of others. The only person of a company that staff keep hidden gets the file of a private customer, with what that person sees. Five an hour, then 429 |
| `POST /api/customer/close`     | in the body    | 204. `{password}` and no other member. A wrong password is 422 and spends the sign-in windows; 409 `version_conflict` when the customer changed at the same moment |
| `POST /api/customer/comments`  | no             | 202 for every comment that was taken. The body of the visitor's comment without an address, with a form token of `GET /api/forms/token?form=comment` |

**Export.** The customer gets what their account shows. What staff entered and did not share is not in the file, and
nothing tells of it: the file is the same, byte for byte, whether staff keep something or not. No parameter names
another customer. Every comment comes with the name it was written under. Both staff and customer downloads write
the complete JSON to a private temporary file under the customer lock. Deletion after the lock is released cannot
cut the download short. PHP reads and sends the file in chunks. Both responses use `X-Accel-Buffering: no` so
nginx does not spool a slow download to its 64 MiB temporary filesystem. The backend data volume holds at most two snapshots
of up to 128 MiB each, including downloads still being sent. Before each write PHP checks for 2 GiB of free
space plus room for the write and the other 128 MiB slot. If both slots are busy, the JSON exceeds the limit
or space is insufficient or unknown, the request returns 503 `store_unavailable` before the download starts.
PHP removes the name in `var/data/customer-exports` before writing any customer data. Closing the stream
frees the space and releases the slot. Leave the two empty lock files in place.
If the session ends while the request is on its way, because staff deactivate the account or a new address is confirmed
for example, the answer is 401 `sign_in_required` without any data.

**A new holder of the address.** When staff give a person an address, a new or a corrected one, the mailbox may belong to somebody
else. The customer area then hides everything that was entered before, until staff share it, and the export leaves out what
was created before that moment, also when it was changed later: comments, registrations, devices and mails, and the older dates of the account. Staff still see all of it, and the
export of a company holds it. An export by staff of a private customer or of one contact person leaves it out too, and says how
much that is, because that file is handed to the person who asked. Nothing of this
happens to somebody who registers or is invited again at the unchanged address, or who moves to a new one with the link of
the customer area (R-31-132).

**Closing.** This is what a private customer gets. One transaction erases the addresses the customer sees, moves the customer to the trash of the
administration, ends every session and device of the account and revokes its open links. A failure anywhere leaves
everything as it was. This browser is signed out at once, every other one at its next request. The confirmation
`account-closed` goes to the address of the account; a full mail queue drops the mail and not the closing. Published
comments stay. Staff can restore the customer from the trash: the sign-in works again with the old password, and
nothing that ended here comes back. An address that staff entered and did not share stays for them, because closing is no
erasure and nobody deletes what they never saw; the permanent deletion takes it. Name, contact details and e-mail address stay until staff delete the customer for good.

A person of a company loses the account with its sessions, devices, links and mails, and nothing else. The person, the
company, its address book and its contact details stay, and other persons stay signed in. Staff see the person without an
account and can invite again.

**Comments.** The comment belongs to the person, not to the account, and carries the name the person sees of
themselves. A name that only staff typed is never published: then the body has to bring a `name`, which stays with
this comment. The name is the one at the time of writing. A later change of it, or its removal, leaves the comments as they are. Module, post, form token, windows and moderation are those of every comment.

The security log adds `customer_exported`, `customer_account_closed` and `customer_account_closed_notice`, with ids
only.

### Not yet

The website does not use the area yet: its sign-in and account pages stay those of today until the switch (#2515).
Staff manage customers with or without access in the
[combined directory](api/customer-administration.md#combined-directory).

Contact details have routes of their own, `GET` and `POST /api/customer/contacts` and `PATCH` and `DELETE
/api/customer/contacts/{id}`: the person's own and the customer's, at most 100 across all owners
([administration interface](api/customer-administration.md#contact-details)).
