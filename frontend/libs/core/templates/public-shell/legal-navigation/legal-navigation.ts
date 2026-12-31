import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Navigation } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import { PUBLIC_SHELL } from '../shell-context';
import { shellLinks } from '../shell-links';

/** The shell's obligatory legal destinations, including terms while enabled by the site. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Navigation, TranslocoPipe],
  selector: 'bx-legal-navigation',
  templateUrl: './legal-navigation.html',
})
export class LegalNavigation {
  private readonly shell = inject(PUBLIC_SHELL);
  protected readonly links = shellLinks(this.shell.legalLinks, this.shell.locale);
}
