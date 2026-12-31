import { type FontPreset, type IdentitySettings, type SettingsSeed } from '@basic/api';
import { type Locale } from '@basic/i18n';

import { type SettingsCodec } from './settings-page';

interface IdentityDraft {
  defaultShareImage: string | null;
  siteName: string;
  defaultLocale: string;
  locales: Locale[];
  theme: { seeds: Record<SettingsSeed, string>; fontPreset: string };
  accountHeaderLink: boolean;
  registration: 'open' | 'invitation' | 'off';
}

export const HEX = /^#[0-9a-fA-F]{6}$/;

export const CODEC: SettingsCodec<'identity', IdentityDraft> = {
  empty: {
    defaultShareImage: null,
    siteName: '',
    defaultLocale: 'en',
    locales: ['en'],
    theme: { seeds: { primary: '', secondary: '', tertiary: '' }, fontPreset: '' },
    accountHeaderLink: true,
    registration: 'invitation',
  },
  toDraft: ({
    defaultShareImage,
    siteName,
    defaultLocale,
    locales,
    theme,
    accountHeaderLink,
    registration,
  }) => ({
    defaultShareImage: defaultShareImage ?? null,
    siteName,
    defaultLocale,
    locales: [...locales],
    theme: {
      seeds: {
        primary: theme.seeds.primary ?? '',
        secondary: theme.seeds.secondary ?? '',
        tertiary: theme.seeds.tertiary ?? '',
      },
      fontPreset: theme.fontPreset ?? '',
    },
    accountHeaderLink,
    registration: registration ?? 'invitation',
  }),
  toRecord: ({
    defaultShareImage,
    siteName,
    defaultLocale,
    locales,
    theme,
    accountHeaderLink,
  }): IdentitySettings => ({
    defaultShareImage,
    siteName: siteName.trim(),
    defaultLocale: defaultLocale as Locale,
    locales,
    theme: {
      seeds: {
        primary: theme.seeds.primary || null,
        secondary: theme.seeds.secondary || null,
        tertiary: theme.seeds.tertiary || null,
      },
      fontPreset: (theme.fontPreset || null) as FontPreset | null,
    },
    accountHeaderLink,
  }),
};
