# Image import pipeline and media administration (M1a/M1b)

Internal callers inject `App\Core\Media\Application\ImportImage` and call
`import($localPath)`. The returned asset ID is queued on `media.bus` and the
Doctrine `media` queue. HTTP uploads use the same pipeline (M1a-2, #699).
The source must be a regular local JPEG, PNG or WebP with a matching extension.
A bounded private snapshot prevents changes to the source during conversion.
Header checks happen at import; full GD decoding happens in the isolated worker.
Invalid pixels or conversion errors leave the asset `failed`, with no derivatives.

Limits: 20 MiB, 40 million pixels, 8192 pixels per edge, 60 seconds per conversion,
512 MiB PHP child memory, 768 MiB container memory. Admission and processing keep
a 2 GiB disk reserve plus 160 MiB conversion headroom. The worker handles one
message at a time. Its parent kills timed-out children and removes work files;
after a container crash, redelivery removes the interrupted asset's work files.

Profile version 1 produces WebP at quality 80, widths 160 (thumbnail), 480, 960
and 1600, with no upscaling and duplicate widths removed. Alpha is preserved.
Only decoded pixels enter new files: EXIF, GPS, comments and appended polyglot
payloads are discarded. A decodable polyglot is safe to import because its source
is private and its payload never reaches a published file.

All variants are prepared under `var/media/private/work/<id>/`. One rename
publishes the complete directory under `public/<id>/v1-<source-sha256>/`, then
the asset becomes `ready`. A per-asset filesystem lock serializes duplicate
deliveries. Existing immutable directories are never overwritten. Originals stay
under `private/<id>/` (see "Readable originals"). nginx mounts only public/protected subdirectories,
permits generated WebP paths under `/media/`, and adds immutable caching and
`nosniff`; private originals, work files and PHP paths are not served.

Activation: apply `Version20261106000100` for the selected engine and run
`messenger:setup-transports`. Compose now selects `media-worker` (existing PHP
image; no dependency or image added). It joins only the existing `media-internal`
network (`internal: true`); MariaDB/PostgreSQL join that network in addition to
`internal`. PHP retains its original DB/queue network. The worker has a null mail
transport and consumes neither mail nor scheduler messages. Storage reuses the
existing `media` volume with `noexec,nosuid` and the SQLite `data` volume.
Rebuild the existing nginx image to activate the delivery configuration.
M1b needs no additional migration: `Version20261106000100` already contains
alt, title, key and version for MariaDB, PostgreSQL and SQLite. Deploy the updated
PHP application and scripts together, including `backend/bin/media-lock.php`.

## Import origin and processing results

After migration `Version20261228213300`, a module can call
`import($localPath, origin: 'project_gallery')`. Use the module id from the
manifest. It starts with a lowercase ASCII letter and contains up to 32
lowercase letters, digits or underscores. The origin is a historical label.
It grants no rights and does not depend on the module remaining active.
Old rows, calls without an origin and browser uploads have a null origin.
Rolling back drops only this label.

For each queued initial image conversion the worker records the final status
and queues `App\Core\Media\Application\MediaProcessed` in one Doctrine transaction.
The ordinary worker consumes it on `async` through `event.bus`. Register a handler
with `#[AsMessageHandler(bus: 'event.bus', fromTransport: 'async')]`. Its
`__invoke(MediaProcessed $event)` receives the asset `id`, `status` (`ready` or
`failed`) and nullable `origin`. Filter by origin and check that the receiving
module is active and still owns the reference. Handle repeated delivery safely.
A ready image still needs a separate public release.

The media worker sets MESSENGER_TRANSPORT_DSN to `doctrine://default`.
Keep the ordinary worker on the same transport and application database.
If the status write, dispatch or commit fails, Messenger retries the job at
most twice. A rollback leaves the asset in `processing` and removes the queued
result. Redelivery skips an asset that already finished. If both retries
fail, the worker separately marks the image as failed (`result_unavailable`)
so staff can retry with the retained original. This marker sends no event.
If the database also refuses the marker, the image stays in `processing`
and the worker logs an error. After restoring the queue, retry the original
`ProcessMedia` message from the failed transport. It can still deliver the
result unless staff already started regeneration.

Rejected imports, deleted assets that never finish conversion, synchronous
fixtures, document uploads and regeneration do not produce this event.

## Admin API

All responses use `Cache-Control: no-store`. The profiles Administration and Editorial
have exactly `media.read`, `media.upload`, `media.update`, `media.publish` and
`media.delete`, so both can also release images to the public. Other profiles
receive 403 with no media data, anonymous readers 401. HTTP upload admission
and its POST operation are described below.

- `GET /api/admin/media?q=&page=1&limit=20` returns `{items,total,page,pages}`. With `containing=<id>`
  it answers the page where this file stands in the order; a file that the filters leave out is not on it.
  Search matches key, alt and title case-insensitively across all languages.
  Page starts at 1; limit is 1–100; q is at most 200 characters. Localized JSON
  search streams records in descending ID order to remain portable across engines;
  result memory is bounded, but search time grows with the library.
- `GET /api/admin/media/{id}` returns id, kind, width, height, variants
  (name, mime, width, height, bytes, url), alt, title, version, nullable key,
  read only nullable `origin` (also on list items) and
  status (`processing`, `ready`, `failed`). Failed items expose only a safe
  translatable `error.code`. No original, hash or filesystem path is returned.
- `PATCH /api/admin/media/{id}` requires `application/merge-patch+json` and a
  positive integer version. alt/title are objects keyed by en/de/pl/fr/es/nl/it;
  present languages replace, null removes, absent languages remain. Text is at
  most 500 characters without control characters. Optional key is null or a
  unique 1–100 character lowercase identifier (`[a-z0-9][a-z0-9_-]*`). Unknown
  members are refused. A change increments version; a no-op preserves it.
  A stale version returns 409 with `code: version_conflict` and changes nothing.
- `GET /api/admin/media/{id}/usages` returns `{items:[{type,id,label}]}`.
  Modules implement `MediaUsageProvider`, automatically tagged `app.media_usage`.
  Blog teaser references, including drafts, already participate.
- `POST /api/admin/media/{id}/trash` moves a file to the trash, retains its metadata, folder, bytes and content
  references, and revokes public release. `POST /api/admin/media/{id}/restore` restores it to its folder, still protected.
  Both take the current `version`. Trashing a used file requires explicit confirmation with the current usage revision.
- `DELETE /api/admin/media/{id}` permanently removes a trashed file's row, all retained originals, variants, protected files and work
  files, returning 204. Active files return 409 `state_conflict`; move them to the trash first. This also applies to
  `bulk-delete` and the legacy `/bulk` delete. Used files return 409 `in_use` unless their current usage revision is
  explicitly confirmed. Per-file bulk trash and delete leave used files unchanged and report `in_use`.
- Trashed images retain their authenticated admin preview for operators with `media.read`. Public variants, by-key
  lookups, content previews and originals remain unavailable. The trash viewer is read-only and offers restore or purge.
  Folder deletion previews the entire subtree under media.delete: DELETE /api/admin/media-folders/{id}?version=N&preview=true
  returns folderCount (including the selected folder), assetCount (active files), usedCount and trashedCount, plus contentRevision
  and permission-filtered usage groups. Confirm once with recursive=true&confirm=true&contentRevision=….
  The server rechecks the tree, files and usages, trashes active files and detaches already trashed files, then removes folders
  children first in one transaction. Files are processed in chunks of 200, with no browser loop or permanent file removal.
  Stale confirmation returns 409 version_conflict without changes. Without recursive consent a nonempty folder returns
  409 folder_not_empty with counts. Detached files retain formerFolderName; restoring them uses the root and stays protected.

Metadata changes and deletion use the existing session and same-origin JSON
checks. They need the configured Origin; JSON media types force a CORS preflight.
These operations require no separate CSRF token or X-Requested-With header.
The multipart upload requires X-Requested-With as described below.

## Backup and restore

`bin/backup.sh` includes media records in the database dump and copies
`media/private/<id>/` (all retained originals and `record.json`), `private/tombstones/`, public and protected trees.
The legacy `private/original` tree remains supported. `private/work` and per-asset lock files
are excluded from both inventory and archive. SHA-256 manifest verification
still precedes archive publication.

The shared-volume Symfony `media-write` lock serializes import, metadata changes,
delete, pruning, Blog reference writes, publication and backup/restore (R-35-61). Conversion happens outside that
lock; only its publication and database status change hold it. The script lock
helper uses a bounded 15-minute stdin lease and fails closed when unavailable
or expired. Host-native backup locks the same mounted storage as the application;
container backup and restore acquire it through the target PHP container. The
shared exclusion probe rejects unsafe lock storage before workers or backups run;
development uses a separate Linux lock volume for admission, conversion and
regeneration locks ([storage arrangement](docker.md#media-lock-exclusion-in-development-1693)).

Restore note: use `bin/restore.sh` with an explicit isolated, empty target and
stop worker, scheduler and media-worker first. It restores records and media,
verifies file hashes, and restricts private file permissions. Work is rebuilt
on queue redelivery; it is never restored. The host and PHP container must access
the same local media and lock storage (the lock uses filesystem flock, not an NFS lease).

Security evidence: `ImageLimitsTest` covers size/pixel/edge limits (R-95-45);
`ImageConversionTest` covers content mismatch, decode failure, transparency,
polyglot stripping and child termination (R-95-40/42/43);
`MediaPipelineTest` covers private storage, queueing, atomic delivery, duplicate
delivery and failure cleanup (R-95-42/44);
`MediaIsolationTest` covers network, queue and mail isolation (R-95-43).
`bin/tests/nginx-edge.test.sh` guards the delivery prefix and headers (R-95-44).

## HTTP image upload (M1a-2)

`POST /api/admin/media` accepts one multipart field `file` (JPEG, PNG or WebP).
Send `Origin` matching the configured site origin and
`X-Requested-With: XMLHttpRequest`, with an active staff session. The mutation
listener checks headers before the body; the firewall and action guard check the
session and `media.upload` before the processor accesses files.
Only Administration and Editorial hold that action. Missing sessions or failed upload
gates return a generic 403 without data. Other mutations keep requiring JSON.
PHP and the edge server receive multipart data before application admission;
these guards prevent application reads, imports and conversion of refused files.

The response is 202 with the item in `processing` and a relative `Location` of
`/api/admin/media/{id}`. Poll that GET with `media.read` until `ready` or
`failed`. Failures contain a translatable `error.code` (`image_invalid` or
`disk_full`), never exception text. Both endpoints use `no-store`. Items expose
only the wire fields; originals, hashes as separate fields and filesystem paths
are never returned. Empty `alt` and `title` are locale maps serialized as JSON
objects; metadata editing uses the admin PATCH described above.

Admission returns 413 for over 20 MiB, 415 for mismatched or unsupported content,
422 for invalid dimensions or malformed uploads, and 507 when the existing
2 GiB reserve plus 160 MiB processing headroom cannot be retained. No asset or
queue message is created for these refusals. Decodable polyglots follow #687:
accepted privately, then re-encoded with appended payloads discarded.

The `media_upload` Symfony limiter reserves actual file bytes per account before
import: 2 GiB per fixed one-hour window, shared database storage and database
locks. Rejected imports spend their reserved quota too. Quota exhaustion returns
429 with `Retry-After`; lock or storage failures fail closed with 503
`store_unavailable`. While a backup runs, a request that writes media, a page or a
category waits five seconds and then answers 503 `storage_busy` with `Retry-After: 60`
(#2095); nothing was written, and the admin area says so in its language. Upload audit events contain only event, type, bytes and
result, with no filename, IP, account identifier or file content.

`MediaUploadTest` covers both permitted profiles, polling, polyglot stripping,
safe failure codes, body/file access traps at the gates, permission, quota,
forged proxy headers, disk admission, size, type, pixel and edge limits. The
quota store failure is covered by `UploadImagesTest`.

`MediaAdminTest` covers denied access, rejected mutations with unchanged record
and file snapshots, language merge, version conflicts, search and usage blocking
(R-95-35a/38/46). `bin/tests/media-restore.test.sh` runs a real SQLite/file round
trip through both scripts, with Docker/sign-in and the lock handshake stubbed;
it compares record and file hashes and proves work exclusion. `MediaWriteLockTest`
checks the actual Symfony lock handshake and release with Composer installed.
The scan hook of R-95-47 remains separate work.

Threats: an unauthorized account or foreign website could disclose or mutate
media, and stale editors could overwrite metadata or remove referenced files.
Action/origin guards, strict bounded input, safe field projections, version checks
and usage checks under the shared write lock prevent these requests from changing
records or files; the functional snapshots observe those side effects directly.

## Regenerating retained images

In the existing Media image details, staff with `media.update` can choose
**Regenerate previews** after saving or discarding metadata edits. This uses the
retained original, including images imported before profile v2. The original
bytes, identifier, folder, translations and references remain unchanged.
Apply `Version20261110030000` for the selected database engine and deploy the
application and media worker together. No dependency or additional worker is
needed.

`POST /api/admin/media/{id}/regenerate` accepts exactly `{"version": 1}` with
the current positive integer version, the normal staff session and same-origin
JSON mutation headers. It returns 202 with a separate `regeneration` state:
`queued`, `processing`, `succeeded` or `failed`, plus attempt count, safe error
code and a Unix `retryAt` timestamp. Omitted/null/non-integer versions and extra
fields are rejected; stale versions and an active generation return 409. The
existing item stays `ready` and keeps its usable previews during processing.
The UI polls this state, preserves unsaved edits and requires normal conflict
recovery when an intervening write changes their base version.

The worker verifies the original SHA-256 before and after conversion. It creates
only the fixed v2 WebP widths 160, 480, 960, 1600, 2560 and 3840, without upscaling,
using the existing limits. It verifies the complete staged set before an atomic
directory rename and current-profile switch under the shared media write lock.
A generation token fences obsolete jobs, including after deletion or a manual
retry. Existing v2 paths are immutable: identical bytes are reused; different
bytes fail with `profile_conflict` and leave the existing preview intact.

Conversion and disk-reserve failures receive at most three attempts, delayed by
one and five seconds. Regeneration messages also have bounded Messenger
redelivery for infrastructure errors. Initial imports only retry failed result dispatch.
An interrupted pending generation can be replaced after five minutes. The UI
then explains that processing may have stopped and enables a safe retry.
Retrying a failed, queued or processing replacement uses the submitted file
and the approval recorded at submission. A retry checks the release conditions
again and never grants new approval. Missing or changed bytes fail the retry
and leave the previous image available.
Previous originals stay private until pruning, whether the worker activates
a replacement immediately or release, withdrawal or trash activates it later.
Public variant files keep their existing addresses. After
restoring a missing/corrupt original or available storage, retry from image
details. Failure never hides the prior usable profile. No general storage repair,
automatic failed-transport replay or crash-recovery service is introduced;
interrupted staging is cleaned when that generation is redelivered, and deletion
removes all of the asset's staging and profile directories.

Regenerating previews without a pending or failed replacement never releases new bytes.
An existing public approval continues to
serve its exact older URLs and checksums until staff with `media.publish` choose
**Release regenerated previews**. **Revoke public preview** revokes historical
and current URLs, including conditional, HEAD and Range requests. Protected
previews and originals continue through authenticated, private/no-store delivery.
The largest derivative is 3840 pixels wide: a full-width 4K viewport at DPR 2 can
require more source pixels than this deliberate profile cap supplies.

## Speaking names in public addresses (#2596)

A released image with a name is addressed as `/media/{id}/{profile}/{name}-{width}.webp` and a released document as
`/media/{id}/{profile}/{name}.{pdf|tgz|zip}`, for example `team-2024-1600.webp` and `preisuebersicht.pdf`. A saved
picture and a downloaded document carry that name. The ID and the profile decide which bytes are served; the name never
does. Two media may have the same name.

- **The name** is the column `media_asset.public_name`: lower case letters a to z, digits and single hyphens, at most 80
  characters, and none of the names Windows cannot store (`con`, `nul`, `lpt1`); `MediaAddress::validName()` is the one
  check. `MediaPublicName::from()` makes a name from a text. A German text turns ä, ö, ü and ß into ae, oe, ue and ss; a
  text in another language loses the accent only (`pingüino` is `pinguino`), and a key follows the rule of the default
  language. Other scripts are transliterated. A typed file ending (`.pdf`, `.png`) is dropped, a name is cut at a word,
  and a name Windows cannot store gets the kind behind it (`con-document`).
- **No name is a valid state.** A medium without a name is public under the plain address it always had,
  `/media/{id}/{profile}/{width}.webp` and `/media/{id}/{profile}/document.{ext}`, and that address answers `200`. Every
  medium that was public before the upgrade is in this state, and so is one released by
  `app:media:release-inventory`.
- **Nothing is named unseen.** A name in an address reaches search engines and logs and cannot be taken back, so a name
  is given only where a person sees it before it is public. No release makes a name up: it stores the name its request
  carries, for a medium that has none, and that is the name the screen showed (`publicName` of
  `POST /api/admin/media/{id}/release`, `name` of an item of `bulk-release`, `name` of an entry of `releaseMedia` in a
  publication). A request without it names nothing, so a client that never saw a name leaves the medium public under
  its plain address. The name is checked like a typed one (`MediaPublicName::refusal()`): another form answers
  `publicName` / `invalid`, words the website would mask `publicName` / `contact_data`, in bulk `name_invalid` and
  `name_contact_data`, in a publication `releaseMedia` / `invalid`. A medium that has a name keeps it, so the right to
  release never renames. The upgrade names nothing, and `app:media:release-inventory` names nothing, because it shows
  no name before the release. A content set has no screen: where it gives no file name, its loader sends the name of
  the rule (`DemoMedia`).
- **Turning off Blog pauses scheduled posts.** The Pages scheduler checks Blog again before it publishes a
  selected post. While Blog is off, the schedule stays in place and the post releases no images. Once Blog is
  back on, the scheduler checks the original publisher's permissions again before publishing an overdue post.
- **A schedule keeps the names that were shown.** A page or post that is scheduled stores the names of its request in
  its plan, per medium (`release_plan.names`). When the schedule runs, an image without a name takes the one of the
  plan and nothing is derived: a title changed in between changes nothing. An image the plan has no name for goes
  public under its plain address, and so does every image of a plan from before names existed and one whose stored
  name is no name any more (`ReleaseMediaNames::planned()`). The library then shows it as public without a name, and
  "Assign names" names it. The publication of several drafts at once (#2421) shows no names and sends none, so its
  images are public under the plain address.
- **Which text the proposal takes.** An image takes the title if an editor wrote it, else the alt text, else the key, else
  `image`. A document takes its title, also the untouched one, else its key, else `document`. An alt text that only
  repeats the uploaded file name ranks behind every written text, in whatever language; the comparison is made on the
  names, so case, spaces, a typed ending and the dots of a title from before v3.2 make no text a written one. The
  untouched title of an image is never used. The default language is asked first, through title and alt text, then the other languages the site offers; a
  text in a language that is switched off is never used. No release writes a text (#2598), so the name comes from the
  texts as an editor left them. A new title, another default language, a replaced file and a withdrawal keep the name.
- **No contact data.** What the website masks in a text, an e-mail address or a telephone number (R-95-05a), is left
  out of a name by the same function, `ContentContacts::omit()`. The alt text of a flyer may hold a telephone number;
  its name does not.
- **The editor decides.** `PATCH /api/admin/media/{id}` takes `publicName` with the same version check as the title
  (`media.update`, also for a file that is public: like the alt text, the name is public at once). The stored name is
  the one the request holds; nothing is derived at a save, so a form stores what it showed. The form is checked by
  `MediaAddress::validName()`, another form answers 422 with the violation `publicName` / `invalid`. A name whose words
  the website would mask, a telephone number, answers `publicName` / `contact_data` (`MediaPublicName::holdsContact()`). The
  name is not unique and is never looked up. `null` takes the name away: a medium that is not released can be named with its
  next release, a released one is public under the plain address again and its former name redirects there. A rename
  is public with the commit: every producer reads the name with the row, no content is written, and the address used
  so far becomes one more old name that redirects.
- **The proposal comes from the server.** The admin item carries `publicName` and `publicNameSuggestion`, the name the
  rule proposes now (`ReleaseName::preview()`). Nothing stores
  it by itself: the screen that shows it sends it back with the release. It is sent with
  the reads and metadata changes of the library and with the rows of the publish dialog; answers of other actions may
  leave it out. The frontend does not run the rule. It checks the form (`mediaPublicNameValid`), exchanges the name in
  the address the server gave for the preview (`mediaAddressWithName`), and tidies what a person typed when the field
  is left (`mediaPublicNameFrom`: "Unser Team 2026" becomes "unser-team-2026"; a text without the letters a to z is
  refused, and so is one with an `@`, because a converted e-mail address would pass the server's check).
- **Where it is shown.** The detail form has the field "Public file name". For a file that is not public and has no
  name it is filled with the proposal, which is not stored by saving the form: the release sends the proposal that
  stands beside its button, and that sets the name. For a file that is public without a name the field is empty and shows the address in force; the
  proposal is offered by a button. For a released file the form shows the address the field gives, while the text is
  typed with the name the text becomes: leaving the field changes no line of the form, so a click on Save right after
  typing is not lost. A line at the release button says under which name the release makes the file public, each
  releasable row of the publish dialog says the same, and a tile of the picker that can be released with one click
  carries the same line. The confirmation of a bulk release lists the name of every file the release names or that
  has one; for a file that is public already and has no name it says so and points to "Assign names", because that
  release leaves the file as it is. No release makes a name public that was not shown before: the admin area sends the name it showed,
  and the server stores no other. The library search finds a file by its public name (`public_name LIKE`, literal, beside the
  search text).
- **Assign names.** `POST /api/admin/media/bulk-name` (`media.update`) gives every selected file without a name the
  name sent with it, also a file that is public: that is how the files from before the upgrade get their names in one
  go. The library lists every name before the request and sends exactly these names. A file that has a name keeps it
  and is `unchanged`; a refused name fails that file alone (`name_invalid`, `name_contact_data`).
- **Content sets.** `metadata.fileName` in the sidecar of an image and `fileName` of an entry of `archives` give the
  name. A set that gives one sets it at every load. A set without one leaves the name alone, and the release of the
  load names a medium that has none. A changed picture is a new medium: a name an editor gave the former one is not
  carried over. An invalid name, and one with what the website masks, stops the load before anything changes
  (`DemoSet::fileName()`).
- **Other names redirect.** For a medium with a name, the plain address, an old name and any other name of lower case
  letters, digits and hyphens answer `301` to the current address of the same profile, with `Cache-Control: public,
  no-cache, must-revalidate`. For a medium without a name every name redirects to the plain address. A name of another
  form (upper case, a dot) was never an address and is a 404. The redirect is sent after the release check and before
  validators and ranges are looked at, so an old address with `If-None-Match` redirects and does not answer 304. The name redirect
  keeps the profile of the request; where a former preview address moves to another file is under
  [An older preview address](#an-older-preview-address). A medium that is not released answers the same empty 404 for
  every name.
- **One builder.** `MediaAddress` builds every public address; the page and mail projection, the document link by key,
  the admin `publicUrl` and the publish dialog call it. The address stored in `media_asset.variants` is the identity of
  the previews and stays without a name (`MediaAddress::stored()`).
- **Files, nginx, validators and limits do not change.** No name is written to disk, `location ^~ /media/` passes every
  form, and the ETag still comes from the checksum and the release revision.
- **Existing sites.** The migration `Version20261222210000` adds the column and changes no row. Every address that
  worked before the upgrade answers as before, and a document without a name keeps the download name it had. The
  migration can be repeated: it keeps an existing column and every name that is there. See
  [UPGRADING](../UPGRADING.md) for what a build-out checks.

Evidence: `MediaPublicNameTest` (the rule per language, the order of languages, a text that repeats the file name, no
contact data, reserved names, the plain address without a name, the stored address has no name), `MediaPublicRoutesTest`
(every name fits the routes the router holds), `MediaReleaseDeliveryTest` (redirect for GET, HEAD, Range and validators,
rename there and back, the same 404 for every name of a withheld image, an image without a name answers under the plain
address and every producer names that one, the four producers agree, replaced bytes keep their hash, a post with teaser,
body image and gallery names only addresses that answer 200 without a redirect), `MediaDocumentTest` (download name,
`.tar.gz`, a document without a name), `MediaBulkItemsTest` and `MediaPublicationTest` (the other ways to release name
the address), `ReleaseInventoryTest` (the inventory names nothing), `MediaMigrationTest` (the column on the selected
engine, no row changed, and its repeat), `MediaAdminTest` (the field: forms and contact data refused, version conflict,
search, trash), `MediaBulkItemsTest` (assign names: a public file, a named one, refusals, repeat), `MediaRecordsTest`
(schema 3, the record after the commit), `SetDemoTest` and `DemoArchivesTest` (sets), `media-detail.spec.ts`,
`media-browser.spec.ts` and `publish-dialog.spec.ts` (the form, the library and the dialog).

## Document links by id, alt texts and older preview addresses (#2598)

### A document is linked by its id

A text links a document of the library with an ordinary Markdown link whose target is `media:<id>`:
`[Price list 2026](media:019a...)`. It is the form a newsletter uses for an image. The text stores the id and never an
address, so the link follows a rename, a later release and a new profile.

A place in the document stands behind the id, `media:019a...#page=2`, written with the characters a URL fragment may
hold (the parser percent-encodes the others, such as an umlaut). Every reader keeps id and place apart
(`MediaLink::parse()`): the public address gets the place behind it, and a withdrawn document takes the whole link away.
Anything else behind the id (`?page=2`, a second `#`) makes no link. **Copy link for texts** writes no place.

A link counts only when its target stands literally as `media:<id>` in the text, so one written with a backslash or an
entity inside it (`media\:<id>`, `media&#58;<id>`) shows its words only, and the usage scan misses no link a page shows.
The check asks the whole text. If the same literal `media:<id>` also stands elsewhere in it, for example in a code
example, the escaped one is a link as well, and the usage list finds that text too.

What is a link is decided by a Markdown parser, never by a text search, so an example inside code stays as written
everywhere. The content, the newsletter and the content sets ask `MediaLink` about the target; each asks its own parser,
because a mail is read by another Markdown profile than a page.

- **Where it works.** In every text the content renderer serves (`SanitizingBlogBody`, which also renders the Markdown
  of the blocks of the new content model, and its staff preview) and in the body of a newsletter
  (`CampaignRenderer`). `BodyMediaBlocks::linkDocuments()` exchanges the target for the current public address from
  `MediaReferences::publicDocuments()`. The id is read in any case of its letters.
- **A document that is not public.** Withdrawn, trashed, unknown, or the id of an image: the words of the link stay and
  the link is gone. A `media:` target of another form is treated the same way. A visitor never meets a dead link, and
  `media:` never reaches a page as an address. The staff preview shows the same as the website.
- **Newsletters.** A campaign that links a document which is not public is refused when it is saved and when it is
  scheduled, with the violation `document_not_public` at `content.<locale>.body` (`CampaignImages::assertPublic()`; `media_link_invalid` for a `media:` link it cannot read, for example a label over 500 characters), as it
  is for an image. The address in the mail is absolute, and a link title in quotes is read and left out. A mail that is sent keeps the address of that moment; a later
  rename redirects (#2596).
- **Usages and the trash.** `StoredBlockMediaReferences` finds `media:<id>` in the block values and in the snapshots a
  language state points at, `BlogMediaUsages` in the body of a post of the old model, draft or published. The detail
  view of a document names what links it, and the trash asks with that list. Menu entries and newsletter campaigns also count for documents. Only staff who can read the corresponding area see their labels.
- **How an editor makes the link.** The media picker takes documents when a caller asks for them
  (`<bx-media-picker kind="document">`). The post editor of the old model, the body editor of the new one and the newsletter editor have
  **Link document**: the selected words become the link text, else the title of the document. The detail view of a
  document has **Copy link for texts**. `mediaDocumentLink()` builds the link and escapes what Markdown would read as
  markup in the label.
- **Content sets.** A link to `{{document:<name>}}` in a text of a set, in any notation of Markdown (the parser of the
  content decides), with or without a place behind it, is stored with the target `media:<id>`, never as the
  address of the moment, so a renamed archive is linked under its new name. In code it stays as written. A
  `{{document:<name>}}` in an HTML anchor target follows the same rule. In ordinary prose it becomes the released address.
- **The title is public.** A released document shows its title: the words of a link without a selection, and the answer
  of `GET /api/media/files/by-key/{key}`. The upload writes the words of the file name there, so every place that
  releases a document shows the title that becomes public with it.
- **What exists.** Nothing is rewritten. A full address in a text or a sent newsletter keeps working: id and profile
  find the file, and a changed name redirects. A full address does not follow a later file, and the library does not
  know where it is used.
- **Address fields (#2636).** General block links and menu links take `media:<id>` without a fragment. Fields
  reserved for external addresses still require HTTPS. Saving requires a released document. If it becomes unavailable,
  the public block keeps its text and has an empty address. The menu hides the entry. Raw HTML anchors in a text can
  include a fragment. The renderer reads their targets with the HTML parser before sanitizing the result.

### No alt text from a file name

Only an editor or a content set writes an alt text.

- **Upload.** `MediaPipeline` writes no alt text. The title from the words of the file name stays: it is the label in
  the library and is never public for an image.
- **Release.** No release writes an alt text. An image without one in any language is not released, on every way: the
  single release answers 422 with the violation `alt` / `alt_missing`, the bulk release fails that file with
  `alt_missing`, the publish dialog and a schedule name it as `alt_missing` (`MediaReleaseRules::described()`).
  `MediaDefaultAlt` is gone.
- **Replacing the file.** A public image that has no alt text any more keeps its release when its previews are renewed
  from the same file. A new file needs the alt text: the worker refuses the replacement with `alt_missing`, the previous
  file stays public, and the medium says why. With an alt text saved, "Regenerate previews" puts the waiting file in
  place. Clearing the alt text alone takes no release back.
- **The form.** While the alt text of the shown language is empty, the detail view offers a suggestion beside the
  field: the title of that language, else the words of the file name, with **Use suggestion**. Nothing is stored
  before the editor takes it and saves. The block editor and the image block of a text copy the alt text of the
  library when it has one, and nothing else.
- **The bulk release and the picker tile** show no public name for an image without an alt text, because the release
  refuses it.
- **Content sets.** A picture of a set takes the alt text of its sidecar or of its content. The loader makes none up;
  a picture without one is loaded, stays unreleased, and the report of the load says so
  (`Media <id> has no alt text and was not released.`). A page of the set that uses it goes public without it, in
  both content models, as it does for an editor who publishes without the picture.
  `DemoSetAltTextsTest` checks every picture of every set of the starter in each of its languages.
- **Existing pictures.** Nothing is removed and nothing changes by itself. A stored alt text that is the file name
  stays, public or not, and stays releasable: the old form showed it in the field and saved it with every save, so it
  cannot be told from a text somebody wanted. The detail view says "This alt text is the file name" below the field.
  The upgrade note has the way to list these pictures. An image that is not released and has no alt text cannot be
  released until it has one.
- **No filter in the library.** The list has no filter for "alt text is the file name": the comparison needs the rule
  that turns a file name into words, and the existing filters (release state, trash, search text) are answered by the
  database alone.
- **The public name.** `MediaPublicName::suggest()` is the one rule for the proposal and for the release, because no
  release changes a text any more. Without an alt text the name of an image comes from an edited title, else the key,
  else `image`.

#### Pictures that a schedule uses

A publication that releases a picture without an alt text is refused: at the due time nothing is published, and the language goes back to draft. For publications scheduled before the update to v3.9.0, look for such pictures first. The query lists every picture that is not released and has no alt text in any language. A row with `entry` is used by a scheduled publication of that post or page. It reads the stored working copy and the snapshot of the schedule.

```sql
-- MariaDB, pictures without a description
WITH scheduled AS (
  SELECT content_id AS entry, content_id, locale, publish_at, draft_snapshot_id FROM content_language_state WHERE state = 'scheduled'
  UNION ALL
  SELECT s.page_id, p.content_id, s.locale, s.publish_at, s.draft_snapshot_id FROM page_language_state s LEFT JOIN page_content p ON p.page_id = s.page_id WHERE s.state = 'scheduled'
)
SELECT m.id, m.filename, s.entry, s.locale, s.publish_at FROM media_asset m
LEFT JOIN scheduled s ON
  EXISTS (SELECT 1 FROM blog_post b WHERE b.id = s.content_id AND b.teaser_media_id = m.id)
  OR EXISTS (SELECT 1 FROM page g WHERE g.id = s.entry AND g.teaser_media_id = m.id)
  OR EXISTS (SELECT 1 FROM blog_post_translation t WHERE t.post_id = s.content_id AND t.locale = s.locale AND t.body_markdown LIKE CONCAT('%', m.id, '%') COLLATE utf8mb4_bin)
  OR EXISTS (SELECT 1 FROM content_block c WHERE c.content_id = s.content_id AND CAST(c.shared AS CHAR) LIKE CONCAT('%', m.id, '%') COLLATE utf8mb4_bin)
  OR EXISTS (SELECT 1 FROM content_block c JOIN content_block_text x ON x.block_id = c.block_id WHERE c.content_id = s.content_id AND x.locale = s.locale AND CAST(x.fields AS CHAR) LIKE CONCAT('%', m.id, '%') COLLATE utf8mb4_bin)
  OR EXISTS (SELECT 1 FROM content_snapshot n WHERE n.id = s.draft_snapshot_id AND (n.teaser_media_id = m.id OR CAST(n.blocks AS CHAR) LIKE CONCAT('%', m.id, '%') COLLATE utf8mb4_bin OR n.body_markdown LIKE CONCAT('%', m.id, '%') COLLATE utf8mb4_bin))
WHERE m.kind = 'image' AND NOT m.trashed AND m.released_profile IS NULL
  AND (m.alt IS NULL OR m.alt NOT REGEXP '"[a-zA-Z_-]+": *"[^"]*[^" ]')
ORDER BY s.publish_at IS NULL, s.publish_at, m.id;

-- PostgreSQL, pictures without a description
WITH scheduled AS (
  SELECT content_id AS entry, content_id, locale, publish_at, draft_snapshot_id FROM content_language_state WHERE state = 'scheduled'
  UNION ALL
  SELECT s.page_id, p.content_id, s.locale, s.publish_at, s.draft_snapshot_id FROM page_language_state s LEFT JOIN page_content p ON p.page_id = s.page_id WHERE s.state = 'scheduled'
)
SELECT m.id, m.filename, s.entry, s.locale, s.publish_at FROM media_asset m
LEFT JOIN scheduled s ON
  EXISTS (SELECT 1 FROM blog_post b WHERE b.id = s.content_id AND CAST(b.teaser_media_id AS TEXT) = CAST(m.id AS TEXT))
  OR EXISTS (SELECT 1 FROM page g WHERE g.id = s.entry AND CAST(g.teaser_media_id AS TEXT) = CAST(m.id AS TEXT))
  OR EXISTS (SELECT 1 FROM blog_post_translation t WHERE t.post_id = s.content_id AND t.locale = s.locale AND t.body_markdown LIKE '%' || CAST(m.id AS TEXT) || '%')
  OR EXISTS (SELECT 1 FROM content_block c WHERE c.content_id = s.content_id AND CAST(c.shared AS TEXT) LIKE '%' || CAST(m.id AS TEXT) || '%')
  OR EXISTS (SELECT 1 FROM content_block c JOIN content_block_text x ON x.block_id = c.block_id WHERE c.content_id = s.content_id AND x.locale = s.locale AND CAST(x.fields AS TEXT) LIKE '%' || CAST(m.id AS TEXT) || '%')
  OR EXISTS (SELECT 1 FROM content_snapshot n WHERE n.id = s.draft_snapshot_id AND (CAST(n.teaser_media_id AS TEXT) = CAST(m.id AS TEXT) OR CAST(n.blocks AS TEXT) LIKE '%' || CAST(m.id AS TEXT) || '%' OR n.body_markdown LIKE '%' || CAST(m.id AS TEXT) || '%'))
WHERE m.kind = 'image' AND NOT m.trashed AND m.released_profile IS NULL
  AND NOT EXISTS (SELECT 1 FROM json_each_text(CASE WHEN json_typeof(m.alt) = 'object' THEN m.alt ELSE '{}'::json END) AS a WHERE trim(a.value) <> '')
ORDER BY s.publish_at IS NULL, s.publish_at, m.id;

-- SQLite, pictures without a description
WITH scheduled AS (
  SELECT content_id AS entry, content_id, locale, publish_at, draft_snapshot_id FROM content_language_state WHERE state = 'scheduled'
  UNION ALL
  SELECT s.page_id, p.content_id, s.locale, s.publish_at, s.draft_snapshot_id FROM page_language_state s LEFT JOIN page_content p ON p.page_id = s.page_id WHERE s.state = 'scheduled'
)
SELECT m.id, m.filename, s.entry, s.locale, s.publish_at FROM media_asset m
LEFT JOIN scheduled s ON
  EXISTS (SELECT 1 FROM blog_post b WHERE b.id = s.content_id AND b.teaser_media_id = m.id)
  OR EXISTS (SELECT 1 FROM page g WHERE g.id = s.entry AND g.teaser_media_id = m.id)
  OR EXISTS (SELECT 1 FROM blog_post_translation t WHERE t.post_id = s.content_id AND t.locale = s.locale AND t.body_markdown LIKE '%' || m.id || '%')
  OR EXISTS (SELECT 1 FROM content_block c WHERE c.content_id = s.content_id AND c.shared LIKE '%' || m.id || '%')
  OR EXISTS (SELECT 1 FROM content_block c JOIN content_block_text x ON x.block_id = c.block_id WHERE c.content_id = s.content_id AND x.locale = s.locale AND x.fields LIKE '%' || m.id || '%')
  OR EXISTS (SELECT 1 FROM content_snapshot n WHERE n.id = s.draft_snapshot_id AND (n.teaser_media_id = m.id OR n.blocks LIKE '%' || m.id || '%' OR n.body_markdown LIKE '%' || m.id || '%'))
WHERE m.kind = 'image' AND NOT m.trashed AND m.released_profile IS NULL
  AND NOT EXISTS (SELECT 1 FROM json_each(m.alt) AS a WHERE trim(a.value) <> '')
ORDER BY s.publish_at IS NULL, s.publish_at, m.id;
```

### An older preview address

A preview address that was public keeps answering while its picture is released (`DoctrineMediaDelivery::preview()`):

- The released profile, and the files kept from before a replacement, answer 200 under their own address.
- An earlier encoding of one of these files (`v1-<hash>` beside `v2-<hash>`, `ImageProfile::before()`) answers 301 to it.
- The address of a file that was withdrawn and not released again, because a new file is released now, answers 301 to
  the released picture. The old bytes are not served again.

The redirect has `no-cache`, goes to the same width when it exists there, else the next larger, else the largest, and
comes after the release check and before validators and ranges. The release evidence lists every profile that was ever
public (`MediaAsset::releaseRecord()`); a withdrawal keeps that list. Evidence written before the list existed names
the released file in its grant (`grant.sourceHash`), not the encoding, so both encodings of that file count from the
next decision on: a picture withdrawn before the update, then replaced and released, moves its former address too. A
file whose grant a later release had already replaced before the update is not in the evidence any more: its address
stays 404. A `v1` address of a picture uploaded as `v2` moves too. A newer encoding that nobody released stays unknown
(404), and a withdrawn picture answers 404 for every address.

Evidence: `BlogBodyTest` (the link, a rename, a document that is not public, another target), `MediaDocumentTest`
(which document has an address), `PageMediaUsagesTest` (usages and the trash), `CampaignMailContentTest` and
`CampaignSendingTest` (mail and refusal), `MediaReleaseDeliveryTest`, `MediaAddressHistoryTest` (every history of three steps, also from the state before the
update; of four with `MEDIA_HISTORY_STEPS=4`), `DemoDocumentLinksTest` (notations in a content set),
`DocumentLinkReadersTest` (every notation, with and without a place, through every reader),
`MediaBulkItemsTest` and `MediaPublicationTest`
(`alt_missing` on every way, no alt text at upload, the older profile), `ImageProfileTest`, `MediaUploadTest`,
`DemoSetAltTextsTest`, `SetDemoTest` and `V4LoaderEdgesTest` (sets), `media-detail.spec.ts`, `media-data.spec.ts`,
`body-editor.spec.ts`, `publish-dialog.spec.ts`, `newsletter-campaign-editor.spec.ts`, `media-browser.spec.ts`.

## Ordinary documents (#938)

`POST /api/admin/media` also takes a PDF (20 MiB). The claimed extension only chooses the path; `DocumentCheck`
(`App\Core\Media\Application`, no controller or storage dependency, reusable for attachments of other features) decides
by content: regular local file, size, `%PDF-1.x` at byte 0, `startxref` and `%%EOF` in the last 4 KiB, `finfo`
`application/pdf`, extension `pdf`. Anything else, including HTML, a PNG or leading junk before the header, is 415 and
creates no asset and no file; over 20 MiB is 413 before the content is read. `DocumentImport` copies the bytes (bounded)
to `private/<id>/original`, checks the stored copy again, and creates the asset as `kind=document`, `ready` at once,
with the title `<file stem>`; there is nothing to convert, so no message is queued and no worker runs. The name of the
client is only sanitized metadata. Other document types are added with one entry in `DocumentProfile::EXTENSIONS` and
one structure check in `DocumentCheck`.

The hash of the bytes is proven once, at import (the asset hash) and again at the release (evidence `checksum`); every
delivery then checks only the recorded size and the PDF shape, so a 20 MiB document is not read again for GET, HEAD, Range
or 304. `/media/` has no request limit of its own (as for images); a limit is a follow-up.

A document is private until **Release document** (the same `media.publish` action, `POST .../release`) stores the
evidence `{name: document, mime, bytes, checksum}` and the profile `d1-<sha256>`. Its public address is
`/media/{id}/d1-<sha256>/{name}.pdf` with its public name (see above; without one the address is `document.pdf`); **Revoke release**
removes it again, at once also for conditional, HEAD and Range requests. The route answers GET and HEAD with ranges and a
validator like the image routes, always as `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`,
`Content-Security-Policy: default-src 'none'; sandbox`. A visitor saves it as `{name}.pdf`, an archive as
`{name}.tar.gz`. Staff download the original through `GET /api/admin/media/{id}/original` (`media.read`, `private,
no-store`) under the uploaded file name.
A document is not an image: it has no variants, is never regenerated (422) and never appears in an image projection
(teaser, `bx-picture`, `GET /api/media/by-key/{key}`). A picker is for one kind: it lists, counts, searches (`kind` of
`GET /api/admin/media`) and uploads only documents or only images, while the library shows both. Texts that speak of an
image have a sister below `media.document`; `mediaKindText()` chooses, and its list names every key that has one.

Websites link a document by key: declare `{key: catalogue, kind: document}` in `backend/config/project/media-keys.yaml`,
give the document that key, release it, and write `<bx-file-link key="catalogue">Download catalogue</bx-file-link>`.
`GET /api/media/files/by-key/{key}?locale=` returns only `key`, `url`, `title`, `mime`, `bytes` for a declared, ready and
released document. A declared key without a released document answers 200 with an empty state (`url` and `title` empty,
`bytes` 0), the same contract as the image route (#1170, #1233), so no failed request reaches the browser console;
`bx-file-link` renders nothing for it. An undeclared key is 404.

**The key of a document (#2843).** The library shows the key as read only. A document field
(`BlockField::document()`) stores the key and looks it up when the block is displayed. Changing the key can
break existing blocks. Reusing the old key can make them show a different document.

Assign a unique key with `PATCH /api/admin/media/{id}`, for example `{"version": 3, "key": "price-list"}`,
with the right `media.update`. A block needs no entry in `media-keys.yaml`. To satisfy both the API and the
block validator, use at most 64 lowercase ASCII letters or digits with single hyphens between groups, counting
the hyphens in the limit. The picker refuses a document without a key. If the document is not ready and
released when the editor saves, the field asks for a ready, released document.

Evidence: `DocumentCheckTest` (content decides, never name or declared type), `MediaDocumentTest` (spoofed and malformed
uploads create nothing, a private or revoked document is never served on GET, HEAD or Range, attachment/nosniff/CSP
headers, an image is never served through the document route, key lookup only for declared released documents).
Follow-ups: DOCX/XLSX/CSV (ZIP structure and unpacked-size check), the 50 MiB limit of the plan (php.ini, nginx and the
edge test move together), an inline preview (needs its own route with relaxed framing headers).

## Readable originals, records and tombstones (#937)

The volume describes itself, so an operator can read it without the database. Per asset:

- `private/<id>/original.<ext>`: the initial original. The extension comes from the detected content type (`jpg`, `png`,
  `webp`, `pdf`), never from the client; the file name of the client is metadata only. The old name `original` stays
  readable (`OriginalFile` is the one resolver) and `app:media:storage-check --repair` renames it.
- `private/<id>/original-<hash>.<ext>`: each image replacement keeps its own source. The database hash selects the
  active image. Activation and conversion failures leave earlier originals intact. Backup and restore include all these
  files and the record that names the current original.
- `private/<id>/record.json`, mode 0600, `schema: 3`: hash, MIME type, size, original file name, folder ID, key, titles, alt
  texts, captions, the trash state and the name in the public address (#2596). Images with an importing module use
  schema 4 with the same fields plus `origin`. Repair restores this label from the database. Neither schema stores a release, revoke or public
  URL: whatever is rebuilt from records stays protected until staff release it again (R-95-44). The name is a text like
  the title and grants nothing. A record is trusted only as a regular file (no symlink) of at most 256 KiB with the
  expected schema, its own directory's ID and a name of the valid form. Schema 2 has the trash state and no name, schema
  1 neither. Existing records of schema 1 and 2 are reported as `record_stale` until `app:media:storage-check --repair`
  rewrites them from the database.
- A release may name a medium, and the name is a recorded fact. The release from the library and the
  one from the publish dialog and by schedule therefore write the record, after the commit and still under the media
  write lock (`MediaWriteLock::afterwards()`, `MediaRecords::after()`). The publish dialog releases inside the
  transaction of the content; its record follows when that write has returned, and a publication that is rolled back
  records nothing. If the load of a content set stops half way, the media it had released keep their former record
  until the repair; the check reports them.
- `private/tombstones/<id>.json`: the intent to erase an asset. Delete (single and bulk) writes it before the row is deleted
  and keeps it afterwards; if the transaction fails the tombstone is removed, if that cannot be proven it stays.

To free space after a backup, run `php bin/console app:media:prune --older-than 30`. Production requires `--force`.
The command takes the media write lock and reports the number of files removed and their total bytes. It removes
private image originals replaced more than the given number of days ago (default 30). Nothing runs it by itself:
no rule deletes a file that staff submitted, only the operator does. This includes the old names `original` and `original.<ext>`. Each replacement starts
its own retention period in `private/<id>/retention.json`. If a date is missing, the first record write or prune
that finds the superseded original starts a full period. The current source and any queued, processing, failed or staged replacement
stay available for use or retry. Pruning also covers images in the trash. The command skips images whose current
original or record fails verification. It leaves documents, public variants and folders without a database row alone.

Guarantee, stated once. The database is authoritative; records are a projection. A record is written under the media write
lock right after the commit (temporary file, flush, `fsync`, rename, directory `fsync`), so a killed process or container
never leaves a half-written record. If the write fails after the commit the request still succeeds and `media_record_failed`
is logged. A delete whose file cleanup fails (`media_cleanup_failed`) leaves the tombstone and the files. Both are repaired by
`app:media:storage-check --repair`. The claim covers process and container interruption with an intact database; it makes
no claim about host power loss, NFS or object storage.

`php bin/console app:media:storage-check [--repair] [--verify-hashes] [--force]` runs under the media write lock and prints
`<code> <asset id>` lines. It exits non-zero while anything is open. While a document replacement waits for release,
the check covers both the draft and the public original. A missing versioned draft or release counts as missing even
if the first upload still exists. Before the first release and after withdrawal, the check accepts an unversioned
document only if its SHA-256 matches the draft, even without `--verify-hashes`. Repair leaves the record unchanged
when the draft is missing. Codes: `original_missing`,
`original_changed` (`--verify-hashes` reads each current original and any separate document release), `original_legacy`, `record_missing`, `record_invalid`,
`record_stale`, `temporary_file`, `tombstone_live` (a live row wins, the tombstone is removed), `erasure_pending` (row
gone, tombstone present: files are removed), `erasure_refused`, `orphan` (a directory with neither row nor tombstone) and
`foreign_entry` with its path in the storage instead of an ID: a link, a special file, or a name with control characters or
without valid UTF-8. A backup stops at these as well, so look at the entry and move it out by hand. `--verify-hashes` holds the media write lock while it reads each current original and any separate document release, so uploads and edits wait. `--repair` rewrites
records, renames legacy originals, removes stale tombstones and temporary files and finishes tombstoned erasures. It never
deletes a row and never a directory without a tombstone. A tombstone can outlive an abandoned delete (killed process,
unreachable database), and `--repair` trusts the connected database for tombstoned IDs: a tombstoned ID without a row is
erased. Run it only against the volume's own database. As a guard it refuses to erase (`erasure_refused`, open) while
the asset table is empty but asset directories exist, so a fresh or wrong empty database cannot cost files; a populated
wrong database is not detected. Orphans are only reported. `--repair` in prod needs `--force`.

Backup and restore take the whole `private/` tree (records and tombstones included, `private/work` excluded);
`bin/tests/media-restore.test.sh` proves both survive the round trip. Not part of this step: physical folder hierarchy and
folder snapshots, recovery of a lost database from the volume, Pages and tag snapshots, bulk-operation fault matrices.
