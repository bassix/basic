import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  CSP_NONCE,
  computed,
  DestroyRef,
  effect,
  inject,
  resource,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  disabled,
  FormField,
  form,
  maxLength,
  pattern,
  readonly,
  required,
} from '@angular/forms/signals';
import { ActivatedRoute } from '@angular/router';
import {
  FONT_PRESETS,
  type FontPreset,
  MediaApi,
  SETTINGS_SEEDS,
  type SettingsSeed,
  SITE_NAME_MAX_LENGTH,
  shareImageRendition,
} from '@basic/api';
import {
  AdminSaveRecovery,
  Alert,
  Button,
  Checkbox,
  Dialog,
  FormFieldWrapper,
  Input,
  SectionFooter,
  SectionNav,
  Select,
  type SelectOption,
  Skeleton,
  ThemeService,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { type MediaAsset, MediaPicker } from '@basic/contexts/media';
import { AdminSite, THEME_SOURCE } from '@basic/contexts/website/admin/site';
import { LANGUAGE_NAMES, type Locale, SUPPORTED_LOCALES } from '@basic/i18n';
import { Logo } from '@basic/templates';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { AdminHint } from '../../../../features/admin-layout/admin-hint';
import { CODEC, HEX } from '../../../../features/admin-settings/identity-codec';
import { SettingsPage } from '../../../../features/admin-settings/settings-page';
import { AdminOperator } from '../operator';

import { PREVIEW_SCHEMES, themePreview } from './theme-preview';

/** Id of the `<style>` element with the preview variables. */
export const PREVIEW_STYLE_ID = 'bx-settings-preview';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:keydown)': 'shortcut($event)',
    '(window:beforeunload)': 'page.unload($event)',
  },
  imports: [
    AdminHint,
    AdminSaveRecovery,
    Alert,
    Button,
    Checkbox,
    AdminOperator,
    Dialog,
    FormField,
    FormFieldWrapper,
    Input,
    Logo,
    MediaPicker,
    Select,
    Skeleton,
    SectionNav,
    SectionFooter,
    TranslocoPipe,
  ],
  selector: 'bx-settings-identity',
  styleUrl: '../../../../features/admin-settings/settings-form.scss',
  templateUrl: './settings-identity.html',
})
export class SettingsIdentity {
  protected readonly session = inject(AdminSession);
  protected readonly sharePicker = signal(false);
  protected readonly invalidShareImage = signal(false);
  private readonly media = inject(MediaApi);
  private readonly destroy = inject(DestroyRef);
  private selection = 0;

  protected async chooseShareImage(asset: MediaAsset): Promise<void> {
    if (!this.page.canWrite || !this.session.can('media.read')) return;
    const selection = ++this.selection;
    this.invalidShareImage.set(false);
    const key = asset.key;
    if (
      asset.trashed ||
      asset.kind !== 'image' ||
      asset.status !== 'ready' ||
      asset.releaseState !== 'public' ||
      key === null
    ) {
      this.invalidShareImage.set(true);
      return;
    }
    try {
      const projection = await firstValueFrom(
        this.media
          .byKey(key, this.page.model().defaultLocale as Locale)
          .pipe(takeUntilDestroyed(this.destroy)),
      );
      if (
        selection !== this.selection ||
        this.destroy.destroyed ||
        !this.page.canWrite ||
        !this.session.can('media.read')
      )
        return;
      if (shareImageRendition(projection) === undefined) {
        this.invalidShareImage.set(true);
        return;
      }
      this.form.defaultShareImage().value.set(key);
    } catch {
      if (!this.destroy.destroyed && selection === this.selection) this.invalidShareImage.set(true);
    }
  }

  protected removeShareImage(): void {
    if (!this.page.canWrite) return;
    ++this.selection;
    this.invalidShareImage.set(false);
    this.form.defaultShareImage().value.set(null);
  }

  protected readonly identity = this.session.can('settings.identity.read');
  protected readonly design =
    inject(ActivatedRoute).snapshot.routeConfig?.path === 'settings/design';
  protected readonly page = new SettingsPage(
    'identity',
    CODEC,
    this.identity,
    this.design ? 'design' : 'website',
  );
  /** The active logo until a media picker for the admin is available: bx-logo
   * with the stored site name, as in the sidebar. */
  protected readonly site = inject(AdminSite).name;
  protected readonly locales = SUPPORTED_LOCALES;
  protected readonly names = LANGUAGE_NAMES;
  protected readonly seeds = SETTINGS_SEEDS;
  protected readonly schemes = PREVIEW_SCHEMES;
  protected readonly fonts = computed((): SelectOption[] =>
    FONT_PRESETS.map(value => ({ value, label: this.page.t(`admin.settings.font.${value}`) })),
  );

  protected readonly form = form(this.page.model, path => {
    readonly(path, () => !this.page.canWrite);
    // a select and a checkbox have no read-only state of their own
    disabled(path.defaultLocale, () => !this.page.canWrite);
    disabled(path.theme.fontPreset, () => !this.page.canWrite);
    disabled(path.accountHeaderLink, () => !this.page.canWrite);
    disabled(path.registration, () => !this.page.canWrite);
    required(path.siteName);
    maxLength(path.siteName, SITE_NAME_MAX_LENGTH);

    for (const seed of SETTINGS_SEEDS) {
      pattern(path.theme.seeds[seed], HEX);
    }
  });

  /** The default language is one of the active ones; the active ones always keep it. */
  protected readonly defaults = computed((): SelectOption[] =>
    this.page.model().locales.map(value => ({ value, label: LANGUAGE_NAMES[value] })),
  );

  private readonly source = resource({
    params: () => (this.design ? true : undefined),
    loader: inject(THEME_SOURCE),
  });
  private readonly theme = inject(ThemeService);

  protected readonly state = computed(() => {
    if (!this.design) return this.page.state();
    if (this.source.isLoading()) return 'loading';
    if (this.source.error()) return 'failed';

    return this.page.state();
  });

  protected readonly preview = computed(() => {
    const { seeds, fontPreset } = this.page.model().theme;
    const source = this.source.hasValue() ? this.source.value() : undefined;

    if (source === undefined) return null;

    return themePreview(
      source,
      this.theme.theme(),
      seeds,
      (fontPreset || null) as FontPreset | null,
    );
  });

  protected readonly owner = viewChild(AdminOperator);
  protected readonly sections = computed(() => [
    ...this.page.sections(),
    ...(!this.design && this.session.can('operator.read')
      ? [
          {
            id: 'settings-operator',
            title: this.page.t('admin.nav.operator'),
            changes: this.owner()?.changes() ?? 0,
          },
        ]
      : []),
  ]);
  protected shortcut(event: KeyboardEvent): void {
    const owner = this.owner();
    if (
      owner?.changes() &&
      (!this.page.dirty() || (event.target as HTMLElement)?.closest?.('bx-admin-operator'))
    )
      owner.shortcut(event);
    else this.page.shortcut(event, this.form);
  }
  constructor() {
    this.page.configure(
      !this.identity
        ? []
        : this.design
          ? [
              {
                id: 'settings-design',
                title: 'admin.settings.area.design',
                fields: ['theme'],
                endpoint: 'design',
                root: 'theme',
              },
            ]
          : [
              {
                id: 'settings-site',
                title: 'admin.settings.identity.site',
                fields: ['siteName', 'locales', 'defaultLocale', 'defaultShareImage'],
                endpoint: 'website',
              },
            ],
    );
    if (!this.design) return;
    const document = inject(DOCUMENT);
    const style = document.createElement('style');

    style.id = PREVIEW_STYLE_ID;
    style.nonce = inject(CSP_NONCE) ?? '';
    document.head.appendChild(style);
    inject(DestroyRef).onDestroy(() => style.remove());
    effect(() => {
      style.textContent = this.preview()?.css ?? '';
    });
  }

  public canLeave(): boolean | Promise<boolean> {
    return this.page.dirty() ? this.page.canLeave() : (this.owner()?.canLeave() ?? true);
  }

  protected load(): void {
    this.source.reload();
    this.page.load();
  }

  /** The colour of a seed for the colour picker: the draft when it is complete, otherwise the theme's. */
  protected hexOf(seed: SettingsSeed): string {
    const hex = this.page.model().theme.seeds[seed];
    const source = this.source.hasValue() ? this.source.value() : undefined;

    return HEX.test(hex)
      ? hex.toLowerCase()
      : ((source?.base.themes[this.theme.theme()] ?? source?.base.themes.basic)?.seeds[seed] ?? '');
  }

  protected pick(seed: SettingsSeed, event: Event): void {
    this.form.theme.seeds[seed]().value.set((event.target as HTMLInputElement).value);
  }

  protected toggle(locale: Locale, on: boolean): void {
    this.form
      .locales()
      .value.update(active =>
        SUPPORTED_LOCALES.filter(l => (l === locale ? on : active.includes(l))),
      );
  }
}
