import { Injectable, inject } from '@angular/core';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { type Observable } from 'rxjs';

import { ApiError, type ApiViolation } from '../../../../api/api-error';
import {
  FAKE_API_MARKER,
  FAKE_API_OPTIONS,
  fakeFailure,
  fakeResponse,
} from '../../../../api/fake/fake-api';
import {
  ANTISPAM_CHALLENGES,
  BUDGET_MAX,
  type ContentSettings,
  FONT_PRESETS,
  type IdentitySettings,
  RETENTION_DAYS_MAX,
  SETTINGS_SEEDS,
  type SecuritySettings,
  SettingsAdminApi,
  type SettingsArea,
  type SettingsOf,
  SITE_NAME_MAX_LENGTH,
  SPAM_WORDS_MAX,
  spamWordProblem,
} from '../admin/settings';
import { BLOG_VIEWS } from '../site';

/** Short demo proposals in the API's locale-to-Markdown shape. */
function privacyTemplates(
  days = 400,
  respectPrivacySignals = true,
): Readonly<Record<string, string>> {
  return {
    en:
      `## Audience measurement\n\nDaily totals: ${days} days.\n\nPrivacy signals: ` +
      (respectPrivacySignals ? 'respected.' : 'not respected.'),
    de:
      `## Nutzungsstatistik\n\nTagessummen: ${days} Tage.\n\nDatenschutzsignale: ` +
      (respectPrivacySignals ? 'beachtet.' : 'nicht beachtet.'),
    pl:
      `## Statystyki użytkowania\n\nSumy dzienne: ${days} dni.\n\nSygnały prywatności: ` +
      (respectPrivacySignals ? 'uwzględniane.' : 'nieuwzględniane.'),
    fr:
      `## Statistiques d’utilisation\n\nTotaux quotidiens : ${days} jours.\n\nSignaux de confidentialité : ` +
      (respectPrivacySignals ? 'respectés.' : 'non respectés.'),
    es:
      `## Estadísticas de uso\n\nTotales diarios: ${days} días.\n\nSeñales de privacidad: ` +
      (respectPrivacySignals ? 'respetadas.' : 'no respetadas.'),
    nl:
      `## Gebruiksstatistieken\n\nDagtotalen: ${days} dagen.\n\nPrivacysignalen: ` +
      (respectPrivacySignals ? 'gerespecteerd.' : 'niet gerespecteerd.'),
    it:
      `## Statistiche di utilizzo\n\nTotali giornalieri: ${days} giorni.\n\nSegnali di privacy: ` +
      (respectPrivacySignals ? 'rispettati.' : 'non rispettati.'),
  };
}

/** The defaults of 92 "Data contract Site" with a demo name: no seeds, the font of the token file. */
export const FAKE_SETTINGS: SettingsOf = {
  identity: {
    siteName: 'Demo site',
    defaultLocale: 'en',
    locales: ['en', 'de'],
    theme: { seeds: { primary: null, secondary: null, tertiary: null }, fontPreset: null },
    defaultShareImage: null,
    accountHeaderLink: true,
    registration: 'invitation',
  },
  security: {
    rememberDays: 14,
    usage: { enabled: false, retentionDays: 400, respectPrivacySignals: true },
    usagePrivacy: {
      ownText: false,
      templates: privacyTemplates(),
    },
    antispam: {
      challenge: 'off',
      spamWords: ['casino'],
      budgets: { intakePerHour: 50, queueMax: 250, mailsPerHour: 25 },
    },
  },
  content: {
    cookieNotice: { enabled: false, texts: {}, customPrivacy: false, locales: ['en', 'de'] },
    blog: { view: 'grid' },
    comments: { defaultOpen: true, customersOnly: false, notifyOperator: true },
    contact: { confirmation: false, notifyOperator: true },
    legal: { terms: false, showTemplateNotice: true, retentionDays: 30, termsAvailable: true },
  },
};

const positive = (value: number, max: number): boolean =>
  Number.isInteger(value) && value >= 1 && value <= max;
const check = (failed: boolean, field: string, code: ApiViolation['code']): ApiViolation[] =>
  failed ? [{ field, code }] : [];

function identityViolations({
  siteName,
  defaultLocale,
  locales,
  theme,
}: IdentitySettings): ApiViolation[] {
  const name = siteName.trim();

  return [
    ...check(name === '', 'siteName', 'required'),
    ...check(name.length > SITE_NAME_MAX_LENGTH, 'siteName', 'too_long'),
    ...check(!SUPPORTED_LOCALES.includes(defaultLocale), 'defaultLocale', 'invalid'),
    ...check(
      !locales.includes(defaultLocale) || locales.some(l => !SUPPORTED_LOCALES.includes(l)),
      'locales',
      'invalid',
    ),
    ...SETTINGS_SEEDS.flatMap(seed => {
      const hex = theme.seeds[seed];

      return check(
        hex !== null && !/^#[0-9a-fA-F]{6}$/.test(hex),
        `theme.seeds.${seed}`,
        'invalid',
      );
    }),
    ...check(
      theme.fontPreset !== null && !FONT_PRESETS.includes(theme.fontPreset),
      'theme.fontPreset',
      'invalid',
    ),
  ];
}

function securityViolations(
  { antispam, usage, confirmUsage, confirmPrivacySignals }: SecuritySettings,
  stored: SecuritySettings,
): ApiViolation[] {
  return [
    ...check(
      usage?.enabled === true && stored.usage?.enabled !== true && confirmUsage !== true,
      'confirmUsage',
      'confirmation_required',
    ),
    ...check(
      usage?.respectPrivacySignals === false &&
        stored.usage?.respectPrivacySignals !== false &&
        confirmPrivacySignals !== true,
      'confirmPrivacySignals',
      'confirmation_required',
    ),
    ...check(
      usage !== undefined && !positive(usage.retentionDays, RETENTION_DAYS_MAX),
      'usage.retentionDays',
      'invalid',
    ),
    ...check(!ANTISPAM_CHALLENGES.includes(antispam.challenge), 'antispam.challenge', 'invalid'),
    ...check(antispam.spamWords.length > SPAM_WORDS_MAX, 'antispam.spamWords', 'too_long'),
    ...antispam.spamWords.flatMap((word, index) => {
      const problem = spamWordProblem(word, antispam.spamWords.slice(0, index));

      return problem === undefined
        ? []
        : check(true, `antispam.spamWords.${index}`, problem === 'duplicate' ? 'invalid' : problem);
    }),
    ...Object.entries(antispam.budgets).flatMap(([budget, value]) =>
      check(!positive(value, BUDGET_MAX), `antispam.budgets.${budget}`, 'invalid'),
    ),
  ];
}

function contentViolations(
  { legal, blog }: ContentSettings,
  stored: ContentSettings,
): ApiViolation[] {
  return [
    ...check(
      legal.terms && !stored.legal.terms && stored.legal.termsAvailable !== true,
      'legal.terms',
      'invalid',
    ),
    ...check(!positive(legal.retentionDays, RETENTION_DAYS_MAX), 'legal.retentionDays', 'invalid'),
    ...check(blog !== undefined && !BLOG_VIEWS.includes(blog.view), 'blog.view', 'invalid'),
  ];
}

/**
 * The fake settings (R-32-23): the three areas in memory for the life of the app, a `save` that refuses like the
 * server (422 with violations, the terms switched on without a document among them) and keeps what it accepted.
 */
@Injectable()
export class FakeSettingsAdminApi extends SettingsAdminApi {
  public readonly source = FAKE_API_MARKER;
  private readonly options = inject(FAKE_API_OPTIONS);
  private readonly stored: { -readonly [A in SettingsArea]: SettingsOf[A] } = { ...FAKE_SETTINGS };

  public get<A extends SettingsArea>(area: A): Observable<SettingsOf[A]> {
    return fakeResponse(this.stored[area], this.options);
  }

  public save<A extends SettingsArea>(area: A, settings: SettingsOf[A]): Observable<SettingsOf[A]> {
    const refused = {
      identity: () => identityViolations(settings as IdentitySettings),
      security: () => securityViolations(settings as SecuritySettings, this.stored.security),
      content: () => contentViolations(settings as ContentSettings, this.stored.content),
    }[area]();

    if (refused.length > 0) {
      return fakeFailure(new ApiError(422, { violations: refused }), this.options);
    }

    // the read-only availability is the server's, never part of what was sent
    const { termsAvailable } = this.stored.content.legal;
    const { legal } = settings as ContentSettings;
    const usage = (settings as SecuritySettings).usage ?? this.stored.security.usage;

    this.stored[area] =
      area === 'content'
        ? {
            ...settings,
            blog: (settings as ContentSettings).blog ?? this.stored.content.blog,
            comments: (settings as ContentSettings).comments ?? this.stored.content.comments,
            legal: { ...legal, termsAvailable },
            cookieNotice: {
              ...this.stored.content.cookieNotice,
              ...(settings as ContentSettings).cookieNotice,
              enabled:
                (settings as ContentSettings).cookieNotice?.enabled ??
                this.stored.content.cookieNotice?.enabled ??
                false,
              texts:
                (settings as ContentSettings).cookieNotice?.texts ??
                this.stored.content.cookieNotice?.texts ??
                {},
            },
          }
        : area === 'security'
          ? {
              ...settings,
              usage,
              usagePrivacy: {
                ownText: this.stored.security.usagePrivacy?.ownText ?? false,
                templates: privacyTemplates(usage?.retentionDays, usage?.respectPrivacySignals),
              },
            }
          : settings;

    if (area === 'security') {
      const { confirmUsage, confirmPrivacySignals, ...stored } = this.stored.security;
      this.stored.security = stored;
    }

    return fakeResponse(this.stored[area], this.options);
  }
}
