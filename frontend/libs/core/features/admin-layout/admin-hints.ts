import { DOCUMENT } from '@angular/common';
import { Injectable, inject, signal } from '@angular/core';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';

const HINT_IDS = [
  'content.block-examples',
  'contents.reuse',
  'media.preview-access',
  'media.regeneration',
  'mail.accepted',
  'mail.recipients',
  'mail.recipient-export',
  'mail.suppressions',
  'pages.help',
  'settings.image',
  'settings.cookies',
  'settings.budgets',
  'newsletter.lists',
  'newsletter.segments',
] as const;

export type AdminHintId = (typeof HINT_IDS)[number];

interface HintState {
  readonly opened: ReadonlySet<AdminHintId>;
  readonly persistent: boolean;
}

const knownId = (value: unknown): value is AdminHintId => HINT_IDS.some(id => id === value);

/** Presentation preferences only: account-scoped, allowlisted and never sent to a server. */
@Injectable({ providedIn: 'root' })
export class AdminHints {
  private readonly window = inject(DOCUMENT).defaultView;
  private readonly session = inject(AdminSession);
  private readonly visits = new Map<string | null, HintState>();
  private readonly revision = signal(0);

  public opened(id: AdminHintId): boolean {
    this.revision();
    return knownId(id) && this.state().opened.has(id);
  }

  public open(id: AdminHintId): void {
    this.update(id, true);
  }

  public close(id: AdminHintId): void {
    this.update(id, false);
  }

  private update(id: AdminHintId, open: boolean): void {
    if (!knownId(id)) return;
    const account = this.session.me()?.id ?? null;
    const current = this.state();
    const opened = new Set(current.opened);
    if (open) opened.add(id);
    else opened.delete(id);
    let persistent = current.persistent;

    if (account !== null && persistent) {
      try {
        this.window?.localStorage.setItem(`bx_admin_hints:${account}`, JSON.stringify([...opened]));
      } catch {
        persistent = false;
      }
    }
    this.visits.set(account, { opened, persistent });
    this.revision.update(value => value + 1);
  }

  private state(): HintState {
    const account = this.session.me()?.id ?? null;
    const remembered = this.visits.get(account);
    if (remembered !== undefined) return remembered;

    let opened: AdminHintId[] = [];
    let persistent = account !== null && this.window !== null;
    if (persistent) {
      try {
        const raw = this.window?.localStorage.getItem(`bx_admin_hints:${account}`);
        const stored: unknown = raw === null || raw === undefined ? [] : JSON.parse(raw);
        if (!Array.isArray(stored)) throw new Error('Invalid hint preferences');
        opened = stored.filter(knownId);
      } catch {
        persistent = false;
      }
    }
    const state = { opened: new Set(opened), persistent };
    this.visits.set(account, state);
    return state;
  }
}
