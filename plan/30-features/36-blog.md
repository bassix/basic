# 36 · Blog with Comments (Public)

Contracts and open work of the generic, WordPress-style blog (decision #660); `docs/blog-body-media.md` describes the shipped body media behaviour.

Posts carry taxonomies, a category decides whether a post is "News" or anything else, and the operator shapes categories, tags, navigation and wording without a developer. The starter stays unspecific; only the demo fixtures are specific. Where other plan documents still say "news", read "blog", "post" and `blog.*`. Posts are listed by blog, category and tag; visitors comment and comments land moderated (maintenance in 37 for `ROLE_EDITORIAL` and `ROLE_ADMIN`, action catalog in 92). A post may have a teaser image from the media library.

## Open decisions

1. Decided (#1968): one reply level, one thread per post and language.
2. `sizes` of the teaser cards for 3/1 columns.
3. One parent level for categories (WordPress default) or flat first; the data model allows a parent from the start.

## Requirements

### Backend

- **R-36-01** `Post` with a stable public `number` (sequential, never reused, separate from the UUID) and `PostTranslation` per locale (title, slug unique per locale, teaser up to 300 characters, `bodyMarkdown`, SEO fields of R-36-09), `publishedAt`, `status draft|published`, `commentsEnabled`, optional `teaserMediaId` (deletion-locked image `MediaAsset`) and optional free-text `authorName`. `Comment` per 92. XML mapping and `core` migrations for three engines.
- **R-36-02** `Taxonomy` (key, hierarchical yes/no, translatable label) and `Term` (taxonomy, optional parent, sort order, `TermTranslation` with name, slug unique per taxonomy and locale, optional description). The starter registers `category` (hierarchical, at least one per post, the first is primary) and `tag` (flat). A build-out registers further taxonomies through an extension point (`docs/extension-points.md`) without changing Core; nothing is hard-coded, and a post without a category gets the operator's default category.
- **R-36-03** Comment intake uses R-95-10 to R-95-14 and R-95-20/21, status `pending` (no automatic approval), event `CommentSubmitted` and an operator notification mail (switchable). No consent checkbox: the privacy notice explains processing under Art. 6(1)(f). Guest addresses remain until the operator deletes the comment (#1968).
- **R-36-04** Post and taxonomy reads follow the active content model. Comments use `GET /api/comments?post=&locale=&comments=1` and `POST /api/comments/submissions` (guest); the customer route is `POST /api/account/comments` (#1968). Only public v4 posts and approved comments are readable. Module off, v3 or an unpublished post answers 404; a closed post keeps its approved list and refuses submissions with 403. `alternates` list existing translations; public reads are cacheable for 60 s with `ETag`.
- **R-36-05** Blog settings, operator-owned (section content): title and description per locale; route segments per locale (base default `blog`, category, tag, page; translated defaults such as `blog`, `kategorie`, `schlagwort`, `seite`), each validated like a slug and unique against other routes; the permalink structure (R-36-17); posts per page, default category, terms in the navigation with order, comment default for new posts, feed on/off. Changing a segment or the structure keeps every old URL as a 301.
- **R-36-17** Permalinks are built from `{slug}`, `{number}`, `{year}`, `{month}`, `{day}` joined by `/` or `-` and must contain `{slug}` or `{number}`. Presets: "Title" `{slug}` (default), "Number and title" `{number}-{slug}`, "Date and title" `{year}/{month}/{day}/{slug}`, and "Custom". One structure applies in every language with that language's slug. `GET /api/blog/resolve` maps a path to the post; paths of an older structure, an old slug or a missing date part redirect with 301 to the current permalink.
- **R-36-09** Optional SEO fields per post and term translation: SEO title (recommended up to 60) and meta description (up to 160), social title, description and image, same-site canonical URL, `noindex` and `nofollow`. Empty fields fall back to title, teaser and teaser image. They feed `<title>`, meta, Open Graph/Twitter, JSON-LD and the sitemap (`noindex` posts are left out).
- **R-36-18** AI-assisted filling (#660): a "Suggest" action drafts SEO fields, teaser and slug from one translation's title and body through the Assistant port (`38-assistant.md`) built on `symfony/ai-bundle`. The default platform is the local Ollama (#635); an external provider is an operator choice with their own key, never a default. A suggestion is a draft the editor accepts, edits or discards; only the post's own text is sent; the action is rate-limited and needs `blog.write` plus `assistant.draft` with source `seo`, and is hidden without a platform. The bundle is a new dependency that the Product Owner decides and pins in `docs/versions.md`.
- **R-36-06** One Atom feed per locale for the blog and per category, published posts only, teaser as summary, absolute links, switchable (R-36-05).
- **R-36-07** Demo fixtures that look alive (deliberately specific): `fixtures/demo/blog/` (one Markdown file per post and language with front matter) and `fixtures/demo/blog.yaml` (terms, settings).
  - Terms: five categories ("News", "Release notes", "Guides", "Events", "Behind the scenes", one with a subcategory), about twelve tags, seven languages.
  - Volume: 24 published posts over nine months, more in the latest weeks; dates are offsets from load time so the blog never looks stale.
  - Variety: about 150 to 1,200 words, three authors, most posts with teaser images and a few without, figures, tables, code, quotes, lists, multi-category and multi-tag posts, an event post.
  - Life: about 20 approved comments over six posts (one long discussion, comments in every category), one post scheduled in the future, one draft, one post with three of seven translations (R-36-15).
  - Quality: readable text about the starter and a fictitious operator; no lorem ipsum, real persons or contact data.
  - Images are own work made for the starter: no text, logos, recognisable persons or brands; one visual language following the design tokens with a motif per category; each image under 2 MB in `fixtures/demo/media/` with key, alt text in seven languages and the line "created for basic by Codex, own work" in `SOURCES.md`; variants come from the media library and no derivatives are committed.
  - The six other languages may be drafted with the local `translate` role (#632) and are reviewed by the developer.
  - `app:fixtures demo` loads idempotently; `app:seed` creates no posts, only the renameable default category "Blog".
- **R-36-08** Tests: functional for list (pagination, category/tag filter, published only), detail (draft 404, alternates), terms (published counts), comments (public routes 404 when off; authenticated admin read and permanent delete remain available with their permissions; pending hidden, honeypot, rate limit), base path redirect and feed; unit for slug, visibility and term hierarchy.

### Frontend (feature `blog`, pages `BlogListPage`, `BlogPostPage`, `BlogTermPage`)

- **R-36-10** Routes come from the blog settings, localized per language: `/:locale/<base>`, `/<base>/<permalink>`, `/<base>/<category>/<term>`, `/<base>/<tag>/<term>` and `/<page>/<n>`, resolved by a route matcher and server-rendered. List and term pages use teaser cards (tile grid, `bx-picture` with `sizes`, placeholder, primary category, date), pagination and an empty state.
- **R-36-11** Reading experience (`webdesign`, `93-design-system.md`): text stays within `max-w-measure` on every viewport; title, lead teaser, date, reading time, author and term chips form the header; figures and tables may break out to content width with captions, tables scroll inside their box, code scrolls; after the body come previous/next and up to three related posts of the primary category; print shows the article without navigation in both themes; `layout.spec.ts` asserts the measure for the post body (unlike the legal pages, #659).
- **R-36-12** Detail: teaser image (`priority`), `bx-rich-text`, head data from the SEO fields with fallbacks, OG image from the social or teaser image, localized date, alternates, `article:published_time` and `article:section`.
- **R-36-13** The comment list and form (name, guest e-mail, plain text up to 2,000, honeypot, token; no consent checkbox) show the same "being reviewed" notice for accepted, spam, honeypot, too-fast and duplicate submissions. The module is unavailable and off by default; when enabled it requires blog and v4. A closed post retains its public list but has no form (#1968).
- **R-36-14** Navigation entries for the blog and the operator-chosen terms come through `NAV_ITEMS` with labels from the settings; no label is a fixed translation key in Core.
- **R-36-15** Renamed post or term slugs redirect with 301, deleted posts answer 410. A missing translation sends the language switch to the target language's list, and `hreflang` lists only existing languages.
- **R-36-16** Tests: Jest for list, term page, detail and comment form; Playwright for list, category, detail, comment submit (`pending`), draft 404 and the reading measure at 390, 1024 and 1440 px.

## Acceptance

- **AK-36-01** After `make fixtures-demo` `/en/blog` shows 24 posts over several pages; the scheduled post and the draft are absent; `/en/blog/category/news` lists only news; a detail page shows image, body at the measure, figure, table and two comments; a new comment is not public and the operator mail arrives in smtp4dev.
- **AK-36-02** Renaming "News", adding "Events" to the navigation and changing the German base path to `aktuelles` take effect without a deploy, and the old path redirects with 301.
- **AK-36-03a** With module `comments` off or content model v3, the comment section MUST be hidden. Verification: browser on a published post.
- **AK-36-03b** With module `comments` off or content model v3, public comment routes MUST answer 404. Verification: HTTP GET and POST.
- **AK-36-03c** With the module off, authenticated admin reads MUST remain available only with `comments.read`. Verification: HTTP GET with and without that permission.
- **AK-36-03d** With the module off, permanent deletion MUST remain available only with `comments.delete`. Verification: HTTP DELETE with and without that permission.
- **AK-36-03e** With `page.comments_open = false`, approved comments MUST remain visible. Verification: HTTP GET and browser on the closed post.
- **AK-36-03f** With `page.comments_open = false`, submissions MUST answer 403. Verification: HTTP guest and customer POST (#1968).
- **AK-36-04** E2E is green on three engines; Lighthouse meets R-91-12 on the post page; deleting a post's teaser media in the admin is rejected naming the post.
- **AK-36-05** With published, translated posts `sitemap.xml` has post and term routes per language with `hreflang` and `x-default`, the post page has valid `BlogPosting` JSON-LD (R-23-28/29), and drafts and unpublished translations are absent from sitemap, feeds and JSON-LD.
- **AK-36-06** A test child registers its own taxonomy through the extension point and the admin manages its terms without a Core change (#586).
- **AK-36-07** Switching the permalink structure between "Title", "Date and title" and `{number}-{slug}` updates all links and redirects old ones with 301. With a local Ollama "Suggest" drafts SEO title, description and teaser for a German post and saves nothing until the editor does; without a platform the action is absent.
