# Contact attachments

A contact request can carry files, for example drawings or window lists (#1027). The starter ships it **off**: `app.contact.attachments` in `backend/config/services.yaml` has `enabled: false`, PDF only, at most 3 files of 10 MiB each. A build-out turns it on and sets its own limits in `backend/config/project/services.yaml` and tells the form the same limits in the app config; the server is the authority, the form only spares a round trip (**both must match**, like the site languages).

```yaml
# backend/config/project/services.yaml
parameters:
  app.contact.attachments:
    enabled: true
    max_files: 3 # at most 10
    max_bytes: 10485760 # per file, at most 20 MiB (DocumentCheck::BYTES)
    types: ["pdf"] # starter allowlist: pdf, xlsx, docx, dwg, dxf; any other entry fails the container build
```

```ts
// In libs/project/pages/contact.ts
export const contactProviders: Provider[] = [
  { provide: CONTACT_FORM_FIELDS, useValue: contactFields },
  { provide: CONTACT_ATTACHMENTS, useValue: { maxFiles: 3, maxBytes: 10 * 1024 * 1024, types: ['pdf'] } },
];
```

The form always uses the shared `bx-file-drop` upload box when `CONTACT_ATTACHMENTS` is configured; there is no upload-mode option. Its secondary button opens the picker, and mouse users can also drop files. The translated hint stays inside the box; the existing progress, refusal and remove list stays below it. Both paths use the same count, empty-file, size and extension checks and sequential upload queue. Disabled drops are ignored and prevented from navigating; drop text and links are ignored. The box does not read folder content or preview files.

How it works. The form uploads each picked or dropped file at once with `POST /api/contact/attachments` (multipart; exact site `Origin` and `X-Requested-With: XMLHttpRequest`, honeypot, form token, an own limit of 20 uploads an hour per client, size and type before the content check `DocumentCheck`). The answer is an opaque, single-use token; `POST /api/contact` (still JSON, 64 KiB) names the tokens in `attachments`. A token works once, only for the form session that uploaded it (its `ts0` and client network), for 2 hours; every other token refuses the request with the violation `attachments`, `invalid`, and nothing is stored. Unclaimed uploads, and files without a row, are deleted hourly (`PurgeContactAttachments`). A global quota of 512 MiB of unclaimed uploads (a few addresses can fill it with 20 uploads an hour each, and then uploads answer 429 for up to 2 hours; the contact form itself keeps working: an availability limit, accepted for the starter) and a per-session cap of twice `max_files` (so a visitor can replace a file) bound what an abuser can park. The upload bodies land in the 24m tmpfs of the php container, and nginx admits one upload body per client at a time: with `max_bytes` near 20 MiB raise that tmpfs in `docker-compose.php.yml`.

Storage is private, below the persistent media volume (`backend/var/media/contact-attachments/<generated id>`, directory 700, files 600), never served by nginx, written under the `media-write` lock and part of `bin/backup.sh` and `bin/restore.sh` (a sibling of `private/`, which the media release inventory scans), named by a generated ID and never by anything a client sent. The file name is kept only as sanitized display text (no path, markup, control or format characters). Staff with `contact.read` see the files in the request detail and download them from `GET /api/admin/contact-requests/{id}/attachments/{attachmentId}` as an attachment with `nosniff`, `default-src 'none'; sandbox` and `private, no-store`; a file of another request is a 404. Deleting a request (also the spam purge and the deletion replay) deletes its rows and, after the commit, its files. The operator mail names the files (count, name, type, size) as escaped text and carries no attachment part; no name reaches a header. Images are not part of this step.

**More types (#1160).** A build-out lists a subset of the starter allowlist `ContactAttachmentTypes` in `types` (and the same list in `CONTACT_ATTACHMENTS` of the frontend; its `accept` list and hint follow it): `pdf`, `xlsx` and `docx` (Office Open XML), `dwg` (AutoCAD R13 and later) and `dxf` (ASCII). Every type has its own content check next to a `finfo` check; the name and the declared type of a client are never trusted. OOXML is read as a ZIP directory only (ZipArchive, nothing is extracted or converted): at most 1,000 entries, 100 MiB per entry and 250 MiB declared in total, no path traversal, absolute, backslash or duplicate names, the package parts `[Content_Types].xml` and every `.rels` (found case-insensitively, at most 1 MiB each, UTF-8 only, DOCTYPE refused, parsed as XML and judged on the decoded values) with the main part of the type declared for the `officeDocument` target, no macro, VBA, ActiveX or object content types or relationships (`attachedTemplate`, `oleObject`, `package`, `altChunk`, `control`, external links) wherever they sit, and no external target except hyperlinks. DWG needs `AC10` plus two digits (`AC1014` and later) at byte 0; DXF needs the `SECTION` header and the `EOF` marker and no NUL byte in the first 4 KiB. Without the PHP zip extension the Office types are refused. Not available, and never to be added without a check of their own: executables, scripts, HTML, SVG, generic archives, macro-enabled Office files. A type outside the allowlist (`exe`, `zip`, `xlsm`) stops `bin/console cache:warmup` and the boot with `app.contact.attachments.types: "xlsm" has no content check`. All other safeguards above apply to every type unchanged. To add a type to the starter, add it to `ContactAttachmentTypes::MIME` with its check and tests (`ContactAttachmentTypesTest`).

Without JavaScript the form cannot upload (the control is disabled and says so); the request itself still works and is sent without files. Guards: `ContactAttachmentTest`, `ReceiveContactAttachmentTest`, `ContactAttachmentPolicyTest`, `ContactAttachmentTypesTest`, the mail case of `ContactMailsTest`, `contact-attachments.spec.ts` and the attachment case of `admin-contact.spec.ts`.
