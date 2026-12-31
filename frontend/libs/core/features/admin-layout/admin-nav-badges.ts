import { Injectable, Injector, inject, signal } from '@angular/core';
import { ModuleState, ProjectModuleApi } from '@basic/api';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';

import { type AdminCountTone, PROJECT_ADMIN_HOMES } from './admin-modules';
import { ADMIN_NAV_COUNTS, type AdminNavCount } from './admin-nav-count';
import { type AdminNavBadgeKind } from './admin-page';

/** A badge is refreshed at most this often by navigation alone (a visit to its own pages always refreshes it). */
export const BADGE_MAX_AGE_MS = 30_000;

/** Request only readable counts. A failed source loses its number without affecting other badges. */
@Injectable({ providedIn: 'root' })
export class AdminNavBadges {
  protected readonly modules = inject(ModuleState);
  public readonly counts = signal<Readonly<Partial<Record<AdminNavBadgeKind, number>>>>({});

  private readonly session = inject(AdminSession);

  private loadedAt = Number.NEGATIVE_INFINITY;
  private loadedFor: string | undefined;
  private readonly injector = inject(Injector);
  private readonly sources: readonly AdminNavCount[] = [
    ...(inject(ADMIN_NAV_COUNTS, { optional: true }) ?? []),
    ...inject(PROJECT_ADMIN_HOMES).flatMap(({ attention }) =>
      attention
        ? [
            {
              ...attention,
              load: async () => await attention.load(this.injector.get(ProjectModuleApi)),
            },
          ]
        : [],
    ),
  ];
  private readonly active = new Set<AdminNavBadgeKind>();
  private running = false;
  private refreshPending = false;

  /** Loads the numbers when they are older than `BADGE_MAX_AGE_MS`, or at once with `force`. */
  public async refresh(forced = false): Promise<void> {
    const account = this.session.me()?.email;
    let force = forced;
    for (const source of this.sources) {
      const { kind } = source;
      const enabled = this.allowed(source);
      if (enabled === this.active.has(kind)) continue;
      force = true;
      if (enabled) this.active.add(kind);
      else {
        this.active.delete(kind);
        this.counts.update(({ [kind]: _removed, ...rest }) => rest);
      }
    }

    // another account starts from nothing: the numbers of the one before are never shown to it
    if (account !== this.loadedFor) {
      this.counts.set({});
      this.loadedFor = account;
      force = true;
    }

    if (this.running) {
      this.refreshPending ||= force;
      return;
    }
    if (!force && Date.now() - this.loadedAt < BADGE_MAX_AGE_MS) return;

    this.running = true;
    const requestedFor = account;

    try {
      const answers = await Promise.all(
        this.sources
          .filter(source => this.active.has(source.kind))
          .map(async source => ({ source, count: await source.load().catch(() => null) })),
      );

      if (this.session.me()?.email !== requestedFor) return;

      const next: Partial<Record<AdminNavBadgeKind, number>> = {};
      for (const { source, count } of answers) {
        if (count !== null && this.allowed(source)) next[source.kind] = count;
      }
      this.counts.set(next);
      this.loadedAt = Date.now();
    } finally {
      this.running = false;
      if (this.refreshPending) {
        this.refreshPending = false;
        await this.refresh(true);
      }
    }
  }

  public tone(kind: AdminNavBadgeKind): AdminCountTone {
    return this.sources.find(source => source.kind === kind)?.tone ?? 'info';
  }

  private allowed(source: AdminNavCount): boolean {
    return this.modules.active(source.module) && this.session.can(source.permission);
  }
}
