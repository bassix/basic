import {
  computed,
  DestroyRef,
  ElementRef,
  inject,
  type Signal,
  signal,
  type WritableSignal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  type FieldState,
  type FieldTree,
  submit,
  type ValidationError,
} from '@angular/forms/signals';
import {
  SettingsAdminApi,
  type SettingsArea,
  type SettingsEndpoint,
  type SettingsOf,
  toApiError,
} from '@basic/api';
import { type SettingsSection, ToastService } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import {
  AdminSaveFailure,
  adminMutation,
} from '../admin-layout/admin-save-recovery/admin-save-failure';

/** How an area's record becomes the form's draft (text for numbers, '' for null) and back. */
export interface SettingsCodec<A extends SettingsArea, D> {
  readonly empty: D;
  toDraft(settings: SettingsOf[A]): D;
  toRecord(draft: D): SettingsOf[A];
}

/** An immediate switch owns its confirmation and pending choice in addition to the area's draft. */
interface SectionRecovery {
  readonly retry: () => Promise<unknown>;
  readonly reload: () => void;
}

/** Client hints and server codes (R-31-02) to the text keys of `admin.settings.error`. */
const ERRORS: Readonly<Record<string, string>> = {
  required: 'required',
  maxLength: 'too_long',
  too_long: 'too_long',
  too_short: 'too_short',
  max: 'too_large',
};

/**
 * What the three settings pages share (R-32-22): load the area, keep the draft, save it on its own with
 * `settings.<area>.write` (read-only without), put 422 violations on their fields, toast the success and ask before
 * leaving unsaved changes. Create it in a field initializer of the page.
 */
export class SettingsPage<A extends SettingsArea, D> {
  public readonly saveFailure = new AdminSaveFailure();
  public readonly canWrite: boolean;
  public readonly state = signal<'loading' | 'failed' | 'ready'>('loading');
  public readonly outcome = signal<'idle' | 'invalid' | 'failed'>('idle');
  public readonly saving = signal(false);
  public readonly leaving = signal(false);
  public readonly model: WritableSignal<D>;
  public readonly dirty: Signal<boolean>;

  private readonly api = inject(SettingsAdminApi);
  private readonly toasts = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  private readonly lang = toSignal(this.transloco.langChanges$);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly original: WritableSignal<D>;
  public readonly active = signal('');
  private groups: readonly Section[] = [];
  public configure(groups: readonly Section[]): void {
    this.groups = groups;
  }
  public readonly sections = computed((): SettingsSection[] =>
    this.groups.map(section => ({
      id: section.id,
      title: this.t(section.title),
      changes: this.count(section.id),
    })),
  );
  public message(id: string): string | undefined {
    if (this.active() !== id || this.outcome() === 'idle') return undefined;
    return this.t(
      this.outcome() === 'invalid' ? 'admin.settings.invalid' : 'admin.settings.saveFailed',
    );
  }
  public count(id: string): number {
    const group = this.groups.find(s => s.id === id);
    return (
      group?.fields.reduce(
        (n, key) => n + changeCount(read(this.original(), key), read(this.model(), key)),
        0,
      ) ?? 0
    );
  }
  public async discard(id: string, otherDirty = false): Promise<void> {
    if (
      (otherDirty || this.sections().filter(s => s.changes).length > 1) &&
      !(await this.canLeave())
    )
      return;
    const group = this.groups.find(s => s.id === id);
    if (group) this.model.update(draft => copyFields(draft, this.original(), group.fields));
    if (this.active() === id) {
      this.outcome.set('idle');
      this.saveFailure.clear();
    }
  }
  public shortcut(event: KeyboardEvent, form: FieldTree<D>): void {
    if (
      !(event.ctrlKey || event.metaKey) ||
      event.key.toLowerCase() !== 's' ||
      event.defaultPrevented
    )
      return;
    event.preventDefault();
    if (this.host.querySelector('dialog[open]')) return;
    const focused = (event.target as HTMLElement)
      ?.closest?.('[data-section]')
      ?.getAttribute('data-section');
    const dirty = this.sections().filter(s => s.changes);
    const section = dirty.find(s => s.id === focused) ?? dirty[0];
    if (section) void this.submit(form, event, section.id);
  }

  private decide: ((leave: boolean) => void) | null = null;
  private destroyed = false;

  constructor(
    private readonly area: A,
    private readonly codec: SettingsCodec<A, D>,
    enabled = true,
    private readonly endpoint?: SettingsEndpoint,
  ) {
    this.canWrite = inject(AdminSession).can(`settings.${area}.write`);
    this.model = signal(codec.empty);
    this.original = signal(codec.empty);
    this.dirty = computed(
      () => enabled && this.state() === 'ready' && this.sections().some(s => s.changes > 0),
    );
    inject(DestroyRef).onDestroy(() => (this.destroyed = true));
    if (enabled) this.load();
    else this.state.set('ready');
  }

  public load(): void {
    this.state.set('loading');
    const read = this.endpoint
      ? this.api.page(this.area, this.endpoint, this.codec.toRecord(this.codec.empty))
      : this.api.get(this.area);
    read.subscribe({
      next: settings => {
        this.adopt(settings);
        this.state.set('ready');
      },
      error: () => this.state.set('failed'),
    });
  }

  public canLeave(): boolean | Promise<boolean> {
    if (!this.dirty()) {
      return true;
    }

    this.leaving.set(true);

    return new Promise(resolve => (this.decide = resolve));
  }

  public answer(leave: boolean): void {
    this.decide?.(leave);
    this.decide = null;
    this.leaving.set(false);
  }

  public unload(event: BeforeUnloadEvent): void {
    if (this.dirty()) {
      event.preventDefault();
    }
  }

  /** A text of the admin in the active language (tracked, so a computed follows a language switch). */
  public t(key: string): string {
    this.lang();

    return this.transloco.translate(key);
  }

  /** The text of the first error of a field once it was left or a save was tried. */
  public error(state: FieldState<unknown>): string | undefined {
    const [error] = state.errors();

    if (!state.touched() || error === undefined) {
      return undefined;
    }

    const code = error.kind === 'server' ? (error.message ?? 'invalid') : error.kind;

    return this.t(`admin.settings.error.${ERRORS[code] ?? 'invalid'}`);
  }

  public async submit(form: FieldTree<D>, event: Event, id?: string): Promise<void> {
    event.preventDefault();
    const section =
      this.groups.find(s => s.id === (id ?? this.sections().find(s => s.changes)?.id)) ??
      this.groups[0];
    if (!section) return;

    if (!this.canWrite || this.saving()) {
      return;
    }

    this.outcome.set('idle');
    this.saveFailure.clear();
    this.active.set(section.id);
    this.saving.set(true);

    try {
      await submit(section.root ? target(form, section.root) : (form as FieldTree<unknown>), {
        action: () => this.send(form, section),
      });
    } finally {
      this.saving.set(false);
    }

    if (!this.destroyed && (section.root ? target(form, section.root)() : form()).invalid()) {
      this.outcome.update(outcome => (outcome === 'failed' ? outcome : 'invalid'));
      setTimeout(() => this.host.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
    }
  }

  /** Save one immediate switch against the last stored area, preserving unrelated unsaved form edits. */
  public storedSection<K extends keyof SettingsOf[A]>(section: K): SettingsOf[A][K] {
    return this.codec.toRecord(this.original())[section];
  }

  /** Immediate switches replace one section of the last stored area. */
  public async saveSection<K extends keyof SettingsOf[A]>(
    section: K,
    value: SettingsOf[A][K],
    acknowledgement: Partial<SettingsOf[A]> = {},
    recovery?: SectionRecovery,
  ): Promise<SettingsOf[A] | null> {
    if (!this.canWrite || this.saving()) return null;
    this.saving.set(true);
    this.outcome.set('idle');
    this.saveFailure.clear();

    try {
      const baseline = this.codec.toRecord(this.original());
      const stored = await firstValueFrom(
        adminMutation(
          this.api.patch(
            this.area,
            this.endpoint ?? this.area,
            { [section]: value, ...acknowledgement },
            { ...baseline, [section]: value, ...acknowledgement },
          ),
          {
            failure: this.saveFailure,
            retry: recovery?.retry ?? (() => this.saveSection(section, value, acknowledgement)),
            reload: recovery?.reload ?? (() => this.load()),
          },
        ),
      );
      const draft = this.codec.toDraft(stored);

      this.model.update(current => ({ ...current, [section]: draft[section as keyof D] }));
      this.original.set(copyFields(this.original(), draft, [String(section)]));
      this.toasts.show(this.transloco.translate('admin.settings.saved'), {
        kind: 'success',
        snackbar: true,
      });
      return stored;
    } catch (error: unknown) {
      if (
        this.saveFailure.capture(
          error,
          recovery?.retry ?? (() => this.saveSection(section, value, acknowledgement)),
          recovery?.reload ?? (() => this.load()),
        )
      )
        return null;
      this.outcome.set('failed');
      return null;
    } finally {
      this.saving.set(false);
    }
  }

  private async send(
    form: FieldTree<D>,
    section: Section,
  ): Promise<ValidationError.WithOptionalFieldTree[] | undefined> {
    const sent = this.model();
    const snapshot = this.codec.toRecord(copyFields(this.original(), sent, section.fields));
    const changes = copyFields({}, snapshot, section.fields);

    try {
      const stored = await firstValueFrom(
        adminMutation(this.api.patch(this.area, section.endpoint, changes, snapshot), {
          failure: this.saveFailure,
          retry: () => this.submit(form, new Event('submit'), section.id),
          reload: () => this.load(),
        }),
      );

      // Preserve other drafts and edits made while this request was in flight.
      const draft = this.codec.toDraft(stored);
      const fields = [...section.fields, ...(section.metadata ?? [])];
      this.original.set(copyFields(this.original(), draft, fields));
      this.model.update(current =>
        copyFields(
          current,
          draft,
          fields.filter(key => !changeCount(read(current, key), read(sent, key))),
        ),
      );

      this.toasts.show(this.transloco.translate('admin.settings.saved'), {
        kind: 'success',
        snackbar: true,
      });

      return undefined;
    } catch (error: unknown) {
      if (
        this.saveFailure.capture(
          error,
          () => this.submit(form, new Event('submit'), section.id),
          () => this.load(),
        )
      )
        return;
      const failure = toApiError(error);

      if (failure.status !== 422 || failure.violations.length === 0) {
        this.outcome.set('failed');

        return undefined;
      }

      for (const path of section.fields) target(form, path)().markAsTouched();
      return failure.violations.map(({ field, code }) => ({
        kind: 'server',
        message: code,
        fieldTree: target(form, field),
      }));
    }
  }

  private adopt(settings: SettingsOf[A]): void {
    const draft = this.codec.toDraft(settings);
    this.model.set(draft);
    this.original.set(draft);
    this.outcome.set('idle');
    this.saveFailure.clear();
  }
}

/** The field of a dotted violation path (`theme.seeds.primary`, `antispam.spamWords.2`), or its nearest parent. */
function target<D>(form: FieldTree<D>, path: string): FieldTree<unknown> {
  let node = form as FieldTree<unknown>;

  for (const segment of path.split('.')) {
    const next: unknown = (node as unknown as Record<string, unknown>)[segment];

    if (typeof next !== 'function') {
      break;
    }

    node = next as FieldTree<unknown>;
  }

  return node;
}

export interface Section {
  readonly id: string;
  readonly title: string;
  readonly endpoint: SettingsEndpoint;
  readonly fields: readonly string[];
  readonly metadata?: readonly string[];
  readonly root?: string;
}

function read(record: unknown, path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>((node, key) => (node as Record<string, unknown>)?.[key], record);
}

function copyFields<T>(base: T, source: unknown, paths: readonly string[]): T {
  const result = { ...base };
  for (const path of paths) {
    let node = result as Record<string, unknown>;
    const keys = path.split('.');
    for (const key of keys.slice(0, -1)) {
      const child = { ...(node[key] as object) };
      node[key] = child;
      node = child;
    }
    const value = read(source, path);
    if (value !== undefined) node[keys.at(-1) ?? path] = value;
  }
  return result;
}

export function changeCount(before: unknown, after: unknown): number {
  if (before === after) return 0;
  if (
    typeof after === 'object' &&
    after !== null &&
    !Array.isArray(after) &&
    typeof before === 'object' &&
    before !== null
  ) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].reduce(
      (n, key) => n + changeCount(read(before, key), read(after, key)),
      0,
    );
  }
  return Number(JSON.stringify(before) !== JSON.stringify(after));
}
