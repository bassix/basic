# 94 · Product glossary

Approved with the admin concept on 2026-12-08 and updated with the stakeholder decisions of 2026-12-15. Use one English term per concept. The seven product languages translate these terms.

## Basic terms

| Term | Meaning |
|---|---|
| Module | A bounded context the operator sees on the Modules page, with its own navigation group, settings and function. |
| Platform module | A module that cannot be switched off. |
| Optional module | A module that can be switched on and off. It retains its data while off. |
| Core | Names starter-owned code only (`App\Core`, `libs/core`), never "always on". The manifest flag `core` is the one legacy use. Build-out code lives in `App\Project` and `libs/project`. |
| Foundation | Something every module uses and no module owns. |

## Foundations

| Foundation | Scope |
|---|---|
| Design system | Design tokens, components, the admin UI system and the e-mail layout. The style guide belongs to this foundation as its visible contract. The operator chooses a theme in Website using the design system. |
| Shared kernel | Shared building blocks in code, including languages, value objects and API basics. |
| Delivery | Pipeline, deployment, tooling and Main Control Room. |

See [Parallel work](../00-way-of-working.md#parallel-work-1554) for how modules and foundations are used to schedule work.

## Today's code and the operator's view

The flag in [`backend/config/modules.yaml`](../../backend/config/modules.yaml) is still named `core`. Exactly four entries have `core: true`: `website`, `admin`, `pages` and `media`. The five platform module names below describe the operator's view from the admin concept (issues #2070 to #2080).

| Manifest id | Glossary module |
|---|---|
| `website` | Website |
| `admin` | Accounts |
| `pages` | Content |
| `media` | Media |
| No separate manifest entry yet. Mail account and outbox actions are under `admin`. | E-mail |

Renaming the manifest flag is outside the scope of this document.

## Modules

| Module | Kind | Requires | Domain terms | Navigation group and entries |
|---|---|---|---|---|
| Website | Platform | — | website, operator, legal text, design, language | Settings › Website, Design, Legal and privacy, Form protection, Security |
| Accounts | Platform | — | staff account, role, invitation, sign-in | Users |
| Content | Platform | — | page, post, content block, structure, navigation | Content › Pages, Posts, Content blocks, Structure, Navigation |
| Media | Platform | — | medium, folder, rendition | Media |
| E-mail | Platform | — | sender account, sending limit, outbox, delivery, bounce, suppression, mail template | E-mail › Outbox, Delivery, Settings |
| Contact | Optional | E-mail | contact form, enquiry, inbox, reply, note, attachment, spam | Contact › Inbox, Form, Settings |
| Newsletter | Optional | E-mail | subscriber, list, sign-up, confirmation, campaign, sending | Newsletter › Subscribers, Lists, Campaigns, Settings |
| Blog | Optional | Content | post, category, tag, feed | Posts in Content, plus its Settings as the last entry there |
| Comments | Optional | Blog | comment, moderation, reply | Comments › Moderation, Settings |
| Customers | Optional | E-mail | customer (private customer, company), person, contact person, contact details, address book, customer account, registration | Customers › Customers, Settings |
| Statistics | Optional | — | visit, page view, retention | Statistics › Overview, Settings |

**Modules** is a top-level entry. It shows each module's state, what it requires, what uses it and the actions Open, Settings and Delete data.

## Terms no longer used

| Do not use | Use instead |
|---|---|
| Core (for a module that cannot be switched off) | Platform module |
| Communication (navigation section) | The module's own group: Contact, Newsletter or E-mail |
| Contact requests | Inbox (the list), enquiry (one item) |
| Contacts (for enquiries) | Enquiries |
| Mail account | Sender account |
| Mail delivery, Deliverability | Delivery |
| Mail, mail service (as a name) | E-mail |
| Contents | Content blocks |
| Content (name of the category and tag page) | Blog categories, Blog tags (from the Manage menu on Posts) |
| Structure at `/pages` | Structure at `/content/structure` |
| Insights, usage, website statistics, visitors | Statistics |
| Settings › Identity | Settings › Website |
| Settings › Content ("Contact and legal") | Contact › Settings and Settings › Legal and privacy |
| Operator (navigation label) | Website owner (the data stays `operator` in code) |

## Collisions resolved

| Term | Use |
|---|---|
| Contact | Use **Contact** for the module, **public contact details** for the operator's phone, e-mail and address shown on the website, **Contact service** for the staff profile, and **enquiry recipients** for internal recipients. |
| Customer | A **customer** is the one who buys: a **private customer** or a **company** (German "Kunde", "Privatkunde", "Firma"). A **person** is somebody of a customer, in a company the **contact person** ("Ansprechpartner"). A **customer account** ("Kundenkonto") is what one person signs in with. **Contact details** of a customer ("Kontaktdaten") are its e-mail addresses and telephone, mobile and fax numbers; they are neither the operator's public contact details nor the Contact module. **User** ("Benutzer") is staff only and never a customer or a person ([Identity, section 25](../30-features/31-identity.md#25-a-customer-is-a-person-or-a-company-2860)). |
| Identity | Use **Accounts** for staff accounts, roles and sign-in. The code name `Identity` may stay. The site's name, languages and logo are **Website** settings. |
| Core | Use **Core** for starter ownership. Use **platform** or **optional** for a module's kind. |
