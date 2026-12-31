import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  booleanAttribute,
  computed,
  inject,
  input,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { LANGUAGE_NAMES, type Locale, SUPPORTED_LOCALES, languageCookie } from '@basic/i18n';
import { TranslocoPipe } from '@jsverse/transloco';

import { LanguageLinks, orderedLocales } from './language-links';

/**
 * Language switcher: one link per supported language, to the same page in that language (same sub-path, query string
 * and fragment; the root of the language on the not-found page, see `LanguageLinks`). The links work without
 * JavaScript; with JavaScript a click also remembers the choice in the `bx_lang` cookie, which the SSR server reads
 * when it redirects a request without a language prefix (a manual choice takes precedence over Accept-Language).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe],
  selector: 'bx-language-switch',
  styleUrl: './language-switch.scss',
  templateUrl: './language-switch.html',
})
export class LanguageSwitch {
  /** Active language of the page. */
  public readonly active = input.required<Locale>();
  /** Accessible name of the landmark; give each switch of a page its own (header and footer), default "Language". */
  public readonly label = input<string>();

  /** Keeps the links in one row (the header bar) instead of wrapping them. */
  public readonly nowrap = input(false, { transform: booleanAttribute });
  /** Plain text links in a compact row (the page footer) instead of chips. */
  public readonly plain = input(false, { transform: booleanAttribute });

  /** The bar variant `DE | EN | FR`: the language codes as text, separated by bars, the full name as the link title. */
  public readonly inline = input(false, { transform: booleanAttribute });

  /** Light text for a dark band (the dark footer bar). */
  public readonly bandDark = input(false, { transform: booleanAttribute });

  public readonly inverse = input(false, { transform: booleanAttribute });

  public readonly disabledHint = input<string>();
  /** The languages that come first, in this order; the others follow in the default order. */
  public readonly order = input<readonly Locale[]>([]);

  protected readonly links = inject(LanguageLinks);
  protected readonly locales = computed(() =>
    orderedLocales(this.order()).filter(locale => this.links.available()?.includes(locale) ?? true),
  );
  protected readonly names = LANGUAGE_NAMES;
  protected readonly multilingual = SUPPORTED_LOCALES.length > 1;

  private readonly document = inject(DOCUMENT);

  protected remember(locale: Locale): void {
    this.document.cookie = languageCookie(locale, this.document.location?.protocol === 'https:');
  }
}
