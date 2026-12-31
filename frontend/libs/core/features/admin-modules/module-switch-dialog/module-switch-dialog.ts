import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  model,
  output,
  signal,
  untracked,
} from '@angular/core';
import { type AdminModule, ModulesAdminApi, toApiError } from '@basic/api';
import { Alert, Button, Dialog, RateLimitNotice, UniqueId } from '@basic/components';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { adminMutation } from '../../admin-layout/admin-save-recovery/admin-save-failure';
import { type ModuleCard, moduleName, switchFacts } from '../modules-data';

// Follow active requirements transitively, as the server does for a cascade.
function activeDependants(id: string, modules: readonly AdminModule[]): string[] {
  const affected = new Set([id]);
  for (const parent of affected) {
    for (const module of modules) {
      if (module.active && module.requires?.includes(parent)) affected.add(module.id);
    }
  }
  return [...affected].slice(1);
}

/** A switch that was carried out: the module the question was about, and the module list after it. */
export interface ModuleSwitched {
  readonly card: ModuleCard;
  readonly cascadeNames?: string;
  readonly modules: readonly AdminModule[];
}

/** Why a switch was not carried out; `unconfirmed` means nobody knows whether it was. */
type Refusal = 'unconfirmed' | 'gone' | 'forbidden' | 'rateLimited' | 'conflict';

const NOT_FOUND = 404;
const FORBIDDEN = 403;
const TOO_MANY_REQUESTS = 429;
const CONFLICT = 409;

/** Only published module refusal codes select copy; server diagnostics never become visible text or keys. */
const CONFLICT_TEXTS = new Map<string, string>([
  ['module_core', 'admin.modules.dialog.core'],
  ['module_content_model_v4_required', 'admin.modules.dialog.contentModelV4Required'],
  ['module_blog_required', 'admin.modules.dialog.blogRequired'],
  ['module_disclosure_required', 'admin.modules.dialog.disclosureRequired'],
]);

/**
 * The confirmation of switching a module on or off (R-42-03): it names what changes before anything does. An answer
 * that never arrived is not reported as "not saved": the list is read again before a second try, so a module is never
 * switched twice by mistake.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Alert, Button, Dialog, RateLimitNotice, TranslocoPipe],
  selector: 'bx-admin-module-switch-dialog',
  styleUrl: './module-switch-dialog.scss',
  templateUrl: './module-switch-dialog.html',
})
export class ModuleSwitchDialog {
  public readonly card = input.required<ModuleCard>();
  public readonly modules = input<readonly AdminModule[]>([]);
  public readonly open = model(false);
  public readonly switched = output<ModuleSwitched>();
  /** The list no longer matches the server: the page reads it again. */
  public readonly stale = output<void>();

  private readonly texts = inject(TranslocoService);
  private readonly reported = signal<readonly string[] | null>(null);
  protected readonly cascade = computed(() => {
    if (this.turningOn()) return null;
    const ids = this.reported() ?? activeDependants(this.card().id, this.modules());
    if (!ids.length) return null;
    const language = this.texts.getActiveLang();
    const catalogue = this.texts.getTranslation(language);
    const names = ids.map(id =>
      this.texts.translate<string>(moduleName(id, key => Object.hasOwn(catalogue, key))),
    );
    const format = new Intl.ListFormat(language);
    return {
      names: format.format([this.texts.translate<string>(this.card().name), ...names]),
      dependants: format.format(names),
      multiple: names.length > 1,
      count: ids.length + 1,
      blog: ids.length === 1 && ids[0] === this.card().cascade,
    };
  });

  private readonly api = inject(ModulesAdminApi);

  /** The first line is the dialog's description; the facts are read by moving through them. */
  protected readonly leadId = inject(UniqueId).next('bx-module-switch-lead');
  protected readonly busy = signal(false);
  protected readonly refusal = signal<Refusal | null>(null);
  protected readonly conflictText = signal('admin.modules.dialog.conflict');
  protected readonly retryAfter = signal(0);
  protected readonly turningOn = computed(() => this.card().state === 'off');
  protected readonly facts = computed(() => switchFacts(this.card(), this.texts.getActiveLang()));
  protected readonly confirmable = computed(() => [null, 'rateLimited'].includes(this.refusal()));
  /** Counts the openings, so an answer that arrives after the dialog closed or opened again leaves it alone. */
  private opening = 0;

  constructor() {
    // A refusal belongs to one opening: the page keeps this dialog, and the next question may be about another module.
    // Left without an answer, however it was closed, nobody knows the state: the page reads the list again.
    effect(() => {
      if (this.open()) {
        this.opening += 1;
        this.reported.set(null);
        this.refusal.set(null);
        this.retryAfter.set(0);
      } else if (untracked(this.refusal) === 'unconfirmed') {
        this.stale.emit();
      }
    });
  }

  /**
   * Switches the module the dialog was opened for. The answer always reaches the page; it changes the dialog only
   * while that same opening is still shown, so a late answer never acts on the question about another module.
   */
  protected async confirm(): Promise<void> {
    const opening = this.opening;
    const current = (): boolean => opening === this.opening && this.open();
    const card = this.card();
    const cascade = this.cascade();

    this.busy.set(true);
    this.refusal.set(null);

    try {
      const modules = await firstValueFrom(
        adminMutation(
          cascade
            ? this.api.switch(card.id, false, true)
            : card.disclosure && this.turningOn()
              ? this.api.switch(card.id, true, false, card.disclosure.version)
              : this.api.switch(card.id, card.state === 'off'),
          'outcome',
        ),
      );

      this.switched.emit({ card, modules, ...(cascade ? { cascadeNames: cascade.names } : {}) });

      if (current()) {
        this.open.set(false);
      }
    } catch (error: unknown) {
      const answer = toApiError(error);

      if (current()) {
        const ids = answer.dependants;
        if (
          !this.turningOn() &&
          answer.status === CONFLICT &&
          answer.code === 'module_active_dependants' &&
          Array.isArray(ids) &&
          ids.length > 0 &&
          ids.every(
            (id: unknown): id is string =>
              typeof id === 'string' && /^[a-z][a-z0-9_]{0,31}$/.test(id) && id !== card.id,
          )
        ) {
          this.reported.set(ids);
        } else {
          this.refuse(answer);
        }
      } else if (answer.status !== TOO_MANY_REQUESTS) {
        // The question is gone, so only the list can show what became of the switch.
        this.stale.emit();
      }
    } finally {
      this.busy.set(false);
    }
  }

  private refuse({
    status,
    retryAfter,
    code,
  }: {
    status: number;
    retryAfter?: number;
    code?: string;
  }): void {
    if (status === CONFLICT) {
      this.conflictText.set(CONFLICT_TEXTS.get(code ?? '') ?? 'admin.modules.dialog.conflict');
      this.refusal.set('conflict');

      return;
    }

    if (status === TOO_MANY_REQUESTS) {
      this.retryAfter.set(retryAfter ?? 0);
      this.refusal.set('rateLimited');

      return;
    }

    const known = status === NOT_FOUND ? 'gone' : status === FORBIDDEN ? 'forbidden' : null;

    this.refusal.set(known ?? 'unconfirmed');

    if (known !== null) {
      this.stale.emit();
    }
  }
}
