# 32 · Content model: blocks, field provenance, per-language publication, cross-root moves

This file states the requirements of the content-model package of epic #936 (target v2.2.0). **Status: decided by the stakeholder on 2026-11-13 (#936, comment 30450), delivery in phases within v2.2.0; nothing is built and the packages below are not yet Gitea issues.**

Stakeholder decision of 2026-11-10 (#936, comment 27480): a page's content becomes an ordered list of blocks from a small, fixed catalog; editors choose blocks and content but never layout or styling; build-outs extend the catalog; a free page builder stays excluded. The same package carries the former programme items P3 (cross-root moves), P4 (field provenance) and P5 (per-language publication states). Context: the unified Pages decision (#914), the structure/content separation of v2.0.0 (`ManagedPage` holds route identity, `contentId` points to the editorial content row), the Markdown pipeline with placeholders and sanitiser (92, section on rendering), media (35), the design system (93) and the build-out contract (41).

**New fact since the decision:** build-outs run v2.0.3 and hold real pages. The issue text "no legacy data, so no migration" is therefore void for build-outs. This plan includes an upgrade path (part 9) and makes an automated migration a stakeholder decision (decision 1).

## Goal and non-goals

**Goal:** an editor assembles a page from a fixed set of designed blocks, translates it per language, sees where every translated value comes from, publishes each language on its own, and moves subtrees between roots, without ever touching layout.

**Non-goals (excluded, not deferred):**

- A free page builder: free layout, columns, nesting of blocks, per-element styling, custom CSS or HTML, drag onto a canvas, global reusable blocks with their own lifecycle, A/B variants.
- Block-level workflow (approval, comments, locking per block), version history beyond the two snapshots of part 5, real-time co-editing.
- Machine translation. A source binding (part 4) marks stale translations; it never translates.
- Changing blog posts to blocks (decision 2: a post keeps one Markdown body and gains only per-language states and provenance).
- New dependency for a rich-text engine (AGENTS.md: no new dependency without the Product Owner). The text block stays Markdown.

## Current state (verified in code, 2026-11-13)

- `ManagedPage` (Site) holds `labels`, `slugs` per locale (`automatic` flag), `contentId`, `published`, `version`; `PagePublic` (Presentation) exposes `content` as a free `array|null` (`?array $content`), `items`, `children`.
- Editorial content is the Blog row set: `blog_post` (`kind page|post`, one `status draft|published`, `publishedAt`, `version`) and `blog_post_translation` (unique `post_id,locale` and `locale,slug`; `title`, `excerpt`, `bodyMarkdown` up to 262144 bytes, SEO fields). One post-level status therefore publishes every existing translation: this is the "global flag" that P5 replaces.
- Trees are nested-set per root key (`docs/trees.md`); `WritePages::move` accepts only parents and siblings of the same root and `moveSubtree` is single-key; cross-key mutation is refused.

## Requirements A: block model and catalog (backend)

- **R-32-01** Content gets an ordered `blocks` list (at most 60 per content, at most 256 KiB per language after serialisation). Each block is `{id, type, version, fields}`: `id` a UUID that never changes, `type` from the catalog, `version` the schema version of that type, `fields` a map validated by the block's schema. Blocks do not nest; there is no layout field except the closed `variant` enum of a type and the closed `width` (`normal`, `wide`) of the types that offer it (#3007).
- **R-32-02** Catalog v1, closed and versioned in code. Every type is a `BlockType` (PHP) with a field schema, a validator and a sanitiser, paired with exactly one design-system Angular component; no type renders itself from stored HTML.

| Type | Fields (T = translated per language, S = shared) | Component | Validation |
|---|---|---|---|
| `text` | `body` Markdown (T) | `bx-prose` | up to 20,000 characters; renderer and sanitiser of 92; placeholders as today |
| `image` | `media` asset id (S), `alt` override (T, defaults to the asset's `alt`), `caption` (T, optional), `variant` full\|measure (S) | `bx-picture` in `bx-figure` | `ready` public image; missing media renders the fallback, never an error page |
| `gallery` | `items` 2 to 24 of `{media (S), alt (T), caption (T)}`, `variant` grid\|carousel (S) | `bx-gallery` | public `ready` images only; each item needs `alt` |
| `textImage` | `body` (T), `media` (S), `alt` (T), `side` start\|end (S) | `bx-text-image` | as `text` and `image`; `side` is a flag, not a layout |
| `quote` | `quote` plain text (T, up to 600), `cite` (T, up to 120), `source` link (S, optional) | `bx-quote` | plain text only, link rule R-32-30 |
| `cta` | `heading` (T), `text` (T, up to 300), `label` (T), `href` (T), `style` primary\|secondary (S) | `bx-cta` (as in v2.1.0 calls to action) | `href` only `/path` or `https:`; label and href required together |
| `embed` | `source` listing\|form (S), for `listing`: `listing` blog\|news\|children, `limit` 1 to 12; for `form`: `form` contact (S) | `bx-listing-teasers`, `bx-contact-form` | the allowlist of `source` values is code; no URL, script or iframe field exists |

- **R-32-03** The catalog is exposed read-only at `GET /api/admin/block-types` (schema, defaults, limits, component name) so the editor is generated from it; the editor contains no per-type field logic that the schema does not describe.
- **R-32-04** Extension point for build-outs: a class implementing `BlockType` and tagged `app.block_type` in `backend/config/project/services.yaml`, plus an Angular component registered in `libs/project` through `provideBlockComponents({ <type>: Component })`. A build-out type must use a type name with the prefix `x-`, ship its schema and a sanitiser, and appear in the style guide (R-93-23). A starter update never renames or removes core types; a changed schema raises `version` and ships an upgrader (R-32-05). One exception (#3007): an optional field whose absence means the old behaviour keeps the version and is never stored with its default, as `width` does. A new version is written with the next save of a block, so every published language of that content would show unpublished changes nobody made, and after a rollback the older code would hide the block, because it does not render a version it does not know.
- **R-32-05** Block schemas are versioned: each `BlockType` offers `upgrade(fromVersion, fields)`. Reading old stored blocks upgrades them in memory; writing stores the current version. A block of an unknown type or a newer version than the code knows is kept untouched, renders nothing publicly, shows "unavailable block" in the admin and is never dropped on save (protects a build-out type removed by mistake).
- **R-32-06** `PageContent` (the published boundary in Site) gains `blocks(id, locale)`; `admin()`, `save()` and `copy()` carry blocks. The Markdown `bodyMarkdown` column stays, owned by posts (decision 2) and by the upgrade (part 9); a page with blocks has `bodyMarkdown` empty.

## Requirements B: translation model

Two options for translating blocks:

| | (a) shared block structure, per-language fields | (b) per-language block lists |
|---|---|---|
| Structure | One list; each block has shared fields (S) and per-language fields (T) | Each language owns its list |
| Editor | Same blocks in every language; switch language to fill T fields | Each language is edited as an independent page |
| Missing text | A block with an empty T field is visible as such; intentional empty (part 4) is explicit | A missing block is invisible; parity needs a diff tool |
| Reordering, adding, deleting | One operation, all languages | Repeated per language, drift is the normal state |
| Provenance and stale marking | Fits: per (block, field, locale) | Needs a block matching layer first |
| Per-language publication | Snapshot per language filters the shared structure | Natural |
| Cost of "this language has a different layout" | Not possible except by omitting a block per language (flag `omittedIn`) | Free |

- **R-32-10** Decision 3 (decided 2026-11-13): **(a)**. Reasons: a headless multilingual site keeps one editorial structure and seven wordings; images, galleries and variants are shared so media are chosen once; provenance and stale marking attach to stable block ids; reordering stays one action; the full rendering in `PagePublic` has identical block ids in every language, so alternates and hreflang need no matching. The one real loss (a different layout per language) is covered by `omittedIn` and by the fact that the catalog has no layout. (b) only if a customer needs structurally different pages per language.
- **R-32-11** Storage: table `content_block` (`content_id`, `block_id`, `position`, `type`, `type_version`, `shared` JSON, `omitted_in` JSON) and `content_block_text` (`block_id`, `locale`, `fields` JSON) with a unique key `block_id,locale`; no JSON of the whole page in one column so provenance (R-32-20), search text and media usage can be queried. Media usage (R-35-07, R-35-41) reads `media` references from `shared` JSON through a typed `BlockMediaRefs` collector.
- **R-32-12** `omittedIn` lists locales in which the block is not rendered; it never hides the block in the admin. A language with every block omitted is `empty` in the editor and cannot be set to `draft` or `published` (R-32-33).

## Requirements C: field provenance (P4)

- **R-32-20** A provenance row exists per `(entity, entityId, locale, fieldPath)` where `entity` is `content` or `page`, `fieldPath` is `title`, `slug`, `excerpt`, `seoTitle`, `metaDescription` or `blocks.<blockId>.<field>`. State is one of `source`, `override`, `empty`, plus `sourceHash` and `sourceVersion` when a source exists. No row means `untracked`.
- **R-32-21** Meanings: `source` — the value was derived from the source language (default locale, or a language chosen on the content) by an action that copied it and is still unmodified; `override` — an editor entered or changed it in this language; `empty` — the editor declared the field intentionally empty (no fallback to the source, nothing public). A field with state `source` whose source `sourceHash` changed is `stale` (computed, not stored) and the editor shows "source changed" with a diff; it never changes by itself.
- **R-32-22** Only editor actions set provenance: "Copy from source" sets `source`, typing sets `override`, "Mark empty" sets `empty`, clearing a field without marking it leaves it `override` with an empty value and is warned about at save. The default for an unknown past is `untracked`; **existing values are never given an origin** (no inference from similarity, timestamps or equal text). The admin shows `untracked` as "origin not recorded" with the same actions available.
- **R-32-23** Slug semantics: a slug has the existing flag `automatic`. `automatic: true` is `source` bound to the label of the same language: renaming the label changes the slug and records the old one as a redirect (existing 301 handling, R-36-05 principle); a manually typed slug is `override`, never rewritten by label changes; a slug is never `empty`. A slug collision answers 409 naming the other route. Slug changes of published pages always keep the old URL as a 301 until the editor removes the redirect.
- **R-32-24** Provenance is not copied by `copy`; the copy starts `untracked` except for blocks created in the copy (`override`). Deleting a block or a language deletes its provenance rows.
- **R-32-25** The API returns provenance next to the value in the admin read model only; the public API carries none.

## Requirements D: per-language publication (P5)

- **R-32-30** State per `(contentId, locale)` in `content_language_state`: `absent` (no row, nothing translated), `not_planned` (explicit decision, shown as "not planned" and absent from sitemap, alternates and language switch), `draft`, `scheduled` (`publishAt` in the future), `published`; plus `draftSnapshotId`, `publishedSnapshotId`, `publishAt`, `publishedAt`, `version`. Only the five states exist; the former post-level `status` becomes a derived value (published if any language is published) kept for listings until removed in the same release.
- **R-32-31** Snapshots are immutable rows `content_snapshot` (`id`, `content_id`, `locale`, `kind draft|published`, `blocks` JSON, `title`, `slug`, SEO fields, `createdAt`, `createdBy`). Editing writes the working copy; "Save draft" creates a `draft` snapshot; "Publish" copies the draft to a new `published` snapshot in one transaction and switches `publishedSnapshotId`. Public reads use only `publishedSnapshotId`; an editor can keep a newer draft over a published language ("unpublished changes"). Old snapshots are pruned to the latest 10 per content and locale and never the published one.
- **R-32-32** Scheduling: `scheduled` carries `publishAt`; the existing scheduler job publishes it (promotes the draft snapshot) at or after the time, idempotently, and emits the existing cache invalidation. A scheduled language whose draft changed publishes the draft as of the time, not of the scheduling.
- **R-32-33** Allowed transitions (the rest answers 422): `absent`→`draft`|`not_planned`; `not_planned`→`draft`|`absent`; `draft`→`scheduled`|`published`|`not_planned` (confirmation, discards the draft snapshot after 30 days); `scheduled`→`draft`|`published`; `published`→`draft` (unpublish, confirmation naming sitemap and link effects)|`published` (publish changes). Deleting a language deletes its snapshots after a confirmation naming them.
- **R-32-34** Public effects, all computed from `published` states only: `GET /pages/{locale}/{path}` answers 404 for any other state; `alternates` list `published` languages; sitemap, `hreflang`, feeds, JSON-LD and the language switch use the same list (one function, tested by one matrix); search text and teasers of listings follow. A visitor in a language without a published state sees the existing language fallback page (not a mixed-language page).
- **R-32-35** The page's route (`ManagedPage.published`, slugs) is unchanged by language states; a language that is not `published` does not resolve its slug, so slugs stay reserved while draft or absent (no later collision).
- **R-32-36** Required journey (AK-32-04): DE and EN `published`, FR `draft`, the others `not_planned`.
- **R-32-37** The editor shows a status strip per language (state, unpublished changes, scheduled time, stale count from R-32-21) and one bulk-safe action set: save draft, publish, schedule, unpublish, mark not planned; the strip is keyboard reachable and states are text, not colour only.

## Requirements E: cross-root moves and large trees (P3)

- **R-32-40** `POST /api/admin/pages/{id}/move` accepts `targetRoot`, `parentId`, `beforeId`, `revision` (source), `targetRevision`, `confirmPaths`. The move takes the tree locks of both roots in the fixed order of the root keys (alphabetical) to avoid deadlock, runs in one transaction and either completes or changes nothing.
- **R-32-41** The subtree keeps ids, content, translations, snapshots and provenance; public URLs change with the root segment and the old URLs are recorded as 301 redirects for every `published` language (one redirect per language path). A move that would create a path collision, a cycle or more than the root's depth limit answers 409 with the colliding path; the response of a dry run (`confirmPaths: false`) lists every URL that will change (count and first 50).
- **R-32-42** Permissions: `pages.move` on source and target root; a root that is read-only for the user refuses the move before any lock.
- **R-32-43** Large-tree acceptance: a tree of 2,000 pages in 6 levels across 3 roots loads the admin tree in under 1 s on the server (paginated children above 200 siblings), a subtree move of 500 pages completes in under 3 s on SQLite and MariaDB and PostgreSQL, the full-tree rewrite documented in `docs/trees.md` is replaced for moves by a bounded update of the affected interval, and parallel moves on the same root serialise without a lost update (concurrency test with two workers).
- **R-32-44** Frontend: drag with keyboard alternative and a "Move to…" dialog with root picker and tree; after the move the admin shows the URL change list and the focus lands on the moved node.

## Requirements F: API and SSR contracts

- **R-32-50** `PagePublic` changes on a positive allowlist: `content` is replaced by `content: { title, excerpt, seo, blocks: list<PublicBlock> }`, and `PublicBlock` is `{id, type, variant?, fields}` where `fields` contains exactly the keys the block type lists as public, in the language, with media resolved to `MediaRef` and Markdown rendered to sanitised `html`. Everything else (provenance, state, omit flags, snapshots, authors, raw Markdown, unknown block types) is never serialised; a test iterates the registry and fails if a key outside the allowlist appears. The change is additive until the frontend ships: `content.bodyHtml` stays for ONE release next to `blocks` for every page (decision 10), then goes away.
- **R-32-51** Admin API (all with CSRF and revision checks like the existing page endpoints; request shapes get `.http` files in `docs/api/http/`): `GET /api/admin/block-types`; `GET/PUT /api/admin/content/{id}` (blocks and shared fields with `revision`); `PUT /api/admin/content/{id}/languages/{locale}` (fields, 409 on revision conflict); `PUT .../languages/{locale}/provenance`; `POST .../languages/{locale}/state` (`{to, publishAt?}`); `POST .../languages/{locale}/copy-from-source`; `POST /api/admin/pages/{id}/move`.
- **R-32-52** SSR: one `bx-blocks` renderer maps `type` to its component through a registry (core plus `provideBlockComponents`); an unknown type renders nothing and logs one warning per type. Block components are server-rendered, hydrate without layout shift (reserved aspect ratios from media dimensions), and set `lang` on mixed-language embeds. `ETag` and the 60 s cache of the Pages API stay; a state change invalidates the page path.
- **R-32-53** Editor frontend: the block list with add, reorder (drag plus move up/down buttons), duplicate and delete; per-type forms generated from R-32-03; a preview in the public renderer with narrow, wide, light and dark; unsaved-changes guard; accessible labels in seven languages; no inline styling controls anywhere.

## Security (R-32-60)

- **R-32-60** Threat first: a stored block is attacker-controlled input from a compromised or careless editor account and is rendered to every visitor. All HTML comes from the Markdown renderer plus the Symfony HTML sanitiser allowlist (92); no block stores or renders raw HTML, `style`, event attributes, `iframe`, `script` or `srcdoc`. The embed block has no URL field, so no third-party embeds exist in the starter; a build-out type that needs one must propose it with its own review (extension rule, R-32-04).
- **R-32-61** Links (CTA `href`, quote `source`, Markdown links, gallery captions): only `/path` (starts with a single `/`, not `//`, no backslash, no control characters) or `https://`; `javascript:`, `data:`, `http:`, `mailto:` in blocks except where the contact settings already provide masked contact data, and protocol-relative URLs are rejected with 422 on write and dropped on render (defence in depth). External `https` links get `rel="noopener noreferrer"`.
- **R-32-62** Media references are checked at write (public, `ready`, kind matches) and at read (a missing or protected asset renders nothing); protected media never enter a public block (R-35-09). `alt` is mandatory for every image reference (R-35-02 principle).
- **R-32-63** Authorisation per action in `docs/permissions.md`: `content.read`, `content.write`, `content.publish` (state transitions to `published`/`scheduled`/unpublish), `content.language.manage` (`not_planned`, delete a language), `pages.move`, `blocks.catalog.read`. Starter: `ROLE_ADMIN` all; editors get write, not publish, unless the operator grants it. Every state change and move writes an audit event (actor, content, locale, from, to, no field contents).
- **R-32-64** Size and cost limits (R-32-01), a rate limit on the preview endpoint, request body limit and a hard cap of 2,000 provenance rows per content; JSON is decoded with depth and size limits. Logs carry ids and types, never block text (R-95-70 redaction).
- **R-32-65** The sanitiser rule cited elsewhere as "R-95-70" is the log-redaction rule in 92; the HTML sanitiser contract is defined in 92 under rendering and in `docs/security.md`. This plan uses both; the sanitiser gets its own requirement id (decision 8, decided 2026-11-13), assigned in the first package that touches it: **R-95-71** in `docs/security.md` (assigned with package 1, #936).
- **R-32-66** Canary tests (`critical` group, two-sided guard): `<script>`, `javascript:` and `//evil` links in every text field of every block type are neutralised in the public JSON and the SSR HTML; unauthorised users cannot publish, move or read drafts; the public API for a `draft`, `not_planned` or `absent` language returns 404 and leaks no title.

## Data, backups and rollback

- **R-32-70** Schema changes are additive: new tables (`content_block`, `content_block_text`, `content_language_state`, `content_snapshot`, `content_provenance`) plus indexes; old columns stay one release. The migration runs on the three engines in the CI migration test, is idempotent and re-runnable, and never rewrites `blog_post_translation.body_markdown`.
- **R-32-71** Backup before upgrade: `bin/backup.sh` runs automatically in front of `app:content:upgrade` unless `--skip-backup` (the wrapper `bin/content-upgrade.sh`, because the PHP container has no Docker); the command refuses to write without a fresh verified archive of this engine and schema (it reads the manifest) or an explicit `--skip-backup` and prints the restore command (#1238).
- **R-32-72** Rollback: the old columns stay authoritative until the command `app:content:upgrade --commit` flips a setting `content.model = blocks`; before the commit, `--rollback` drops the new rows and the site keeps rendering from Markdown. After the commit, rollback is the restore of the pre-upgrade backup (stated in the release notes, `upgrade` fragment). Editors are told that edits made after the commit are lost by a restore.
- **R-32-73** The snapshot and block tables are part of the backup and of `docs/operations.md` restore evidence; media usage counters (R-35-41) are rebuilt from blocks by `app:media:usage-rebuild`.

## Upgrade path for existing installations and build-outs

- **R-32-80** Source data: every `kind page` content row has per-language `bodyMarkdown` and one post-level `status`; `ManagedPage` slugs and labels stay untouched. Blog posts (`kind post`) are not converted (decision 2).
- **R-32-81** Conversion rules (`app:content:upgrade [--dry-run]`): for each page content and each language with a non-empty `bodyMarkdown`, create one `text` block per content, same `blockId` for all languages (the first language in default-first order creates it) with `body` = the Markdown unchanged; languages with an empty body get no text and no row. A page with no body at all gets zero blocks. Embedded media references in Markdown stay Markdown; they are not turned into image blocks (no guessing). Excerpt, SEO fields, title and slug stay on the translation row.
- **R-32-82** Publication states: post-level `published` with a translation row → that language `published` (snapshot built from the current row, `publishedAt` kept); post-level `published` with `publishedAt` in the future → `scheduled`; post-level `draft` → `draft`; no translation row → `absent`. No language is set `not_planned` and no provenance is written (all `untracked`): the migration cannot know an intent and must not invent one.
- **R-32-83** The command reports per content: blocks created, languages by state, anything it could not convert (Markdown above 20,000 characters is split at the last heading or paragraph break before the limit into several consecutive `text` blocks, never truncated; invalid UTF-8 aborts that content and lists it). Output is a table plus `--json`; `--dry-run` writes nothing.
- **R-32-84** A build-out gets the upgrade as a normal starter update (41): the `upgrade` changelog fragment names the command, the backup rule and the rollback window; `make update` prints the dry-run summary and asks before `--commit`. If decision 1 is answered "manual", the update ships only the dry-run and a documented SQL-free procedure (editor opens each page, converts with "Convert to blocks" button) and the old Markdown path keeps rendering until the build-out commits.
- **R-32-85** Compatibility window: for ONE release the public API serves `content.bodyHtml` next to `blocks` for every page (decision 10), so the build-out frontend can migrate; after that release `bodyHtml` is removed; the frontend accepts both meanwhile; the old Markdown editor stays reachable for posts only.

## Packages (proposal, no Gitea issues yet)

Total about 60 SP; each package is one reviewable PR of roughly 1,000 to 1,500 lines. The split follows the concerns named in the decision; none is a technical layer on its own because each ends in something visible in the admin or via `curl`.

| # | Package | SP | Depends on | Visible result |
|---|---|---|---|---|
| 1 | Block model, `text` and `image`, storage, `PagePublic` allowlist, `bx-blocks` SSR | 13 | none | A page with two blocks renders via `curl` and in the browser |
| 2 | Per-language states and snapshots (P5), language strip | 13 | 1 | The required journey: DE and EN published, FR draft, others not planned |
| 3 | Block editor UI and remaining blocks (gallery, text+image, quote, cta, embed) | 13 | 1 | An editor builds a page from all seven types |
| 4 | Field provenance (P4), slug semantics, stale marking | 8 | 1 (2 recommended) | "Copy from source", "source changed", "intentional empty" visible |
| 5 | Cross-root moves and large-tree acceptance (P3) | 8 | none (parallel to 1) | A subtree moves between roots with the URL change list and redirects |
| 6 | Upgrade command, build-out extension point, docs, compatibility window | 5 | 1, 2 | Dry-run on a copy of the build-out database; a project block type renders |

**Phased delivery (decision 9):** phase 1 is packages 1, 2 and 6 (blocks, language states, migration; 13 + 13 + 5 = 31 SP): package 1 was released in v2.1.0, packages 2 and 6 in v2.2.0. Phase 2 is editor depth (3, 13 SP), provenance (4, 8 SP) and moves (5, 8 SP; 29 SP), a later release: package 3 is planned for v3.1.0, after the v3.0.0 newsletter (stakeholder decision 2026-11-13, #1018); packages 4 and 5 are not scheduled yet. Within a phase: 1 and 5 in parallel; then 2; then 3 and 4 in parallel (different files, shared review capacity: at most one UI-heavy PR open); 6 last but its dry-run is developed alongside 2 and tested against a copy of real pages. Package 3 carries 13 SP because the editor and five block components are one acceptance (forms generated from R-32-03); if the prototype proves larger it splits into editor (8) and blocks (8). Each UI package names its reference page (`design/ui-checklist.md`); visual acceptance is once per release.

## Acceptance

- **AK-32-01** A text and an image block render identically in the admin preview, the public JSON (`curl /api/pages/de/<path>`, positive allowlist test) and the SSR HTML; removing the image's asset renders the fallback and the admin names the page in the delete conflict.
- **AK-32-02** All seven block types can be added, reordered, saved, and rendered at 390, 1024 and 1440 px in light and dark; a project block `x-demo` registered in `libs/project` renders and appears in the style guide.
- **AK-32-03** A page with shared structure and DE/EN/FR fields: reordering in DE reorders EN and FR; a block with `omittedIn: [fr]` is absent in FR only.
- **AK-32-04** Journey: DE and EN `published`, FR `draft`, PL, ES, NL and IT `not_planned`; public pages 404 for FR, PL, ES, NL and IT; sitemap and `hreflang` list DE and EN only; the editor strip shows all five states; publishing FR adds it to the sitemap within the cache window.
- **AK-32-05** Draft over published: editing a published page and saving a draft leaves the public page unchanged until publish; scheduling for a time in the past is rejected, for a future time publishes on the next scheduler run with the then-current draft.
- **AK-32-06** Provenance: "Copy from source" sets `source`, a later source edit shows "source changed" with a diff, typing sets `override`, "Mark empty" renders nothing and does not fall back; after the upgrade every existing field shows "origin not recorded".
- **AK-32-07** Slug: automatic slug follows a label rename and leaves a 301; a manual slug does not; a collision answers 409 naming the other route.
- **AK-32-08** Cross-root move: a subtree of 12 pages moves from root A to root B, keeps ids and translations, old URLs answer 301 in every published language, a colliding slug answers 409 without any change, and the dry run lists every URL; two parallel moves serialise.
- **AK-32-09** Large tree: 2,000 pages in 3 roots meet R-32-43 on all three engines.
- **AK-32-10** Security canaries R-32-66 pass; a stored `javascript:` link and a `//evil` link never reach the public HTML; an editor without `content.publish` receives 403 on publish and sees the action disabled with its reason.
- **AK-32-11** Upgrade: on a copy of a v2.0.3 database (fixture with 40 pages, 3 languages, published, draft and scheduled rows, one 30,000-character body) `app:content:upgrade --dry-run` changes nothing and reports counts; the real run creates one text block per content and language state as in R-32-82; public URLs, titles and rendered text are byte-equal before and after for all published pages; `--rollback` restores the old rendering; a restore of the pre-upgrade backup is green.
- **AK-32-12** CI is green including E2E on three engines, the pipeline stays under 5 minutes, and new `critical` tests have their lines in `CriticalGroupTest.php`.

## Decisions (stakeholder, 2026-11-13)

Decided in chat; recorded in #936 comment 30450. The stakeholder accepted the PO's recommendation on every point.

1. **Automated migration for build-outs:** yes, `app:content:upgrade` with dry run, backup and a rollback window (R-32-71/72).
2. **Blog posts:** stay Markdown, with only language states and provenance.
3. **Translation model:** (a), one shared block structure with texts per language.
4. **Migrated language states:** untouched languages become `absent`.
5. **Embed block:** listing and contact form only; no external embeds, because they would need their own privacy and CSP package.
6. **Publish right:** as today, with no new restriction for editors.
7. **Snapshot retention:** 10 per content and language.
8. **Sanitiser id:** the HTML sanitiser gets its own requirement id (R-95-70 names log redaction).
9. **Phased delivery:** packages 1, 2 and 6 first (31 SP), then editor depth (3), provenance (4) and moves (5) in a later release. The total stays about 60 SP.
10. **Compatibility:** for one release the API returns `bodyHtml` next to `blocks`.

Release placement: v2.2.0 (content model) comes before v3.0.0 (newsletter).
