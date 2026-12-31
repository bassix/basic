# The modules

A module is a function your team sees by name on the **Modules** page. It brings its pages, its permissions and its settings with it. Five modules are the base of the installation and always run. Six are optional.

| Module | Kind | In a new installation | Needs |
|---|---|---|---|
| [Website](#website) | Base | on | |
| [Accounts](#accounts) | Base | on | |
| [Content](#content) | Base | on | |
| [Media](#media) | Base | on | |
| [E-mail](#e-mail) | Base | on | |
| [Contact](#contact) | Optional | on | E-mail |
| [Blog](#blog) | Optional | on | Content |
| [Comments](#comments) | Optional | not available | Blog, content model v4 |
| [Newsletter](#newsletter) | Optional | on | E-mail |
| [Customers](#customers) | Optional | off | |
| [Statistics](#statistics) | Optional | on | |

"Not available" means that your development team makes the module available once. After that an administrator can switch it on.

![The newsletter module as an example. One switch covers everything in it: the sign-up form, the confirmation and unsubscribing for readers; management, permissions and settings for the team; sending, a section in the privacy policy, export and erasure in the background. Switched off, the form and the sending rest, the data stays, and unsubscribing still works.](../images/description/module.svg)

## Switching on and off

An administrator switches a module on the Modules page. A dialog first says what will appear or disappear on the website and in the admin area.

While a module is off, its pages answer as if they did not exist and its menu entry is gone. Campaigns are not sent, and customer replies are not collected.

Switching off deletes nothing by itself, but the regular cleanup of every module goes on. For example, daily statistics are deleted once they are older than the period you set, the content of old e-mails is removed, and sign-ups that nobody confirmed move to the trash. [Handling personal data](../privacy-operations.md) lists what is removed and when.

Readers can still unsubscribe from the newsletter, and administrators can still see and erase stored personal data. Deleting all data of a module is a separate action with its own confirmation.

## The modules of the base

### Website

The name of the site, the owner's details, colours and typeface, the picture for shared links, the legal texts, the cookie notice and the protection of the forms. Administrators change them under **Settings**. Editors can edit and publish the legal texts ([handbook](../handbook/website.md)).

Settings also hold the languages your team works in. The languages of the public website are part of the project's code.

Extend it: [site languages](../extension-points/site-languages.md), [legal texts](../extension-points/legal-texts-and-the-api-contract.md), [project configuration](../extension-points/project-configuration.md).

### Accounts

People who work in the admin area, their profiles, invitations and signed-in devices. The admin area lists them under **Users**. An account can be deactivated or moved to the trash and brought back later. The last administrator cannot be removed ([handbook](../handbook/accounts.md)).

Extend it: a module of your own brings permissions of its own and grants them to the existing profiles ([project modules](../extension-points/project-modules.md)).

### Content

Pages made of blocks such as text, picture, gallery, quote and video. Each language can be published by itself, at once or at a planned time, and changes to a public page can wait as a draft. Administrators arrange the menus. If the address of a page changes, the old one leads to the new one ([handbook](../handbook/content.md)).

Extend it: [block types](../extension-points/block-types.md), [content sets](../extension-points/project-content-sets.md) that fill an installation with your pages, [pages in code](../extension-points/adding-a-public-page.md).

### Media

Pictures and PDF documents in folders. A picture is checked when it arrives and converted into web formats in several sizes. It gets a title, an alternative text and a caption per language, and it stays protected until someone releases it. Without an alternative text it cannot be released. Each file shows where it is used ([handbook](../handbook/media.md), [technical guide](../media.md)).

Extend it: give a picture on a page of your own a fixed name in `backend/config/project/media-keys.yaml`, so that your team can exchange it ([adding a public page](../extension-points/adding-a-public-page.md)).

### E-mail

The sender account, the outbox and the state of delivery. Each e-mail of the installation goes through this module, so your team can see whether it left. An administrator can send it again, pause all sending, check the sending domain and lift the block on an address ([handbook](../handbook/email.md)).

The sender account can also know its mailbox (IMAP). basic can then file a copy of sent e-mails in the **Sent** folder, and it reads replies and delivery reports from the inbox. The guide [Set up the mail account](../guides/mail-account-step-by-step.md) explains both.

Extend it: [your own templates](../extension-points/template-overrides.md).

## The optional modules

### Contact

A form on the website, and a list of contact requests in the admin area. Your team assigns a request to a person, answers by e-mail, leaves internal notes and marks it as done. Spam is kept apart. If you want, the sender gets a confirmation by e-mail ([handbook](../handbook/contact.md)).

When a customer answers by e-mail, the answer appears in the same request. This needs the mailbox described under [E-mail](#e-mail). Files attached to an answer stay in the mailbox. An answer that cannot be matched with certainty is marked, so that someone checks the sender.

Extend it: [fields](../extension-points/contact-form-fields.md), [attachments](../extension-points/contact-attachments.md), and an [event](../extension-points/domain-events.md) for each new request that your own code can use.

### Blog

Posts with categories, tags and a teaser picture, published per language. A post can be scheduled, or shown only for a certain period. Visitors can follow the feed ([handbook](../handbook/blog.md)).

Extend it: [the card of a post](../extension-points/public-post-card.md), and blocks of your own as in Content.

### Comments

Visitors comment on a post, with a name and an e-mail address or as a signed-in customer. Every comment of a visitor waits for approval. Your team can answer below it, and an editor can close the comments of a single post ([handbook](../handbook/comments.md)).

The module needs content model v4, which is not the default yet. Choose it before you enter content, because existing pages and posts are not converted. [The guide for comments](../comments.md) shows the steps and names what is still missing.

### Newsletter

Readers sign up and confirm by e-mail. An administrator can also import people who have agreed elsewhere. Subscribers, lists and segments are open to administrators only. Editors can write a campaign, preview it and send a test. An administrator sends it to everyone, now or later ([handbook](../handbook/newsletter.md), [operation](../newsletter.md)).

Extend it: [where the sign-up form stands](../extension-points/newsletter-sections.md).

### Customers

One list of your private customers and companies, with addresses, contact details and contact persons. Administrators keep it; a customer needs no account, and saving one sends no e-mail ([handbook](../handbook/customers.md)).

An area of the website in which customers sign in, change their details and download their data is still being built. It is not part of a new installation, and it is not ready for a website in use ([technical guide](../customer-account.md)).

### Statistics

Visitors and page views per day, the most visited pages, where visitors came from and which addresses led nowhere. It counts without cookies and stores totals only. You set for how many days the numbers are kept. Visitors whose browser asks not to be counted are left out, unless you change that ([handbook](../handbook/statistics.md), [technical guide](../insights.md)).

## A module of your own

Your project can add modules that appear on the same page with the same switch. A module of your own consists of an entry in a manifest, code in the project area, its permissions and its pages in the admin area. It starts switched off. It is code that you build and deploy with your project; nothing is installed from the admin area while the website runs.

[Project modules](../extension-points/project-modules.md) states the contract and its present limits, and [chapter 4 of the developer path](../developer/04-own-module.md) builds one for courses.
