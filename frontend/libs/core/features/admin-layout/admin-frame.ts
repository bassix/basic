import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Title } from '@angular/platform-browser';
import { ActivatedRoute, NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { isOriginRefused, ModuleState } from '@basic/api';
import {
  Avatar,
  MenuButton,
  MenuRadio,
  ThemeService,
  ToastRegion,
  ToastService,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { ProfileEditing, SessionBroadcast } from '@basic/contexts/accounts/session';
import { PasswordConfirmation, PasswordConfirmationDialog } from '@basic/contexts/accounts/shared';
import { MediaUploadDock, MediaUploadQueue } from '@basic/contexts/media/uploads';
import { AdminSite } from '@basic/contexts/website/admin/site';
import { AdminLanguage, AdminLanguageMenu } from '@basic/features/admin-language';
import { formatDate, type Locale } from '@basic/i18n';
import {
  AdminLayout,
  type AdminNavBadge,
  type AdminNavHome,
  type AdminNavLink,
  Logo,
} from '@basic/templates';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { filter } from 'rxjs';

import {
  type AdminModuleDescriptor,
  type AdminNavBadgeKind,
  HIDDEN_CHAPTERS,
  PROJECT_ADMIN_HOMES,
  STARTER_ADMIN_MODULES,
} from './admin-modules';
import { AdminNavBadges } from './admin-nav-badges';
import {
  type AdminNavCurrent,
  type AdminNavEntry,
  activePageOf,
  crumbsOf,
  currentOf,
  hiddenChapters,
  layoutOf,
  navigationOf,
  queryOf,
} from './admin-page';
import { ADMIN_PAGE_FRAME, AdminPageLabel } from './admin-page-label';
import { CommandPalette } from './command-palette/command-palette';
import { projectModuleName } from './project-modules';

/**
 * The routed frame of every admin page (R-32-01): the admin layout with the navigation of the child routes the account
 * may see (`adminPage` data, R-32-32), the breadcrumb and heading of the active route, the site logo, the language and
 * theme switch and the user menu with the way to the website and sign-out. The pages render into its `router-outlet`;
 * the guards `adminSignedIn` and `adminPermitted` on its route decide whether they open.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    PasswordConfirmationDialog,
    AdminLanguageMenu,
    CommandPalette,
    AdminLayout,
    Logo,
    MenuButton,
    MediaUploadDock,
    RouterLink,
    RouterOutlet,
    Avatar,
    MenuRadio,
    ToastRegion,
    TranslocoPipe,
  ],
  providers: [
    { provide: ADMIN_PAGE_FRAME, useValue: true },
    { provide: HIDDEN_CHAPTERS, useFactory: () => inject(AdminFrame).hidden },
  ],
  selector: 'bx-admin-frame',
  styleUrl: './admin-frame.scss',
  templateUrl: './admin-frame.html',
})
export class AdminFrame {
  protected readonly confirmation = inject(PasswordConfirmation);
  protected readonly profileEditing = inject(ProfileEditing);
  protected readonly session = inject(AdminSession);
  protected readonly site = inject(AdminSite).name;
  private readonly language = inject(AdminLanguage);
  protected readonly website = this.language.website;

  private readonly badges = inject(AdminNavBadges);
  private readonly modules = inject(ModuleState);
  protected readonly theme = inject(ThemeService);
  protected readonly schemes = ['light', 'dark', 'system'] as const;
  protected readonly pageLabel = inject(AdminPageLabel);
  private readonly router = inject(Router);
  private readonly toasts = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  private readonly children = inject(ActivatedRoute).routeConfig?.children ?? [];
  protected readonly descriptors: readonly AdminModuleDescriptor[] = [
    ...STARTER_ADMIN_MODULES,
    ...inject(PROJECT_ADMIN_HOMES),
  ];
  private readonly lang = toSignal(this.transloco.langChanges$);
  private readonly navigated = toSignal(
    this.router.events.pipe(filter(event => event instanceof NavigationEnd)),
  );

  private readonly homes = computed(() => {
    this.lang();

    return navigationOf(
      this.descriptors,
      permission => this.session.can(permission),
      module => this.modules.active(module),
      this.session.me()?.contentModel === 'v4',
    );
  });

  public readonly hidden = computed(() =>
    hiddenChapters(this.descriptors, this.homes(), module => this.modules.active(module)),
  );

  /** The home and entry of the active page. */
  private readonly current = computed((): AdminNavCurrent => {
    this.navigated();

    return currentOf(this.homes(), this.router.url, this.pageLabel.facts());
  });

  protected readonly navigation = computed((): AdminNavHome[] => {
    this.lang();
    const counts = this.badges.counts();
    const current = this.current();
    const link = (entry: AdminNavEntry): AdminNavLink => {
      const query = queryOf(entry);

      return {
        label: this.transloco.translate(entry.title),
        href: entry.href,
        ...(query === undefined ? {} : { query }),
        ...(current.entry === entry ? { current: true } : {}),
        ...(entry.accessibleTitle === undefined
          ? {}
          : { accessibleName: this.transloco.translate(entry.accessibleTitle) }),
        ...this.badgeOf(entry.badge, counts),
      };
    };

    return this.homes().map(home => ({
      id: home.id,
      label: this.transloco.translate(home.title),
      icon: home.icon,
      slot: home.slot,
      ...(current.home === home ? { active: true } : {}),
      links: home.entries.map(link),
      ...(home.opens === undefined ? {} : { link: link(home.opens) }),
    }));
  });

  private readonly trail = computed(() => {
    this.lang();
    this.navigated();
    const home = this.children.find(route => route.path === '');

    const crumbs = crumbsOf(this.router.routerState.snapshot.root, home, this.current());
    const own = this.pageLabel.value();

    return crumbs.map((crumb, index) => {
      const fixed = this.transloco.translate<string>(crumb.title);
      const label = index === crumbs.length - 1 && own !== null ? own : fixed;

      return {
        label,
        ...(crumb.href === undefined ? {} : { href: crumb.href }),
        ...(crumb.query === undefined ? {} : { query: crumb.query }),
      };
    });
  });

  protected readonly activePage = computed(() => {
    this.navigated();
    return activePageOf(this.router.routerState.snapshot.root);
  });
  protected readonly helpLink = computed(() => {
    const page = this.activePage();
    const current = this.current();
    for (const home of this.descriptors) {
      if (
        home.nested &&
        (home.nested.id === page?.module || home.nested.entry.route === current.entry?.href)
      ) {
        return this.hidden().has(home.nested.handbook)
          ? ['/help']
          : ['/help', home.nested.handbook];
      }
    }
    if (page?.handbook && !this.hidden().has(page.handbook)) return ['/help', page.handbook];
    const chapter = this.descriptors.find(home => home.id === current.home?.id)?.handbook;
    return chapter && !this.hidden().has(chapter) ? ['/help', chapter] : ['/help'];
  });

  protected readonly listPage = computed(() => this.activePage()?.list === true);
  protected readonly meta = computed(() => {
    if (this.activePage()?.title !== 'admin.nav.dashboard') return this.pageLabel.meta();
    return formatDate(new Date(), this.language.locale(), { dateStyle: 'full' });
  });

  protected readonly mode = computed(() => {
    this.navigated();

    return layoutOf(this.router.routerState.snapshot.root);
  });

  protected readonly heading = computed(() => this.trail().at(-1)?.label ?? '');
  protected readonly breadcrumbs = computed(() => {
    const trail = this.trail().slice(0, -1);
    const own = this.pageLabel.value();
    if (own && this.activePage()?.namedDetail) {
      // The list links back to the section already.
      return [...trail.filter(step => step.href !== undefined), { label: own }];
    }
    return trail.length ? trail : [{ label: this.site() }];
  });

  /**
   * A choice in the account menu is saved by `AdminSession.saveLanguage`, because the
   * account's language decides on every start (R-32-33). When the save is refused or the backend is unreachable, the
   * choice stays for this page and in the browser, and a message says so.
   */
  protected async saveLanguage(locale: Locale): Promise<void> {
    if (!(await this.session.saveLanguage(locale))) {
      this.toasts.show(this.transloco.translate('admin.user.languageNotSaved'), { kind: 'error' });
    }
  }

  protected openProfile(): void {
    void this.router.navigateByUrl('/profile');
  }

  /**
   * Ends the session and opens the sign-in page with the notice that it worked; when the server did not confirm it,
   * the person stays signed in and a message says so, so nobody leaves believing a live session is closed.
   */
  protected async signOut(): Promise<void> {
    try {
      if (!(await this.profileEditing.canLeave())) return;
      await this.session.signOut();
    } catch (error: unknown) {
      if (isOriginRefused(error)) return;
      this.toasts.show(this.transloco.translate('admin.user.signOutFailed'), { kind: 'error' });

      return;
    }

    await this.router.navigate(['/login'], { queryParams: { notice: 'signedOut' } });
  }

  /** The count of an entry: its number, tone and the number with its word ("7 new"); none while it is unknown. */
  private badgeOf(
    kind: AdminNavBadgeKind | undefined,
    counts: Readonly<Partial<Record<AdminNavBadgeKind, number>>>,
  ): { badge?: AdminNavBadge } {
    const count = kind === undefined ? undefined : counts[kind];
    const project = kind && projectModuleName(kind);

    return kind === undefined || count === undefined || count === 0
      ? {}
      : {
          badge: {
            count,
            tone: this.badges.tone(kind),
            text: this.transloco.translate(
              project ? `project.${project}.attention` : `admin.nav.badge.${kind}`,
              { count },
            ),
          },
        };
  }

  constructor() {
    inject(DestroyRef).onDestroy(
      inject(SessionBroadcast).listen(() => {
        void this.router.navigate(['/login'], { queryParams: { notice: 'ended' } });
      }),
    );
    const title = inject(Title);
    const queue = inject(MediaUploadQueue);
    effect(() => {
      const id = this.session.me()?.id ?? null;
      const canRead = this.session.can('media.read');
      untracked(() => queue.account(id, canRead));
    });
    inject(DestroyRef).onDestroy(() => {
      queue.clear();
      this.confirmation.cancel();
    });

    // the numbers beside Contact requests and Mail outbox: loaded at the start, then after a page change when they
    // are older than half a minute, and after every page of those two lists, where the person changes them
    effect(() => {
      this.navigated();
      this.session.me();
      const prefix = this.router.url.split(/[/?#]/)[1];
      for (const home of this.descriptors) if (home.refreshPrefix) this.modules.active(home.module);
      const inMailOrInbox = this.descriptors.some(
        home => home.refreshPrefix && home.refreshPrefix === prefix,
      );
      untracked(() => void this.badges.refresh(inMailOrInbox));
    });

    effect(() => {
      title.setTitle(
        `${this.heading()} · ${this.transloco.translate('admin.title', { site: this.site() })}`,
      );
    });
  }
}
