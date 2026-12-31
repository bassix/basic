import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import {
  disabled,
  FormField,
  form,
  maxError,
  pattern,
  readonly,
  required,
  validate,
} from '@angular/forms/signals';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  ANTISPAM_CHALLENGES,
  BUDGET_MAX,
  phpTrim,
  SPAM_WORDS_MAX,
  spamWordProblem,
} from '@basic/api';
import {
  AdminSaveRecovery,
  Alert,
  Button,
  Chip,
  Dialog,
  FormFieldWrapper,
  Input,
  RadioGroup,
  type RadioOption,
  SectionFooter,
  SectionNav,
  Skeleton,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { SignedInDevices } from '@basic/contexts/accounts/shared';
import { TranslocoPipe } from '@jsverse/transloco';

import { AdminHint } from '../../../../features/admin-layout/admin-hint';
import { CODEC, FORM_BUDGETS, POSITIVE } from '../../../../features/admin-settings/security-codec';
import { SettingsPage } from '../../../../features/admin-settings/settings-page';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:keydown)': 'shortcut($event)',
    '(window:beforeunload)': 'page.unload($event)',
  },
  imports: [
    SignedInDevices,
    AdminHint,
    AdminSaveRecovery,
    Alert,
    Button,
    Chip,
    Dialog,
    FormField,
    FormFieldWrapper,
    Input,
    RadioGroup,
    RouterLink,
    Skeleton,
    SectionNav,
    SectionFooter,
    TranslocoPipe,
  ],
  selector: 'bx-settings-security',
  styleUrl: '../../../../features/admin-settings/settings-form.scss',
  templateUrl: './settings-security.html',
})
export class SettingsSecurity {
  protected readonly session = inject(AdminSession);
  protected readonly protection =
    inject(ActivatedRoute).snapshot.routeConfig?.path === 'settings/form-protection';
  protected readonly page = new SettingsPage(
    'security',
    CODEC,
    true,
    this.protection ? 'form-protection' : undefined,
  );
  protected readonly budgets = FORM_BUDGETS;
  protected readonly word = signal('');
  protected readonly wordError = signal<string | undefined>(undefined);
  protected readonly challenges = computed((): RadioOption[] =>
    ANTISPAM_CHALLENGES.map(value => ({
      value,
      label: this.page.t(`admin.settings.security.challenge.${value}`),
    })),
  );

  protected readonly form = form(this.page.model, path => {
    required(path.rememberDays);
    pattern(path.rememberDays, POSITIVE);
    validate(path.rememberDays, ({ value }) => (Number(value()) > 365 ? maxError(365) : undefined));
    readonly(path, () => !this.page.canWrite);
    // a radio group has no read-only state of its own
    disabled(path.antispam.challenge, () => !this.page.canWrite);

    for (const budget of FORM_BUDGETS) {
      required(path.antispam.budgets[budget]);
      pattern(path.antispam.budgets[budget], POSITIVE);
      validate(path.antispam.budgets[budget], ({ value }) =>
        Number(value()) > BUDGET_MAX ? maxError(BUDGET_MAX) : undefined,
      );
    }
  });

  private readonly router = inject(Router);
  protected readonly deviceGeneration = (): number => this.session.generation();
  protected readonly beforeEndDevice = (): boolean | Promise<boolean> =>
    !this.page.saving() && this.canLeave();
  protected readonly sections = computed(() => {
    const sections = this.page.sections();
    if (this.protection) return sections;
    return [
      ...sections,
      { id: 'settings-sessions', title: this.page.t('auth.devices.title'), changes: 0 },
    ];
  });

  protected async deviceEnded(): Promise<void> {
    await this.page.discard('settings-devices');
    this.session.clear();
    await this.router.navigate(['/login'], { queryParams: { notice: 'signedOut' } });
  }

  protected shortcut(event: KeyboardEvent): void {
    this.page.shortcut(event, this.form);
  }
  constructor() {
    this.page.configure(
      this.protection
        ? [
            {
              id: 'settings-antispam',
              title: 'admin.settings.security.antispam',
              fields: ['antispam.challenge', 'antispam.spamWords'],
              endpoint: 'form-protection',
              root: 'antispam.challenge',
            },
            {
              id: 'settings-budgets',
              title: 'admin.settings.security.budgets',
              fields: FORM_BUDGETS.map(budget => 'antispam.budgets.' + budget),
              endpoint: 'form-protection',
              root: 'antispam.budgets',
            },
          ]
        : [
            {
              id: 'settings-devices',
              title: 'auth.devices.remember',
              fields: ['rememberDays'],
              endpoint: 'security',
              root: 'rememberDays',
            },
          ],
    );
  }
  public canLeave(): boolean | Promise<boolean> {
    return this.page.canLeave();
  }

  protected addWord(): void {
    const word = phpTrim(this.word());
    const words = this.form.antispam.spamWords().value;
    const problem =
      words().length >= SPAM_WORDS_MAX ? 'too_long' : spamWordProblem(this.word(), words());

    this.wordError.set(problem && this.page.t(`admin.settings.error.${problem}`));

    if (problem === undefined) {
      words.update(list => [...list, word]);
      this.word.set('');
    }
  }

  protected removeWord(index: number): void {
    this.form.antispam.spamWords().value.update(list => list.filter((_, row) => row !== index));
  }
}
