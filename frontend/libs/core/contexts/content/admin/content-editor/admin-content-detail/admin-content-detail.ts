import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  Injector,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  type ApiViolation,
  type BlockTypeSchema,
  BlockTypesApi,
  ContentAdministrationApi,
  type EditorContent,
  EditorPagesApi,
  type PageBlock,
  SiteApi,
  toApiError,
} from '@basic/api';
import {
  AdminSaveRecovery,
  Alert,
  Badge,
  Button,
  Chip,
  Dialog,
  ErrorState,
  Skeleton,
  Tab,
  Tabs,
  ToastClearance,
  ToastService,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { blockErrors } from '@basic/contexts/content/blocks';
import { AdminLanguage } from '@basic/features/admin-language';
import { type LeaveConfirmation } from '@basic/features/admin-layout';
import { AdminPageActions } from '@basic/features/admin-layout/admin-page-label';
import {
  editorLanguage,
  editorLanguageQuery,
  isLocale,
  LANGUAGE_NAMES,
  type Locale,
  SUPPORTED_LOCALES,
} from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import {
  AdminSaveFailure,
  adminMutation,
} from '../../../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import { PageLifecycle } from '../../../../../features/admin-layout/editorial-lifecycle/editorial-lifecycle';
import { editorialListView } from '../../../../../features/admin-layout/editorial-list-data';
import { EditorScrollClearance } from '../admin-page-editor/editor-scroll-clearance';
import { ContentBody } from '../content-body/content-body';
import { ContentPreview } from '../content-preview/content-preview';
import { contentState } from '../page-content-section/content-presentation';

@Component({
  selector: 'bx-admin-content-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:beforeunload)': 'unload($event)' },
  imports: [
    AdminPageActions,
    AdminSaveRecovery,
    Alert,
    Badge,
    Button,
    Chip,
    ContentBody,
    ContentPreview,
    Dialog,
    EditorScrollClearance,
    ErrorState,
    PageLifecycle,
    RouterLink,
    Skeleton,
    Tab,
    Tabs,
    ToastClearance,
    TranslocoPipe,
  ],
  templateUrl: './admin-content-detail.html',
  styleUrl: './admin-content-detail.scss',
})
export class AdminContentDetail implements LeaveConfirmation {
  protected readonly saveFailure = new AdminSaveFailure();
  private readonly api = inject(ContentAdministrationApi);
  private readonly editor = inject(EditorPagesApi);
  private readonly typesApi = inject(BlockTypesApi);
  private readonly site = inject(SiteApi);
  protected readonly session = inject(AdminSession);
  private readonly language = inject(AdminLanguage);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly text = inject(TranslocoService);
  private readonly toast = inject(ToastService);
  private readonly destroy = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly lifecycle = viewChild(PageLifecycle);
  protected readonly content = signal<EditorContent | null>(null);
  protected readonly name = signal('');
  protected readonly blocks = signal<readonly PageBlock[]>([]);
  protected readonly types = signal<readonly BlockTypeSchema[]>([]);
  protected readonly locales = signal<readonly Locale[]>([]);
  protected readonly selected = signal(0);
  protected readonly locale = computed(
    () => this.locales()[this.selected()] ?? this.language.locale(),
  );
  protected readonly names = LANGUAGE_NAMES;
  protected readonly writable = computed(
    () => this.session.can('content.write') && !this.content()?.trashed,
  );
  protected readonly previewContents = computed(() => [{ blocks: this.blocks() }]);
  protected readonly permissions = computed(() => [...this.session.permissions()]);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly working = computed(() => this.busy() || (this.lifecycle()?.busy() ?? false));
  protected readonly failed = signal(false);
  protected readonly notice = signal('');
  protected readonly conflict = signal(false);
  protected readonly violations = signal<readonly ApiViolation[]>([]);
  protected readonly nameError = signal('');
  protected readonly errors = computed(() => blockErrors(this.violations()));
  protected readonly leaving = signal(false);
  private leaveResult: ((answer: boolean) => void) | null = null;
  private readonly fingerprint = computed(() =>
    JSON.stringify({ name: this.name(), blocks: this.blocks() }),
  );
  private readonly baseline = signal(this.fingerprint());
  protected readonly dirty = computed(() => this.fingerprint() !== this.baseline());
  protected readonly state = computed(() =>
    contentState(this.content() ?? { languages: [] }, this.locale()),
  );
  protected readonly unpublished = computed(
    () =>
      this.content()?.languages.some(
        row => row.locale === this.locale() && row.unpublishedChanges,
      ) ?? false,
  );
  protected readonly listParams = (() => {
    const saved = new URLSearchParams(this.route.snapshot.queryParamMap.get('list') ?? '');
    const { pageSize, ...params } = editorialListView(
      'content',
      key => saved.get(key),
      this.session.can('content.delete'),
    );
    return { ...params, type: undefined, size: pageSize };
  })();

  constructor() {
    void this.load();
  }
  protected async load(): Promise<void> {
    if (!this.session.can('content.read')) return;
    this.loading.set(true);
    this.failed.set(false);
    try {
      const [site, types] = await Promise.all([
        firstValueFrom(this.site.get().pipe(takeUntilDestroyed(this.destroy))),
        firstValueFrom(this.typesApi.get().pipe(takeUntilDestroyed(this.destroy))),
      ]);
      // a language chosen in the open editor stays when it loads again
      const named =
        this.locales()[this.selected()] ?? this.route.snapshot.queryParamMap.get('contentLocale');
      this.locales.set(SUPPORTED_LOCALES.filter(locale => site.locales.includes(locale)));
      this.selected.set(editorLanguage(this.locales(), named));
      this.types.set(types.types);
      const id = this.content()?.id ?? this.route.snapshot.paramMap.get('id');
      if (id)
        this.apply(
          await firstValueFrom(
            this.editor.content(id, this.interfaceLocale()).pipe(takeUntilDestroyed(this.destroy)),
          ),
        );
    } catch {
      this.failed.set(true);
    } finally {
      this.loading.set(false);
    }
  }
  private interfaceLocale(): Locale {
    const locale = this.text.getActiveLang();
    return isLocale(locale) ? locale : this.language.locale();
  }
  private apply(content: EditorContent): void {
    this.content.set(content);
    this.name.set(content.name);
    this.blocks.set(content.blocks);
    this.baseline.set(this.fingerprint());
    this.conflict.set(false);
    this.notice.set('');
    this.violations.set([]);
    this.nameError.set('');
  }
  protected async save(): Promise<void> {
    if (!this.writable() || this.working()) return;
    this.saveFailure.clear();
    this.nameError.set('');
    this.violations.set([]);
    this.notice.set('');
    if (!this.name().trim() || this.name().length > 120) {
      this.nameError.set(
        this.text.translate(
          this.name().trim()
            ? 'admin.settings.error.invalid'
            : 'admin.content.section.nameRequired',
        ),
      );
      this.focus('[aria-invalid="true"], bx-content-body input');
      return;
    }
    const generation = this.session.generation();
    this.busy.set(true);
    try {
      const current = this.content();
      const result = await firstValueFrom(
        adminMutation(
          this.api.save(current?.id ?? null, {
            ...(current ? { version: current.version } : { type: 'section' as const }),
            name: this.name(),
            blocks: this.blocks(),
          }),
          {
            failure: this.saveFailure,
            reload: () => this.load(),
            current: () => generation === this.session.generation(),
            retry: () => this.save(),
          },
        ).pipe(takeUntilDestroyed(this.destroy)),
      );
      if (generation !== this.session.generation() || !this.session.can('content.read')) return;
      const content = await firstValueFrom(
        this.editor
          .content(result.id, this.interfaceLocale())
          .pipe(takeUntilDestroyed(this.destroy)),
      );
      if (generation !== this.session.generation() || !this.session.can('content.read')) return;
      this.apply(content);
      this.toast.show(this.text.translate('admin.content.detail.saved'), { kind: 'success' });
      if (!current) {
        this.busy.set(false);
        await this.router.navigate(['/content/blocks', content.id], {
          replaceUrl: true,
          queryParams: {
            ...this.route.snapshot.queryParams,
            ...editorLanguageQuery(
              this.locale(),
              this.locales(),
              this.route.snapshot.queryParamMap.get('contentLocale'),
            ),
          },
        });
      }
    } catch (error: unknown) {
      if (
        this.saveFailure.capture(
          error,
          () => this.save(),
          () => this.load(),
        )
      )
        return;
      const failure = toApiError(error);
      if (failure.code === 'version_conflict') {
        this.conflict.set(true);
        this.focus('[data-content-conflict]');
      } else if (failure.status === 422 && failure.violations.length) {
        this.violations.set(failure.violations);
        const name = failure.violations.find(row => row.field === 'name');
        if (name)
          this.nameError.set(
            this.text.translate(
              name.code === 'required'
                ? 'admin.content.section.nameRequired'
                : 'admin.settings.error.invalid',
            ),
          );
        const first = failure.violations[0]?.field ?? '';
        const locale = this.locales().find(locale =>
          first.includes('.translations.' + locale + '.'),
        );
        if (locale) this.selected.set(this.locales().indexOf(locale));
        this.notice.set('admin.settings.error.invalid');
        this.focus(
          '[aria-invalid="true"], [data-invalid="true"], .error[tabindex]',
          '[data-content-error]',
        );
      } else {
        this.notice.set(
          failure.status === 403 ? 'admin.blog.forbidden' : 'admin.users.toast.failed',
        );
        this.focus('[data-content-error]');
      }
    } finally {
      this.busy.set(false);
    }
  }
  protected async prepare(action: 'trash' | 'restore' | 'delete'): Promise<void> {
    const content = this.content();
    if (content && (await this.canLeave()))
      this.lifecycle()?.prepare(
        { id: content.id, version: content.version, title: content.name },
        action,
      );
  }
  protected async changed(action: 'trash' | 'restore' | 'delete'): Promise<void> {
    if (action === 'delete') {
      this.baseline.set(this.fingerprint());
      await this.router.navigate(['/content/blocks'], { queryParams: this.listParams });
    } else {
      await this.load();
      this.focus('.save-status');
    }
  }
  private focus(selector: string, fallback?: string): void {
    afterNextRender(
      () =>
        (
          this.host.nativeElement.querySelector<HTMLElement>(selector) ??
          (fallback ? this.host.nativeElement.querySelector<HTMLElement>(fallback) : null)
        )?.focus(),
      { injector: this.injector },
    );
  }
  public canLeave(): boolean | Promise<boolean> {
    if (this.busy() || this.lifecycle()?.busy()) return false;
    if (!this.dirty()) return true;
    this.leaving.set(true);
    return new Promise(resolve => {
      this.leaveResult = resolve;
    });
  }
  protected resolveLeave(answer: boolean): void {
    this.leaving.set(false);
    this.leaveResult?.(answer);
    this.leaveResult = null;
  }
  protected unload(event: BeforeUnloadEvent): void {
    if (this.dirty() || this.busy()) event.preventDefault();
  }
}
