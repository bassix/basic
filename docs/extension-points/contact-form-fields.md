# Contact form fields

A service implementing `App\Core\Contact\Application\ContactFormExtensionInterface` is tagged `app.contact_form_extension` automatically (`_instanceof` in `backend/config/services.yaml`). It declares fields with their OpenAPI schema (`fields()`) and validates them (`violations(Submission)`); values of declared keys are stored in `ContactRequest.extra` (JSON), undeclared keys are dropped, and `POST /api/contact` lists the fields under `ContactRequest.properties.extra` (`ContactFormOpenApiFactory`). An extension can never name a recipient, header or sender (R-95-50): a field named `to`, `cc` or `from` is plain data. Extension values pass the content heuristic like the visitor's text. Violations use `required`, `too_short`, `too_long`, `invalid` with `field` set to `extra.<name>` and come after the core violations. Guard: `ContactRequestProbeTest`. Starter tests stay valid whatever extensions a build-out registers (#1047): they assert the starter's own contract (fields, answers, violations, the OpenAPI properties of the starter) and tolerate additional fields under `extra`; the test-only extension of the probe kernel uses the field names `probe_company`, `to`, `cc`, `from`, and `ContactFormExtensionIsolationTest` proves the starter contract with a registered extension. Keep your extension's fields optional and do not reuse those names. Build-out tests live in `backend/tests/Project/**` (namespace `App\Tests\Project`); the PHPUnit suite `Project` runs them with `composer test`, `make check` and CI, and is empty in the starter.

```php
namespace App\Project\Contact;

use App\Core\Contact\Application\ContactFormExtensionInterface;
use App\Core\Shared\Application\AntiSpam\Submission;

final readonly class CompanyField implements ContactFormExtensionInterface
{
    public function fields(): array
    {
        return ['company' => ['type' => 'string', 'maxLength' => 100, 'description' => 'Company of the visitor (optional).']];
    }

    public function violations(Submission $submission): array
    {
        $company = $submission->extra['company'] ?? null;
        if (null === $company) {
            return [];
        }

        return \is_string($company) && mb_strlen(trim($company)) <= 100 ? [] : [['field' => 'extra.company', 'code' => 'too_long']];
    }
}
```

Typed fields (project requests, R-31-12): extend `App\Core\Contact\Application\TypedContactFormExtension` and return `ContactExtraField` objects from `contactFields()` instead of writing `fields()` and `violations()` by hand. A field is `text` (100 characters), `textarea` (2,000, line breaks allowed), `tel` (digits, spaces and `+ ( ) / . -`, 30), `email` (one address, 254), `select` or `radio` (only the declared option values; `options` maps each value to its labels by locale). The server refuses a control character (line breaks only in a textarea), a longer value, a bad format and a value outside the options with `invalid` or `too_long`, never echoing it. `labels` (by locale, `en` is the fallback) name the field in the operator notification. That mail lists every stored extra value after the subject, labelled and escaped in text and HTML (a choice by its option label); it never reaches a header or a recipient, and the visitor's confirmation stays neutral. Without `contactFields()` a plain extension's values appear under their field name.

```php
final class ProjectRequestFields extends TypedContactFormExtension
{
    public function contactFields(): array
    {
        return [
            new ContactExtraField('phone', ContactExtraFieldType::Tel, labels: ['en' => 'Phone', 'de' => 'Telefon']),
            new ContactExtraField('product', ContactExtraFieldType::Select, options: ['facades' => ['en' => 'Facades', 'de' => 'Fassaden'], 'roofs' => ['en' => 'Roofs', 'de' => 'Dächer']], labels: ['en' => 'Product group', 'de' => 'Produktgruppe']),
            new ContactExtraField('type', ContactExtraFieldType::Radio, required: true, options: ['technical' => [], 'quote' => []], labels: ['en' => 'Request type', 'de' => 'Art der Anfrage']),
            new ContactExtraField('details', ContactExtraFieldType::Textarea, labels: ['en' => 'Project details', 'de' => 'Projektdetails']),
        ];
    }
}
```

Frontend (R-31-12): by default, the contact form (`frontend/libs/core/contexts/contact/public/`) renders the extra fields of the DI token `CONTACT_FORM_FIELDS` after the message and before the consent with the components `bx-input` (`text`, `tel`, `email`), `bx-textarea`, `bx-select` and `bx-radio-group`, each with a translated label, and sends them in `extra` (`extra[<name>]` for the no-JS adapter, whose re-rendered form shows the same controls). `type` defaults to `text`; `options` list the values and the Transloco keys of their labels. A key is either a string or a group, never both: with option labels under `contact.product.*`, name the field label `contact.product.label`. `prefill: true` lets `?<name>=<value>` of the page address fill the field, for example `?product=facades&type=technical` on the "Technical enquiry" link of a product page: the value is used only when it is one of the options or fits the format and length of the type; an unknown parameter or value is ignored silently and never rendered. Use `prefill` for choice fields: free text from a link would show arbitrary wording in the form (escaped, but misleading). Provide the list in `frontend/libs/project/pages/contact.ts` with the label keys in `pages.json` of all seven languages:

```ts
const contactFields: readonly ContactFormField[] = [
  { name: 'company', labelKey: 'contact.company', autocomplete: 'organization' },
  { name: 'phone', labelKey: 'contact.phone', type: 'tel', autocomplete: 'tel' },
  {
    name: 'product',
    labelKey: 'contact.product.label',
    type: 'select',
    prefill: true,
    options: [
      { value: 'facades', labelKey: 'contact.product.facades' },
      { value: 'roofs', labelKey: 'contact.product.roofs' },
    ],
  },
  { name: 'details', labelKey: 'contact.details', type: 'textarea' },
];

export const contactProviders: Provider[] = [
  { provide: CONTACT_FORM_FIELDS, useValue: contactFields },
  { provide: CONTACT_FORM_OPTIONS, useValue: {
    order: ['extra.product', 'name', 'email', 'message', 'attachments'],
    subject: false, surface: 'outlined', density: 'compact',
  } },
];
```

`contactProviders` reaches only the starter's contact page. A project that keeps a contact route of its own in
`pages/routes.ts` sets these `providers` on that route. Guard: `project-contact-page.spec.ts`.

Form presentation: import `CONTACT_FORM_OPTIONS`, `ContactFormOptions` and `ContactFormSlot` from `@basic/contexts/contact` and provide the options on the contact route beside `CONTACT_FORM_FIELDS`. The token defaults to `{}`.

| Option                                | Default         | Effect                                                                                                                                                                                                                          |
| ------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `order: readonly ContactFormSlot[]`   | none            | Listed slots first; unlisted slots follow in default order: name, email, subject, message, extras, attachments. Use `extra.<name>` for extras. Unknown, unavailable and duplicate slots are skipped with a development warning. |
| `subject: boolean`                    | `true`          | `false` hides the optional subject.                                                                                                                                                                                             |
| `surface: 'filled' \| 'outlined'`     | `'filled'`      | One surface for inputs, textareas and selects.                                                                                                                                                                                  |
| `density: 'comfortable' \| 'compact'` | `'comfortable'` | Compact gaps, heights, textarea rows and wrapping radio choices.                                                                                                                                                                |

The DOM, Tab order, first-error focus and thanks-page summary follow the resolved order. Required note, consent, notices and send button stay fixed. A `ContactFormField.initial` string preselects only a declared option of a select or radio; invalid choices and other field types ignore it. A valid URL `prefill` wins over `initial`; with neither, choices remain empty. Presentation options do not alter server validation or the fixed order of the no-JS adapter.

Without `surface` or `density`, the existing control presentation stays unchanged, including the contact form's spacious inputs and textareas. Select height and icon alignment match the inputs only when `CONTACT_FORM_OPTIONS` sets `surface` or `density`; other selects keep their existing presentation.

Layout options (#1164, both optional; the default page does not change). `span: 1` on a `ContactFormField` makes it share a row with its neighbour when there is room (about two 16 rem fields), so two neighbouring `span: 1` fields sit side by side and stack on a narrow screen; `2` or nothing is a full row. It is presentation only: without an order override, the DOM order is the order of the list (reading and Tab order follow it), labels and error texts stay attached to their field, the no-JS form posts the same `extra[<name>]` values, and the server declares and validates nothing about it, so the backend schema and OpenAPI do not change. Provide `CONTACT_SIDEBAR` (`{ component, labelKey }`, from `@basic/contexts/contact`) on the contact route to show a project component, for example direct contacts, beside the form: it comes after the form in the DOM (the form is the page's task, so it is read and reached first), sits beside it from `lg`, falls below it on narrow screens and is a labelled `aside` landmark (`labelKey` is its name); the operator's contact values stay below both.

Guards: `contact-form.spec.ts` in the same folder, `ContactExtraFieldTest`, `ContactMailsTest` and `ContactFormAdapterTest`.
