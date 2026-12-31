import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import {
  type SignedInDevices as DeviceList,
  isOriginRefused,
  MeApi,
  type SignedInDevice,
  toApiError,
} from '@basic/api';
import {
  Alert,
  Badge,
  Button,
  Dialog,
  EmptyState,
  Pagination,
  Skeleton,
  ToastService,
} from '@basic/components';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { PasswordConfirmation } from '../password-confirmation';

/** One device list for both entries; only the browser loads it, and the caller owns current-session departure. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Alert, EmptyState, Badge, Button, Dialog, Pagination, Skeleton, TranslocoPipe],
  selector: 'bx-signed-in-devices',
  templateUrl: './signed-in-devices.html',
  styleUrl: './signed-in-devices.scss',
})
export class SignedInDevices {
  /** The admin HTTP interceptor owns step-up there; a cancelled prompt must never open a second one. */
  public readonly confirmLocally = input(true);
  public readonly revision = input(0);
  public readonly generation = input<() => number>(() => 0);
  public readonly beforeEndCurrent = input<() => boolean | Promise<boolean>>(() => true);
  public readonly currentEnded = output<void>();
  public readonly expired = output<void>();
  protected readonly list = signal<DeviceList | null>(null);
  protected readonly failed = signal(false);
  protected readonly busy = signal(false);
  protected readonly ending = signal<SignedInDevice | 'others' | null>(null);
  private readonly api = inject(MeApi);
  private readonly confirmation = inject(PasswordConfirmation);
  private readonly destroy = inject(DestroyRef);
  private readonly texts = inject(TranslocoService);
  private readonly toasts = inject(ToastService);
  private request = 0;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private nextDevice: string | null = null;
  private ended = false;
  private readonly focusPending = signal(false);

  constructor() {
    afterRenderEffect(() => {
      this.revision();
      void this.load();
    });
    this.destroy.onDestroy(() => this.confirmation.cancel());
    afterRenderEffect(() => {
      if (!this.focusPending() || this.busy() || this.list() === null) return;
      const rows = [...this.host.querySelectorAll<HTMLElement>('[data-device-id]')];
      const next = rows.find(row => row.dataset['deviceId'] === this.nextDevice) ?? rows[0];
      const target =
        next?.querySelector<HTMLElement>('button') ?? this.host.querySelector<HTMLElement>('h2');
      if (target?.tagName === 'H2') target.setAttribute('tabindex', '-1');
      target?.focus();
      this.focusPending.set(false);
    });
  }

  protected async load(page = 1): Promise<void> {
    const request = ++this.request;
    const generation = this.generation()();
    this.failed.set(false);
    this.list.set(null);
    try {
      const list = await firstValueFrom(this.api.devices(page));
      if (this.active(generation) && request === this.request) this.list.set(list);
    } catch (error: unknown) {
      if (this.active(generation) && request === this.request) this.refused(error);
    }
  }

  protected deviceAction(device: SignedInDevice, key = 'auth.devices.row'): string {
    const label =
      device.label === 'Browser' ? this.texts.translate('auth.devices.unknown') : device.label;
    return this.texts.translate(key, { device: label });
  }

  protected confirmationTitle(): string {
    const device = this.ending();
    if (device === null) return '';
    if (device === 'others') return this.texts.translate('auth.devices.group');
    if (device.current) return this.texts.translate('auth.devices.here');
    return this.deviceAction(device, 'auth.devices.endTitle');
  }

  protected async end(): Promise<void> {
    const target = this.ending();
    if (target === null || this.busy()) return;
    const items = this.list()?.items ?? [];
    const index = target === 'others' ? -1 : items.findIndex(item => item.id === target.id);
    this.nextDevice = items[index + 1]?.id ?? items[index - 1]?.id ?? null;
    const generation = this.generation()();
    this.busy.set(true);
    this.failed.set(false);
    try {
      if (target !== 'others' && target.current && !(await this.beforeEndCurrent()())) return;
      const send = async (): Promise<void> => {
        await firstValueFrom(
          target === 'others' ? this.api.endOtherDevices() : this.api.endDevice(target.id),
          { defaultValue: undefined },
        );
      };
      try {
        await send();
      } catch (error: unknown) {
        if (!this.confirmLocally() || toApiError(error).code !== 'password_confirmation_required')
          throw error;
        // Asked only while this list is still shown: a late answer opens nothing.
        if (!this.active(generation)) return;
        if (!(await this.confirmation.request(this.generation())) || !this.active(generation))
          return;
        await send();
      }
      if (!this.active(generation)) return;
      this.ended = true;
      this.ending.set(null);
      this.toasts.show(
        this.texts.translate(
          target === 'others' ? 'auth.devices.otherSuccess' : 'auth.devices.ended',
        ),
        {
          kind: 'success',
          snackbar: true,
        },
      );
      if (target !== 'others' && target.current) this.currentEnded.emit();
      else {
        const list = this.list();
        await this.load(
          target === 'others' ? 1 : Math.max(1, (list?.page ?? 1) - (items.length === 1 ? 1 : 0)),
        );
      }
    } catch (error: unknown) {
      if (!this.active(generation)) return;
      if (toApiError(error).status === 404) {
        this.ended = true;
        this.ending.set(null);
        this.toasts.show(this.texts.translate('auth.devices.already'));
        await this.load();
      } else this.refused(error);
    } finally {
      this.busy.set(false);
    }
  }

  protected date(value: string): string {
    return new Intl.DateTimeFormat(this.texts.getActiveLang(), {
      dateStyle: 'medium',
      timeStyle: 'short',
      hour12: false,
    }).format(new Date(value));
  }

  protected restoreFocus(): void {
    if (this.ended) this.focusPending.set(true);
    this.ended = false;
  }

  private active(generation: number): boolean {
    return !this.destroy.destroyed && generation === this.generation()();
  }

  private refused(error: unknown): void {
    if (isOriginRefused(error)) {
      this.ending.set(null);
      return;
    }
    if (toApiError(error).status === 401) {
      this.list.set(null);
      this.ending.set(null);
      this.expired.emit();
    } else this.failed.set(true);
  }
}
