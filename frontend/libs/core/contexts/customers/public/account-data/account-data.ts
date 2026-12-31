import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  signal,
} from '@angular/core';
import { form, required, submit, type ValidationError } from '@angular/forms/signals';
import { Router } from '@angular/router';
import { isOriginRefused, toApiError } from '@basic/api';
import {
  Alert,
  BusyFields,
  Button,
  Dialog,
  FormFieldWrapper,
  Input,
  RateLimitNotice,
} from '@basic/components';
import { focusResult } from '@basic/contexts/accounts/forms';
import { passwordErrorKey } from '@basic/contexts/accounts/shared';
import { CustomerAccountApi } from '@basic/contexts/customers/api';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { AccountState } from '../../../../templates/public-shell/account-state';
import { accountExport } from '../account-export';
import { CloseReceipt } from '../close-receipt';
import { CustomerPolicy } from '../customer-policy';

const FALLBACK_RETRY_SECONDS = 60;

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    BusyFields,
    Alert,
    Button,
    Dialog,
    FormFieldWrapper,
    Input,
    RateLimitNotice,
    TranslocoPipe,
  ],
  selector: 'bx-account-data',
  templateUrl: './account-data.html',
  styleUrl: './account-data.scss',
})
export class AccountData {
  protected readonly account = inject(AccountState);
  protected readonly policy = inject(CustomerPolicy);
  protected readonly staff = computed(
    () => this.account.me()?.profiles.some(profile => profile !== 'ROLE_CUSTOMER') === true,
  );
  protected readonly copy = computed(() =>
    this.staff() ? 'account.data.staff.' : 'account.data.close.',
  );
  protected readonly downloading = signal(false);
  protected readonly downloadWait = signal(0);
  protected readonly downloadState = signal<'idle' | 'done' | 'failed' | 'limited'>('idle');
  protected readonly open = signal(false);
  protected readonly busy = signal(false);
  protected readonly failure = signal<'idle' | 'failed' | 'limited'>('idle');
  protected readonly wait = signal(0);
  protected readonly draft = signal({ password: '' });
  protected readonly fields = form(this.draft, path => required(path.password));
  private readonly api = inject(CustomerAccountApi);
  private readonly document = inject(DOCUMENT);
  private readonly destroy = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly texts = inject(TranslocoService);
  private readonly router = inject(Router);
  private readonly receipt = inject(CloseReceipt);

  constructor() {
    this.destroy.onDestroy(() => this.draft.set({ password: '' }));
  }

  protected error(): string | undefined {
    const key = passwordErrorKey(this.fields.password());
    return key === undefined ? undefined : this.texts.translate(key);
  }

  protected show(): void {
    this.fields().reset({ password: '' });
    this.failure.set('idle');
    this.open.set(true);
  }

  protected dismiss(): void {
    this.open.set(false);
    this.fields().reset({ password: '' });
  }

  protected async download(): Promise<void> {
    if (this.downloading()) return;
    const generation = this.account.generation();
    this.downloading.set(true);
    this.downloadState.set('idle');
    try {
      const data = await firstValueFrom(this.api.export());
      if (!this.active(generation)) return;
      const content = await accountExport(data);
      if (!this.active(generation)) return;
      const view = this.document.defaultView;
      if (view === null) return;
      const url = view.URL.createObjectURL(new Blob([content], { type: 'application/json' }));
      const link = this.document.createElement('a');
      try {
        link.href = url;
        link.download = 'account.json';
        this.document.body.append(link);
        link.click();
      } finally {
        link.remove();
        view.URL.revokeObjectURL(url);
      }
      this.downloadState.set('done');
    } catch (error: unknown) {
      if (!this.active(generation)) return;
      if (await this.accessFailure(toApiError(error).status)) return;
      const failure = toApiError(error);
      this.downloadWait.set(failure.retryAfter ?? FALLBACK_RETRY_SECONDS);
      this.downloadState.set(failure.status === 429 ? 'limited' : 'failed');
      focusResult(this.host, this.destroy, '.download-error [role]');
    } finally {
      this.downloading.set(false);
    }
  }

  protected async close(event: Event): Promise<void> {
    event.preventDefault();
    if (this.busy()) return;
    await submit(this.fields, {
      action: () => this.send(),
      onInvalid: () => focusResult(this.host, this.destroy, '[aria-invalid="true"]'),
    });
  }

  private async send(): Promise<ValidationError.WithOptionalFieldTree[] | undefined> {
    const generation = this.account.generation();
    this.busy.set(true);
    this.failure.set('idle');
    try {
      await firstValueFrom(this.api.close(this.draft().password), { defaultValue: undefined });
      if (!this.active(generation)) return;
      this.receipt.issue(this.staff());
      this.dismiss();
      try {
        await this.router.navigateByUrl(this.policy.path('account/closed'), { replaceUrl: true });
      } finally {
        this.receipt.clear();
        this.account.forget(true, 'signedOut');
      }
    } catch (error: unknown) {
      if (!this.active(generation)) return;
      const failure = toApiError(error);
      if (isOriginRefused(failure)) {
        this.dismiss();
        return undefined;
      }
      if (await this.accessFailure(failure.status)) return;
      if (failure.status === 422) this.draft.set({ password: '' });
      if (failure.violations.some(violation => violation.field === 'password')) {
        focusResult(this.host, this.destroy, 'input[type=password]');
        return [{ kind: 'server', message: 'invalid', fieldTree: this.fields.password }];
      }
      this.wait.set(failure.retryAfter ?? FALLBACK_RETRY_SECONDS);
      this.failure.set(failure.status === 429 ? 'limited' : 'failed');
      focusResult(this.host, this.destroy, '.close-error [role]');
    } finally {
      this.busy.set(false);
    }
    return undefined;
  }

  private active(generation: number): boolean {
    return !this.destroy.destroyed && generation === this.account.generation();
  }

  private async accessFailure(status: number): Promise<boolean> {
    if (status === 401) {
      this.account.forget();
      return true;
    }
    if (status === 403) {
      await this.account.loadAdminAccess();
      return true;
    }
    return false;
  }
}
