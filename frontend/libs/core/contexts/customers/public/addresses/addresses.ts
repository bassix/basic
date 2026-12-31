import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  signal,
} from '@angular/core';
import { form } from '@angular/forms/signals';
import { isOriginRefused, toApiError } from '@basic/api';
import {
  ActionBar,
  Alert,
  Button,
  Card,
  Dialog,
  EmptyState,
  ErrorState,
  FormFieldWrapper,
  Input,
  Pagination,
  ProfileSaveBar,
  RateLimitNotice,
  Select,
  Skeleton,
  ToastService,
} from '@basic/components';
import { ProfileEditing } from '@basic/contexts/accounts/session';
import {
  type Address,
  AddressApi,
  type AddressPage,
  type Postal,
} from '@basic/contexts/customers/api';
import { formatNumber, INTL_LOCALES } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { AccountState } from '../../../../templates/public-shell/account-state';
import { CustomerAddress } from '../customer-address/customer-address';
import { CustomerPolicy } from '../customer-policy';
import { blank, countries, issue, KEYS, limit, PURPOSES, REQUIRED } from '../postal';

@Component({
  selector: 'bx-addresses',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'shortcut($event)', '(window:beforeunload)': 'unload($event)' },
  imports: [
    ActionBar,
    Alert,
    Button,
    Card,
    CustomerAddress,
    Dialog,
    EmptyState,
    ErrorState,
    FormFieldWrapper,
    Input,
    NgTemplateOutlet,
    Pagination,
    ProfileSaveBar,
    RateLimitNotice,
    Select,
    Skeleton,
    TranslocoPipe,
  ],
  templateUrl: './addresses.html',
  styleUrl: './addresses.scss',
})
export class Addresses {
  private readonly api = inject(AddressApi);
  private readonly account = inject(AccountState);
  private readonly policy = inject(CustomerPolicy);
  private readonly texts = inject(TranslocoService);
  private readonly toast = inject(ToastService);
  private readonly destroy = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  protected readonly book = signal<AddressPage | null>(null);
  protected readonly busy = signal('');
  protected readonly failed = signal('');
  protected readonly wait = signal(0);
  protected readonly editing = signal<string | null>(null);
  protected readonly removing = signal<Address | null>(null);
  protected readonly original = signal(blank(''));
  protected readonly draft = signal(blank(''));
  protected readonly fields = form(this.draft);
  protected readonly keys = KEYS;
  protected readonly purposes = PURPOSES;
  protected readonly required = REQUIRED;
  protected readonly options = computed(() => countries(this.policy.locale()));
  protected readonly dirty = computed(
    () =>
      this.editing() !== null &&
      KEYS.some(key => this.original()[key] !== this.draft()[key].trim()),
  );
  protected readonly blocked = computed(() => !!this.busy() || this.failed() === 'conflict');
  protected readonly leaving = signal(false);
  private decide?: (leave: boolean) => void;
  private page = 1;
  protected readonly count = computed(() => {
    const n = this.book()?.total ?? 0;
    const lang = this.policy.locale();
    return this.texts.translate<string>(
      'addresses.count.' + new Intl.PluralRules(lang).select(n),
      { count: formatNumber(n, lang) },
      lang,
    );
  });

  constructor() {
    this.destroy.onDestroy(
      inject(ProfileEditing).register(
        () => this.dirty() || !!this.busy(),
        () => this.canLeave(),
      ),
    );
    this.destroy.onDestroy(() => this.decide?.(true));
    void this.load(1);
  }

  public canLeave(): boolean | Promise<boolean> {
    if (!this.account.me()) return true;
    if (this.leaving() || ['saving', 'changing', 'removing'].includes(this.busy())) return false;
    if (!this.dirty()) return true;
    this.leaving.set(true);
    return new Promise(resolve => {
      this.decide = resolve;
    });
  }
  protected answer(leave: boolean): void {
    if (leave) this.cancel(false);
    this.decide?.(leave);
    this.decide = undefined;
    this.leaving.set(false);
  }
  protected unload(event: BeforeUnloadEvent): void {
    if (this.dirty()) event.preventDefault();
  }
  protected shortcut(event: KeyboardEvent): void {
    if (
      (event.ctrlKey || event.metaKey) &&
      event.key.toLowerCase() === 's' &&
      this.dirty() &&
      !this.leaving()
    ) {
      event.preventDefault();
      void this.save();
    }
  }
  protected error(key: keyof Postal): string | undefined {
    const field = this.fields[key]();
    const problem = issue(key, field.value());
    return field.touched() && problem
      ? this.texts.translate<string>('addresses.' + problem, { max: limit(key) })
      : undefined;
  }
  protected open(address?: Address): void {
    const initial = blank(INTL_LOCALES[this.policy.mainLanguage()].slice(-2));
    if (address) for (const key of KEYS) initial[key] = address[key];
    this.original.set(initial);
    this.fields().reset({ ...initial });
    this.editing.set(address?.id ?? '');
    this.failed.set('');
    this.focus('input[name=name]');
  }
  protected cancel(restore = true): void {
    const id = this.editing();
    this.editing.set(null);
    this.fields().reset(blank(''));
    this.original.set(blank(''));
    if (restore) this.focus(id ? '[data-id="' + id + '"] .edit button' : '.add button');
    if (this.failed() !== 'conflict') this.failed.set('');
  }
  protected async reload(): Promise<void> {
    if (await this.canLeave()) {
      this.removing.set(null);
      this.cancel(false);
      await this.load(this.page);
    }
  }
  protected async load(page: number, focus?: string, index?: number): Promise<void> {
    this.busy.set('loading');
    this.failed.set('');
    this.page = page;
    try {
      const result = await firstValueFrom(this.api.list(page));
      if (this.destroy.destroyed) return;
      this.book.set(result);
      this.page = result.page;
      const target =
        focus ??
        (index === undefined
          ? undefined
          : result.items[
              result.page < page
                ? result.items.length - 1
                : Math.min(index, result.items.length - 1)
            ]?.id);
      if (target) this.focus('[data-id="' + target + '"] [role=heading]');
      else if (index !== undefined) this.focus('.add button');
    } catch (error) {
      this.failure(error, 'loadFailed');
      this.book.set(null);
    } finally {
      this.busy.set('');
    }
  }
  protected async save(event?: Event): Promise<void> {
    event?.preventDefault();
    const id = this.editing();
    if (id === null || !this.dirty() || this.blocked()) return;
    for (const key of KEYS) this.fields[key]().markAsTouched();
    const invalid = KEYS.find(key => this.error(key));
    if (invalid) {
      this.focus('[name="' + invalid + '"]');
      return;
    }
    await this.change('saving', id);
  }
  protected async change(kind: 'saving' | 'changing' | 'removing', id: string): Promise<void> {
    const book = this.book();
    if (!book || this.blocked()) return;
    this.busy.set(kind);
    this.failed.set('');
    const index = book.items.findIndex(item => item.id === id);
    const removed = book.items[index];
    try {
      const saved =
        kind === 'saving'
          ? await firstValueFrom(this.api.save(book.version, this.draft(), id))
          : kind === 'changing'
            ? await firstValueFrom(this.api.makeDefault(book.version, id))
            : await firstValueFrom(this.api.remove(book.version, id));
      if (this.destroy.destroyed) return;
      const message =
        kind === 'saving'
          ? id
            ? 'edited'
            : book.total
              ? 'added'
              : 'first'
          : kind === 'changing'
            ? 'changed'
            : removed?.isDefault && book.total > 1
              ? 'promoted'
              : 'removed';
      this.toast.show(this.texts.translate('addresses.' + message), { kind: 'success' });
      this.removing.set(null);
      this.cancel(false);
      await this.load(
        kind === 'changing' || !id ? 1 : book.page,
        saved?.id,
        kind === 'removing' ? index : undefined,
      );
    } catch (error) {
      this.failure(error, kind + 'Failed');
    } finally {
      this.busy.set('');
    }
  }
  private failure(error: unknown, key: string): void {
    if (this.destroy.destroyed) return;
    const problem = toApiError(error);
    if (problem.status === 401) {
      this.account.forget();
      return;
    }
    if (isOriginRefused(error)) return;
    if (problem.violations.some(v => v.field === 'addresses' && v.code === 'too_many')) {
      this.failed.set('limit');
      return;
    }
    this.wait.set(problem.retryAfter ?? 0);
    this.failed.set(problem.status === 409 ? 'conflict' : problem.status === 429 ? 'limited' : key);
  }
  private focus(selector: string): void {
    setTimeout(() => {
      if (this.destroy.destroyed) return;
      const element = this.host.querySelector<HTMLElement>(selector);
      if (element?.getAttribute('role') === 'heading') element.tabIndex = -1;
      element?.focus();
    });
  }
}
