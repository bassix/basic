# Project content sets

For the first set, navigation decisions, production-mode loading, backups and tests, follow the [build-out guide](../build-out-guide.md#content-sets); this section defines the format.

The set format is unchanged under the opt-in `APP_CONTENT_MODEL=v4`: pages/posts/listings are written through the new model, while project `x-…` blocks use the registered project catalogue and retain object-valued `shared` fields and stable block IDs. Content translations and navigation labels can use the build-out's enabled languages. A build-out with its own home route sets `home: null` and uses `hideSeeded: ["home", "blog"]`, adding a builtin `home` entry only if a visible Home menu item is wanted; the seeded Home and empty Blog give way without deletion, and the project start route owns the language root when no public Page does. See [the v4 mapping](../content-model-v4.md) for details. To show one page twice, use distinct entry IDs with the same `content` value. The first placement in header then footer order owns the page. Later entries link to it. Supply `labels` for custom menu text or omit them to use the published title.

A build-out that overrides the navigation seeder’s `$defaults` gets those entries under v4, without a seeded Home Page or Blog Listing.

A build-out reproduces its own content from data, not code: a folder `fixtures/project/<set>/` (a build-out path, so it is yours) that the starter's loader reads exactly like its demo sets. The loader lives in the starter (`backend/src/Core/Fixtures/`, command `app:fixtures`); nothing in `backend/src/Project/` is needed and a starter update brings loader fixes.

For load, overwrite and reset commands in the selected runtime, follow [Build, load and verify](../build-out-guide.md#build-load-and-verify) and its operations reference.

**Where sets are found.** `fixtures/project/<name>/set.json` first, then `fixtures/demo/<name>/set.json` (the starter's `web-agency`). A project set wins over a starter set of the same name (a note says so), so a later starter set never breaks a build-out; give the set a different name to use both. A name is lower-case letters, digits and hyphens; `demo` is reserved for the blog demo (`make fixtures ARGS=demo`) and refused for sets. Media references (`image`, gallery ids) are plain names resolved to `media/<name>.webp|jpg|jpeg` inside the set; paths, `..` and symbolic links are refused before anything is imported. In production images both folders are copied (`docker/php/Dockerfile`). The names `demo` and `qa-volume-v1` are reserved: the loader does not find a set of that name.

**Format** (details of every field in [operations](../operations.md#load-a-demo-set)):

```text
fixtures/project/acme-shop/
  set.json                   name (= folder), receipt, contents, terms, header, footer, gallery, home, hideSeeded, operator, settings
  lists.json                 optional newsletter lists: {lists: [{id, names, public, key?}]} (no descriptions)
  activity.json              optional contact, mail and newsletter history
  campaigns.json             optional newsletter campaigns
  customers.json             optional customers with persons, contact details, addresses, accounts and registrations (see below)
  content/<id>.<locale>.md   one line of JSON front matter (title, slug, excerpt, imageAlt), then the Markdown body
  content/<id>.blocks.json   optional page blocks; v4 also accepts post blocks (see below)
  media/<name>.jpg.json      optional metadata beside the image, including its extension
  media/<name>.webp|jpg      the image of a content, or a gallery image used by {{media:<name>}}
```

**File checks before import.** Omit an optional file or member to use its default. A present member must have the declared type. Use `[]` for an empty list and `{}` for an empty object. Neither `null` nor an object with numbered keys stands for a list. A type error names the file and member. A malformed file stops the load before rows or receipts change, even with `--overwrite`. The loader rejects unknown fields in the manifest, navigation, blocks, Markdown front matter, media metadata, activity records and campaign records. This prevents a misspelling from clearing data on overwrite. Image generators may add their own fields at the root of a media sidecar.

| File                                         | Expected JSON                                                                                                                                                                                                                                                                                                                                               |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `set.json`                                   | An object. `contents`, `header`, `footer`, nested `children`, `gallery` and `archives` are lists of objects. `hideSeeded` and the category and tag keys on a content are lists of strings. `terms`, its two maps, `operator` and `settings` are objects. Operator recipients and representatives are lists. `home: null` still clears the home designation. |
| `activity.json`                              | An object with only the following sections. Each of `contacts`, `mails`, `lists`, `subscribers` and `segments` is an optional list of up to 50 objects. A contact reply is an object. A subscriber’s `lists` is a list of IDs.                                                                                                                              |
| `campaigns.json`                             | A list of up to four objects. Each campaign has a `content` object with one object per language. Optional `deliveries` is a list of up to 20 delivery states.                                                                                                                                                                                               |
| `lists.json`                                 | An object with a `lists` list of objects. Each `names` object maps languages to text.                                                                                                                                                                                                                                                                       |
| `customers.json`                             | An object with optional lists of customer and registration objects. The nested lists follow the same rule, as described below.                                                                                                                                                                                                                              |
| `content/<id>.<locale>.md`                   | The front matter is an object with text fields.                                                                                                                                                                                                                                                                                                             |
| `content/<id>.blocks.json`                   | A list of block objects. `shared` and `translations` are objects. Each translation is an object and `omittedIn` is a list of languages. Shared and translated lists such as `categories` and `cards` contain objects. Each field in an item holds a string.                                                                                                 |
| Image sidecar such as `media/photo.jpg.json` | An object. Its `metadata` object can hold `alt`, `title` and `caption` objects that map languages to text.                                                                                                                                                                                                                                                  |

**Backup before import.** Even a database with only a subscriber, campaign, mail record, comment or daily visit count requires a backup. Saved site settings also require a backup, even with only the initial administrator. This also covers contact history and attachments, customers, pending registrations, operator records, newsletter memberships, consent and erasures. The check runs even for inactive modules. If the backup fails, the import stops. Neither `--force` nor `--overwrite` bypasses this check.

**Blog terms.** Optional `terms` in `set.json` has optional `categories` and `tags` maps from term keys to names. A term needs at least one name, and each name must be non-blank and at most 100 characters. A language-keyed object can use any subset of the supported languages, for example `"terms": {"tags": {"guide": {"de": "Anleitung"}}}`. Legacy lists of seven names use `BlogContent::LOCALES` order (`en`, `de`, `pl`, `fr`, `es`, `nl`, `it`). A shorter positional list must provide one name per language represented by the set's content files, in that same order. The loader leaves omitted translations absent and derives slugs from the supplied names in each language.

Contents refer to term keys in `categories` and `tags`. An unknown key stops loading before changes. Either map may be empty (`{}`; a list `[]` is refused), and a post may have neither categories nor tags. Post bodies use the [Markdown and media syntax](../blog-body-media.md).

For v3 Markdown bodies, preflight reserves 196 bytes for each bare `{{document:<name>}}` because the public name can change before release. A body over 262144 bytes with that allowance stops the load before any rows or receipts change. A Markdown link target uses the shorter `media:<id>` form. Placeholders in code stay as written.

**Newsletter lists.** Optional `lists.json` declares up to ten lists; [project set rules](../../fixtures/project/README.md) define the item shape and keys. Existing UUIDs or keys are skipped even with `--overwrite`, preserving names, visibility and memberships; a ready mail account makes public lists available for sign-up.

**Customers (#2868).** Optional `customers.json` brings the customer base of a site: customers, their persons, contact details and addresses, the accounts of the persons, and registrations that wait beside them. A set without the file loads as before.

```json
{
  "customers": [
    {
      "id": "radwerk",
      "kind": "company",
      "companyName": "Radwerk Speichenhof GmbH",
      "vatId": "DE161803397",
      "shared": true,
      "daysAgo": 455,
      "persons": [
        {
          "email": "deniz@radwerk.example",
          "firstName": "Deniz",
          "lastName": "Arslan",
          "locale": "de",
          "shared": true,
          "account": { "state": "active", "daysAgo": 452, "acceptedDaysAgo": 449, "lastLoginDaysAgo": 5 },
          "contacts": [{ "kind": "mobile", "value": "+49 171 39200 05", "shared": true }]
        }
      ],
      "contacts": [{ "kind": "phone", "value": "+49 221 4710 107", "label": "Laden" }],
      "addresses": [
        {
          "id": "shop",
          "company": "Radwerk Speichenhof GmbH",
          "street": "Neusser Straße 244",
          "postalCode": "50733",
          "city": "Köln",
          "country": "DE",
          "defaultFor": ["billing", "shipping"]
        }
      ]
    }
  ],
  "registrations": [{ "id": "nele", "email": "nele@example.com", "firstName": "Nele", "locale": "de", "state": "pending", "daysAgo": 2 }]
}
```

- A customer has an `id` (small letters, digits and hyphens), a `kind` and `daysAgo`, the whole days since it was created. `trashedDaysAgo` puts it into the trash. A private customer (`person`) has exactly one person and neither `companyName` nor `vatId`. A `company` has a name, may have a VAT id and has no, one or several persons; the first is the main person. Keep up to 50 people per company. Each may have a `function` of up to 100 characters. A company with several people cannot open accounts through a set. Any person may omit `email` when they have a `lastName` because staff know somebody by name and telephone only. Such a person has no `account`. Kind, company name, VAT id, names and languages go through the same rules as the input of staff.
- `entered` says who entered something, `staff` (the default) or `customer`. `shared: true` shows the customer what staff entered. On a company both speak of kind, name and VAT id, on a person of the name, and on a contact detail or an address of that row. A private customer takes them from its person.
- `account` of a person has the `state` `invited`, `active` or `deactivated`, the last with `from`: `invited` or `active`. `daysAgo` is the day of the invitation; without `acceptedDaysAgo` an account that was active came from a registration on that day. `lastLoginDaysAgo` is the last sign-in. `mail` says what became of the mail of an invitation nobody accepted, `accepted` (the default) or `failed`. An invitation older than two days has expired, and a deactivation took the invitation back. A customer in the trash has no open invitation.
- A contact detail has the `kind` `email`, `phone`, `mobile` or `fax`, a `value` and an optional `label` of at most 60 characters. It goes through the rules of the contact form of the administration: a number has digits, spaces, brackets and hyphens, and may begin with a plus. Those under a person belong to that person, and a customer has at most 100 including those of its persons.
- An address has an `id` and the fields of the address form: `firstName`, `lastName`, `company`, `street`, `line2`, `postalCode`, `city`, `region`, `country` and `phone`. `defaultFor` names `billing`, `shipping` or both, each once for a customer.
- A registration has an `id`, an `email`, an optional name, a `locale`, `daysAgo` and the `state` `pending`, `expired` or `trash`.

Every e-mail address is in small letters and under `example.org`, `example.com`, `example.net`, `example.invalid` or a name that ends in `.example`, so no mail of the site ever reaches somebody. Loading sends nothing. No account gets a password, and no invitation and no registration gets a link that somebody holds. An address of a person belongs to one person over all customers: the loader refuses a set whose address a customer outside the set has, before it writes. It also refuses an address that nobody of the set holds yet and with which somebody else registered, in another set or as a visitor of the site: the set does not take it from them.

A telephone number of the set `web-agency` rings nowhere. Germany and France reserve numbers for film and television, and every German and French number of the set is one of them, whatever town the customer lives in: a company in Dormagen has a number of the range of Cologne. The other countries of the set have no such range, so their numbers begin the subscriber part with `000`, which nobody is given. A test holds the set to this by the country code. Do the same in a project set.

A mistake names the entry and the field and never the value: `Invalid customers.json: customer 3 "radwerk", vatId (vat_format).` An entry of a list that is no object is named by its place: `Invalid customers.json: customer 3 "radwerk", persons[1] is not an object.` The root of the file is an object, and `customers`, `registrations`, `persons`, `contacts`, `addresses` and `defaultFor` are lists. A member that stands in the file and is something else, `null` included, is a mistake and never an empty list: the loader would otherwise take away what the set brought before. A set that has no customers any more says so with empty lists or leaves the file out.

The installation assigns customer numbers, including for QA records. A replacement keeps the same owner’s number and history. After permanent deletion even a recreated fixture gets a new number. The set owns its customers and registrations by receipts. A second run without `--overwrite` finds the set loaded and changes nothing, whatever staff did with its customers since. A customer that left the file goes at the next load with everything every module keeps for its persons, like the permanent deletion in the administration, with one difference: a registration with the address of a person stays, because somebody else made it. The set takes away only the registrations it brought. The rows are loaded whether the module `customer_account` is available or not; the administration shows them where it is.

`--overwrite` takes away everything the set owns and writes the file again, with the same ids. So it restores a customer that staff changed, moved to the trash or deleted for good, and it undoes what staff added to a customer of the set: a further person, a contact detail, an address. An e-mail address that staff moved from one customer of the set to another goes back. A customer that got another `id` in the file is an old customer leaving and a new one coming, and the new one may keep the address. A customer made by hand stays as it is. If it holds an address of the file, the overwrite stops before it writes and names the entry; give the customer another address or take the entry out of the file.

One thing to know after a restore from a backup: a customer of the set that staff deleted for good, or a person of a company that staff deleted, stands in the erasure log of the accounts. `--overwrite` brings both back under the same ids, and the next `app:account:replay-erasures` takes them away again. Run the overwrite after the replay then.

**Complete operator records (#2002).** If `set.json` declares `operator`, it must be an object containing the complete intended operator record, including internal mail routing and hosting details. It is never merged with the stored operator. Missing or empty required fields refuse the whole load before any set data is written; the error lists every required field that is missing, including conditional duties for the declared legal form and offering. Invalid values also refuse the load and name fields without printing their values. The same [validation matrix](../../backend/config/operator-rules.yaml) applies as in the admin editor. See the [complete fictional example](../../fixtures/demo/web-agency/set.json).

This is a breaking change for existing build-out sets: complete their records before loading them after the update, following the [upgrade note](../../UPGRADING.md#complete-operator-records-in-content-sets-2002). Both conformance profiles and their E2E content sets use the [shared complete operator record](../../bin/build-out-conformance/operator.json); `SetOperatorExamplesTest` validates it and shipped sets with the loader's strict rule in ordinary PR CI.

Optional fields left out of that object are cleared (nullable fields to `null`, lists to `[]`); one load-report line names only keys that had a nonempty value before the load. This includes previous demo phone numbers, legal details and developer credit. Creating a missing operator reports no cleared keys. Omitting the entire `operator` member preserves the stored record; `operator: {}` refuses with the missing required keys, and `null` or a list is invalid. The first load replaces a missing or seeded-demo operator. A non-demo operator is preserved with a report line until explicit `--overwrite`; an ordinary second load changes nothing. Both content models follow these rules.

Other set-owned records (pages, posts, structure, taxonomy, media metadata, campaigns and activity) are constructed from their declared data and format defaults, with required data validated; optional values are never merged over an older record. Media overwrites clear omitted title/caption/alt translations and return an image with no declared folder to the library root; the report names only cleared fields and language keys that had nonempty values before the load. New media reports no cleared keys. Content `imageAlt` remains the alt fallback; v4 also derives default alt text from the current title or file name, never previous metadata. Existing newsletter lists are explicitly skipped as described above. `settings` below is a preference selection, not a complete Settings record: its declared-key contract deliberately preserves unrelated operational preferences.

**Refusal and recovery (#2002).** Both writers refuse validation failures in the operator record, set records, references to missing targets and media before their first write, including navigation seeding. Media validation includes the importer's storage reserve and processing capacity checks. When the media directory does not exist yet, free space is measured on its nearest existing ancestor without creating storage. If measurement fails, the console refusal names the configured and checked paths rather than labelling the media invalid. An invalid set leaves database rows and the media store unchanged. The write-side checks have these preflight counterparts:

| Write-side validation                                                           | Preflight before either writer changes data                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Operator replacement and content settings                                       | `DemoSetOperator::validate` uses the complete operator rules; `DemoSetSettings::read` checks keys/types and the loader applies mutators to a detached settings copy. Required site settings must exist.                                                                                                                                                                                                                                                                                                                                                                                                            |
| Content, translations, visibility periods, taxonomy and navigation constructors | The reader checks required keys, states, references and language shapes; `assertRecords`/`assertTerms` and the v4 `plan` construct the actual records before writing. Unknown content targets are refused. v4 refuses taxonomy on non-post pages.                                                                                                                                                                                                                                                                                                                                                                  |
| Block type, version, fields, limits, IDs and ownership                          | `assertBlocks`/`blocksForModel` use the real block validator before import, check ID reuse across contents and allow only the set's media/page placeholders. Page targets must have a placement that will actually be written, including v4 language filtering. v4 constructs each `Content` and checks publication completeness through the same `PublicBlocks::hasContent` rule as publication. Its console-only `ContentStore::saveForSet` defers existence of these preflighted pages until structure creation; ordinary editor saves still require existing pages, and both entry points require ready media. |
| Tree insertion targets and addresses                                            | The legacy plan and route projection check structure, IDs, parents, slugs and reserved/taken paths. v4 simulates each planned tree and checks both its initial and home-address plans, foreign use and occupied seed pages.                                                                                                                                                                                                                                                                                                                                                                                        |
| Media import, conversion and metadata                                           | `DemoMediaPreflight` checks every file with the real type/size checks and bounded full decoder, every archive with `DocumentCheck`, and all metadata including front-matter alt fallbacks. Preflight and both importers use `MediaCapacity::check` for the storage reserve plus image-processing or document capacity.                                                                                                                                                                                                                                                                                             |
| Media folders, keys, replacement and release                                    | Preflight validates normalized folder names, capacity, depth and existing tree positions; `assertKeysFree` checks generated key lengths, declarations, hashes, ownership, foreign use and trashed assets. Release eligibility follows validated conversion and current metadata, with the importer's filename/title defaults.                                                                                                                                                                                                                                                                                      |
| Customers, persons, contact details, addresses, accounts and registrations      | `SetCustomers::read` checks the form of every entry and takes kind, company, VAT id and persons through `PersonInput` and every contact detail through `ContactInput`; `CustomerSection::validate` takes every address through `AddressInput`. Before an import that writes it refuses an address of a person or a registration that a customer outside the set has, and an address of a person with which somebody outside the set registered; a run that finds the set loaded checks the file only.                                                                                                              |
| Activity and newsletter records                                                 | The reader validates states, text, lists, memberships and campaign languages; `DemoActivity::validate` constructs the same historical records and checks generated list-key lengths and subscriber/list natural-key conflicts. Declared `lists.json` records retain their explicit skip-by-ID/key rule.                                                                                                                                                                                                                                                                                                            |

Replacement writes the target first and prunes obsolete owned records last (#2017). Matching set IDs keep their page, content and placement identities. Stored `{{page:…}}` links keep pointing to those pages; operator children stay below retained parents throughout the load. A new page takes over an obsolete page's address only after it can be served in that language. Both writers retain a live predecessor, its content and required ancestors through pruning while a draft, scheduled or otherwise not yet publicly readable successor shares its address; a later overwrite prunes them after public cutover. Both writers refuse before any write when a foreign page uses the set's content. Children of an obsolete node move up only when that node is pruned. Parent renaming, moves and child promotion record former public addresses in the same tree transaction, so operator-child links redirect after interruption and retry. Changed media is prepared and released before its key switches; previous bytes stay available to stored content, and unused superseded media moves to trash after the content writes. Unrelated unkeyed media is preserved.

The legacy prune holds the shared route scope through its separate tree and content transactions.
Each transaction rechecks foreign use after taking its route fence and before mutating data.
If an editor attached a foreign page after preflight, pruning refuses and preserves that association;
completed earlier load stages may already be visible.
Legacy taxonomy pruning takes the same route and media locks as editorial assignments before its single category-tree
transaction and usage check; a committed foreign assignment retains the obsolete term.
Trusted v4 overwrites may replace the future release date of a retained scheduled or published language.
They still validate the future date, fingerprint, content and media and write fresh snapshots; editorial transitions
remain unchanged.

This is not a transaction across the whole set: [the tree contract](../trees.md#concurrency-and-failures) remains one tree per transaction, and completed updates may already be visible. A failure before pruning retains previous page records and foreign-child placements. Ownership checkpoints retain both target and obsolete identities until pruning completes, including when a later manifest drops a record. Historical v3 records omitted before ownership tracking was introduced cannot be identified safely and are preserved. Storage can still become unavailable after preflight.

On a replacement failure, the error names the current part (which may be partial) and the completed parts that may already be committed. A completion receipt is written only after every part succeeds. After fixing the cause, rerun the **same set with `--overwrite`**: stable identities, media keys and durable ownership let the retry converge, including after a partially completed prune. An ordinary retry refuses an unfinished replacement instead of reporting it unchanged. Restoring a verified backup into an isolated stack remains the way to recover the complete previous version. The stage-failure contracts in `SetOperatorTest` and `V4SetOperatorTest` cover stored page links, operator children, address reuse and retry; their media preparation test proves old bytes and keys survive a failed import. `testStorageReserveRefusesImageAndArchiveBeforeAnyWrite` proves low-storage refusal preserves rows and files.

**Publication dates.** A content entry may use `"publishedAt": "2026-12-02"` instead of `daysAgo`.
Dates mean midnight UTC; a timestamp must include seconds and a timezone, for example
`"2026-12-02T09:30:00+01:00"`. Invalid calendar dates and relative expressions are refused before writes.
When both fields are supplied, `publishedAt` takes precedence. Both writers and listing membership order use
the resolved date. Public post listings, feeds and default admin Posts views order by publication instant descending, then ID descending when instants are equal. Missing publication dates sort last in admin; an explicit sort remains in force. Drafts remain drafts, and future v4 dates use the existing scheduled publication flow.

**V4 listing lead.** A listing node accepts an optional language-keyed `excerpt`, for example
`"excerpt": {"de": "Neuigkeiten aus dem Studio", "en": "News from the studio"}`. The v4 writer validates it through
`PageTranslation` and the public listing returns it as `excerpt`. V3 gains no public fields and ignores this option.

**Content settings (#1544).** An optional flat `settings` object in `set.json` declares these preferences from Settings › Contact and legal and Settings › Identity:

| Key                       | Value                         | Purpose                                                                                    |
| ------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------ |
| `contactConfirmation`     | boolean                       | Choose whether the visitor receives a contact confirmation.                                |
| `contactNotifyOperator`   | boolean                       | Choose whether contact submissions notify the operator, without declaring a recipient.     |
| `legalTerms`              | boolean                       | Choose whether the website offers its terms document. Supply the legal content separately. |
| `legalShowTemplateNotice` | boolean                       | Choose whether legal pages show the template notice.                                       |
| `accountHeaderLink`       | boolean                       | Choose whether the website header shows the account entry; it does not activate a module.  |
| `cookieNoticeEnabled`     | boolean                       | Enable the existing cookie notice; notice text remains operator-owned.                     |
| `fontPreset`              | `null`, `"system"`, `"serif"` | Choose the existing typeface preset; `null` uses the design tokens.                        |

For example: `"settings": {"contactConfirmation": true, "legalShowTemplateNotice": false, "fontPreset": null}`. The first load (including after `--fresh`) and `--overwrite` apply only declared keys in both content models. A normal second load preserves operator edits. An absent `settings` member or an empty object preserves all preferences. The shared set reader rejects an unknown key, a wrong type or an invalid enum before loading any records; the error names the set, key and allowed keys without echoing the submitted value. Addresses, mail accounts, secrets, locale lists, module state, security, budgets, retention numbers and other settings are forbidden. The legacy `blogView` field is excluded because these Settings areas no longer offer it.

**v3.1.2 upgrade.** Apply the core migration before using developer credit: eight nullable operator columns leave existing installations with an empty group. Build-outs may seed flat `developer*` keys in `set.json` → `operator`; the normal seeded-demo/overwrite policy remains. `GET /api/operator` adds nullable `developer`; a company enables the eight-field allowlist, including masked business phone/e-mail decoded after hydration. The footer credit and final imprint section share this projection. Sets without `lists.json` are unchanged; add it before a fresh load to recreate the public list reproducibly.

**Blocks.** A page may carry structured blocks in `content/<id>.blocks.json`, next to or instead of its Markdown body (the `.md` file still gives title, slug and excerpt; with blocks its body may be empty). The file is a JSON list in the shape the pages API stores (`type`, optional `id`, `shared`, `translations` per language, `omittedIn`), so a language gets its own texts or leaves a block out, as in the admin. A block without `id` gets a stable one derived from the set. A `page` field takes only `{{page:<content id>}}`, the managed Page of a content of the same set (its Pages are created after the blocks, so the id is not checked for existence during the import; an unknown content id or a literal Page id stops the load before anything changes), and it is resolved per language like any Page. A `media` field takes only `{{media:<name>}}` of the set's own images (resolved to the imported image, like in a body); a literal library ID is refused before anything changes, so when copying blocks from the pages API replace every media ID with a `{{media:<name>}}`. The loader validates every block against the registered catalog before anything is changed: an unknown type (a build-out `x-<name>` type must be registered, see [Block types](block-types.md)), an unknown field or a value outside its limit stops the load with the type or field path and nothing is written. `--overwrite` restores the set's own pages (body and blocks), so editor edits on those pages are lost, as for bodies (see [operations](../operations.md#load-a-demo-set)); pages and blocks an editor created are never touched. Public output goes through the existing block allowlist (`PagePublic`).

Under content model v4, posts accept the same block files and validation as pages. V3 still refuses structured post
blocks before changing records. SVG remains unavailable in post bodies and the media library; a project supplies
reviewed illustrations as project assets or components.

```json
[
  { "type": "x-hero", "shared": { "variant": "dark", "image": "{{media:start}}" }, "translations": { "de": { "heading": "Willkommen" }, "en": { "heading": "Welcome" } } },
  { "type": "text", "translations": { "de": { "body": "Ein **Absatz**." }, "en": { "body": "A **paragraph**." } }, "omittedIn": [] }
]
```

```json
{
  "name": "acme-shop",
  "receipt": "project-acme-shop-v1",
  "home": "start",
  "hideSeeded": ["home", "blog"],
  "contents": [
    { "id": "start", "kind": "page", "status": "published", "daysAgo": 0, "image": "start", "folder": "Start" },
    { "id": "ueber-uns", "kind": "page", "status": "published", "daysAgo": 0, "image": null }
  ],
  "header": [
    { "id": "start", "type": "page", "content": "start", "labels": { "de": "Start", "en": "Home" } },
    { "id": "about", "type": "page", "content": "ueber-uns", "labels": { "de": "Über uns", "en": "About us" } }
  ],
  "footer": []
}
```

The `receipt` is `project-<something>` (a starter set uses `demo-`) and must be unique per set; it marks the set as loaded.

**Home page.** `"home": "<content id>"` names the page that `/<language>` shows (stored as `settings.home_page_id`). The content must be a published `page` and must be placed in the `header` or `footer` (a Page exists only where the structure places it), otherwise the load stops before anything changes. Without `home` the site home stays as it is; `"home": null` clears the designation when the set is loaded with `--overwrite` (#1181). `--overwrite` (and `--fresh`) sets the home page of the set again, discarding a home page chosen since. The setting is changed by a set load or by `app:settings:home`; choosing it in the admin is a separate feature (not part of this release).

**Moving from a managed home to a project home code page.** A build-out that replaces its managed start page by a project home code page must clear the designation on an existing database, otherwise `/api/site` keeps returning the old `home.paths` and `/<language>` keeps showing the old page. Run `bin/docker-exec.sh php bin/console app:settings:home --dry-run --clear` to see the change, then without `--dry-run` (take a database backup first). The alternative is `"home": null` in the set plus `--overwrite`. `app:settings:home` without options prints the current designation. A fresh installation needs nothing.

**Update note for build-outs.** The loader moved from `backend/src/Project/Demo/` (a build-out path) to `backend/src/Core/Fixtures/` (namespace `App\Core\Fixtures`). After `bin/starter-update.sh`, delete a leftover `backend/src/Project/Demo/` with `git rm -r backend/src/Project/Demo`; until then it is ignored (the starter's service config excludes that folder), so there is no duplicate service or command. Own code that imported `App\Project\Demo\...` must change to `App\Core\Fixtures\...`. Guards: `backend/tests/Integration/Fixtures/SetDemoTest.php`, `bin/tests/demo.test.sh`.
