# Blog body images and galleries

Blog posts use the server Markdown pipeline. Raw editorial HTML is accepted and then reduced by the sanitizer allowlist (R-95-71); ordinary Markdown image URLs remain disabled. The `bx-image` and `bx-gallery` blocks below resolve ready derivatives through the public media projection. Legal documents retain their existing renderer and policy.

## Lead picture

Both post APIs accept the optional translation field `teaserCaption` for plain text of up to 2,000 characters. Omit the field on an update to keep the caption for that language. Send an empty string to clear it. A content set can supply it in the JSON header of each language file. The records transfer leaves editorial content to the content set. Existing translations and snapshots have no caption after migration.

Stop writers before rolling back the migration. If any blog translation, blog snapshot or page translation has a nonempty caption, rollback stops before dropping any column. The previous application can run with the nullable columns in place.

Only a published post detail with a public lead picture can expose this text. If removing contact details leaves only whitespace or no text, the blog API returns `null` for `teaserCaption` and the pages API omits the field. The caption is separate from the public media projection. Lists and cards omit it. No library caption is read during migration, publication or public rendering.

## Body syntax

Bodies support CommonMark plus tables, strikethrough, task lists and autolinks. The page title supplies the h1; start the body at `##`. Raw HTML passes the final allowlist: styles, event attributes, frames, forms, SVG and executable URLs are dropped; task-list checkboxes remain disabled. Links keep only a site path with one leading slash or `https://` (R-95-70). `[label](media:<id>)`, with a place behind the id where wanted (`#page=2`), links a released document of the library by its id ([media](media.md#a-document-is-linked-by-its-id)). The same rule applies to `<a href="media:<id>">label</a>`. A link titled `button` or `button secondary` becomes a button-styled link, for example `[Contact us](/en/contact "button")`.

Project application classes are stripped. Non-link classes are limited to `content-*`, the fixed `bx-post-image` / `bx-post-gallery` variants, `bx-content-steps` on `ol` and the generated task-list classes on `ul` / `li`; links retain only the two fixed button class combinations. See [the security policy](security.md) and `EditorialAttributeSanitizer` / `LinkAttributeSanitizer` for the exact allowlists.

## Library media

A library image uses a fenced block with a stable media UUID:

````markdown
```bx-image
{"id":"019abaaa-0000-7000-8000-000000000001","align":"left","caption":"An explicit caption","link":"https://example.org/article"}
```
````

`id` is required. `align` is `full` (default), `left` or `right`; the frontend wraps left/right images on desktop. Optional `alt` overrides the current localized library alt. Omitting it inherits live alt metadata; an explicit empty value remains empty. `caption` is explicit post content, never an implicit disclosure of library caption/title, original filename or internal metadata. An optional nonempty `link` must be an HTTPS URL. Unknown members, malformed values and invalid blocks remain ordinary escaped code.

An optional `darkId` UUID selects a second library image for the dark scheme, for example
`{"id":"019abaaa-0000-7000-8000-000000000001","darkId":"019abaaa-0000-7000-8000-000000000002"}`.
It uses the light image's alt, caption and reserved geometry. The existing editor offers the same media picker beside
the image options. Both IDs are references for usage, deletion confirmation and publication; both must be available
before publication. Public rendering omits an unavailable dark source and keeps the light image, without exposing
private metadata. A missing light image still omits the figure. Without `darkId`, markup and behavior are unchanged.
The optional field also works in gallery records and in the shared Markdown path used by v3; legacy v3 JSON blocks
are unchanged and no migration is needed.

In v4, Markdown fields (including item fields) join the existing block media inventory through `BlogBody::imageIds()`.
Text-only figures therefore participate in preflight, readiness, authorized release and retained snapshots even when
no ordinary image block uses their assets. `PagePublicationApiTest` covers distinct unreleased light/dark assets in
both locations, incomplete and unauthorized release without partial changes, and authorized snapshot publication.
These are applications of the existing [security contracts](security.md) R-95-71 and R-95-43..47.

The v4 content editor reuses the body editor with `content.write` and the existing `media.read` picker gate. It uses
the enclosing content/page preview; it neither requires Blog activation nor calls the `blog.write` preview endpoint.
Legacy Blog callers retain their preview and default permission. The editor tests cover content-only writing,
read-only controls, lost permissions and field-label association without adding translation keys.

The server emits one `<picture>` with dark MIME sources before light sources and one lazy `<img>`. RichText follows
the existing page scheme state: a remembered manual choice selects sources during SSR; system choice uses the native
dark media query. Manual changes update those sources in place. The frontend reserves the light aspect ratio from
validated dimensions after sanitizing, so differing artwork dimensions keep the same box. Neither asset needs a
second eager image element.

A gallery uses the same image records, in display order, with full alignment:

````markdown
```bx-gallery
{"items":[{"id":"019abaaa-0000-7000-8000-000000000001","alt":"First image"},{"id":"019abaaa-0000-7000-8000-000000000002","caption":"Second image"}]}
```
````

Add `"lightbox":true` next to `items` to opt a gallery into the image viewer (#1254): each image without its own `link` becomes a plain link to its largest public rendition (never the original), which `bx-rich-text` opens in an overlay with previous/next (wrapping), Esc, backdrop and close button. The option must be a boolean; unset keeps the markup unchanged.

A gallery contains one to twenty images. Per insert, alt is limited to 1,000 characters, caption to 2,000 and link to 2,048. The existing post limit of 262,144 UTF-8 source bytes still applies. Missing, processing or deleted assets produce no placeholder. Rendered images carry derivative srcset/sizes, intrinsic width/height and lazy loading; captions are escaped text and links retain the sanitizer's safe rel policy. Clients must pass this HTML through the responsive-image RichText allowlist; the paired frontend integration is tracked in #758.

`POST /api/admin/blog/preview` accepts `{locale, bodyMarkdown}` and returns only `{bodyHtml}` through the same renderer. It requires `blog.write`, the central same-origin check and an active account; it stores nothing and is never cached. Empty source is valid, unsupported locales and unknown input members are refused. This operation does not use legal-document permissions.

Rendering and media usage checks use the same CommonMark AST. Escaped JSON IDs, uppercase UUIDs and backtick/tilde fences are recognized consistently; plain UUID text, indented code and nested examples inside an unrelated code fence are not usages. Source discovery does not rely on a raw UUID substring. Several placements/translations of an asset yield one post in the existing usage list. Its internal confirmation hash includes the current post revision, so adding another placement to an already-listed post invalidates an old delete preview. That revision is not exposed in the public label or DTO. The existing media write lock protects post writes and informed deletion; confirmed deletion preserves the post source and later rendering omits the removed image.
