# Newsletter sections

- `SITE_FOOTER = { ...DEFAULT_FOOTER_OPTIONS, newsletter: { placements: [] } }` disables the core sections and all their newsletter requests.
- `placements: ['home']` or `['contact']` selects one page; the default shows both.
- A build-out that replaces the Core start or contact page must import `NewsletterSection` from `@basic/contexts/newsletter` and embed `<bx-newsletter-section />` in its project page template to keep the sign-up section. Placements only control the Core pages; they do not insert a section into a replacement project page.
- `<bx-newsletter-section />` in a project page or block is independent of placements and appears when sending is available. For an every-page footer put `<bx-newsletter-section />` into `SITE_FOOTER.claim` or `bottom`: it carries the availability check. The bare `<bx-newsletter-signup />` has none and shows a working form while sending is blocked, so use it only behind your own check (`GET /api/newsletter/lists`, field `available`).
- Project translations override `newsletter.section.*` and `newsletter.signup.*`.
