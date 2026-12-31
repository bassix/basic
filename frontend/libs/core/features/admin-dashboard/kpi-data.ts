import {
  type ContentSummary,
  type MailAccount,
  type MediaSummary,
  type OutboxPage,
  type RecentContent,
} from '@basic/api';
import { type BadgeTone } from '@basic/components';
import { newsletterSignUp } from '@basic/contexts/email';

import { type KpiKind, STARTER_ADMIN_MODULES } from '../admin-layout/admin-modules';

/** The card and the dashboard use the same permission and activation gate. */
export const KPI = Object.fromEntries(
  STARTER_ADMIN_MODULES.flatMap(home =>
    Object.entries(home.kpi ?? {}).map(([kind, permission]) => [
      kind,
      {
        permission,
        module: home.module,
        route: (home.opens ?? home.entries[0]).route,
      },
    ]),
  ),
) as Record<KpiKind, { permission: string; module?: string; route: string }>;
export interface KpiLink {
  readonly commands: readonly string[];
  readonly query?: Readonly<Record<string, unknown>>;
  readonly fragment?: string;
  readonly preserveFragment?: boolean;
}

export interface RecentContentEntry extends RecentContent {
  readonly commands: readonly string[];
}

export interface ContentTargets {
  readonly notPlaced: KpiLink;
  count(kind: 'page' | 'post', state: string): KpiLink;
  recent(id: string): readonly string[];
}

/** Each model uses the state parameter understood by its lists. */
export function contentTargets(model: 'v3' | 'v4'): ContentTargets {
  if (model === 'v4') {
    return {
      notPlaced: { commands: ['/content/blocks'], query: { usage: 'unused' } },
      // The Pages list has no combined page + listing type filter for the card's page totals.
      count: (kind, state) => ({
        commands: [kind === 'post' ? '/content/posts' : '/content/pages'],
        query: { state },
      }),
      recent: id => ['/content/pages', id],
    };
  }

  return {
    notPlaced: { commands: ['/content/pages'], query: { notPlaced: '1' } },
    count: (kind, status) => ({
      commands: [kind === 'post' ? '/content/posts' : '/content/pages'],
      query: { status },
    }),
    recent: id => ['/content', id],
  };
}

export interface KpiStat {
  readonly id: string;
  /** Translation key of the label. */
  readonly label: string;
  readonly labelParams?: Record<string, unknown>;
  readonly value?: number;
  readonly format?: Intl.NumberFormatOptions;
  /** Alternate badge labels that share the same space in every language. */
  readonly stateLabels?: readonly string[];
  /** A state shown as a badge (text and icon) instead of a number. */
  readonly state?: { readonly text: string; readonly tone: BadgeTone };
  /** A number that asks for attention is a badge as well: the tone never stands alone. */
  readonly alert?: boolean;
  readonly link?: KpiLink;
}

/** One row in Recent activity: a record that links to its detail. */
export interface KpiEntry {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  /** ISO 8601. */
  readonly at: string;
  readonly commands: readonly string[];
}

export interface KpiGroup {
  readonly id: string;
  /** Translation key of the group heading, if the tile has more than one group. */
  readonly label?: string;
  readonly stats: readonly KpiStat[];
}

const UNITS = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte'] as const;

/** A byte count as a number and the Intl unit that keeps it short: 1536 becomes 1.5 kilobyte. */
export function byteSize(bytes: number): { value: number; format: Intl.NumberFormatOptions } {
  let index = 0;
  let value = Math.max(0, bytes);

  while (value >= 1024 && index < UNITS.length - 1) {
    value /= 1024;
    index += 1;
  }

  return {
    value,
    format: {
      style: 'unit',
      unit: UNITS[index],
      unitDisplay: 'short',
      maximumFractionDigits: index === 0 ? 0 : 1,
    },
  };
}

export function contentGroups(
  summary: ContentSummary | undefined,
  targets: ContentTargets,
): readonly KpiGroup[] {
  const rows = (kind: 'page' | 'post', counts: ContentSummary['pages'] | undefined): KpiStat[] =>
    (['published', 'draft', 'scheduled', 'expired'] as const).map(state => ({
      id: state,
      label: `admin.dashboard.kpi.content.${state}`,
      value: counts?.[state] ?? 0,
      link: targets.count(kind, state),
    }));

  return [
    {
      id: 'pages',
      label: 'admin.dashboard.kpi.content.pages',
      stats: [
        ...rows('page', summary?.pages),
        {
          id: 'notPlaced',
          label: 'admin.dashboard.kpi.content.notPlaced',
          value: summary?.pages.notPlaced ?? 0,
          alert: (summary?.pages.notPlaced ?? 0) > 0,
          link: targets.notPlaced,
        },
      ],
    },
    {
      id: 'posts',
      label: 'admin.dashboard.kpi.content.posts',
      stats: rows('post', summary?.posts),
    },
  ];
}

export function outboxGroups(page: OutboxPage | undefined): readonly KpiGroup[] {
  return [
    {
      id: 'outbox',
      stats: [
        {
          id: 'failed',
          label: 'admin.dashboard.kpi.outbox.failed',
          value: page?.total ?? 0,
          alert: (page?.total ?? 0) > 0,
          link: { commands: ['/email/outbox'], query: { sending: 'failed' } },
        },
      ],
    },
  ];
}

export function mediaGroups(summary: MediaSummary | undefined): readonly KpiGroup[] {
  const size = byteSize(summary?.bytes ?? 0);
  const link: KpiLink = { commands: ['/media'] };

  return [
    {
      id: 'media',
      stats: [
        { id: 'count', label: 'admin.dashboard.kpi.media.count', value: summary?.count ?? 0, link },
        {
          id: 'storage',
          label: 'admin.dashboard.kpi.media.storage',
          value: size.value,
          format: size.format,
          link,
        },
        {
          id: 'notReleased',
          label: 'admin.dashboard.kpi.media.notReleased',
          value: summary?.notReleased ?? 0,
          // The library lists the files that are not released, across all folders.
          link: { commands: ['/media'], query: { released: 'false' } },
        },
      ],
    },
  ];
}

function verification(verified: boolean): { text: string; tone: BadgeTone } {
  return verified
    ? { text: 'admin.dashboard.kpi.mail.verified', tone: 'success' }
    : { text: 'admin.dashboard.kpi.mail.notVerified', tone: 'warning' };
}

export function mailGroups(
  account: MailAccount | undefined,
  hasPublicList: boolean | null,
): readonly KpiGroup[] {
  const link = (fragment: string): KpiLink => ({ commands: ['/email/settings'], fragment });
  const imapUsed = account?.copyMode === 'imap';
  const blocked = account?.runtime.newsletterBlockedReason ?? null;
  // Each reason leads to the page that can remove it.
  const remedies = {
    module_off: { commands: ['/modules'] },
    no_account: link('mail-smtp'),
    communication_paused: link('mail-policy'),
    newsletter_held: { commands: ['/email/delivery'] },
    no_public_list: { commands: ['/newsletter/lists'] },
  };

  return [
    {
      id: 'mail',
      stats: [
        {
          id: 'smtp',
          label: 'admin.dashboard.kpi.mail.smtp',
          stateLabels: [verification(false).text, verification(true).text],
          state: verification(account?.smtp.verified ?? false),
          link: link('mail-smtp'),
        },
        {
          id: 'imap',
          label: 'admin.dashboard.kpi.mail.imap',
          stateLabels: [
            verification(false).text,
            verification(true).text,
            'admin.dashboard.kpi.mail.notUsed',
          ],
          state: imapUsed
            ? verification(account.imap.verified)
            : { text: 'admin.dashboard.kpi.mail.notUsed', tone: 'neutral' },
          link: link('mail-imap'),
        },
        {
          id: 'newsletterSignUp',
          label: 'admin.dashboard.kpi.mail.newsletterSignUp',
          stateLabels: [
            'newsletterVisible',
            'newsletterUnknown',
            'newsletterModuleOff',
            'newsletterNoAccount',
            'newsletterPaused',
            'newsletterHeld',
            'newsletterNoPublicList',
          ].map(key => 'admin.dashboard.kpi.mail.' + key),
          state: newsletterSignUp(blocked, hasPublicList),
          link: remedies[blocked ?? (hasPublicList === false ? 'no_public_list' : 'no_account')],
        },
      ],
    },
  ];
}
