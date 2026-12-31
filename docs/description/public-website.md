# The public website

This chapter describes what visitors get. The website is an Angular application that is rendered on the server. A visitor receives the finished page with the first answer and can read before any script has loaded.

## What visitors find

| Function | What it does for visitors | Where you change or extend it |
|---|---|---|
| Pages | Text, pictures, galleries, quotes, calls to action and videos in the order your editors choose | [Block types](../extension-points/block-types.md) for blocks of your own, [adding a public page](../extension-points/adding-a-public-page.md) for pages in code |
| Languages | Up to seven, each with its own address. The switch leads to the same page in the other language | [Site languages](../extension-points/site-languages.md), [texts](../extension-points/design-tokens-and-translations.md) |
| Header, menu and footer | A menu that works with the keyboard and fills the screen on a phone | [Routes and navigation](../extension-points/routes-navigation-and-content-projection.md), [page frame](../extension-points/page-frame-and-header.md), or [your own header and footer](../extension-points/replacing-the-public-header-and-footer-issue-1978.md) |
| Blog | Posts with categories and tags, and a feed for news readers | [Post card](../extension-points/public-post-card.md) |
| Comments | Visitors write below a post. The comment appears after your team approves it | [Comments](../comments.md) |
| Contact form | Says whether the message was accepted. It also works without JavaScript | [Fields](../extension-points/contact-form-fields.md), [attachments](../extension-points/contact-attachments.md) |
| Newsletter | Sign-up with a confirmation by e-mail, and a link to unsubscribe in every issue | [Newsletter sections](../extension-points/newsletter-sections.md) |
| Customer area | Still being built and not ready for use: sign in, change one's own details, download one's data, close the account | [Customer account](../customer-account.md) |
| Legal pages | Legal notice, privacy policy and, if you want, terms, filled with your details | [Legal texts](../extension-points/legal-texts-and-the-api-contract.md) |
| Look | Light, dark or as the device is set, and a choice of colour themes | [Design system](design-system.md) |
| External media | With the cookie notice on, videos of other providers load only after consent. Without it they load at once | [Cookie notice](../extension-points/cookie-notice-and-external-media.md) |
| Moving pictures | Motion that stops when a visitor asks for less movement | [Continuous motion](../extension-points/continuous-motion-r-93-30-1958.md) |

## How a page reaches the browser

A request arrives at the server and goes to the part that renders the website. That part asks the API for the content and sends the finished HTML. The browser shows it, loads the script and takes over from there, without asking for the same data again.

Search engines therefore read the same text as people. The language and the chosen colour scheme are known before the first pixel is drawn, so a dark page does not flash white. If the script fails to load, the text is still there.

## What search engines get

Each page has its title, a description, its canonical address and links to its other languages. A sitemap lists the public pages, and [routes of your own](../extension-points/sitemap-entries-for-project-routes.md) can join it. Copies for development and testing ask search engines to stay away until you decide otherwise.

## What the website keeps to itself

- Drafts and unpublished languages answer as if they did not exist.
- E-mail addresses and phone numbers are encoded in the page and become readable in the browser. This makes collecting them harder, but it is no secret ([security](../security.md#contact-data-and-masking)).
- The form protection works without an external service and without a picture puzzle.

## How it is measured

The [product scope](../../plan/90-reference/91-product.md#public-website) sets targets for speed, accessibility and search on the start page, a post and the contact page. Automatic checks look for accessibility errors in light and dark. They do not replace a test with people who depend on it.
