import { Injectable, inject } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { catchError, forkJoin, map, type Observable, of, switchMap } from 'rxjs';

import { ApiClient } from '../../../../api/api-client';
import { FONT_PRESETS, type FontPreset } from '../../../../basics/site-theme-values';
import { type BlogDisplay } from '../site';

/** The settings areas of v0.3.0 (R-32-22, R-33-20); each has its own endpoint and its own read and write actions. */
export const SETTINGS_AREAS = ['identity', 'security', 'content'] as const;
export type SettingsArea = (typeof SETTINGS_AREAS)[number];

export const SETTINGS_SEEDS = ['primary', 'secondary', 'tertiary'] as const;
export type SettingsSeed = (typeof SETTINGS_SEEDS)[number];

/** The typefaces the admin offers besides the font of the token file (`null`), R-32-22: those of the theme contract. */
export { FONT_PRESETS, type FontPreset };

export const ANTISPAM_CHALLENGES = ['off', 'contact', 'all'] as const;
export type AntispamChallenge = (typeof ANTISPAM_CHALLENGES)[number];

export const SITE_NAME_MAX_LENGTH = 100;
export const SPAM_WORD_MAX_LENGTH = 100;
/** Most spam words the server accepts; `SpamWordRulesTest` keeps this and the length above equal to `Settings.php`. */
export const SPAM_WORDS_MAX = 200;

/** What PHP `trim()` strips: only these characters, not every Unicode space. */
const PHP_TRIM = new RegExp('^[ \\t\\n\\r\\0\\v]+|[ \\t\\n\\r\\0\\v]+$', 'g');

/** The code of the first rule a new spam word breaks against the words already listed, as the server judges it. */
/** A spam word as the server stores it: trimmed like PHP `trim()`. */
export const phpTrim = (word: string): string => word.replace(PHP_TRIM, '');

export function spamWordProblem(
  word: string,
  others: readonly string[],
): 'required' | 'invalid' | 'too_long' | 'duplicate' | undefined {
  const trimmed = phpTrim(word);

  return trimmed === ''
    ? 'required'
    : /[\p{Cc}\p{Cf}]/u.test(word)
      ? 'invalid'
      : [...trimmed].length > SPAM_WORD_MAX_LENGTH
        ? 'too_long'
        : others.some(other => phpTrim(other).toLowerCase() === trimmed.toLowerCase())
          ? 'duplicate'
          : undefined;
}

/** Upper bounds of the server: a budget and the legal retention days. */
export const BUDGET_MAX = 1_000_000;
export const RETENTION_DAYS_MAX = 3650;

/**
 * `settings/identity`: site name, languages, the design foundations (`theme.seeds` `#rrggbb` or null) and whether the
 * website header shows the account icon (R-91-05).
 */
export interface IdentitySettings {
  readonly defaultShareImage?: string | null;
  readonly siteName: string;
  readonly defaultLocale: Locale;
  /** A subset of the seven languages that contains `defaultLocale`. */
  readonly locales: readonly Locale[];
  readonly theme: {
    readonly seeds: Readonly<Record<SettingsSeed, string | null>>;
    readonly fontPreset: FontPreset | null;
  };
  readonly accountHeaderLink: boolean;
  /** Present only while the customers module is active. */
  readonly registration?: 'open' | 'invitation' | 'off';
}

/** `settings/security`: the challenge, the spam words (1 to 100 characters each) and the global budgets (R-95-18). */
export interface SecuritySettings {
  /** Request only: explicit acknowledgement from the corresponding usage confirmation dialog. */
  readonly confirmUsage?: boolean;
  readonly confirmPrivacySignals?: boolean;
  readonly rememberDays?: number;
  readonly usage?: UsageSettings;
  /** Read only: proposed privacy wording and whether a project or published revision owns the policy. */
  readonly usagePrivacy?: {
    readonly templates: Readonly<Record<string, string>>;
    readonly ownText: boolean;
  };
  readonly antispam: {
    readonly challenge: AntispamChallenge;
    readonly spamWords: readonly string[];
    readonly budgets: {
      readonly intakePerHour: number;
      readonly queueMax: number;
      readonly mailsPerHour: number;
    };
  };
}

export interface UsageSettings {
  readonly enabled: boolean;
  readonly retentionDays: number;
  readonly respectPrivacySignals: boolean;
}

/**
 * `settings/content`: the contact and legal switches (R-95-19: the confirmation mail is off by default). `terms` can be
 * switched on only while `termsAvailable`: a terms document exists for the default language (R-23-03).
 */
export interface CommentPreferences {
  readonly defaultOpen: boolean;
  readonly customersOnly: boolean;
  readonly notifyOperator: boolean;
}

export interface ContentSettings {
  readonly cookieNotice?: {
    readonly enabled: boolean;
    readonly texts: Readonly<Partial<Record<Locale, string>>>;
    readonly customPrivacy?: boolean;
    readonly locales?: readonly Locale[];
  };
  readonly comments?: CommentPreferences;
  readonly blog?: { readonly view: BlogDisplay };
  readonly contact: { readonly confirmation: boolean; readonly notifyOperator: boolean };
  readonly legal: {
    readonly terms: boolean;
    readonly showTemplateNotice: boolean;
    readonly retentionDays: number;
    /** Read only: the server sends it, a `PUT` must not (it refuses the member). */
    readonly termsAvailable?: boolean;
  };
}

export interface SettingsOf {
  readonly identity: IdentitySettings;
  readonly security: SecuritySettings;
  readonly content: ContentSettings;
}

/**
 * Page reads and section PATCH requests use the original area's permissions. Legacy GET and PUT
 * retain the full area shape. A 422 carries dotted field paths in violations.
 */
const moduleIds = ['contact', 'comments', 'customers', 'statistics', 'blog'] as const;
type ModuleId = (typeof moduleIds)[number];
function moduleEndpoint(id: SettingsEndpoint): id is ModuleId {
  return moduleIds.some(value => value === id);
}

// Only the selected module's declared keys cross the wire. Contact's retention
// belongs to the legacy legal group, but is independent of the terms switch.
function moduleBody(id: ModuleId, record: SettingsOf[SettingsArea]): object {
  switch (id) {
    case 'customers': {
      const { registration, accountHeaderLink } = record as IdentitySettings;
      return { registration, accountHeaderLink };
    }
    case 'contact': {
      const { contact, legal } = record as ContentSettings;
      return { ...contact, retentionDays: legal.retentionDays };
    }
    case 'statistics': {
      const { usage, confirmPrivacySignals } = record as SecuritySettings;
      return {
        retentionDays: usage?.retentionDays,
        respectPrivacySignals: usage?.respectPrivacySignals,
        confirmPrivacySignals,
      };
    }
    default:
      return (record as ContentSettings)[id] ?? {};
  }
}

function withModule<A extends SettingsArea>(
  base: SettingsOf[A],
  id: ModuleId,
  values: Record<string, unknown>,
): SettingsOf[A] {
  switch (id) {
    case 'customers':
      return { ...base, ...values };
    case 'contact': {
      const { retentionDays, ...contact } = values;
      return { ...base, contact, legal: { ...(base as ContentSettings).legal, retentionDays } };
    }
    case 'statistics':
      return { ...base, usage: { enabled: true, ...values } };
    default:
      return { ...base, [id]: values };
  }
}

export type SettingsEndpoint =
  | ModuleId
  | SettingsArea
  | 'website'
  | 'design'
  | 'legal'
  | 'form-protection';

export abstract class SettingsAdminApi {
  public page<A extends SettingsArea>(
    area: A,
    _endpoint: SettingsEndpoint,
    _defaults: SettingsOf[A],
  ): Observable<SettingsOf[A]> {
    return this.get(area);
  }
  /** In-memory adapters still replace their local snapshot. */
  public patch<A extends SettingsArea>(
    area: A,
    endpoint: SettingsEndpoint,
    changes: object,
    snapshot: SettingsOf[A],
  ): Observable<SettingsOf[A]> {
    return this.save(area, snapshot);
  }

  public abstract get<A extends SettingsArea>(area: A): Observable<SettingsOf[A]>;
  public abstract save<A extends SettingsArea>(
    area: A,
    settings: SettingsOf[A],
  ): Observable<SettingsOf[A]>;
}

@Injectable()
export class HttpSettingsAdminApi extends SettingsAdminApi {
  private readonly api = inject(ApiClient);

  public override page<A extends SettingsArea>(
    area: A,
    endpoint: SettingsEndpoint,
    defaults: SettingsOf[A],
  ): Observable<SettingsOf[A]> {
    if (moduleEndpoint(endpoint)) {
      const stored = this.api.get<Record<string, unknown>>(
        '/api/admin/modules/' + endpoint + '/settings',
        {},
        { cache: false },
      );
      if (endpoint === 'statistics')
        return forkJoin([stored, this.get('security')]).pipe(
          map(([values, { usagePrivacy }]) =>
            withModule<A>({ ...defaults, usagePrivacy }, endpoint, values),
          ),
        );
      return stored.pipe(map(values => withModule<A>(defaults, endpoint, values)));
    }
    return this.api
      .get<Partial<SettingsOf[A]>>('/api/admin/settings/' + endpoint, {}, { cache: false })
      .pipe(map(stored => ({ ...defaults, ...stored })));
  }

  public override patch<A extends SettingsArea>(
    area: A,
    endpoint: SettingsEndpoint,
    changes: object,
    snapshot: SettingsOf[A],
  ): Observable<SettingsOf[A]> {
    if (moduleEndpoint(endpoint)) {
      const saved = this.api
        .put<Record<string, unknown>>(
          '/api/admin/modules/' + endpoint + '/settings',
          moduleBody(endpoint, snapshot),
        )
        .pipe(map(values => withModule<A>(snapshot, endpoint, values)));
      // Site renders the privacy wording from both module values. A preview
      // refresh failure must not turn an accepted PUT into a failed save.
      return endpoint === 'statistics'
        ? saved.pipe(
            switchMap(record =>
              this.get('security').pipe(
                map(({ usagePrivacy }) => ({ ...record, usagePrivacy })),
                catchError(() => of(record)),
              ),
            ),
          )
        : saved;
    }
    return this.api
      .patch<Partial<SettingsOf[A]>>('/api/admin/settings/' + endpoint, changes)
      .pipe(map(stored => ({ ...snapshot, ...stored })));
  }

  public get<A extends SettingsArea>(area: A): Observable<SettingsOf[A]> {
    return this.api.get<SettingsOf[A]>(`/api/admin/settings/${area}`, {}, { cache: false });
  }

  public save<A extends SettingsArea>(area: A, settings: SettingsOf[A]): Observable<SettingsOf[A]> {
    return this.api.put<SettingsOf[A]>(`/api/admin/settings/${area}`, settings);
  }
}
