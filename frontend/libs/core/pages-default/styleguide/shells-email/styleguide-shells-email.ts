import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  resource,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { MailPreviewsApi, SiteApi } from '@basic/api';
import { Button, FormFieldWrapper, MailPreview, Select } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { EMAIL_TOKENS } from '../../../templates/shells';
import { injectScopedTexts } from '../scoped-texts';
import { StyleguideSection } from '../section/styleguide-section';
import { Swatch } from '../swatch/swatch';
import { ThemeStage } from '../themes/theme-stage';

/** One real Twig preview: validated URL state drives both pickers and the request, including first render. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Button,
    FormFieldWrapper,
    MailPreview,
    Select,
    StyleguideSection,
    Swatch,
    ThemeStage,
    TranslocoPipe,
  ],
  selector: 'bx-styleguide-shells-email',
  styleUrls: ['../styleguide-table.scss', './styleguide-shells-email.scss'],
  templateUrl: './styleguide-shells-email.html',
})
export class StyleguideShellsEmail {
  protected readonly schemes = ['light', 'dark'] as const;
  protected readonly widths = ['narrow', 'wide'] as const;
  protected readonly limits = ['light', 'dark', 'tables', 'resources', 'escape'] as const;
  protected readonly colors = Object.entries(EMAIL_TOKENS.colors);
  protected readonly fontFamily = EMAIL_TOKENS.fontFamily;
  protected readonly code = `{% extends 'mail/base.html.twig' %}
{% block content %}…{% endblock %}

<bx-mail-preview [html]="mail.html" [text]="mail.text"
  htmlHeading="Mail" textHeading="Plain text" layout="stack" scheme="dark" width="narrow"
  [inbox]="{ subject: mail.subject, previewText: previewText }" />`;

  private readonly api = inject(MailPreviewsApi);
  private readonly site = inject(SiteApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly query = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  private readonly templateNames = injectScopedTexts('mails.items', [
    'contact-operator.name',
    'contact-confirmation.name',
    'contact-reply.name',
    'invitation.name',
    'password-reset.name',
    'password-reset-notice.name',
    'password-changed.name',
    'newsletter_confirm.name',
    'contact-assignment.name',
    'comment-notification.name',
    'password-reset-requests.name',
    'password-reset-requests-customer.name',
    'mail-account-test.name',
    'newsletter.name',
  ]);

  protected readonly catalogue = resource({
    loader: async () => {
      const [catalogue, site] = await Promise.all([
        firstValueFrom(this.api.list()),
        firstValueFrom(this.site.get()),
      ]);

      return { ...catalogue, defaultLocale: site.defaultLocale };
    },
  });
  protected readonly selection = linkedSignal(
    () => {
      if (!this.catalogue.hasValue()) return undefined;
      const catalogue = this.catalogue.value();
      const requestedTemplate = this.query().get('template');
      const requestedLocale = this.query().get('locale');
      const template =
        catalogue.templates.find(item => item === requestedTemplate) ?? catalogue.templates[0];
      const locale =
        catalogue.locales.find(item => item === requestedLocale) ??
        catalogue.locales.find(item => item === catalogue.defaultLocale) ??
        catalogue.locales[0];

      return template === undefined || locale === undefined ? undefined : { template, locale };
    },
    {
      equal: (previous, next) =>
        previous?.template === next?.template && previous?.locale === next?.locale,
    },
  );
  protected readonly templateOptions = computed(() => {
    const names: Readonly<Record<string, string>> = this.templateNames();

    return (this.catalogue.value()?.templates ?? []).map(value => ({
      value,
      label: names[`${value}.name`] ?? value,
    }));
  });
  protected readonly localeOptions = computed(() =>
    (this.catalogue.value()?.locales ?? []).map(value => ({ value, label: value.toUpperCase() })),
  );
  protected readonly preview = resource({
    params: () => this.selection(),
    loader: ({ params }) => firstValueFrom(this.api.get(params.template, params.locale)),
  });

  protected retry(): void {
    if (this.catalogue.error() || this.selection() === undefined) this.catalogue.reload();
    else this.preview.reload();
  }

  protected select(field: 'template' | 'locale', value: string): void {
    const selection = this.selection();
    if (selection === undefined) return;

    const catalogue = this.catalogue.value();
    const template = catalogue?.templates.find(
      item => item === (field === 'template' ? value : selection.template),
    );
    const locale = catalogue?.locales.find(
      item => item === (field === 'locale' ? value : selection.locale),
    );
    if (template === undefined || locale === undefined) return;
    const next = { template, locale };
    this.selection.set(next);

    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: next,
      queryParamsHandling: 'merge',
      preserveFragment: true,
    });
  }
}
