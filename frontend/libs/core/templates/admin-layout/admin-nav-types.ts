import { type IconName } from '@basic/components';

/** The tone of a count: `error` for what failed, `info` for what is new or waiting. */
export type AdminNavTone = 'info' | 'error';

/**
 * A count beside a label. `text` is the count with its word ("7 new"): the rail tooltip and the spoken description;
 * `count` alone is the number pill.
 */
export interface AdminNavBadge {
  readonly count: number;
  readonly tone: AdminNavTone;
  readonly text: string;
}

export interface AdminNavLink {
  readonly label: string;
  /** Router address of the page. */
  readonly href: string;
  /** Query parameters that tell the link from its neighbours on the same address. */
  readonly query?: Readonly<Record<string, string>>;
  /** The link of the active page (`aria-current`); the frame decides, the navigation knows no routes. */
  readonly current?: boolean;
  /** Accessible name when it must differ from the visible label (two links with the same label). */
  readonly accessibleName?: string;
  /** A count beside the label. */
  readonly badge?: AdminNavBadge;
}

/** The two slots of the sidebar: daily work on top, the platform entries at the foot. */
export type AdminNavSlot = 'work' | 'foot';

/**
 * A module's home: a button that opens its links, or, with `link` and no `links`, a link that opens its page directly.
 * `active` marks the home of the active page, which opens by itself.
 */
export interface AdminNavHome {
  /** Stable key; the open state is remembered under it. */
  readonly id: string;
  readonly label: string;
  readonly icon: IconName;
  readonly slot: AdminNavSlot;
  readonly active?: boolean;
  readonly links: readonly AdminNavLink[];
  /** The page of a home without links. */
  readonly link?: AdminNavLink;
}

/** The most a count shows; beyond it the count reads "99+". */
export const ADMIN_BADGE_MAX = 99;
