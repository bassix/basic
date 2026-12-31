# Replacing the public header and footer (issue 1978)

Set `SITE_HEADER.component` in `frontend/libs/project/site.ts` and/or `SITE_FOOTER.component` in
`frontend/libs/project/shell.ts` to a standalone project component with no required inputs. Each replaces the whole
part, independently. Leave it unset or `null` to keep the starter part and all its existing options. The replacement
renders eagerly in the same shell; the skip link, focusable `main#main`, page frame and cookie-notice host stay owned
by the starter. No core file or app provider needs changing.

Inject `PUBLIC_SHELL` from `@basic/templates` for live signals: `siteName`, `locale`, `focused`, `navItems`,
`navigationItems`, `footerItems` and `legalLinks`. `navigationItems` is `null` when the shell should fall back to
`shellLinks(shell.navItems, shell.locale)`; an empty array is an intentionally empty menu. Honor `focused` on task
pages by omitting the main navigation and account controls. The replacement owns its layout and which optional
controls it composes; the starter's presentation options apply to the starter parts.

Available building blocks (import the named symbols, so unused blocks stay out of the initial bundle):

| Part / export                                                | Public import                           | Inputs and contract                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------ | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Skip target (`PublicShell`; `SkipLink` for a separate shell) | `@basic/templates`; `@basic/components` | The app layout keeps the first skip link; `PublicShell` supplies `<main id="main" tabindex="-1">`. A replacement supplies one `header`/`banner` and one `footer`/`contentinfo`, leaves the target visible and focusable, never duplicates `main` or its ID, and never intercepts the skip action. `SkipLink.target` defaults to `main`; no extra skip link belongs in a replacement.                                                                   |
| Desktop navigation: `Navigation`, `NavigationItem`           | `@basic/components`                     | Required `label`, `items`; optional `orientation` (`top`/`side`), `overflow`, `measureRow`, `moreLabel`, `submenuLabel`, `preserveQuery`, `nativeLinks`. Items carry `current`, `children`, `linkParent` and destinations with query/fragment; ancestor toggles expose `data-current`. Pass localized labels.                                                                                                                                          |
| Mobile menu: `NavigationOverlay`                             | `@basic/templates`                      | Required `items` (the same live array as desktop); two-way `open`; optional translated `heading`, `label`, `submenuLabel` (existing shell translations by default). Fullscreen native modal: focus containment, close button, Escape, opener focus return, scroll lock, close on navigation or any selected link, including the current URL. Call `show(opener: HTMLElement)` from the project's trigger; project extra controls after the navigation. |
| Navigation adapters: `navigationLinks`, `shellLinks`         | `@basic/templates`                      | `navigationLinks(entries, locale, defaultLocale, currentUrl)` converts managed entries, marks the selected destination and keeps nested groups, query strings and fragments. `shellLinks(linksSignal, localeSignal)` converts translated route-key links and follows router changes. Prefer `shell.navigationItems() ?? fallback()`; an empty array stays empty.                                                                                       |
| Language: `LanguageSwitch`, `LanguageMenu`                   | `@basic/components`                     | Required `active` (`shell.locale()`); optional `order`; switch: `label`, `nowrap`, `plain`, `inline`, `inverse`, `bandDark`; menu: `align`. Preserve translated destinations, query strings and fragments; render no control when the site offers one language.                                                                                                                                                                                        |
| Appearance: `AppearanceMenu`                                 | `@basic/components`                     | Optional `label`, `icon` (default `palette`), `text` (visible trigger text), `align`, `placement` (`below`/`above`). Projects `[appearance-label]` (accessible label) and `[appearance-icon]` (decorative icon) slots. Shares `ThemeService`; renders nothing when the scheme is pinned.                                                                                                                                                               |
| Account: `AccountEntry`, `AccountMenu`                       | `@basic/templates`                      | Required `locale`; optional `compact`, `editHref`. Prefer `AccountEntry`: owns session state, sign-in, deferred signed-in `AccountMenu` and sign-out. A directly composed `AccountMenu` emits `signOutRequested`, which its owner must handle. Omit account controls on focused pages.                                                                                                                                                                 |
| Legal: `LegalNavigation`                                     | `@basic/templates`                      | No inputs; injects `PUBLIC_SHELL`, renders live localized `legalLinks`, including terms when enabled.                                                                                                                                                                                                                                                                                                                                                  |
| Cookie settings: `CookieSettingsLink`                        | `@basic/templates`                      | No inputs; reopens the shared notice and hides when ineligible, including style-guide pages.                                                                                                                                                                                                                                                                                                                                                           |
| Operator address and contacts: `OperatorBlock`               | `@basic/templates`                      | No required inputs; reads the shared `OperatorApi`. Optional `columns`, `row`, `compact`, `preview`, `brandRow`, `muted`, `contactLabels` (`text`/`icons`), `positions`, `hiddenColumns`, `quick`/`legal` template slots. Address lines are public text; contact lines are decoded only after hydration. Empty fields have no line; includes the no-JavaScript note.                                                                                   |
| Individual contact lines: `ContactLink`, `ContactNoscript`   | `@basic/components`; `@basic/templates` | `ContactLink.kind` required: `email`, `phone`, `mobile`, `whatsapp`, `fax`. Reads only explicitly public encoded fields; emits no value, link or encoded part in SSR HTML, decodes after hydration. Pair with `ContactNoscript` (`link` defaults to `true`) when using individual lines outside `OperatorBlock`. Never decode in a project template or print raw public addresses in SSR (R-95-03/04).                                                 |
| Site name and logo: `PUBLIC_SHELL`, `SITE_NAME`, `Logo`      | `@basic/templates`                      | Use `shell.siteName()` inside the shell, inject `SITE_NAME` elsewhere. `Logo`: optional `label` (site name), `fit` (`width`/`height`), `variant` (`full`/`wordmark`/`mark`), `compact`, `compactOnly`, `override` (`LogoImage`). Project brand configuration supplies light/dark artwork; the logo keeps its brand colours under R-21-54.                                                                                                              |

All these components use ordinary light DOM with Angular's emulated styles, never shadow DOM. A project's global
stylesheet can target their `bx-*` hosts and descendants (use enough specificity to override component styles).
Control surfaces, labels, links, focus rings and spacing use generated role and layout tokens, so project token
changes apply in light and dark schemes. Logo artwork is the corporate-identity exception required by
[R-21-54](../../plan/90-reference/93-design-system.md): its original brand colours are preserved, including imported images.

A minimal pair (put each component in its own project directory; visible labels use the existing translations):

```typescript
// frontend/libs/project/project-header/project-header.ts
import { ChangeDetectionStrategy, Component, inject } from "@angular/core";
import { AppearanceMenu, LanguageSwitch, Navigation } from "@basic/components";
import { AccountEntry, Logo, NavigationOverlay, PUBLIC_SHELL, shellLinks } from "@basic/templates";
import { TranslocoPipe } from "@jsverse/transloco";

@Component({
  selector: "bx-project-header",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AccountEntry, AppearanceMenu, LanguageSwitch, Logo, Navigation, NavigationOverlay, TranslocoPipe],
  template: `<header>
    <bx-logo [label]="shell.siteName()" />
    @if (!shell.focused()) {
      <bx-navigation [label]="'shell.navLabel' | transloco" [items]="shell.navigationItems() ?? fallback()" />
      <button #opener type="button" (click)="overlay.show(opener)">{{ "shell.menuOpen" | transloco }}</button>
      <bx-navigation-overlay #overlay [items]="shell.navigationItems() ?? fallback()">
        <bx-language-switch [active]="shell.locale()" />
      </bx-navigation-overlay>
      <bx-account-entry [locale]="shell.locale()" />
    }
    <bx-language-switch [active]="shell.locale()" />
    <bx-appearance-menu>
      <span appearance-label>{{ "appearance.label" | transloco }}</span>
      <span appearance-icon aria-hidden="true">◐</span>
    </bx-appearance-menu>
  </header>`,
})
export class ProjectHeader {
  protected readonly shell = inject(PUBLIC_SHELL);
  protected readonly fallback = shellLinks(this.shell.navItems, this.shell.locale);
}
```

```typescript
// frontend/libs/project/project-footer/project-footer.ts
import { ChangeDetectionStrategy, Component, inject } from "@angular/core";
import { ContactLink } from "@basic/components";
import { ContactNoscript, CookieSettingsLink, LegalNavigation, OperatorBlock, PUBLIC_SHELL } from "@basic/templates";

@Component({
  selector: "bx-project-footer",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ContactLink, ContactNoscript, CookieSettingsLink, LegalNavigation, OperatorBlock],
  template: `<footer>
    {{ shell.siteName() }}
    <bx-legal-navigation />
    <bx-cookie-settings-link />
    <bx-operator-block columns [hiddenColumns]="['contact']" />
    <bx-contact-link kind="phone" />
    <bx-contact-link kind="email" />
    <bx-contact-noscript />
  </footer>`,
})
export class ProjectFooter {
  protected readonly shell = inject(PUBLIC_SHELL);
}
```

Import `ProjectHeader` into `site.ts` and add `component: ProjectHeader` to the existing `SITE_HEADER` object.
Import `ProjectFooter` into `shell.ts` and set `SITE_FOOTER = { ...DEFAULT_FOOTER_OPTIONS, component: ProjectFooter }`.
Keep the existing type annotations and other project options.

Run the configured contract locally with the resource gate:

```bash
bin/resource-gate.sh 'Shell conformance' -- sh -c \
  'cd frontend && corepack yarn jest apps/public/src/app/layout/shell-conformance.spec.ts --runInBand'
```

The build-out conformance runner also has a `shell-conformance` step. Both render the actual configured parts in
every offered language, on ordinary and focused pages, with cookie settings on and off. They refuse a shell without
one `banner` and one `contentinfo` landmark, the focusable skip target, named legal-notice and privacy links,
cookie settings when eligible, or language links for every offered language on a multilingual site. The check clicks
each eligible cookie-settings control on ordinary and focused pages, including after eligibility returns, and requires
it to reopen consent settings. It opens language menus through their accessible triggers before checking destinations.
It applies `SITE_LOCALES` and loads the same core and project catalogues as the public app. Explicit landmark
roles are accepted. Hidden/inert markup and closed dialogs do not satisfy the obligations. This DOM contract does
not replace the browser accessibility and layout walk. A minimal replacement fixture and the missing-obligation
cases live in `public-shell.spec.ts`, `shell-obligations.spec.ts` and `shell-fixture.spec.ts`.
