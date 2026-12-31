import {
  ChangeDetectionStrategy,
  Component,
  booleanAttribute,
  inject,
  input,
  output,
} from '@angular/core';
import { MenuButton, MenuRadio } from '@basic/components';
import { LANGUAGE_NAMES, type Locale, KNOWN_LOCALES } from '@basic/i18n';
import { TranslocoPipe } from '@jsverse/transloco';

import { AdminLanguage } from './admin-language';

/**
 * Language choice of the admin: the menu button of `bx-language-menu` with the seven languages as buttons, because the
 * admin has no language in its URL. A choice switches the texts at once and is remembered in the browser
 * (`AdminLanguage`); `chosen` tells the host at once, which saves it to the account when somebody is signed in.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MenuButton, MenuRadio, TranslocoPipe],
  selector: 'bx-admin-language-menu',
  styleUrl: './admin-language-menu.scss',
  templateUrl: './admin-language-menu.html',
})
export class AdminLanguageMenu {
  /** Which edge of the button the menu lines up with. */
  public readonly submenu = input(false, { transform: booleanAttribute });
  public readonly align = input<'start' | 'end'>('end');
  /** Where the menu opens: below the button, or above it at the foot of the navigation drawer. */
  public readonly placement = input<'below' | 'above'>('below');
  public readonly disabledHint = input<string>();
  /** Below `lg` a touch target of 44 px. */
  public readonly touch = input(false, { transform: booleanAttribute });

  /** The language the person picked, after it is active. */
  public readonly chosen = output<Locale>();

  protected readonly language = inject(AdminLanguage);
  protected readonly locales = KNOWN_LOCALES;
  protected readonly names = LANGUAGE_NAMES;

  /** The choice is announced at the click, so hosts see the choices in the order they were made. */
  protected choose(locale: Locale): Promise<void> {
    this.chosen.emit(locale);

    return this.language.choose(locale);
  }
}
