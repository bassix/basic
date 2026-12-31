# Backend API and persistence patterns

See the [chapter index](topics/index.md). New chapters appear in the index at the next release. Existing bookmarks lead to the corresponding chapters below.

Person, account and newsletter routes use the shared JSON body reader. Send lists as JSON arrays, including `[]` for an empty list. An object such as `{"0":"billing"}` in a list field gets HTTP 422 even when its keys are consecutive numbers.

## [Account self-service (#1945)](topics/account-self-service.md)

## [Migrations and starter data](topics/migrations-and-starter-data.md)

## [Directory paging and database search](topics/directory-paging-and-database-search.md)

## [V4 Pages administration and redirects](topics/v4-pages-administration-and-redirects.md)

## [V4 Contents administration](topics/v4-contents-administration.md)

## [Historical public addresses](topics/historical-public-addresses.md)

## [Content trash lifecycle](topics/content-trash-lifecycle.md)

## [Taxonomy trash](topics/taxonomy-trash.md)

## [Language states of Pages and blog posts](topics/language-states-of-pages-and-blog-posts.md)

## [Public listing topics](topics/public-listing-topics.md)

## [Blog category roots](topics/blog-category-roots.md)

## [Navigation roots](topics/navigation-roots.md)

## [Pages membership writes](topics/pages-membership-writes.md)

## [Site and operator read model](topics/site-and-operator-read-model.md)

## [Form token](topics/form-token.md)

## [Module switches](topics/module-switches.md)

## [Module settings](topics/module-settings.md)

## [Comments](topics/comments.md)

## [Contact requests](topics/contact-requests.md)

## [Admin contact requests](topics/contact-requests.md#admin-contact-requests)

## [Contact conversation and replies](topics/contact-requests.md#contact-conversation-and-replies)

## [Legal documents (admin)](topics/legal-documents-admin.md)

## [Mail previews (admin)](topics/mail-previews-admin.md)

## [Media library](topics/media-library.md)

## [Folders and bulk operations](topics/media-library.md#folders-and-bulk-operations)

## [Protected public newsletter signup](topics/protected-public-newsletter-signup.md)

## [Private newsletter subscriber reads and downloads](topics/private-newsletter-subscriber-reads-and-downloads.md)

## [Owner newsletter preferences](topics/owner-newsletter-preferences.md)

## [Localized admin writes](topics/localized-admin-writes.md)

## [Tests and OpenAPI](topics/tests-and-openapi.md)

## [Security](topics/security.md)
