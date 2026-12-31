# Reserving backend paths for frontend routes

Every first path segment claimed by a frontend project route must also be listed in `app.pages.reserved_paths` in `backend/config/project/services.yaml` (loaded after the starter configuration). Include every localized first segment, without the language prefix:

```yaml
parameters:
  app.pages.reserved_paths: ["shop", "boutique", "customer-portal"]
```

The default is `[]`. Entries must be non-empty lower-case ASCII segments (`a-z`, `0-9`, single separating hyphens), at most 160 characters, without slashes. Invalid configuration fails when the reservation service is constructed. The list extends the Core reservations; it cannot remove them. The same policy checks editor saves (Page slugs, Group addresses and moves) and content sets before import. A conflict rejects the transaction with `slugs: route_collision`, and the violation names the first conflicting entry with its `path` (without language) and `id`; the admin structure editor shows the path (`admin.pages.routeConflict`, all seven languages); content-set checks report a reserved route before changing data.

Core reserves infrastructure, styleguide, localized contact (including thanks), localized legal, newsletter token routes, login and account prefixes. `blog` remains available for managed Blog listings, which provide the only public blog routes. Feed middleware claims only `/<locale>/<listing-path>/feed.xml`, not the segment `feed`; the sitemap endpoints live under the already reserved `/api/blog/sitemap` and `/api/blog/sitemap.xml`. There is no mounted public `/sitemap` or `/robots` route. File shapes such as `feed.xml`, `sitemap.xml` and `robots.txt` cannot be managed slugs because dots are forbidden. The start page claims the empty path; the server health check claims only unprefixed `/healthz`, not `/<locale>/healthz`.

Adding reservations does not rewrite or delete existing Pages. Their stored paths remain readable by the API and editor; a frontend route can still shadow such an old path. Any structure save is rejected while its resulting projection contains a reserved path, even when that path is unchanged. Rename or remove conflicting entries (confirming published address changes) before other structure edits can be saved. Non-conflicting Pages continue to resolve.
