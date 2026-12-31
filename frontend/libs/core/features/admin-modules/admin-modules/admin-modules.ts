import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  DOCUMENT,
  effect,
  inject,
  signal,
} from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { type AdminModule, ModuleState, ModulesAdminApi } from '@basic/api';
import {
  Alert,
  Button,
  EmptyState,
  ErrorState,
  SearchField,
  Skeleton,
  Tab,
  Tabs,
  ToastService,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import {
  MODULE_SETTINGS,
  PROJECT_ADMIN_HOMES,
  STARTER_ADMIN_MODULES,
} from '@basic/features/admin-layout/admin-modules';
import { AdminPageActions } from '@basic/features/admin-layout/admin-page-label';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

import { ModuleCardView } from '../module-card/module-card';
import { ModuleDataAction } from '../module-data-action/module-data-action';
import {
  ModuleSwitchDialog,
  type ModuleSwitched,
} from '../module-switch-dialog/module-switch-dialog';
import {
  type ModuleCard,
  type ModuleRow,
  moduleCards,
  moduleHome,
  moduleName,
  moduleSettings,
  SECTIONS,
} from '../modules-data';

const WRITE = 'modules.write';

/**
 * The Modules page (R-42-01, design spec of issue 1488): what each optional module adds, its state, and the switch
 * for each available optional starter module and described module of the build-out (R-42-13).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AdminPageActions,
    SearchField,
    Tab,
    Tabs,
    Alert,
    Button,
    EmptyState,
    ErrorState,
    ModuleCardView,
    ModuleDataAction,
    ModuleSwitchDialog,
    Skeleton,
    TranslocoPipe,
  ],
  selector: 'bx-admin-modules',
  styleUrl: './admin-modules.scss',
  templateUrl: './admin-modules.html',
})
export class AdminModules {
  private readonly api = inject(ModulesAdminApi);
  private readonly session = inject(AdminSession);
  private readonly state = inject(ModuleState);
  private switchGeneration = 0;
  private readonly router = inject(Router);
  private readonly texts = inject(TranslocoService);
  private readonly toasts = inject(ToastService);
  /** The pages of the admin frame: where an active module can be opened. */
  private readonly pages = inject(ActivatedRoute).parent?.routeConfig?.children ?? [];
  /** The homes of the sidebar: where an active module opens. */
  private readonly homes = [...STARTER_ADMIN_MODULES, ...inject(PROJECT_ADMIN_HOMES)];
  private readonly lang = toSignal(this.texts.langChanges$);

  protected readonly modules = rxResource({ stream: () => this.api.list() });
  protected readonly canSwitch = computed(() => this.session.can(WRITE));
  protected readonly cards = computed(() =>
    moduleCards(this.list(), key => this.written(key), this.homes),
  );
  protected readonly query = signal('');
  protected readonly view = signal(0);
  protected readonly on = computed(() => this.cards().filter(card => card.state === 'on').length);
  protected readonly views = computed(() => [
    { label: 'admin.modules.all', count: this.cards().length },
    { label: 'admin.modules.state.on', count: this.on() },
    { label: 'admin.modules.state.off', count: this.cards().length - this.on() },
  ]);
  protected readonly sections = computed(() => {
    const language = this.lang();
    const term = this.query().trim().toLocaleLowerCase(language);
    const state = ([undefined, 'on', 'off'] as const)[this.view()];
    const rows = this.cards().filter(
      card =>
        (!state || card.state === state) &&
        this.texts.translate<string>(card.name).toLocaleLowerCase(language).includes(term),
    );
    return SECTIONS.map(id => ({ id, rows: rows.filter(card => card.section === id) })).filter(
      section => section.rows.length,
    );
  });
  protected readonly optional = computed(() =>
    this.cards().some(card => card.section !== 'platform'),
  );
  private readonly anchor = signal(inject(ActivatedRoute).snapshot?.fragment);
  protected jump(id: string): void {
    this.query.set('');
    this.view.set(0);
    this.anchor.set('m-' + id);
  }
  protected offers(card: ModuleRow): ModuleRow[] {
    if (!card.switchable || card.state === 'off' || !this.canSwitch()) return [];
    return this.cards().filter(
      other =>
        other.switchable &&
        other.state === 'off' &&
        other.requires.some(parent => parent.id === card.id) &&
        other.requires.every(parent => parent.state === 'on'),
    );
  }

  protected readonly leftOut = computed(() => this.names(module => !module.available));
  protected readonly asking = signal<ModuleCard | null>(null);
  protected readonly dialogOpen = signal(false);
  protected readonly refreshing = signal(false);
  protected readonly problem = computed(() => {
    this.lang();

    return {
      title: this.texts.translate<string>('admin.modules.unavailable.title'),
      detail: this.texts.translate<string>('admin.modules.unavailable.text'),
    };
  });

  constructor() {
    const document = inject(DOCUMENT);
    afterRenderEffect(() => {
      const anchor = this.anchor();
      if (
        !anchor ||
        !this.sections().some(section => section.rows.some(card => 'm-' + card.id === anchor))
      )
        return;
      const row = document.getElementById(anchor);
      if (!row) return;
      this.anchor.set(null);
      row.scrollIntoView?.({ block: 'center' });
      row.focus({ preventScroll: true });
    });

    // A late answer or a list read again can overtake an open question. A module that no longer has the state the
    // dialog offers to change gets no second switch: the question closes, and the card shows what happened.
    effect(() => {
      const asked = this.asking();
      const now = this.cards().find(card => card.id === asked?.id);

      if (asked !== null && now !== undefined && now.state !== asked.state) {
        this.dialogOpen.set(false);
      }
    });
  }

  /** The address of an active module's first page, when the account may open it. */
  protected home(card: ModuleCard): string | undefined {
    const page =
      card.state === 'on' && !this.refreshing() ? moduleHome(this.homes, card.id) : undefined;

    return page !== undefined && this.session.can(page.permission) ? page.href : undefined;
  }

  /** Separate entry to the existing, authorized lookup/export/erasure routes while ordinary navigation is hidden. */
  protected privacyHome(card: ModuleCard): string | undefined {
    const erasure: Readonly<Record<string, string>> = {
      customers: 'customers.delete',
      contact: 'contact.delete',
      newsletter: 'newsletter.erase',
      comments: 'comments.read',
    };
    const permission = erasure[card.id];
    const page = moduleHome(this.homes, card.id);
    return card.state === 'off' &&
      !this.refreshing() &&
      permission !== undefined &&
      this.session.can(permission) &&
      page !== undefined &&
      this.session.can(page.permission)
      ? page.href
      : undefined;
  }

  /**
   * Where a module's subordinate preferences live, with a link only when the account may open that area.
   */
  protected settings(card: ModuleCard): { area: string; href: string | undefined } | undefined {
    if (card.state === 'off' || this.refreshing()) return undefined;
    const required = MODULE_SETTINGS[card.id]?.requiresModule;
    if (required && !this.state.active(required)) return undefined;
    const project = this.homes.find(
      home => home.id === card.id && home.id.startsWith('project_'),
    )?.settings;
    const page = project
      ? { area: project.title, permission: project.permission, href: '/' + project.path }
      : moduleSettings(this.pages, card.id);

    return (
      page && { area: page.area, href: this.session.can(page.permission) ? page.href : undefined }
    );
  }

  protected visit(href: string): void {
    if (this.refreshing()) return;
    void this.router.navigateByUrl(href);
  }

  protected ask(card: ModuleRow): void {
    if (
      !this.canSwitch() ||
      !card.switchable ||
      this.refreshing() ||
      (card.state === 'off' && card.requires.some(parent => parent.state === 'off'))
    )
      return;
    this.switchGeneration = this.session.generation();
    this.asking.set(card);
    this.dialogOpen.set(true);
  }

  /** The menu and the permissions follow at once: the session is read again, not the page. */
  protected async switched({ card, modules, cascadeNames }: ModuleSwitched): Promise<void> {
    const generation = this.switchGeneration;
    if (generation !== this.session.generation()) return;
    const nowOn = card.state === 'off';
    this.refreshing.set(true);
    // The successful command supplies authoritative effective state: close stale navigation immediately.
    this.state.adopt(modules.filter(module => module.active).map(module => module.id));
    await this.session.load();
    if (generation !== this.session.generation()) {
      this.refreshing.set(false);
      return;
    }
    this.modules.set(modules);
    this.refreshing.set(false);
    this.toasts.show(
      this.texts.translate<string>(
        cascadeNames
          ? 'admin.modules.toast.cascade'
          : nowOn
            ? 'admin.modules.toast.on'
            : 'admin.modules.toast.off',
        {
          name: cascadeNames ?? this.texts.translate<string>(card.name),
        },
      ),
      { kind: 'success', snackbar: true },
    );
  }

  /** A list that could not be loaded has no value to read. */
  private list(): readonly AdminModule[] {
    return this.modules.hasValue() ? this.modules.value() : [];
  }

  private written(key: string): boolean {
    this.lang();

    return Object.hasOwn(this.texts.getTranslation(this.texts.getActiveLang()), key);
  }

  private names(select: (module: AdminModule) => boolean): string {
    const names = this.list()
      .filter(select)
      .map(module => this.texts.translate<string>(moduleName(module.id, key => this.written(key))));

    return names.join(', ');
  }
}
