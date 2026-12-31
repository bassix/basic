# V4 posts and listings

Only the compiled app.content_model=v4 kernel adds these reads. V3 routes, the committed OpenAPI export and docs/permissions.md keep their existing contract.

| Read | Parameters | Result |
|---|---|---|
| GET /api/pages/{locale}/{path} | page for listings | Published page, post body, or listing with twenty newest posts. Listing children, total, page, pages, topics (kind, path, count per language) and SEO describe paging and filters in one request. Ordinary pages ignore page. |
| GET /api/posts | locale=en, page=1, optional listing, category, tag | items, total, page, pages. Listing accepts a page ID or localized listing path; terms accept IDs or translated paths. |
| GET /api/categories | locale=en | Active translated categories with counts of published posts, including descendants. |
| GET /api/tags | locale=en | Active translated tags with counts of published posts. |
| GET /api/feed | locale=en, optional listing | Atom XML, at most twenty entries, URLs from the configured public origin. |
| GET /api/sitemap | none | items of published/indexable language paths with their alternates. |

Topic and tag archives use the existing public convention: {listingPath}/category/{termPath} and {listingPath}/tag/{slug} through the page read. Publication is independent per language; scheduled states become visible through N3's promotion task. Withdrawal immediately removes that language from collections, counts, archives, feed and sitemap. Every new public read carries no-cache, max-age=60 and an ETag, so clients revalidate before reuse. Page data supplies title, excerpt, canonical URL, published date, teaser image, taxonomy and body for BlogPosting.

Posts must be created directly under a listing and have exactly one content. Listings accept zero to twenty intro contents, listingType (blog or news), up to 1,000 explicit post members, and includeSubListings. Direct posts and explicit members count. With includeSubListings enabled, the same applies to visible sublistings published in the requested language within their visibility period. Hidden branches contribute nothing. Explicit members can additionally appear in another listing without changing their canonical address. Membership and term changes do not delete anything.

Topics and their counts belong to that listing's complete member set, before the archive filter and pagination. A term unused in the listing has no archive under it. Neutral taxonomy reads remain site-wide. Former term paths return redirectTo through the same browser redirect flow as v3. A post remains public on its own language state when its listing is unpublished; taxonomy chips have no links without a published listing. Posts start with their Structure entry hidden from menus; an operator may explicitly show one.

Subscriptions retain /{locale}/{listing}/feed.xml, advertised by the listing. With v4 the SSR route serves Atom from /api/feed. Public updatedAt and Atom updated use the published snapshot time, and an empty feed has a stable timestamp.

Save refuses categoryIds, tagIds and newTags on both pages and listings, even when empty. The blog module gate removes posts and listings from public paths, menu, group cards, page references, sitemap and feed; ordinary pages remain available. Creating or saving either gated type is refused while the module is off. The admin page choices response exposes pageTypes for the creation control. Existing taxonomy usage confirmations, trash and explicit reassignment operate on page links under v4; no term or content is deleted by Save.

## V4 route permissions and password gate

The v4-kernel matrix test checks every compiled guarded route, including publication operations; public reads are explicitly checked as unguarded GET operations. Their anonymous access exposes only the public DTO allowlist.

| Operation | Permission | Fresh password |
|---|---|---|
| New public reads above | public | read |
| GET /api/admin/pages/{id}, choices and languages | page.read | read |
| GET /api/admin/page-edit/page/{id} | page.write action; provider checks page.read and content.read | read |
| GET /api/admin/pages/{id}/publication-check | page.read and content-read checks | read |
| POST /api/admin/pages, PUT /api/admin/pages/{id} | page.write, page.read, content.read; changed bodies need content.write | no |
| Save changing the post date | additionally page.publish | no |
| Save changing terms of a published or scheduled post | additionally page.publish | no |
| Save changing members or inclusion of sublistings of a published or scheduled listing | additionally page.publish | no |
| Move changing a published post's path/listing | existing Structure write and publication checks | no |
| Publication state transitions | N3's transition-specific permission checks | no |

## Performance

The ordinary publication budget test reads twenty posts and a topic archive from a listing with 1,000 members in seven languages, asserting at most twelve queries for each. The listing and its hidden post entries live inside the measured main menu root; navigation retains two queries per root and no post dropdown. The same shared contract runs twenty warm reads, p95 at most 150 ms, in each of the three isolated runs of composer test:performance. Fixtures and generated databases are test data, never shipped content.

Wall-clock assertions run on an otherwise idle, owned runtime, one engine at a time; retain the three reports per engine in the pull request. The pipeline asserts only the deterministic query bounds. See [the controlled performance run](v4-publication.md).

## Category links and slug search

A post returns `breadcrumb` as an ordered array of `{name, href}` steps from the root to the first public category by ID. It is empty without a published listing or complete translated path. The page hierarchy remains in `breadcrumbs`. On category archives, `breadcrumbs` includes the translated categories after the listing. Tag archives have no category steps. The website uses the same trail for structured data.

With Blog active and `blog.read`, GET /api/admin/structure lists every category outside the trash in `categories`, with translated labels and any public paths. Editors can save a link before the first post appears. Save a link with `target` set to `{"type":"category","value":"<category UUID>"}`. Omit individual label overrides to inherit translated names. The first matching public listing by ID supplies each language’s archive. An existing reference survives loss of its archive and disappears from public navigation in that language.

A published page or post in the trash returns 410 Gone on the website and API. Its address leaves the sitemap. A translation that was never published returns 404.

GET /api/admin/pages matches `search` against translated slugs without regard to case for pages and posts, including with `status=trash`.
