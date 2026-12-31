import { ChangeDetectionStrategy, Component } from '@angular/core';
import { OperatorApi } from '@basic/api';
import { ConsentState } from '@basic/components';
import {
  HEADER_OPTIONS,
  DEFAULT_HEADER_OPTIONS,
  PublicHeader,
  PublicFooter,
  FOOTER_OPTIONS,
  DEFAULT_FOOTER_OPTIONS,
  CURRENT_YEAR,
  type ShellLink,
} from '@basic/templates';
import { TranslocoPipe } from '@jsverse/transloco';
import { of } from 'rxjs';

import { AccountState } from '../../../../templates/public-shell/account-state';
import { PageEditState } from '../../../../templates/public-shell/public-header/page-edit-state';
import { SHELL_LOCALES } from '../../../../templates/public-shell/shell-locales';
import { OPERATOR } from '../../site/operator-fixture';

/** Contained example: data and changes belong only to this preview. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, PublicHeader, PublicFooter],
  providers: [
    { provide: SHELL_LOCALES, useValue: ['en'] },
    { provide: AccountState, useValue: { shown: () => false } },
    { provide: PageEditState, useValue: { href: () => null } },
    { provide: HEADER_OPTIONS, useValue: { ...DEFAULT_HEADER_OPTIONS, appearance: false } },
    { provide: OperatorApi, useValue: { get: () => of(OPERATOR) } },
    { provide: CURRENT_YEAR, useValue: 2026 },
    { provide: ConsentState, useValue: { eligible: () => false } },
    { provide: FOOTER_OPTIONS, useValue: DEFAULT_FOOTER_OPTIONS },
  ],
  selector: 'bx-build-out-language-demo',
  templateUrl: './build-out-language-demo.html',
  styleUrl: './build-out-language-demo.scss',
})
export class BuildOutLanguageDemo {
  protected readonly navItems: readonly ShellLink[] = [
    { labelKey: 'shell.home', path: '' },
    { labelKey: 'shell.contact', path: 'contact' },
  ];
  protected readonly legalLinks: readonly ShellLink[] = [
    { labelKey: 'shell.legalNotice', path: 'legal-notice' },
    { labelKey: 'shell.privacy', path: 'privacy' },
  ];
}
