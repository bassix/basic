# Customer administration API

## Combined directory

Enable Customers to maintain private customers and companies. The customer area is optional.
Use `GET /api/admin/customer-records` with `admin.access` and `customers.read`. The list accepts
`q`, `locale`, `kind`, `status`, `sort`, `direction`, `page` and `size` as in the person API below.
The response has a `customerArea` availability flag and identifies each row by **both** `owner` and `id`.
Each row lists the available lifecycle commands in `actions`. Each write checks permissions and ownership again.

* For `record`, use the person operations below under `/api/admin/customer-records`, including creation,
  addresses, contacts, related records and export. Sharing and account commands have no alias here.
  New records grant no access and send no invitation.
* For `legacy`, use `/api/admin/legacy-customers/{id}` for existing account actions, addresses and export.
  Identity keeps the credentials, sessions and address book. A person with several profiles has one row.
* Send bulk operations to one owner at a time with the original versions. The same permission and fresh
  password checks apply. Never retry a missing ID against the other owner.

The related lists accept `customer` and `member` without the customer area. Staff need `customers.read`
and permission to read the target list. Customers and the target module must both be active.

Staff links use `/customers/legacy/{id}` for Identity. Where the area is unavailable, record links include
`?owner=record` so unmarked bookmarks continue to open the existing account.

### Company contacts

Use /api/admin/customer-records/{id}/persons with the customer ID. Each row in the directory and
the customer detail includes personCount. The combined directory keeps the main contact in
`mainPerson` and returns `accountHolder` separately when another contact holds the account.
The directory names a matching colleague in `matchedPerson` only when neither the main person nor the customer record itself matches. Otherwise `directoryContact` keeps the main contact details.
Without the customer area, record responses omit account status, verification, login and invitation fields. All writes use the current customer version.

| Request | Result |
| --- | --- |
| GET | items, total, max and version. The main contact comes first, then creation time and ID. Each item includes main, function and permitted actions. |
| POST | Send version and the fields of a person directly. The first person becomes the main contact. The maximum is 50. |
| PATCH /{personId} | Send version and only the changed fields from firstName, lastName, email, locale and function. A person needs a surname or an e-mail address. |
| POST /{personId}/main | Send version to choose the main contact. This grants no rights. |
| DELETE /{personId} | Send version with a fresh session and customers.delete. The oldest remaining person takes over if needed. Returns 204. |
| GET /{personId}/mentions | Where the company names this person, and what their export does not hold: `{items, free, version}`, see below. Requires customers.write, because the answer is made of texts that staff typed and is there to change them. |
| GET /{personId}/export | The data of this person alone as the attachment `contact-person.json`, see [Data export](#data-export). |

An item of `mentions` has `place` (`address`, `contactDetail`, `person`, `company`), `id`, `field`, `value` and `cleared`. The recipient of
an address is `cleared` by the removal when it is the complete name of the person and no colleague has the same name. Upper case, spaces and the
encoding of a letter do not count; an accent does, because José García and Jose Garcia can be two persons. A name that differs by its accents
alone is listed and stays. An address that repeats the name of the company is not listed for that. Everything else is a text that holds the first name, the
last name or an e-mail address of the person as a word, or the last seven digits of one of their telephone numbers, also of a number that only
an address with them as recipient holds. A name of one letter counts only where it is the whole name, and in the same case. The removal does not
change such a text, because the word can also mean a street, a firm or somebody else. Beside a cleared recipient the telephone number of the
address is listed too.

`free` lists what the export of the person does not hold, each entry whole in `value`: the function and the labelled contact details of the person, the name,
all addresses and all contact details of the company, the name typed at a registration with the address of the person, and at a colleague only what names the person. Entries that name the person come first.
Staff copy from this list for the person, so it ends where the export ends: an entry created before staff entered or corrected the e-mail address
of the person is not in it, also when somebody changed it later, and an older number or address leads to no newer entry. `leftOut` says since when (`before`) and how many (`records`); it is null when nothing is missing. The function of the person and the name of the company have no date and stay; the function of a colleague counts as old as the colleague. `items` always holds everything, because the removal has to find what is left of everybody.
`shared` says that an entry may also hold data of somebody else; a name from a registration always does, because nobody proved the mailbox then. It is a hint for the eye; nothing is decided by it.

Reading and exporting require customers.read. Adding, editing and selecting require customers.write and return id, version and person.
A function is optional staff text of up to 100 characters. Only the staff export includes it.
A stale write returns 409 version_conflict. A foreign person returns 404. Unsupported fields and invalid values return 422.
All people share one customer revision. Reload addresses and contact details after each write.

The index idx_cust_person_customer covers customer ID, creation time and person ID. With 10,000 customers
the detail query sorts only one company's people. The directory counts people after selecting the page.
The upgrade adds a nullable job_function column. Keep it on application rollback. Downgrade refuses populated values.

### Customer numbers

The combined list, creation response, typed detail routes and staff exports on these routes return `customerNumber` as a string.
Search by number with `q`. Database customers also match any contact person, contact value or postal field. The address lookup uses `idx_cust_addr_customer` per candidate and decodes the values of one book. Multiple matches give one result. Exact matches come first. Use `sort=number` for length then lexical order.
Automatic numbers start at 10001. A private customer can be entered with only a last name.
An invitation still requires an e-mail address.

To correct a number send `POST /api/admin/customer-records/{id}/number` or
`POST /api/admin/legacy-customers/{id}/number` with `{"version":1,"customerNumber":"INV-42"}`.
This requires `customers.write` and a fresh password. Identity checks mixed profiles and self edits too.
The number must contain one to twenty ASCII letters, digits or hyphens. Letters are stored in capitals.
Success returns 204. Read the customer again for its new version. Invalid input returns 422.
An outdated version returns 409 `version_conflict`. A reserved number returns 409 `state_conflict`
with a `duplicate` violation on `customerNumber`.

Pause writes during upgrade. Existing customers receive numbers by creation time, source and ID.
Keep the register and triggers on application rollback. Trash and profile changes preserve the number.
Schema rollback stops if numbers or corrections exist. The migration checks both sources for missing
numbers after installing the triggers. Restore the backup before reopening writes if this check fails.
Correction and deletion retire it permanently. Deletion clears the owner and removes correction history.
The register uses a primary key on the issued number and a unique index on source and owner ID.
Each automatic allocation locks the counter and checks occupied candidates by primary key.
The list joins each source by the unique owner index. Substring searches still scan candidates.
Both `GROẞ` and `groß` find `GROẞ` in company and contact names. On MariaDB the directory explicitly
converts capital sharp S to lowercase for these searches because the table collation predates that letter.
On SQLite, searching for a name with a Latin digraph such as `ǅ` matches its lowercase, titlecase and uppercase forms.

At 10,000 customers, the count and page each scan matching owners in SQL. A language filter can use
`idx_user_locale_state`. Substring and JSON profile searches can scan all candidates. Person and contact
checks use their customer ID indexes. The database sorts the union by the requested key, owner and ID,
then joins only the selected page by primary key. Search hits on several details still count once.

Before rollout, run this reconciliation report with restricted access. Keep both records visible, suspend
identity changes for reported pairs and investigate ownership before correcting either side. Never merge by email.

```sql
SELECT u.id AS legacy_id, p.customer_id AS record_id, p.id AS person_id
FROM app_user u JOIN customer_person p ON p.email = u.email
WHERE CONCAT('', u.profiles) LIKE '%"ROLE_CUSTOMER"%'
ORDER BY u.id, p.customer_id, p.id
```

## Compatibility API

The original `/api/admin/customers` contract continues to serve customer profiles on
`app_user` until the [identity switch](../../plan/30-features/31-identity.md#until-the-switch).
Address books use `legacy_customer` and `legacy_customer_address`. Where the module `customer_account`
is available, these original paths answer from the new person tables instead. See
[With the customer area available](#with-the-customer-area-available).
The private `reset_mail_record.entry` identifies the owner table. Current customer resets use `admin` for
`app_user` even when the request uses the `account` sign-in entry.

All routes below are private, same-origin JSON operations with `no-store`. Search text travels in the query,
as on the other admin lists (#1960). Access logs omit queries; an upstream error log may contain the request
line when an upstream fails. Attachment names and security logs contain no addresses or names. The Users collection remains
server-paged over accounts with staff profiles; a mixed account appears in both lists.

`GET /api/admin/customers` supports `q`, `locale`, `status`, `sort`, `direction`, `page` and `size` (25 by
default; 20, 25, 50, 100). Detail is `GET /api/admin/customers/{id}`. Both require `customers.read` and
`admin.access`. `version` is an optimistic account revision, independent of the session security version.
`registered`, `registeredAt` and `registrationExpired` distinguish a registration moved by the daily task
from an invitation or manual trash action. `reactivationStatus` and `restorationStatus` name prior states.

| Method and suffix under `/api/admin/customers` | Body                             | Permission         |
| ---------------------------------------------- | -------------------------------- | ------------------ |
| POST `/invitations`                            | `{email, displayName?, locale?}` | `customers.invite` |
| PATCH `/{id}`                                  | `{version, displayName, locale}` | `customers.write`  |
| POST `/{id}/deactivate`                        | `{version}`                      | `customers.write`  |
| POST `/{id}/reactivate`                        | `{version, notify?: false}`      | `customers.write`  |
| POST `/{id}/invite`                            | `{version}`                      | `customers.write`  |
| POST `/{id}/trash`                             | `{version}`                      | `customers.delete` |
| POST `/{id}/restore`                           | `{version}`                      | `customers.delete` |
| DELETE `/{id}`                                 | `{version}`                      | `customers.delete` |
| GET `/{id}/export`                             | none                             | `customers.read`   |

Successful invitation returns 201, other single mutations 200 with current customer facts, and permanent
deletion 204. Export reuses the slice 3 streamed allowlist, fixed `customer-account.json` attachment and
five-per-hour actor allowance. No read permission is implied by a write permission.

Bulk endpoints are POST `/bulk/deactivate`, `/bulk/reactivate`, `/bulk/trash`, `/bulk/restore` and
`/bulk/delete`, each with the corresponding single action's permission. Their body is
`{items: [{id, version}], notify?: false}`; `notify` is accepted only for reactivation. There are 1–100
unique UUIDs and the body limit is 16,000 bytes (single operations: 4,096). Invalid envelopes fail before
any row is touched. HTTP 200 returns `{results: [{id, status: "ok"|"failed", code?}]}` in request order.
Every row runs the single operation under the same locks. If a database read, write, commit or ledger append fails,
earlier rows keep their results. The failed row and all later rows report `failed` with code
`store_unavailable`. The server does not attempt those later rows. Refresh the list once to obtain rows, counts and revisions.

The account and global last-administrator locks cover permissions, membership, revision checks and the
change. Stale input returns 409 `version_conflict` with `currentVersion`. Own changes return 409
`own_account`; the final active administrator is protected. A mixed row additionally requires
`users.profiles` for editing, `users.deactivate` for deactivate/reactivate, `users.invite` for resend and
`users.delete` for trash/restore/erasure. Missing staff rights yield 409 `staff_access` (also per row in bulk).
Remembered sessions need password confirmation before invitations, customer deletion actions, mixed-row
staff writes and the module switch. A bulk write refusal can carry `password_confirmation_required` per row.

Invitations fix the profile to Customer, default to the site's language and expire after 48 hours. The
existing public `/api/invitations/check` and `/api/invitations/accept` consume them without signing in.
The invitation uses a sealed link to the localized website invitation page. Reissue
revokes old links and advances the account revision. Module state and registration mode are rechecked on
redemption; `off` creates no account or invitation. Staff invitations retain their existing behaviour.

An existing address returns 409 `account_exists` with `accountId` when known and an `email` violation
`customer`, `staff`, `trash` or `account` (a concurrent unique-constraint conflict). No account changes and
no mail is queued. This applies to `/api/admin/users/invitations` too. Holders of `users.profiles` assign
staff access using PATCH `/api/admin/users/{id}/profiles`; adding staff rights ends sessions and queues
`staff-access-granted` atomically. Adding Customer to one's own unchanged staff profiles is the sole own
profile exception: the caller keeps a rotated session with the changed security revision, while other
sessions and remembered devices end. Public registration/recovery responses retain their neutral slice 1–3 contract.

POST `/api/admin/users/{id}/reactivate` also accepts `{notify?: false}`. Reactivation keeps the password
and profiles, returns a passwordless account to Pending and never restores sessions or links. Mail
`account-reactivated` is queued only when requested. Its sealed sign-in link follows the account's rights.
The worker cancels the notice if the account is missing, is no longer active or has a different security
version. Reactivating again without a notice cannot release an earlier one. After connecting to the mail
server, the worker checks again under the same account lock as deactivation. It also holds an exclusive
file lock through sending. All workers and account writers must share the installation's media lock
directory. If the account lease expires during a slow send, a conflicting security change rolls back
with `storage_busy` and can be retried after delivery.
Restoration returns the prior state and sends no mail; pending restored accounts need a new invitation.
Customer-only invitations open the localized website invitation page; staff invitations retain the admin
entry. Both check the link without consuming it, require an explicit password submission and create no
session. The customer flow continues at website sign-in.

`PUT /api/admin/modules/customers` requires `modules.write`, a fresh password for remembered sessions and
`{active: boolean, confirmed: true}`. Without confirmation it returns 422 and changes nothing. The module
is available and defaults off. While off, customer feature operations return 404. Staff sign-in and data
remain intact. GET list/detail/export, POST trash and DELETE detail retain their ordinary authorisation for erasure
holders (`always_actions: customers.read, customers.delete`, requiring an existing `customers.delete` grant).
The bulk trash and delete endpoints also remain available; every other bulk action, restore, edit and invitation returns 404.
Permanent deletion still requires the account to be in Trash first.

`GET /api/admin/users/{id}/profiles` requires `users.profiles` and `admin.access`, and returns the private
account facts needed to assign staff profiles after `account_exists`, including customer-only accounts.
It is `no-store`; the Users collection remains staff-only. No address enters the URL.

## Erasure and restore

Back up both sources, their triggers and the three tables `customer_number`, `customer_number_counter`
and `customer_number_change` in one snapshot. Restore offline. Replay the latest account ledger before
reopening. Removing a person leaves the company number intact. Removing a customer clears its number owner
and correction history. A repeated replay cannot release a reservation. Reconcile later issues as described
in [records and recovery](../records-carry-over.md#customer-numbers-and-recovery).

Only explicit permanent deletion from Trash erases data. It first appends `{id, at}` to the private
`backend/var/mail/account-erasures.jsonl` under the mail volume's snapshot lease and fsyncs it. Failure
leaves account rows intact. The same transaction removes links, resets, devices, stored session payloads,
contact staff associations and the account; `ForgetMailRecords` anonymises all account-owned mail metadata,
including old addresses, and durably schedules private MIME cleanup. Neutral notices use private record-ID
evidence, never address matching. Audit contains event/result and actor/account IDs only.

Unmarked identity mail keeps a private ID-only association in `reset_mail_record`: reset links, the operator's
`password-reset-requests`, neutral registration notices and occupied-address notices from e-mail changes.
It is written in the mail admission transaction and retained across deactivation and trash.
Deletion and ledger replay use it only for erasure, then remove it
in the same transaction. It is absent from mail context, rendered mail, API responses and exports; the
export continues to allow only the message kind and sent time proved by surviving business records.
The upgrade backfills associations from surviving reset requests. Older reset mails whose request and
ownership metadata are both gone cannot be linked safely: their address may have changed owner. They
remain subject to ordinary mail retention; the upgrade never guesses ownership by address.

Restore requires `--account-ledger <live account-erasures.jsonl|archive-only>` in addition to the contact
and newsletter ledgers. Preserve the newest live ledger outside the database backup before restoring.
The supplied ledger must extend the archive's copy, is captured privately and replaces the target copy.
`app:account:replay-erasures <ledger>` re-erases restored accounts regardless of their restored status or
module state, before traffic and workers resume. It also removes what belongs to an account, the address book of a
customer and the records of every `AccountRecords` provider of a build-out, and does so when the account itself is
gone already. If one provider cannot be created, fails, or leaves a transaction or an unwritten change behind, the others and
the account are still erased; if an account itself cannot be deleted, the accounts after it still are. The security log
names the provider and ends with a failure for this account, and the command ends with an error; run it again after the
repair. The same holds for a customer of the person model and the `CustomerRecords` providers, with one difference:
the customer stays until every provider is done, because providers find their records through it.
Repeated replay is harmless. A missing ledger proves nothing: it is also absent after a restore of
the archive alone or the loss of the mail volume. `archive-only` explicitly
accepts resurrection of erasures made after the backup; it prints a warning. A malformed/private-file
failure or replay failure prevents a successful restore report. Hand restores run the same command.

## With the customer area available

The module `customer_account` is not available in the starter. An installation that makes it available
(`APP_MODULES_AVAILABLE=customer_account` on the host, or `customer_account: { available: true }` in
`config/project/modules.yaml`) gets the person model on the same paths:
`customer` holds who buys, a private person or a company; `customer_person` a person of it, `customer_contact` a contact
detail of the customer or of a person, `customer_account` the optional sign-in of a person (#2860). A private customer has
exactly one person, a company zero to 50. The two ids are never the same value. Each method and path has one owner per
installation, chosen when the application is built. The switch of the module does not change the owner; only
availability does. Only the compatibility list excludes `app_user` in this mode. The combined directory still lists both sources.

An installation that does not make the module available does not announce it: `GET /api/admin/modules` and the
Modules page leave it out, also from `usedBy` of Customers and E-mail. Made available, it is listed like every
other module, as "Customer area".

The module is being built in steps. The API and the administration screens for these customers are there
([handbook](../handbook/customers.md)), and customers sign in with their own cookie
([customer account](../customer-account.md)). The pages of the website follow with the switch (#2515), so no
installation makes the module available yet, apart from a test.

| Method and suffix under `/api/admin/customers` | Body                                                           | Permission         | Fresh password |
| ---------------------------------------------- | -------------------------------------------------------------- | ------------------ | -------------- |
| GET (list)                                     | none                                                           | `customers.read`   | no             |
| POST                                           | `{kind?, companyName?, vatId?, mainPerson?, contacts?}`        | `customers.write`  | no             |
| GET `/{id}`                                    | none                                                           | `customers.read`   | no             |
| PATCH `/{id}`                                  | `{version, kind?, companyName?, vatId?, mainPerson?}`          | `customers.write`  | no             |
| POST `/{id}/trash`                             | `{version}`                                                    | `customers.delete` | yes            |
| POST `/{id}/restore`                           | `{version}`                                                    | `customers.delete` | yes            |
| DELETE `/{id}`                                 | `{version}`                                                    | `customers.delete` | yes            |
| DELETE `/{id}/persons/{personId}`              | `{version}`                                                    | `customers.delete` | yes            |
| POST `/bulk/trash`, `/bulk/restore`, `/bulk/delete` | `{items: [{id, version}]}`, 1 to 100 unique ids           | `customers.delete` | yes            |
| GET `/{id}/export`                             | none                                                           | `customers.read`   | no             |
| GET `/{id}/addresses`                          | none                                                           | `customers.read`   | no             |
| POST `/{id}/addresses`                         | `{version}` and the postal fields                              | `customers.write`  | no             |
| PATCH `/{id}/addresses/{addressId}`            | `{version}` and the changed postal fields                      | `customers.write`  | no             |
| DELETE `/{id}/addresses/{addressId}`           | `{version}`                                                    | `customers.write`  | no             |
| POST `/{id}/addresses/{addressId}/default`     | `{version, for: ["billing", "shipping"]}`, one or both         | `customers.write`  | no             |
| GET `/{id}/contacts`                           | none                                                           | `customers.read`   | no             |
| POST `/{id}/contacts`                          | `{version, personId, kind, value, label?}`                     | `customers.write`  | no             |
| PATCH `/{id}/contacts/{contactId}`             | `{version}` and any of `kind`, `value`, `label`                | `customers.write`  | no             |
| DELETE `/{id}/contacts/{contactId}`            | `{version}`                                                    | `customers.write`  | no             |
| POST `/{id}/share`                             | `{revision, personIds, company, addressIds, contactIds}`       | `customers.write`  | no             |
| POST `/{id}/persons/{personId}/end-sessions`   | `{}`                                                           | `customers.write`  | yes            |
| GET `/{id}/related`                            | none                                                           | `customers.read`   | no             |
| GET `/for-record/{kind}/{id}`                  | none                                                           | `customers.read`   | no             |
| POST `/invitations`                            | `{kind?, companyName?, vatId?, mainPerson, contacts?, share?}` | `customers.invite` | yes            |
| POST `/{id}/persons/{personId}/invite`         | `{version, share?}`                                            | `customers.invite` | yes            |
| POST `/{id}/persons/{personId}/invite/resend`  | `{version}`                                                    | `customers.write`  | no             |
| POST `/{id}/persons/{personId}/deactivate`     | `{version}`                                                    | `customers.write`  | no             |
| POST `/{id}/persons/{personId}/reactivate`     | `{version, notify?}`                                           | `customers.write`  | no             |
| POST `/bulk/deactivate`                        | `{items: [{id, version}]}`, 1 to 100 unique ids                | `customers.write`  | no             |
| POST `/bulk/reactivate`                        | `{items: [{id, version}], notify?}`, 1 to 100 unique ids       | `customers.write`  | no             |

`POST /{id}/persons/{personId}/end-sessions` ends every session, every remembered device and every open link of an active account and
answers 204. The open links are those for a new password and for confirming a new e-mail address. The person has to
sign in again on every device, with the same password; nothing else changes, other persons of the customer stay signed in, and the staff area is not touched. A person without an active account gets 409 `state_conflict`: nobody else has a session, and an invitation
that is open must not end this way. A customer in the trash, an unknown id and a person of another customer get 404. With the customer area switched
off the path answers 404.

An answer carries `model: "person"`, `id`, `kind` (`person` or `company`), `companyName`, `vatId`, `source` (who entered
these three, `customer` or `staff`), `sharedAt`, `name`, `status` (`active` or `trash`), `trashedAt`, `createdAt`,
`updatedAt`, `version` and `mainPerson`. `name` is the company name, else the name of the main person, else their address;
the list, the command palette, the related records and every message use the same one.

`mainPerson` is `null` only for a company without a person, else `id`, `email`, `firstName`, `lastName`, `locale`,
`profileSource`, `sharedAt`, `verifiedAt`, `account` (`null` only without a sign-in, else its state), `lastLoginAt`,
`invitedAt` (when staff last sent the invitation) and `invitationDelivery` (what became of the newest invitation of an
`invited` account: `queued`, `sending`, `accepted`, `unknown`, `failed` or `cancelled`; `cancelled` also when its link was
ended; `null` for every other account and when no mail is known).

The list accepts `q` (at most 200 characters; it finds the company name, the VAT id, the names and addresses of every
person and the value of every contact detail, and each customer once), `kind` (empty, `person` or `company`), `locale` (of
the main person), `status` (empty, `guest`, `account` or `trash`), `sort` (`created`, `number`, `name` or `email`; `name` goes by the
company name, else by last name, first name and address of the main person; by `email` customers without an address come
last), `direction`, `page` and `size`. It adds `total`, `page`, `pages`, `size` and `counts` with `all`,
`guest`, `account` and `trash`; the counts hold within the current search, language and kind. A customer counts under
`account` as soon as one of its persons has a sign-in.

Whether a customer has a sign-in is decided by the row of the sign-in, never by its state. `account` is `invited`,
`active` or `deactivated`, or `unknown` for a state this version does not know; such a customer counts as one with
an account in every list and every rule.

Rules of the writes:

* A private customer needs `mainPerson` with a `lastName` or an `email`, a company needs `companyName`. A person of a company can be without
  `email` and then has a `lastName`; `null` or the empty string removes the address, unless the person has a sign-in. A company name or a VAT id without
  `kind` makes a company. `companyName: null` for a company is 422 `required`, a company name or VAT id for a private customer
  422 `invalid`. A company becomes private only with exactly one person with a surname or an e-mail address, otherwise 409 `state_conflict`; company name and VAT
  id are emptied then. `mainPerson` at a company without a person adds one.
* A VAT id is stored in capitals without spaces, dots and hyphens. For the countries of the EU, the United Kingdom,
  Switzerland and Norway its format is checked, else 422 `vat_format`; nobody outside is asked whether it exists.
* The address of a person is normalized as everywhere else and is unique among all persons. A staff account may hold the same
  address. A second person with the address returns 409 `customer_exists` with `customerId` and an `email`
  violation `customer` or `trash`. Parallel requests in different spellings store one customer.
* Names and the company name hold at most 100 characters and no control characters. `locale` is one of the seven languages
  and defaults to the first language of the site. A member the server manages (`status`, `version` on create, `source`,
  `profileSource`, `sharedAt`, `verifiedAt`) or an unknown member returns 422 `invalid_request`. There is no member `phone`:
  a telephone is a contact detail. A violation names the field without `mainPerson`.
* A staff edit of the name of a person marks it as entered by staff and withdraws its sharing (`mainPerson.sharedAt` becomes
  `null`); an edit of kind, company name or VAT id does the same to `source` and `sharedAt` of the customer. An address that staff
  give, to a new person or as a correction, may belong to somebody else, so it hides what the customer area showed, whoever
  entered it: the name and the contact details of the person, and the company name, the VAT id, the address book and the
  contact details of the customer unless another person of it has an active account. `source` and `profileSource` say `staff`
  then and `sharedAt` is `null`, until staff share it. The own export of the person leaves out what was written before. Once an account was accepted the address cannot be changed here: 422 `validation` with the
  violation `has_account` on `email`, also for a deactivated account. While the account is `invited` it can: the
  invitation sent so far ends, `invitationDelivery` is `cancelled`, and no mail is sent. Once the website has customer pages, staff can resend to the corrected address without waiting.
* `version` is the revision of the customer. A stale value returns 409 `version_conflict` with `currentVersion`, also
  when the change would be refused for what has happened since, such as an accepted account (`has_account`).
  A customer in the trash is not editable (404) and is the only one that can be deleted (409 `state_conflict`
  otherwise). Moving a customer to the trash ends the sessions, remembered devices and open links of every person; a
  restore revives none.
* `DELETE /{id}/persons/{personId}` erases one person of a company for good: the person, the sign-in with its sessions, devices
  and links, the own contact details, the registration and the mails; the name goes from the comments and their text stays.
  The company, its address book, its contact details and the other persons stay, and the oldest of them becomes the
  main person. An address with this person as recipient loses the name; without a company of its own it gets the name of the company. 409 `state_conflict` for the person of a private customer, who goes only with the customer; 404 for a customer
  in the trash and for a person of another one. Other texts that name the person stay as they are; staff read them before
  with `GET /api/admin/customer-records/{id}/persons/{personId}/mentions`.
* Permanent deletion checks the revision and the trash once more inside its transaction and holds the row, so a
  restore that came in between leaves the customer in place (409). It then appends one line `{id, at}` for each person and one
  for the customer to the account erasure ledger, before it deletes; the line of a staff account that was no customer adds
  `"as": "staff"`. Any other word there makes the ledger invalid: the check of a backup, the replay and the import of a
  record file refuse it. A failed append returns 503 `store_unavailable` and deletes nothing. The same transaction removes the
  customer, the persons, the contact details, the address book, each sign-in with its session rows, devices, links and
  password resets, and the [registrations](#registrations) of every address. It empties the mails to these persons and takes
  name and id from their comments; the text of a comment
  stays. A block of the address stays; it goes on naming the address only while somebody else has it or the outbox
  holds a mail to it, such as the confirmation of an enquiry. Newsletter subscriptions, enquiries, staff accounts
  and mail of other people with the same address stay. So do comments that somebody wrote with this address without
  signing in: they belong to no customer. Staff find them under **Comments** by the address and delete them there.
* **Restore from a backup:** `app:account:replay-erasures` passes every id of the ledger to the staff accounts, the
  customers of today, the customers of the person model and the registrations, whether the customer area is on, off or
  not available. The same erasure runs again, whatever the state of the restored customer. The line of a person
  erases that person, and a private customer with them; the line of a customer erases it with every person found. It logs
  `customer_deleted` or `customer_person_deleted` with `actorId: restore`, and `not_found` for an id that nobody has. After a
  failure the command ends with an error and can be repeated; the rows of the customer stay until everything else is done.
* The security log names the event (`customer_created`, `customer_updated`, `customer_trashed`,
  `customer_restored`, `customer_deleted`, `customer_person_deleted`), the actor id, the customer id and, for one person,
  `personId`. It holds no address and no name.
  A write that fails because the database or the erasure ledger fails is an error line with the class of the cause.
* Bulk answers 200 with `{results: [{id, status: "ok"|"failed", code?}]}` in request order; every row runs the
  single operation under the same locks. When a database operation fails, including the commit, that row and every row after it
  answer `store_unavailable`, and the rows before keep their result.

### Invitation, deactivation and reactivation

These actions act on the account of one person, whom the path names beside the customer (#2860), and are served by the
customer area; with the area or with Customers
switched off they answer 404. A success answers `{id, version}` with the version after it: 201 for `/invitations`, 202
for the resend, otherwise 200. Each raises the `version` of the customer; a stale one returns 409 `version_conflict`
with `currentVersion`. A customer in the trash, an unknown id and a person of another customer are 404.

The person list at `GET /api/admin/customers` includes `customerAccountPages`, even when empty. It is false until
the website can open invitation links (#2515). This is a release decision in `CustomerAccountPages`, with no operator
setting. While false, all three invitation routes return 409 with both `type` and `code` set to
`customer_pages_unavailable` after the module and permission checks. They change no rows and queue no mail.
Customers already invited remain visible and editable. The accounts of today use their existing routes and rules.

When the pages are available the following invitation rules apply.

* `/invitations` creates a customer nobody has entered yet with its main person, who gets an `invited` account.
  `mainPerson` is `{email, firstName?, lastName?, locale?}`. An address that somebody
  holds returns 409 `customer_exists` with `customerId`, as on creation; a person without an account is invited with
  `/{id}/persons/{personId}/invite`. A person who has an account returns 409 `state_conflict` there.
* What staff entered stays hidden from the person. With `share: true` the first invitation shows the name and the contact
  details of the person, and kind, company name and VAT id of the customer, and the mail greets by name. The resend takes no `share` and shares nothing.
* The resend is for an `invited` account only, 409 `state_conflict` otherwise. The new link ends the one before.
* Between two mails of the same kind to one account lie 15 minutes: for the resend counted from the last invitation, for
  `notify` from the last notice. A mail that failed or was cancelled does not count, nor does an invitation whose link
  was ended, for example by a deactivation, nor a notice that still waits: it belongs to an earlier reactivation and
  stays unsent. Within them the answer is 429 `rate_limited` with the violation
  `{field: "mail", code: "recent"}` and `Retry-After`, and nothing changes; without `notify` the reactivation is
  possible at any time. In a bulk request such a row is `skipped` with the code `notified` and the seconds left in
  `retryAfter`. For an invitation the administration shows the next sending time and confirms that the first link stays valid. The first invitation does not wait.
* With customer registration set to `off`, all three return 409 `registration_closed`.
* A full mail queue returns 429 with `Retry-After`; no customer and no account is created, and an earlier link lives.
* Deactivation is for `invited` and `active` accounts, reactivation for `deactivated` ones, 409 `state_conflict`
  otherwise and for a person without an account. The accounts of other persons go on. What each of them ends and gives back is described in
  [Customer account](../customer-account.md#invitation-password-reset-and-deactivation-2513). `notify: true` tells a
  person who can sign in again; a full mail queue drops that mail, not the reactivation. The mail is cancelled if the
  account is shut again before it goes out.
* The bulk routes name customers and mean every account of each, all of them or none. They answer one result per customer in
  request order: `ok`, `failed` with the code of the single action, or
  `skipped` when there was nothing to do, with the code `no_account`, `trash`, `deactivated` or `not_deactivated`.
  If a database operation or commit fails, earlier results stand. The current row and all remaining rows
  report `failed` with code `store_unavailable`. Processing stops at the failure.
* The security log names `customer_invited`, `customer_invitation_resent`, `customer_deactivated` and
  `customer_reactivated` with the ids of the actor, the customer and the person; a bulk action names no person.

### Data export

`GET /{id}/export` answers with everything the installation keeps about the customer as the attachment `customer.json`:

* `customer`: kind, company name, VAT id, state, times, who entered these details and whether they were shared.
* `persons`, one entry for each person with staff-only `function`, name, address, language, times, who entered the name and whether it was shared;
  `contacts` of the person; `comments` (post, language, the name it was written under, text, date and whether it is
  published); `account`, `null` without a sign-in, else state, times, devices and the kind and date of the mails; and
  `registrations`, what somebody typed in to register with the address and never confirmed, `pending` or
  `ended`; after 14 days it counts as `ended`.
* `contacts`: the contact details of the customer itself, each with `kind`, `value`, `label`, `source` and `sharedAt`.
* `addresses` in the order of the address book, each with its use, `source` and `sharedAt`.

It answers for a customer without a sign-in, in the trash, and with Customers or the customer area switched off. The file
holds no id, version, password hash, link or session, and it does not repeat the address of a mail. Everything is read under
the lock of the customer before the first byte goes out: a deletion at the same moment leaves a whole file or a 404, never a
part of one that the log calls a success. The account that asks is looked at once more under that lock: 401 if it was
deactivated or its sessions ended meanwhile, 403 if it lost the right. No window is spent then. The export of today's
customers does the same.

Five exports an hour for each staff account, then 429 with `Retry-After`; 503 without the store of the window. The
security log writes `customer_exported` with `actorId` and `customerId`. A person's own export has the same keys
without the facts about staff; for a person of a company it ends after `persons`, because the rest holds data of others. The
only person of a company that staff keep hidden gets the file of a private customer, so that nothing tells of the company
([Customer account](../customer-account.md#export-closing-and-comments-2511)). A module or a project that keeps records
under the id of a person adds a section and takes part in the erasure through
`App\Core\Customers\Application\Person\CustomerRecords`; the tag `app.customer_records` is set by itself. `export()` gets
the moment `$since`: with it the section holds only what was created later. A later change of an older record does not count, and a record without a moment of creation stays out. Records that a backup can bring back without the person need
ids of their own in the erasure ledger: `LedgerIds` beside it names them.

Both exports need `version`, the version of the customer that staff have on the screen, and `scope`, what they confirmed: `company` for a company with
all its persons, `person` for a private customer, `contact_person` for one person of a company. Without a positive whole number or one of these words the answer is 400. When the
customer has another version by now, or the file would be another one than `scope` says, it is 409 `version_conflict` with `currentVersion`. In both cases there is no file and no export is
spent; the administration shows the customer anew and asks again with the description of the present file.

`GET /api/admin/customer-records/{id}/persons/{personId}/export` answers a request of one contact person of a company. The file
holds `customer` with the kind only, and `persons` with this one person: name, language, e-mail address, contact details without labels, the sign-in with its devices and mails,
registrations without the name somebody typed there, and the own comments without the title of the post. Text that the person wrote is in the file; text that staff or somebody else typed about the person or the company is not, and is listed beside the download:
`mentions` has it in `free`. A module or a build-out joins with `PersonFacts` beside `CustomerRecords`, when its section holds nothing but typed fields and the person's own words; its `typedByOthers()` gives what it leaves out, for `free`.
For the person of a private customer it is the file of the customer, with the scope `person`. Right, lock, answers and window are the same,
and one window counts both; the security log also writes `personId`. The list of the contact persons can be read with Customers off as
well, so that staff see whom to choose.

The file of one contact person and the file of a private customer are handed to the person who asked. When staff entered or corrected the
e-mail address of that person, somebody else can read the mailbox now. Contact details, addresses, comments, registrations, devices and mails
created before that moment or in the same second therefore stay out, also when somebody changed them later: a new label or the removal of a colleague leaves the old number and the old address where they are.
The account stays, because it is the present sign-in of the person; its dates from before are null. To hand out an older contact detail or address, staff enter it anew. The file then ends with `leftOut`: `reason`, `before` with the moment, and `records` with
the number. The name of the person stays in it as staff see it: it was entered for this record, while the rule is about what is found through the e-mail address. Staff find the rest in the administration. The file of a whole company holds everything and has no `leftOut`.

### Registrations

Registrations nobody has confirmed yet are no customers and have paths of their own
([how a registration works](../customer-account.md#registration-2512)). The administration shows them under
**Customers › Registrations** at `/admin/customers/registrations`:

| Method and path                                      | Body        | Permission         | Fresh password |
| ---------------------------------------------------- | ----------- | ------------------ | -------------- |
| GET `/api/admin/customer-registrations`              | none        | `customers.read`   | no             |
| POST `/api/admin/customer-registrations/{id}/trash`  | `{version}` | `customers.delete` | yes            |
| POST `/api/admin/customer-registrations/{id}/restore` | `{version}` | `customers.delete` | yes            |
| DELETE `/api/admin/customer-registrations/{id}`      | `{version}` | `customers.delete` | yes            |

An entry carries `id`, `email`, `firstName`, `lastName`, `locale`, `status` (`pending`, `expired` or `trash`),
`linkExpiresAt` (the planned end, `null` without a link; the link can be refused earlier), `pendingSince`, `createdAt` and `version`. The list accepts `q` (address and
names), `status` (empty for everything outside the trash), `sort` (`created` or `email`; `created` goes by
`pendingSince`, the date the list shows), `direction`, `page` and `size`, and adds `counts` with `all`, `pending`, `expired` and `trash` within the current search.

* Every change raises `version` and ends the link of the mail. A stale value returns 409 `version_conflict`.
* From the trash the address cannot register again until staff restore or delete the entry.
* A restored registration waits another 14 days, without a link: the person registers again and gets a new one.
  409 `state_conflict` with a violation on `email` says why a restore is refused: `pending` for another registration
  that waits, `has_account` for an account of the address.
* Deletion is for expired registrations and the trash; a pending one returns 409 `state_conflict`. The id goes into the
  erasure ledger first. A failed append returns 503 `store_unavailable` and deletes nothing. The mails of the
  registration go with it.
* `app:account:replay-erasures` deletes a registration that a restored backup brought back.
* While the customer area is off, list and deletion still answer; trash and restore are 404. With Customers off all
  four are 404.

"Delete module data" of Customer area (`/api/admin/modules/customer_account/data`) counts the registrations in every
state under `registrations` and deletes them, pending ones included, also with Customers and the customer area off.

Permanent deletion of a customer, here or with the module data, deletes the registrations of every person's address in the same
transaction, each with its own entry in the erasure ledger.

"Delete module data" of Customers and the privacy probe count these customers under `people` beside the accounts
of today, whatever the availability of the customer area. Without such a customer the key is left out.

### Contact details

A contact detail is an e-mail address or a telephone, mobile or fax number with an optional `label` of at most 60
characters. It belongs to the customer (`personId: null`) or to one of its persons, and whose it is never changes. An
e-mail value follows the rule of a person's address, a number that of a postal telephone. The list answers `items`,
`total`, `max` (100) and `version`; each item has `id`, `personId`, `kind`, `value`, `label`, `source`, `sharedAt`,
`createdAt` and `updatedAt`. The 101st across all owners is 422 `validation` with `contacts` / `limit`, a person or a detail of
another customer 404. A change hides the detail from the customer until it is shared again. A contact detail signs
nobody in, receives no mail and never says who a customer is.

`contacts` of a new customer is a list of at most five `{kind, value, label?}`, stored with the customer in one step:
the company's for a company, else the person's. A violation names `contacts.0.value`. With `share` true an invitation
shows them with the rest of the form.

The signed-in person has `GET` and `POST /api/customer/contacts` and `PATCH` and `DELETE /api/customer/contacts/{id}`.
They see their own details and the customer's, and of those what they entered or staff shared. Each item is `{id, of,
kind, value, label}` with `of` `person` or `customer`; an add names `of`. `version` is a number over what they see.

The security log names `customer_contact_added`, `customer_contact_changed` and `customer_contact_removed` with
`actorId`, `customerId` and `contactId` (for an add, the id of the new detail). A write refused with 401, 409, 422 or 400
is logged with `result: failure` and its `reason`, also when the body is refused before anything is read; a 404 for an
unknown id and a refusal by a right or a limiter are not. A line never holds a value.

### Records with the same e-mail address

Subscribers, contact requests and comments are matched to a customer by the normalized address of a person when they are
read. No link is stored and nothing is merged.

`GET /{id}/related` answers `items`, one group `{address, member, items}` for each address of a person and each contact detail of
the kind `email` that holds something. Pass the person or contact ID `member` with `customer` to restrict the list to that address. An entry is `{kind, count, view}`: `subscriber` (`view` is the state of the
subscription), `enquiry` (`view` is `open`, `done`, `spam` or `all`), `comment` (`view` is `all`; only comments that wait or are
published are counted, as "All" of the comment list shows no spam) and `customer`, when more than one customer outside the
trash has the address; it counts every one of them, this one included, and needs `customers.read` only. `view` names the
view of that area's list which holds records. `count` is exact up to 99; 100 means more. An area is left out, without any
sign, when it holds nothing, when the viewer lacks its read permission (`newsletter.subscribers.read`, `contact.read`,
`comments.read`) or while its module is off. A customer in the trash answers 404.

`GET /for-record/{kind}/{id}` answers `{customer: {id, label}}` for a record of these areas; the address can be the one of any
person, and `label` is the `name` of the customer. The member is absent when there is no such customer, the customer or the record is in the trash, the
viewer may not read the area or its module is off.

Records in the trash never count. Only comments of visitors match; a comment written while signed in belongs to its
account. A build-out adds no area of its own here yet.

### Address book and sharing

The postal fields are `firstName`, `lastName`, `company`, `street`, `line2`, `postalCode`, `city`, `region`,
`country` and `phone`; `street`, `city`, `country` and one of `company` and `lastName` are required, `postalCode` only for a
country whose format is known (rules: [plan 31, 8.3](../../plan/30-features/31-identity.md#83-address-book)). The list answers
`items`, `total`, `max`, `shareMax` and `version`, unpaged; each item adds `id`, `isDefaultBilling`, `isDefaultShipping`,
`source`, `sharedAt`, `createdAt` and `updatedAt`. An add answers 201 with `{id, version}`, a change and a default
200 with the same, a removal 204. A stale `version` is 409 `version_conflict`, an address of another customer 404,
the fifty-first address 422 `validation` with `addresses` / `too_many`. A trashed customer is read and not written.

**Share.** Staff name what the dialog showed: `personIds` for the names of persons, `company` for kind, company name and VAT
id, `addressIds` for addresses and `contactIds` for contact details, at least one of them, with the `revision` of the
customer. All members are required; an empty list and `false` name nothing. What belongs to a person, their name and their
contact details, is shown to that person only; what belongs to the customer, the company data, the addresses and the
customer's own contact details, to every person of the customer. Each list names at most 1,000 ids and the body limit is
65,536 bytes; an object where a list belongs is 422. A stale revision is 409, also when a named address is gone meanwhile;
a person, an address or a contact detail of another customer is 404.
What the customer entered or already sees stays as it is. The answer is the customer. A later staff edit of an item,
and a new e-mail address for every item, withdraws the sharing.

The security log names `customer_address_added`, `customer_address_changed`, `customer_address_removed`,
`customer_address_default` and `customer_data_shared` with `actorId`, `customerId` and the address ids (`defaultFor`
when an added address takes a default; `personIds` and `company` for a share), refused writes with `result: failure` and a `reason`; never a postal value.
