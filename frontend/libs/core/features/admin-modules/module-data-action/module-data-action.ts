import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { ModulesAdminApi, toApiError } from '@basic/api';
import {
  Alert,
  Button,
  Dialog,
  FormFieldWrapper,
  Input,
  MenuButton,
  RateLimitNotice,
  ToastService,
} from '@basic/components';
import { PasswordConfirmation, PasswordConfirmationDialog } from '@basic/contexts/accounts/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { adminMutation } from '../../admin-layout/admin-save-recovery/admin-save-failure';
import { type ModuleCard } from '../modules-data';

@Component({
  selector: 'bx-module-data-action',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Alert,
    Button,
    Dialog,
    FormFieldWrapper,
    Input,
    MenuButton,
    PasswordConfirmationDialog,
    RateLimitNotice,
    TranslocoPipe,
  ],
  providers: [PasswordConfirmation],
  templateUrl: './module-data-action.html',
  styleUrl: './module-data-action.scss',
})
export class ModuleDataAction {
  public readonly card = input.required<ModuleCard>();
  private readonly api = inject(ModulesAdminApi);
  private readonly texts = inject(TranslocoService);
  private readonly toast = inject(ToastService);
  protected readonly confirmation = inject(PasswordConfirmation);
  protected readonly mounted = signal(false);
  protected readonly typed = signal('');
  protected readonly conflict = signal(false);
  protected readonly refusal = signal('');
  protected readonly wait = signal(0);
  protected readonly data = rxResource({
    params: () => ({ id: this.card().id, state: this.card().state }),
    stream: ({ params }) => this.api.data(params.id),
  });

  protected plural(key: string, count: number): string {
    return (
      'admin.modules.erase.' +
      key +
      '.' +
      new Intl.PluralRules(this.texts.getActiveLang()).select(count)
    );
  }

  protected show(): void {
    this.mounted.set(true);
    this.confirmation.open.set(true);
  }

  protected close(): void {
    this.confirmation.cancel();
    this.typed.set('');
    this.conflict.set(false);
    this.refusal.set('');
    this.wait.set(0);
  }

  protected closed(): void {
    this.mounted.set(false);
    this.data.reload();
  }

  protected readonly canClose = (): boolean => !this.confirmation.busy();

  protected async erase(): Promise<void> {
    const data = this.data.value();
    const card = this.card();
    const name = this.typed();
    const prompt = this.confirmation;
    if (
      !data?.total ||
      this.data.isLoading() ||
      !prompt.open() ||
      prompt.busy() ||
      name !== this.texts.translate<string>(card.name)
    )
      return;

    prompt.busy.set(true);
    prompt.failed.set(false);
    this.conflict.set(false);
    this.refusal.set('');
    this.wait.set(0);
    try {
      const result = await firstValueFrom(
        adminMutation(
          this.api.eraseData(card.id, {
            name,
            total: data.total,
            active: data.active,
            ...(card.deletionRequiresPassword === false ? {} : { password: prompt.password() }),
          }),
          'outcome',
        ),
      );
      this.toast.show(
        this.texts.translate<string>(
          result.queued ? 'admin.modules.erase.queued' : 'admin.modules.erase.done',
        ),
        { kind: 'success', snackbar: true },
      );
      this.close();
    } catch (error: unknown) {
      const answer = toApiError(error);
      if (answer.status === 429) this.wait.set(answer.retryAfter ?? 1);
      else if (answer.status === 422) prompt.failed.set(true);
      else if (answer.status === 409) {
        this.conflict.set(true);
        this.data.reload();
      } else {
        this.refusal.set(
          answer.status === 403 ? 'forbidden' : answer.status === 404 ? 'gone' : 'unconfirmed',
        );
      }
    } finally {
      prompt.password.set('');
      prompt.busy.set(false);
    }
  }
}
