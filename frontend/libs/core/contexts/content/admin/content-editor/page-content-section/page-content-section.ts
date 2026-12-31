import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { type BlockTypeSchema, type PageBlock } from '@basic/api';
import {
  Alert,
  Badge,
  BlockRegistry,
  Button,
  Chip,
  ErrorState,
  IconButton,
  MenuButton,
  Skeleton,
} from '@basic/components';
import { type BlockErrors, type PageChoice } from '@basic/contexts/content/blocks';
import { type Locale } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

import { UniqueId } from '../../../../../components/form-field/unique-id';
import { ContentBody } from '../content-body/content-body';
import { changedContent, type WorkingContent } from '../editor-data';

import { blockSummary, contentState, pageSummary } from './content-presentation';

/** One controlled working-copy section; persistence and confirmations belong to the page editor. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Alert,
    ContentBody,
    RouterLink,
    Badge,
    Button,
    Chip,
    ErrorState,
    IconButton,
    MenuButton,
    Skeleton,
    TranslocoPipe,
  ],
  selector: 'bx-page-content-section',
  styleUrl: './page-content-section.scss',
  templateUrl: './page-content-section.html',
})
export class PageContentSection {
  public readonly row = input.required<WorkingContent>();
  public readonly locale = input.required<Locale>();
  public readonly types = input.required<readonly BlockTypeSchema[]>();
  public readonly permissions = input<readonly string[]>([]);
  public readonly pages = input<readonly PageChoice[]>([]);
  public readonly blockErrors = input<BlockErrors>({});
  public readonly userId = input('');
  public readonly pageId = input('');
  public readonly position = input(1);
  public readonly count = input(1);
  public readonly isPost = input(false);
  public readonly open = input(false);
  public readonly busy = input(false);
  public readonly conflict = input(false);
  public readonly error = input('');
  public readonly toggleRequested = output<void>();
  public readonly changed = output<WorkingContent>();
  public readonly moved = output<-1 | 1>();
  public readonly copyRequested = output<void>();
  public readonly remove = output<void>();
  public readonly loadCurrent = output<void>();
  public readonly restoreRequested = output<void>();

  private readonly text = inject(TranslocoService);
  private readonly registry = inject(BlockRegistry);
  private readonly translations = toSignal(this.text.events$);
  private readonly uiLocale = toSignal(this.text.langChanges$, {
    initialValue: this.text.getActiveLang(),
  });
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly body = viewChild(ContentBody);
  private readonly conflictNotice = viewChild<ElementRef<HTMLElement>>('conflictNotice');
  protected readonly uid = inject(UniqueId).next('page-content');
  protected readonly expanded = computed(
    () => !this.row().trashed && (this.isPost() || this.open()),
  );
  protected readonly canArrange = computed(() => this.permissions().includes('page.write'));
  protected readonly canEdit = computed(
    () => !this.row().trashed && this.canArrange() && this.permissions().includes('content.write'),
  );
  protected readonly disabled = computed(() => this.busy() || !this.canEdit());
  protected readonly dirty = computed(() => changedContent(this.row()));
  protected readonly unpublished = computed(
    () =>
      !this.row().trashed &&
      this.row().mode === 'existing' &&
      this.row().languages.some(row => row.locale === this.locale() && row.unpublishedChanges),
  );
  protected readonly others = computed(() =>
    this.row().mode === 'existing'
      ? this.row().usedOn.filter(page => page.pageId !== this.pageId())
      : [],
  );
  protected readonly name = computed(() => {
    this.uiLocale();
    this.translations();
    return this.row().name.trim() || this.text.translate<string>('admin.content.unnamed');
  });
  // A working copy has no publication history of its own; copying never inherits a live badge.
  protected readonly state = computed<ReturnType<typeof contentState>>(() =>
    this.row().mode === 'existing'
      ? this.row().trashed
        ? { state: 'trash', tone: 'neutral' }
        : contentState(this.row(), this.locale())
      : { state: 'draft', tone: 'warning' },
  );
  protected readonly summary = computed(() => {
    this.uiLocale();
    this.translations();
    return blockSummary(
      this.row().blocks?.map(block => block.type) ?? this.row().blockTypes,
      this.text,
      this.registry,
    );
  });
  protected readonly pageNames = computed(() => {
    this.uiLocale();
    this.translations();
    return pageSummary(
      this.others().map(page => page.title),
      this.others().length,
      this.text,
    );
  });
  protected readonly used = computed(() => {
    this.uiLocale();
    this.translations();
    const row = this.row();
    const count = row.usedOnCount + (row.attached ? 1 : 0);
    if (row.mode !== 'existing' || count <= 1)
      return this.text.translate<string>('admin.content.onlyHere');
    return this.text.translate<string>('admin.content.usedOnPages.other', {
      count,
    });
  });
  protected readonly params = computed(() => ({ name: this.name(), position: this.position() }));
  protected readonly conflictProblem = computed(() => {
    this.uiLocale();
    this.translations();
    return {
      title: this.text.translate<string>('admin.content.section.conflict.title', {
        name: this.name(),
      }),
      detail: this.text.translate<string>('admin.content.section.conflict.text'),
    };
  });

  constructor() {
    afterRenderEffect(() => {
      if (this.conflict()) this.conflictNotice()?.nativeElement.focus();
    });
  }

  public focus(target: 'name' | 'heading' | 'up' | 'down'): void {
    if (target === 'name') this.body()?.focusName();
    else
      this.host.nativeElement
        .querySelector<HTMLElement>(
          target === 'heading' ? '[data-focus="heading"]' : `[data-focus="${target}"] button`,
        )
        ?.focus();
  }

  protected rename(name: string): void {
    if (!this.disabled() && this.row().blocks !== null) this.changed.emit({ ...this.row(), name });
  }

  protected editBlocks(blocks: readonly PageBlock[]): void {
    if (!this.disabled() && this.row().blocks !== null) {
      this.changed.emit({ ...this.row(), blocks, blockTypes: blocks.map(block => block.type) });
    }
  }

  protected move(direction: -1 | 1): void {
    if (
      this.busy() ||
      !this.canArrange() ||
      (direction === -1 ? this.position() <= 1 : this.position() >= this.count())
    )
      return;
    this.moved.emit(direction);
  }

  protected copyHere(): void {
    if (!this.disabled() && this.others().length > 0) this.copyRequested.emit();
  }

  protected detach(): void {
    if (this.canArrange() && !this.busy()) this.remove.emit();
  }

  protected publicLanguages(locales: readonly Locale[]): string {
    const language = this.uiLocale();
    const names = new Intl.DisplayNames([language], { type: 'language' });
    return new Intl.ListFormat(language, { style: 'long', type: 'conjunction' }).format(
      locales.map(locale => names.of(locale) ?? locale),
    );
  }
}
