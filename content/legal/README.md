# Legal page templates

Starter templates for the legal pages of a site: `legal-notice`, `privacy` and `terms` in English, German, Polish, French, Spanish, Dutch and Italian (`<locale>/<slug>.md`, twenty-one files, plus one `labels.json` per language). They are served by `GET /api/legal/{locale}/{slug}` (R-23-02).

**Template, not legal advice.** These models assume an operator established in Germany with GDPR obligations. Every file starts with a comment saying so (it is dropped when rendered). Visible bracketed completion fields remain until the operator supplies the actual facts. Qualified legal review and adaptation are required before production; the operator remains responsible. Seven translations do not cover seven different national legal regimes.

The [operator checklist, implementation evidence and primary legal sources](../../docs/legal-templates.md) describe what must be completed and which technical launch risks remain.

## Terms and conditions and their switch

`terms` describes the starter's actual offer: a website with a contact form, no shop and no customer accounts. It is served only while the setting `legal.terms` is on (default off); while it is off, `GET /api/legal/{locale}/terms` answers the same neutral 404 as an unknown slug in every language, the English fallback included. The 200 answer is sent with `Cache-Control: no-cache` and an ETag, so a cache revalidates and sees the 404 at once after the switch is turned off; the other pages keep `public, max-age=60`. Liability, governing law and the services offered stay visible completion fields: an operator who adds paid services, a shop or customer accounts needs different terms.

## How a page is found

1. `content/project/legal/<locale>/<slug>.md` (project override), then `content/legal/<locale>/<slug>.md` (these starter files).
2. An unknown locale, or a page that does not exist in the requested locale, is served from `en`. The response names the language it actually served in `locale`.
3. A slug is lower case letters and digits separated by single hyphens, at most 64 characters, without file extension.

To change a text for one project, copy the file to `content/project/legal/<locale>/<slug>.md` and edit the copy. The starter files stay untouched, so updates of the starter apply cleanly.

## Placeholders

`{{key}}` is resolved from the public data of the operator and the site. Only these keys exist:

- `operator.public.*`: `legalName`, `tradeName`, `legalForm`, `owner`, `representatives`, `contactPerson`, `responsiblePerson`, `address.street`, `address.houseNumber`, `address.addressSuffix`, `address.postalCode`, `address.city`, `address.region`, `address.countryCode`, `details.registerCourt`, `details.registerNumber`, `details.vatId`, `details.economicId`, `details.supervisoryAuthority`, `details.professionalInfo`, `details.dpoName`, `details.responsibleAddress`, `details.hostingProvider`, `details.hostingCountry`, `website` (plain text, empty when unset), and the contact kinds `email`, `phone`, `mobile`, `whatsapp`.
- `site.*`: for example `site.siteName`.
- `date.year`.

Every other key renders empty and writes a warning to the log. A test scans all files for this. Internal operator data (for example the data protection contact address or mail recipients) is never available.

`operator.public.legalForm` renders as the name of the legal form and `operator.public.address.countryCode` and `operator.public.details.hostingCountry` as the country name, both in the language of the page. The legal-form names come from `<locale>/labels.json` (a project file `content/project/legal/<locale>/labels.json` wins per key); country names come from PHP Intl (ICU). A value without a name stays as it is.

The template language has no conditions. A table row whose placeholders are all empty is left out, and so is a table that has no row left (with its heading, if the section holds nothing else); a row without placeholders stays. Elsewhere a missing public detail renders empty, so placeholders remain in text rather than broken sentences. The admin preview keeps the empty rows and marks them with the `empty` label of `labels.json`. Empty cells are not a lawful opt-out from mandatory disclosure. Complete applicable fields, remove genuinely inapplicable sections in the project override and replace every visible completion instruction. The bracketed instructions are ordinary text, not extra supported placeholders. Do not publish private fields to fill a gap automatically.

## Contact data and masking

Contact values never appear in a template. The four contact placeholders render an empty span (`<span class="bx-contact" data-kind="email"></span>`); the browser decodes the value from the operator data after the page has loaded, without a click (R-95-03, R-95-05a, R-95-06). Please write no e-mail address and no telephone number into any file; a test checks that. The templates explain the masking but never ask the visitor to enable JavaScript: the page adds that request after the table or paragraph with the contact placeholders inside `<noscript>`, with the text of the footer (`contact.noscript`) and the link to the contact form, so it shows only without JavaScript.

The product policy (R-95-04, R-95-08; stakeholder confirmation 3 November 2026):

- JavaScript is required for electronic contact details. Browsing without JavaScript is unsupported and is not a release prerequisite. Existing `<noscript>` notices remain informational.
- The server HTML and transfer state contain no plain electronic contact values. Public contacts retain the existing encoded representation and browser-side hydration; internal contacts remain private.
- Model-backed operator and site fields are resolved at runtime from the existing public projections. Operators maintain those values in the software; do not copy them into the template or read the private entity directly. Deployment-specific information without an existing public model field belongs in the build-out override.
- Accessibility checks cover keyboard and screen-reader use in the supported JavaScript-enabled browser. Tests that inspect server HTML without JavaScript continue to guard against data leakage; they are not a promise of a supported no-JavaScript workflow.
- The product policy does not certify legal compliance of a particular deployment. The operator remains responsible for complete mandatory provider information and its actual accessibility.

## Translations

The English and German source texts were revised against the actual processing and selected primary legal sources. Polish, French, Spanish, Dutch and Italian are assisted translations with matching public placeholders and storage names; review fixes also align the legal qualifications and retention thresholds. They are not certified legal translations; review by a qualified native-speaking adviser remains required.

## Runtime revisions (SR-07)

These files are the starter defaults. A published runtime revision of the same kind (imprint = `legal-notice`, privacy, terms) and locale replaces the file; drafts are never served. The order per request is: the requested locale (published revision, then file), and only when it has neither, `en` (published revision, then file). Without a published revision the public page is exactly the file page. Revisions are database content and part of backup and restore.

## Conditional newsletter section

The privacy templates also wrap comments in `<!-- section:comments -->` /
`<!-- /section:comments -->`. The shared section map shows it only while Comments is active.
Guest addresses remain until the operator deletes the comment. The renderer does not insert this
section into an operator's own document; review that policy before confirming activation.
See [moderated comments](../../docs/comments.md).

The privacy templates wrap the newsletter text in `<!-- section:newsletter -->` and
`<!-- /section:newsletter -->`. `GetLegalPage::render` keeps the text only when
`NewsletterAvailability::canSend()` is true (verified SMTP account, neither paused nor held).
Both markers are removed before Markdown rendering and placeholder resolution. This applies
to public file templates, published runtime revisions and admin previews. Project overrides
without these markers are unchanged; retain the pair in a runtime revision to keep the condition.
Complete the mail provider/relay and consent-evidence retention fields before publication.

The marked section `customers` of each privacy template is shown only while that module is active; a lawyer must review it before a build-out offers customer accounts.

## Conditional audience measurement

For the shipped file templates only, `GetLegalPage` adds the audience-measurement section from `content/insights-privacy.json` while the saved usage setting and statistics module are on. It also adjusts the fonts paragraph and retention table to the current policy. Published runtime revisions and files in `content/project/legal/` are the operator’s own text and are never changed. Settings › Security reports that the operator must add the section there.
