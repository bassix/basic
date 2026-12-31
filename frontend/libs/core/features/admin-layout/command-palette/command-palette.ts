import { DOCUMENT, Location } from '@angular/common';
import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  type ElementRef,
  effect,
  Injector,
  inject,
  input,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { ModuleState, PaletteApi, type PaletteHit } from '@basic/api';
import type { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { type Locale, pageSegments } from '@basic/i18n';
import type { AdminNavHome } from '@basic/templates';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

import { Button } from '../../../components/button/button';
import { UniqueId } from '../../../components/form-field/unique-id';
import { Icon } from '../../../components/icon/icon';
import type { AdminModuleDescriptor, PaletteSearch } from '../admin-modules';

import { DirectoryQuery } from './directory-query';
import {
  answers,
  fieldsFor,
  fold,
  type Group,
  move,
  type Option,
  parts,
  providers,
  type Reply,
  remember,
} from './palette-data';

@Component({
  selector: 'bx-command-palette',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, Icon, TranslocoPipe],
  templateUrl: './command-palette.html',
  styleUrl: './command-palette.scss',
  host: { '(document:keydown)': 'shortcut($event)' },
})
export class CommandPalette {
  protected readonly prefix = inject(UniqueId).next('palette');
  private readonly directory = inject(DirectoryQuery);
  public readonly navigation = input.required<readonly AdminNavHome[]>();
  public readonly descriptors = input<readonly AdminModuleDescriptor[]>([]);
  public readonly session = input<AdminSession>();
  public readonly embedded = input(false);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly injector = inject(Injector);
  private readonly modules = inject(ModuleState);
  private readonly doc = inject(DOCUMENT);
  private readonly texts = inject(TranslocoService);
  private readonly lang = toSignal(this.texts.langChanges$);
  private readonly panel = viewChild.required<ElementRef<HTMLDialogElement>>('panel');
  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');
  private readonly opener = viewChild<ElementRef<HTMLButtonElement>>('trigger');
  private trigger: HTMLElement | null = null;
  protected readonly mac = /Mac|iPhone|iPad/.test(this.doc.defaultView?.navigator.platform ?? '');
  protected readonly query = signal('');
  protected readonly term = computed(() => this.query().trim());
  protected readonly parts = parts;
  private readonly recent = linkedSignal<string | undefined, Option[]>({
    source: () => this.session()?.me()?.id,
    computation: () => [],
  });
  private readonly sources = computed(() => providers(this.navigation(), this.descriptors()));
  private readonly replies = linkedSignal({
    source: () => ({ term: this.term(), sources: this.sources(), account: this.session()?.me() }),
    computation: () => new Map<string, Reply>(),
  });

  constructor() {
    // Include screens reached from the sidebar, without storing URL filters or search terms.
    effect(() => {
      const account = this.session()?.me()?.id;
      if (!account || this.embedded()) return;
      const path = this.router.url.split(/[?#]/)[0];
      const entry = this.navigation()
        .flatMap(home => (home.link ? [home.link] : home.links))
        .find(link => link.current && link.href === path);
      if (!entry) return;
      const route = this.router.serializeUrl(
        this.router.createUrlTree([entry.href], { queryParams: entry.query ?? {} }),
      );
      const visited = this.local().admin.find(item => item.route === route);
      if (visited) this.recent.update(items => remember(items, visited));
    });
    effect(onCleanup => {
      const q = this.term();
      const sources = this.sources();
      this.session()?.me();
      if (!q || !sources.length) return;
      const api = this.injector.get(PaletteApi);
      const sub = answers(sources, q, (provider, term) => api.search(provider, term)).subscribe(
        reply => {
          this.replies.update(map => new Map(map).set(reply.provider, reply));
        },
      );
      onCleanup(() => sub.unsubscribe());
    });
    afterRenderEffect(() => {
      if (this.embedded()) return;
      const id = this.activeId();
      if (id && this.panel().nativeElement.open)
        this.doc.getElementById(id)?.scrollIntoView?.({ block: 'nearest' });
    });
  }

  private t(key: string, values: Record<string, string | number> = {}): string {
    this.lang();
    return this.texts.translate<string>(key, values);
  }

  private readonly local = computed(() => {
    const admin: Option[] = [];
    const settings: Option[] = [];
    const actions: Option[] = [];
    const session = this.session();
    const model = session?.me()?.contentModel ?? 'v3';
    for (const home of this.navigation()) {
      const descriptor = this.descriptors().find(item => item.id === home.id);
      const links = home.link ? [home.link] : home.links;
      for (const link of links) {
        const title = home.link ? link.label : home.label + ' › ' + link.label;
        const route = this.router.serializeUrl(
          this.router.createUrlTree([link.href], { queryParams: link.query ?? {} }),
        );
        admin.push({
          title,
          route,
          meta: link.badge?.text ?? this.t('palette.page'),
          kind: 'admin',
          icon: home.icon,
        });
        for (const field of fieldsFor(descriptor, this.descriptors())) {
          if (
            field.route !== link.href ||
            !session?.can(field.permission) ||
            !this.modules.active(field.module)
          )
            continue;
          for (const label of field.labels)
            settings.push({
              title: this.t(label),
              meta: title,
              route: field.fragment ? route + '#' + field.fragment : route,
              kind: 'setting',
              icon: 'settings',
            });
        }
      }
      for (const action of descriptor?.actions ?? []) {
        if (
          !links.some(link => link.href === action.list) ||
          !session?.can(action.permission) ||
          (action.model && model !== action.model)
        )
          continue;
        const locale = this.texts.getActiveLang() as Locale;
        const route = action.external
          ? ['', locale, ...pageSegments(action.external.page, locale)].join('/') +
            action.external.fragment
          : action.route;
        actions.push({
          route,
          title: this.t(action.label),
          meta: '',
          kind: action.external ? 'website' : 'action',
          icon: action.icon,
        });
      }
    }
    return { admin, settings, actions };
  });

  private hit(hit: PaletteHit, source: string): Option {
    if (hit.kind !== 'page' && hit.kind !== 'post') return { ...hit, source };
    const [state, count] = hit.meta.split(':');
    const languages = Number(count ?? 1);
    const plural = new Intl.PluralRules(this.texts.getActiveLang()).select(languages);
    const meta = [
      this.t('admin.pages.area.' + hit.kind),
      this.t('admin.blog.' + state),
      this.t('palette.languages.' + plural, { count: languages }),
    ].join(' · ');
    return { ...hit, meta, source };
  }

  private remote(): Group[] {
    const groups = new Map<string, Group>();
    for (const source of this.sources()) {
      const title = this.t(
        this.session()?.me()?.contentModel === 'v4' ? (source.scope ?? source.group) : source.group,
      );
      const group: Group = groups.get(title) ?? { title, items: [] };
      const reply = this.replies().get(source.provider);
      if (!reply?.hits)
        group.message = reply?.failed
          ? this.t('palette.failed', { group: title })
          : (group.message ?? this.t('palette.searching'));
      else
        group.items.push(
          ...reply.hits.slice(0, 5 - group.items.length).map(hit => this.hit(hit, source.provider)),
        );
      groups.set(title, group);
    }
    return [...groups.values()];
  }

  protected readonly results = computed(() => {
    const { admin, settings, actions } = this.local();
    const q = fold(this.term());
    const matches = (item: Option): boolean => fold(item.title).includes(q);
    const groups: Group[] = [];
    if (!this.term()) {
      const allowed = [...admin, ...settings, ...actions];
      const recent = (this.embedded() ? admin.slice(0, 5) : this.recent()).filter(item =>
        item.source
          ? this.sources().some(s => s.provider === item.source)
          : allowed.some(a => a.route === item.route && a.title === item.title),
      );
      groups.push(
        { title: this.t('palette.recent'), items: recent },
        { title: this.t('palette.actions'), items: actions.filter(a => a.kind !== 'website') },
      );
    } else {
      groups.push(
        { title: this.t('palette.admin'), items: admin.filter(matches) },
        { title: this.t('palette.settings'), items: settings.filter(matches) },
        ...this.remote(),
        { title: this.t('palette.actions'), items: actions.filter(matches) },
      );
    }
    const count = groups.reduce((sum, g) => sum + g.items.length, 0);
    const messages = groups.flatMap(g => (g.message ? [g.message] : []));
    const none = !!this.term() && !count && !messages.length;
    const current = none ? this.sources().find(s => s.fallback) : this.currentSource();
    const deeper = current && this.term() ? this.deep(current, none) : undefined;
    if (deeper && !none) groups.at(-1)?.items.push(deeper);
    let offset = 0;
    const visible = groups
      .filter(g => g.items.length > 0)
      .map(group => {
        const start = offset;
        offset += group.items.length;
        return { ...group, start };
      });
    const scopes = new Set(this.sources().map(s => this.t(s.scope ?? s.group)));
    const locale = this.texts.getActiveLang();
    const format = new Intl.ListFormat(locale, { type: 'conjunction', style: 'long' });
    const names = format.format(
      [...scopes].map(name => (locale === 'en' ? name.toLowerCase() : name)),
    );
    const summary = none
      ? format.format([
          this.t('palette.adminScope'),
          ...(settings.length ? [this.t('palette.settingsScope')] : []),
          ...(scopes.size ? [this.t('palette.titles', { names })] : []),
        ])
      : '';
    return {
      groups: visible,
      messages: [...new Set(messages)],
      items: visible.flatMap(g => g.items),
      none,
      count: none ? 0 : offset,
      searched: summary,
      button: none ? deeper : undefined,
    };
  });
  private currentSource(): PaletteSearch | undefined {
    const home = this.navigation().find(item => item.active);
    if (!home) return undefined;
    const entries = home.link ? [home.link] : home.links;
    const current = entries.find(link => link.current);
    const searches = this.descriptors().find(d => d.id === home.id)?.search ?? [];
    const enabled = searches.filter(source => this.sources().includes(source));
    return enabled.find(source => source.list === current?.href) ?? enabled[0];
  }

  private deep(source: PaletteSearch, none: boolean): Option {
    const q = this.term();
    const parameter =
      source.parameterV4 && this.session()?.me()?.contentModel === 'v4'
        ? source.parameterV4
        : source.parameter;
    const route =
      source.list + (parameter === 'private' ? '' : '?' + parameter + '=' + encodeURIComponent(q));
    const group = this.t(source.scope ?? source.group);
    return {
      title: none
        ? this.t('palette.full')
        : this.t('palette.deep', { group: this.lang() === 'en' ? group.toLowerCase() : group, q }),
      meta: '',
      kind: 'deep',
      route,
      source: source.provider,
    };
  }
  protected readonly index = linkedSignal(() => {
    this.term();
    return 0;
  });
  protected readonly activeId = computed(() =>
    this.results().items[this.index()] ? this.prefix + '-option-' + this.index() : null,
  );

  protected shortcut(event: KeyboardEvent): void {
    if (
      this.embedded() ||
      event.defaultPrevented ||
      event.key?.toLowerCase() !== 'k' ||
      event.altKey ||
      !(this.mac ? event.metaKey : event.ctrlKey)
    )
      return;
    event.preventDefault();
    this.open();
  }
  protected open(button?: HTMLElement): void {
    const panel = this.panel().nativeElement;
    if (!panel.open) {
      this.trigger = button ?? (this.doc.activeElement as HTMLElement | null);
      panel.showModal();
    }
    this.field().nativeElement.focus();
  }
  protected close(): void {
    this.query.set('');
    this.index.set(0);
    this.panel().nativeElement.close();
    if (this.trigger && this.trigger !== this.doc.body) this.trigger.focus();
    else this.opener()?.nativeElement.focus();
  }
  protected key(event: KeyboardEvent): void {
    if (event.isComposing) return;
    const items = this.results().items;
    if (event.key === 'Escape') {
      this.close();
    } else if (event.key === 'Enter') {
      const item = items[this.index()] ?? this.results().button;
      if (item) this.choose(item, event);
    } else if (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
      this.index.set(move(event.key, this.index(), items.length));
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }
  protected choose(item: Option, event: MouseEvent | KeyboardEvent): void {
    if (this.embedded()) return;
    const q = this.term();
    const account = this.session()?.me()?.id;
    const record = (): void => {
      if (account !== this.session()?.me()?.id) return;
      if (item.kind !== 'deep') this.recent.update(items => remember(items, item));
    };
    this.close();
    const newTab = event.ctrlKey || event.metaKey;
    const directory = this.sources().find(
      source => source.parameter === 'private' && source.provider === (item.source ?? item.kind),
    );
    const route =
      directory &&
      (item.kind === 'deep' || (directory.privateHit && item.kind === directory.provider))
        ? directory.list +
          this.directory.prepare(
            this.session()?.me()?.id ?? '',
            item.kind === 'deep' ? q : item.meta || item.title,
            newTab,
          )
        : item.route;
    if (item.kind === 'website' || newTab) {
      const url = item.kind === 'website' ? item.route : this.location.prepareExternalUrl(route);
      this.doc.defaultView?.open(url, '_blank', 'noopener');
      record();
      return;
    }
    void this.router.navigateByUrl(route).then(opened => {
      if (opened) record();
    });
  }
}
