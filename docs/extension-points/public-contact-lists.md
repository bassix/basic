# Public contact lists

Import `PublicContacts` from `@basic/components` and render `<bx-public-contacts />` for
a labelled operator contact list. It reads the shared `OperatorApi` response, omits empty
channels and merges equivalent phone/mobile/WhatsApp numbers using the operator's country.
A mobile number shared with WhatsApp has one mobile label (German: “Handy”), a `tel:` number
and a separate WhatsApp icon link. Different WhatsApp numbers keep their own row.

The footer and default contact page use this component. The contact section of the style
guide shows it beside `ContactLink`. Optional `kinds` selects channels before merging.
A `listTemplate` receives `PublicContactsContext` (`let-rows`): the resolved rows with
`kind`, `label`, `value`, `href` and nullable `whatsappHref`. Render the complete
list inside that template to preserve its native list semantics, as in the footer.
The exported `contactRows(operator)` and `PublicContactRow` provide the same row model;
call the function only after hydration. The component enforces that boundary itself:
server HTML and the first browser render hold no decoded contact values or contact links
(R-95-01/07, R-95-03/05a). Keep the existing no-JavaScript contact notice next to the list.

Legal Markdown retains the individual `operator.public.mobile` and
`operator.public.whatsapp` placeholders in separate two-cell contact-table rows.
The server compares the public values canonically before masking and merges the rows
before SSR only when the WhatsApp row has the plain default label “WhatsApp”. It removes
that row and marks the mobile placeholder with `data-whatsapp="true"`. The rich-text
renderer uses the shared component, including an inert icon before hydration. The mobile label keeps the
operator's wording and formatting; only a plain default label (such as “Mobiltelefon” or
“Mobile”) becomes the language's current mobile label (German: “Handy”). Different values
or a qualified WhatsApp label (such as “WhatsApp (nur Text)”) retain both rows. Keep each
placeholder alone in its value cell; prose and rows with other disclosures are preserved.
