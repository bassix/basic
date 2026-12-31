import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  effect,
  inject,
  input,
  model,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { Alert, Button, Chip, Skeleton } from '@basic/components';
import { type AdminBlogTerm } from '@basic/contexts/blog/api';
import { type Locale } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

import { normalTagName, TAG_LIMIT, tagKey, tagNameError, tagSuggestions } from '../tag-input-data';
import { taxonomyName } from '../taxonomy-data';

interface TagChip {
  readonly key: string;
  readonly label: string;
  readonly created: boolean;
  readonly trashed: boolean;
}

let nextId = 0;

/**
 * Tags as chips with suggestions, the way an issue tracker does it. Typing suggests existing tags; Enter or a comma
 * adds the highlighted suggestion, the existing tag of that name or a new chip; Backspace on an empty field removes
 * the last chip. A new name only travels with the content save (`created`), nothing is created before.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Alert, Button, Chip, Skeleton, TranslocoPipe],
  selector: 'bx-blog-tag-input',
  styleUrl: './blog-tag-input.scss',
  templateUrl: './blog-tag-input.html',
})
export class BlogTagInput {
  public readonly terms = input.required<readonly AdminBlogTerm[]>();
  public readonly locale = input.required<Locale>();
  public readonly disabled = input(false);
  public readonly selected = model.required<readonly string[]>();
  public readonly created = model.required<readonly string[]>();
  public readonly loading = input(false);
  public readonly failed = input(false);
  public readonly retry = output<void>();
  private readonly text = inject(TranslocoService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');
  protected readonly unavailable = computed(
    () => this.disabled() || this.loading() || this.failed(),
  );
  protected readonly status = signal('');
  protected readonly uid = `bx-tag-input-${nextId++}`;
  protected readonly draft = signal('');
  protected readonly open = signal(false);
  protected readonly active = signal(-1);
  protected readonly error = signal<'length' | 'characters' | 'limit' | null>(null);
  protected readonly full = computed(
    () => this.selected().length + this.created().length >= TAG_LIMIT,
  );
  protected readonly chips = computed((): TagChip[] => [
    ...this.selected().map(id => ({
      key: id,
      label: this.nameOf(id),
      created: false,
      trashed: this.terms().find(term => term.id === id)?.trashed === true,
    })),
    ...this.created().map(name => ({
      key: `new:${name}`,
      label: name,
      created: true,
      trashed: false,
    })),
  ]);
  protected readonly hasTrashed = computed(() => this.chips().some(chip => chip.trashed));
  private readonly matches = computed(() =>
    tagSuggestions(this.terms(), new Set(this.selected()), this.draft(), this.locale(), Infinity),
  );
  protected readonly suggestions = computed(() => this.matches().slice(0, 8));
  protected readonly more = computed(() => Math.max(0, this.matches().length - 8));
  protected readonly group = computed(() =>
    this.draft().trim() !== ''
      ? 'suggestions'
      : this.suggestions().some(row => row.postCount > 0)
        ? 'mostUsed'
        : 'all',
  );
  protected readonly notes = computed(() =>
    this.unavailable()
      ? []
      : this.created().flatMap(name => {
          const existing = tagSuggestions(
            this.terms(),
            new Set(this.selected()),
            name,
            this.locale(),
          ).find(row => row.similar);
          return existing === undefined ? [] : [{ name, existing }];
        }),
  );
  /** The typed name that no tag or chip has yet: offered as "create". */
  protected readonly creatable = computed(() => {
    const name = normalTagName(this.draft());
    return name !== '' &&
      tagNameError(name) === null &&
      this.match(name) === undefined &&
      !this.hasCreated(name)
      ? name
      : null;
  });
  protected readonly expanded = computed(
    () =>
      this.open() &&
      !this.unavailable() &&
      !this.full() &&
      (this.suggestions().length > 0 || this.creatable() !== null),
  );
  protected readonly optionCount = computed(
    () => this.suggestions().length + (this.creatable() === null ? 0 : 1),
  );

  constructor() {
    effect(onCleanup => {
      const expanded = this.expanded();
      const count = this.matches().length;
      const name = this.draft();
      if (!expanded) return;
      const timer = setTimeout(
        () =>
          this.status.set(
            this.text.translate(
              count > 0 ? this.countKey('suggestionCount', count) : 'admin.blog.tags.none',
              { count, name },
            ),
          ),
        500,
      );
      onCleanup(() => clearTimeout(timer));
    });
    afterRenderEffect(() => {
      const id = Math.min(this.active(), this.optionCount() - 1);
      if (this.expanded())
        this.host
          .querySelector(`#${this.uid}${id < 0 ? '-list' : '-option-' + id}`)
          ?.scrollIntoView?.({ block: 'nearest' });
    });
  }
  protected countKey(key: string, count: number): string {
    return `admin.blog.tags.${key}.${new Intl.PluralRules(this.text.getActiveLang()).select(count)}`;
  }
  protected type(value: string): void {
    if (this.unavailable()) return;
    this.setDraft(value.slice(0, 1000));
    this.open.set(true);
    this.active.set(-1);
    this.error.set(null);
    if (/[,\t\r\n]/u.test(this.draft())) this.parts(false);
  }
  protected paste(event: ClipboardEvent): void {
    if (event.clipboardData === null || this.unavailable()) return;
    event.preventDefault();
    const field = this.field()?.nativeElement;
    const value = field?.value ?? '';
    this.type(
      value.slice(0, field?.selectionStart ?? 0) +
        event.clipboardData.getData('text') +
        value.slice(field?.selectionEnd ?? value.length),
    );
    if (this.error() === null) this.commit();
  }
  protected key(event: KeyboardEvent): void {
    if (event.isComposing || this.unavailable()) return;
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      this.commit();
    } else if (event.key === 'ArrowLeft' && this.draft() === '') {
      const buttons = this.host.querySelectorAll<HTMLButtonElement>('.chips button');
      if (buttons.length > 0) {
        event.preventDefault();
        buttons.item(buttons.length - 1).focus();
      }
    } else if (event.key === 'Backspace' && this.draft() === '' && !event.repeat) {
      this.removeLast();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      this.open.set(true);
      const count = this.optionCount();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      if (count > 0)
        this.active.update(index =>
          index < 0 ? (step > 0 ? 0 : count - 1) : (index + step + count) % count,
        );
    } else if (event.key === 'Escape' && this.open()) {
      event.stopPropagation();
      this.open.set(false);
      this.active.set(-1);
    }
  }
  protected chipKey(event: KeyboardEvent): void {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    const buttons = [...this.host.querySelectorAll<HTMLButtonElement>('.chips button')];
    const index = buttons.findIndex(button => button === event.target);
    if (index < 0) return;
    event.preventDefault();
    (buttons[index + (event.key === 'ArrowLeft' ? -1 : 1)] ?? this.field()?.nativeElement)?.focus();
  }
  protected commit(): void {
    if (this.unavailable()) return;
    if (/[,\t\r\n]/u.test(this.draft())) return this.parts(true);
    const index = this.active();
    const suggestion = this.suggestions()[index];
    if (suggestion !== undefined) return this.choose(suggestion.id);
    const offered = this.creatable();
    if (offered !== null && index === this.suggestions().length) return this.add(offered);
    const name = normalTagName(this.draft());
    if (name === '') return;
    const existing = this.match(name);
    if (existing !== undefined) return this.choose(existing.id);
    this.add(name);
  }
  protected choose(id: string): void {
    if (this.unavailable()) return;
    if (this.selected().includes(id)) return this.clear();
    if (this.full()) return this.error.set('limit');
    this.selected.set([...this.selected(), id]);
    this.announce('added', this.nameOf(id));
    this.clear();
  }
  protected add(name: string): void {
    if (this.unavailable()) return;
    const problem = tagNameError(name);
    if (problem !== null) return this.error.set(problem);
    if (this.hasCreated(name)) return this.clear();
    if (this.full()) return this.error.set('limit');
    this.created.set([...this.created(), name]);
    this.announce('added', name);
    this.clear();
  }
  protected remove(chip: TagChip): void {
    if (this.unavailable()) return;
    if (chip.created) this.created.set(this.created().filter(name => `new:${name}` !== chip.key));
    else this.selected.set(this.selected().filter(id => id !== chip.key));
    this.announce('removed', chip.label);
    this.focusField();
  }
  protected close(): void {
    if (this.draft().trim() !== '') this.commit();
    this.open.set(false);
    this.active.set(-1);
  }
  protected use(name: string, id: string): void {
    if (this.unavailable()) return;
    this.created.set(this.created().filter(item => item !== name));
    this.choose(id);
    this.focusField();
  }
  private focusField(): void {
    const field = this.field()?.nativeElement;
    if (field === undefined) return;
    field.disabled = this.unavailable() || this.full();
    field.focus();
  }
  private announce(action: string, name: string): void {
    const count = this.selected().length + this.created().length;
    this.status.set(this.text.translate(this.countKey(action, count), { name, count }));
  }
  /** Retain the invalid part and its remainder so correcting a pasted list loses nothing. */
  private parts(final: boolean): void {
    const value = this.draft();
    const parts = value.split(/[,\t\r\n]/u);
    const tail = final ? '' : (parts.pop() ?? '');
    for (let index = 0; index < parts.length; index++) {
      const name = normalTagName(parts[index] ?? '');
      if (name === '') continue;
      const existing = this.match(name);
      if (
        (existing !== undefined && this.selected().includes(existing.id)) ||
        this.hasCreated(name)
      )
        continue;
      if (this.full() || tagNameError(name) !== null) {
        this.error.set(this.full() ? 'limit' : tagNameError(name));
        return this.setDraft(
          value.slice(parts.slice(0, index).reduce((offset, part) => offset + part.length + 1, 0)),
        );
      }
      if (existing === undefined) this.add(name);
      else this.choose(existing.id);
    }
    this.setDraft(tail);
  }
  private setDraft(value: string): void {
    this.draft.set(value);
    const field = this.field()?.nativeElement;
    if (field !== undefined) field.value = value;
  }
  private removeLast(): void {
    const last = this.chips().at(-1);
    if (last !== undefined && !last.trashed) this.remove(last);
  }
  private clear(): void {
    this.setDraft('');
    this.active.set(-1);
    this.error.set(null);
  }
  private nameOf(id: string): string {
    const term = this.terms().find(item => item.id === id);
    return term === undefined
      ? this.text.translate('admin.blog.tags.deleted')
      : taxonomyName(term, this.locale());
  }
  private match(name: string): AdminBlogTerm | undefined {
    const key = tagKey(name, this.locale());
    return this.terms().find(
      term =>
        term.trashed !== true &&
        term.translations.some(row => tagKey(row.name, this.locale()) === key),
    );
  }
  private hasCreated(name: string): boolean {
    const key = tagKey(name, this.locale());
    return this.created().some(item => tagKey(item, this.locale()) === key);
  }
}
