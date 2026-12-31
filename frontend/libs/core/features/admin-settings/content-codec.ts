import { type CommentPreferences, type ContentSettings } from '@basic/api';
import { type Locale, SUPPORTED_LOCALES } from '@basic/i18n';

import { type SettingsCodec } from './settings-page';

interface ContentDraft {
  cookieNotice: { enabled: boolean; texts: Record<Locale, string> };
  noticeLocales: readonly Locale[];
  customPrivacy: boolean;
  blog: { view: 'grid' | 'list' };
  comments: CommentPreferences;
  contact: { confirmation: boolean; notifyOperator: boolean };
  legal: { terms: boolean; showTemplateNotice: boolean; retentionDays: string };
  /** Read only, never sent: a terms document exists for the default language. */
  termsAvailable: boolean;
  /** Read only, never sent: the terms are on as stored, so they can be turned off and on again before saving. */
  termsStored: boolean;
}

export const CODEC: SettingsCodec<'content', ContentDraft> = {
  empty: {
    cookieNotice: {
      enabled: false,
      texts: { en: '', de: '', fr: '', es: '', it: '', nl: '', pl: '' },
    },
    noticeLocales: [],
    customPrivacy: false,
    blog: { view: 'grid' },
    comments: { defaultOpen: true, customersOnly: false, notifyOperator: true },
    contact: { confirmation: false, notifyOperator: true },
    legal: { terms: false, showTemplateNotice: true, retentionDays: '' },
    termsAvailable: false,
    termsStored: false,
  },
  toDraft: ({
    blog,
    comments,
    contact,
    cookieNotice,
    legal: { termsAvailable = false, ...legal },
  }) => ({
    cookieNotice: {
      enabled: cookieNotice?.enabled ?? false,
      texts: { ...CODEC.empty.cookieNotice.texts, ...cookieNotice?.texts },
    },
    noticeLocales: SUPPORTED_LOCALES.filter(locale => cookieNotice?.locales?.includes(locale)),
    customPrivacy: cookieNotice?.customPrivacy ?? false,
    blog: blog ?? { view: 'grid' },
    comments: comments ?? { defaultOpen: true, customersOnly: false, notifyOperator: true },
    contact: { ...contact },
    legal: { ...legal, retentionDays: String(legal.retentionDays) },
    termsAvailable,
    termsStored: legal.terms,
  }),
  toRecord: ({ comments, contact, legal, cookieNotice }): ContentSettings => ({
    cookieNotice,
    comments,
    contact: { ...contact },
    legal: { ...legal, retentionDays: Number(legal.retentionDays) },
  }),
};
