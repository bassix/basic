# Sitemap entries for project routes

`/sitemap.xml` and `/api/blog/sitemap.xml` list canonical, indexable addresses only.
The starter lists the language root once even without a Home link. A public designated
v3 Page replaces that root with its own address. A noindex translation excludes both
addresses, while a missing public translation leaves the default start page at the root.
In v4 the root needs a published home or a built-in home.
Contact requires the active contact module, with or without an operator. Legal notice
and privacy require an operator, and terms also require `legal.terms`. The template
notice and cookie notice switches change the text only. Each entry links to its available
language versions. Project entries follow these starter entries.

Register the Angular route and its locale slugs in the build-out under
`frontend/libs/project/pages/`. Follow [Adding a public page](adding-a-public-page.md) to register
each pattern in the Angular server route table before the catch-all. For a dynamic suffix, the server
route uses Angular's parameter syntax, such as `:lang/beratung/:slug`. Request each canonical URL
anonymously and confirm that it returns HTTP 200 and renders a page you intend to index. In `backend/config/project/services.yaml`, reserve the first segments for
the project and declare the paths explicitly approved for publication:

```yaml
parameters:
    app.pages.reserved_paths: ['beratung', 'consulting']
    app.sitemap.public_project_routes:
        project.consulting:
            de: { path: 'beratung/{slug}', published_slugs: ['services'] }
            en: { path: 'consulting/{slug}', published_slugs: ['services'] }
```

Use a stable name to identify the project route in both the registry and the provider. The backend
does not call Angular to discover routes. Keep this registry aligned with the actual public routes,
and list only publication-safe slugs. Keep private routes, previews and credential-bearing paths
out of the registry. A static route needs only its fixed path. A dynamic route can use a single
trailing `/{slug}` placeholder, with each public value listed for that locale. For a catalogue,
generate the list from its published records at build time. Changes to the registry take effect with
the next deployment. Paths omit the leading
slash and locale prefix. Use lowercase ASCII words with optional hyphen-separated letters or digits.
Long hexadecimal strings are rejected even when hyphenated.

For a registered route, add a class under `backend/src/Project/` that implements
[`SitemapEntries`](../../backend/src/Core/Site/Application/SitemapEntries.php). Autoconfiguration tags it
`app.sitemap_entries`. For example, inside that class:

```php
public function entries(): iterable
{
    yield ['route' => 'project.consulting', 'locale' => 'de', 'slug' => 'services', 'alternates' => [
        ['route' => 'project.consulting', 'locale' => 'en', 'slug' => 'services'],
    ]];
}
```

The sitemap appends project entries after starter entries, keeps the first entry for a path and includes
only enabled languages. Each entry and enabled alternate must resolve to a route and slug approved for
its locale. An invalid alternate drops the entire submission. The warning records neither the address
nor any submitted value.
