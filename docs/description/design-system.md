# The design system

One file, `design/tokens.json`, holds the colours, the typeface, the spacing and the corners. Everything a person sees follows from it, from the start page to the e-mail with a new password.

![One file holds the colours, the typeface, the spacing and the corners. The build works out every shade and measures the contrast. The website, the admin area, the e-mails and the style guide use the result.](../images/description/design.svg)

## What happens when you change a colour

You enter one base colour, for example your blue. The build derives all shades from it, for light and for dark. Then it measures every pair of text and background against the accepted minimum. If a pair is too weak, it corrects the shade and says so in a report. If a correction is not enough, the build stops.

You see the result in the [style guide](../handbook/style-guide.md) before a visitor does.

```bash
cd frontend
corepack yarn tokens:build     # derives the shades and writes the report
```

## What it consists of

- **Tokens.** The named values, such as "background of a card". Code uses the name and never a colour code.
- **Themes.** The starter brings four: Basic, Indigo, Terracotta and Sunset. Visitors can choose one, and an administrator sets the default.
- **Components.** Buttons, fields, lists, dialogs and the other parts of a page. Website and admin area use the same ones, the admin area in a denser size.
- **Templates.** The frames of pages, for example the header and footer, a text page or the sign-in.
- **E-mails.** They use the same colours and typeface, as far as mail programs allow it.
- **Style guide.** A page in the running installation that shows each part in all states. Signed-in staff can open it.

The typeface Jost comes with the starter and is delivered from your own server. [Fonts](../fonts.md) explains how to replace it.

## Where you extend it

| You want | Place |
|---|---|
| Your colours, typeface and spacing | [Design tokens](../extension-points/design-tokens-and-translations.md), and [chapter 2 of the developer path](../developer/02-own-look.md) as an example |
| Your logo and font files | `frontend/libs/project/brand/`, see [brand files](../extension-points/design-tokens-and-translations.md#brand-fonts-logo-favicons-banner-icons) |
| Your own components and page blocks | `frontend/libs/project/`, see [block types](../extension-points/block-types.md) |
| Other words on the screen | `frontend/libs/project/i18n/`, see [translations](../extension-points/design-tokens-and-translations.md) |
| Styles of your own | The rules in the [build-out guide](../build-out-guide.md#project-stylesheets-and-guards) |

The [design reference](../../plan/90-reference/93-design-system.md) states the layers and rules in full.
