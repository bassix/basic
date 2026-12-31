# 2. An own look

## The situation

The site runs, and it looks like basic: orange and blue, the starter's typeface. Alderbrook wants clay tones and its own logo, in the light and the dark scheme, on the website, in the admin area and in the mails it sends.

## What basic offers

| Piece | What it does |
|---|---|
| `design/tokens.json` | The single source of every design value; the build-out's copy of `design/tokens.default.json` |
| `bin/frontend.sh tokens:build` | Validates the file, derives both schemes, writes the CSS, `design/tokens.report.md` and `design/tokens.email.json` |
| `themes` in the token file | `basic` is required and becomes the brand; `indigo`, `terracotta` and `sunset` are optional |
| The style guide at `/<locale>/styleguide` | Shows every component with the project's tokens, for signed-in staff |
| `make e2e-visual` | Compares the style guide against the project's own reference screenshots |

Reference: [design tokens and translations](../extension-points/design-tokens-and-translations.md) for the file and the brand assets, [project stylesheets and guards](../build-out-guide.md#project-stylesheets-and-guards) for what component styles may contain, [fonts](../fonts.md) for typefaces.

## Why we solved it this way

The usual way to restyle a site is to override CSS until it looks right. Two things spoke against it. Overrides know nothing about contrast, so a brand colour that reads well on white can fail unnoticed on the dark surface or in a mail client. And every override sits on a selector the next starter release may rename. With one token file the builder derives the light and the dark scheme from the same seeds and stops with an error when a text and its ground miss WCAG AA. Component styles may use only `@apply` and custom properties, which keeps a stray hex colour from bypassing that check.

## Example

Alderbrook changes its seed colours and rebuilds:

```json
"themes": {
  "basic": {
    "name": "Alderbrook",
    "seeds": { "primary": "#9a4a2f", "secondary": "#3f6b6b", "tertiary": "#b45309", "neutral": "#7a7168" }
  }
}
```

```sh
bin/frontend.sh tokens:build
bin/frontend.sh tokens:check
```

The excerpt leaves out `surface`, `heading`, `link` and `texture`, which stay in the file. The report and the mail tokens the build writes belong to the build-out too; they are committed with the change and never merged by hand.

## Through the factory

This step needs no design spec, because it changes values inside existing screens. It does need someone to look at the result: the QA walk covers the start page, a legal page and the admin sign-in in light and dark at 390, 1024 and 1440 px, and the pull request refreshes the project's visual references with `make e2e-visual ARGS="--update-snapshots"`. Where the builder corrected the tone of a role to reach its contrast, `design/tokens.report.md` marks that role in bold. Surface, heading and link colours are fixed and never corrected, so a miss there stops the build.

## What we suggest

Delete the three optional themes if Alderbrook wants one brand only. Start every component stylesheet with `@reference "#basic.css";` and use colour roles such as a surface and the text on it, since a role resolves in both schemes and a fixed tone does not. A starter test that rejects a legitimate project colour or font is a starter defect: keep the output and report it instead of weakening the value.

Next: [pages and content](03-pages-and-content.md).
