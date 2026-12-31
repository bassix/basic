import { type AntispamChallenge, type SecuritySettings } from '@basic/api';

import { type SettingsCodec } from './settings-page';

/** The limits of Form protection; `mailsPerHour` is edited in E-mail › Settings and must not travel with them. */
export const FORM_BUDGETS = ['intakePerHour', 'queueMax'] as const;
type Budget = (typeof FORM_BUDGETS)[number] | 'mailsPerHour';

export interface SecurityDraft {
  rememberDays: string;
  usage: { enabled: boolean; retentionDays: string; respectPrivacySignals: boolean };
  usagePrivacy: NonNullable<SecuritySettings['usagePrivacy']>;
  antispam: { challenge: string; spamWords: string[]; budgets: Record<Budget, string> };
}

/** A budget is a positive whole number (R-95-18). */
export const POSITIVE = /^[1-9][0-9]*$/;

export const CODEC: SettingsCodec<'security', SecurityDraft> = {
  empty: {
    rememberDays: '14',
    usage: { enabled: false, retentionDays: '400', respectPrivacySignals: true },
    usagePrivacy: { templates: {}, ownText: false },
    antispam: {
      challenge: 'off',
      spamWords: [],
      budgets: { intakePerHour: '', queueMax: '', mailsPerHour: '' },
    },
  },
  toDraft: ({
    rememberDays = 14,
    usage,
    usagePrivacy,
    antispam: { challenge, spamWords, budgets },
  }) => ({
    rememberDays: String(rememberDays),
    usage: {
      enabled: usage?.enabled ?? false,
      retentionDays: String(usage?.retentionDays ?? 400),
      respectPrivacySignals: usage?.respectPrivacySignals ?? true,
    },
    usagePrivacy: usagePrivacy ?? { templates: {}, ownText: false },
    antispam: {
      challenge,
      spamWords: [...spamWords],
      budgets: {
        intakePerHour: String(budgets.intakePerHour),
        queueMax: String(budgets.queueMax),
        mailsPerHour: String(budgets.mailsPerHour),
      },
    },
  }),
  toRecord: ({
    rememberDays,
    usage,
    antispam: { challenge, spamWords, budgets },
  }): SecuritySettings => ({
    rememberDays: Number(rememberDays),
    usage: { ...usage, retentionDays: Number(usage.retentionDays) },
    antispam: {
      challenge: challenge as AntispamChallenge,
      spamWords,
      budgets: {
        intakePerHour: Number(budgets.intakePerHour),
        queueMax: Number(budgets.queueMax),
        mailsPerHour: Number(budgets.mailsPerHour),
      },
    },
  }),
};
