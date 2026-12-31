import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LANGUAGE_NAMES, type Locale, SUPPORTED_LOCALES, languageCookie } from '@basic/i18n';
import { TranslocoPipe } from '@jsverse/transloco';

import { LanguageLinks, orderedLocales } from '../language-switch/language-links';
import { MenuButton } from '../menu-button/menu-button';
import { MenuRadio } from '../menu-button/menu-radio';

/**
 * Compact language switcher for the header bar: a menu button with the language icon and the code of the current
 * language ("EN") opens a menu of the seven languages by their own name. Like `bx-language-switch` every item is a link
 * to the same page in that language (same sub-path, query string and fragment, see `LanguageLinks`), and a click
 * remembers the choice in the `bx_lang` cookie.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MenuButton, MenuRadio, RouterLink, TranslocoPipe],
  selector: 'bx-language-menu',
  styleUrl: './language-menu.scss',
  templateUrl: './language-menu.html',
})
export class LanguageMenu {
  /** Active language of the page. */
  public readonly active = input.required<Locale>();
  /** Which edge of the button the menu lines up with; "end" at the right edge of a page (the header). */
  public readonly align = input<'start' | 'end'>('end');

  protected readonly links = inject(LanguageLinks);
  public readonly disabledHint = input<string>();
  /** The languages that come first (the header option `languageOrder`); the others follow in the order of the site. */
  public readonly order = input<readonly Locale[]>([]);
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
