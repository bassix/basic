import { afterNextRender, ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { HttpMediaAdminApi, MediaAdminApi, type MediaAsset, SessionApi } from '@basic/api';
import { Button } from '@basic/components';
import { MediaPicker } from '@basic/contexts/media';
import { DEFAULT_LOCALE } from '@basic/i18n';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, MediaPicker, TranslocoPipe],
  providers: [{ provide: MediaAdminApi, useClass: HttpMediaAdminApi }],
  selector: 'bx-media-picker-demo',
  styleUrl: './media-picker-demo.scss',
  template: `<h3>{{ 'media.demoTitle' | transloco }}</h3>
    <p>{{ 'media.demoWhen' | transloco }}</p>
    <bx-button [disabled]="!permissions().includes('media.read')" (click)="multiple.set(false); open.set(true)">{{ 'media.choose' | transloco }}</bx-button>
    @if (!permissions().includes('media.read')) { <p>{{ 'media.demoAccess' | transloco }}</p> }
    @if (selected(); as item) { <p role="status">{{ 'media.selected' | transloco }}: {{ item.title[defaultLocale] || item.filename || ('media.untitled' | transloco) }}</p> }
    <h3>{{ 'media.demoManyTitle' | transloco }}</h3>
    <p>{{ 'media.demoManyWhen' | transloco: { max: 3 } }}</p>
    <bx-button [disabled]="!permissions().includes('media.read')" (click)="multiple.set(true); open.set(true)">{{ 'media.chooseMany' | transloco }}</bx-button>
    @if (selectedMany().length) {
      <ol [attr.aria-label]="'media.selectedMany' | transloco">
        @for (item of selectedMany(); track item.id) { <li>{{ item.title[defaultLocale] || item.filename || ('media.untitled' | transloco) }}</li> }
      </ol>
    }
    <bx-media-picker [(open)]="open" [permissions]="permissions()" [multiple]="multiple()" [max]="multiple() ? 3 : undefined" (selected)="selected.set($event)" (selectedMany)="selectedMany.set($event)" />`,
})
export class MediaPickerDemo {
  protected readonly open = signal(false);
  protected readonly selected = signal<MediaAsset | null>(null);
  protected readonly multiple = signal(false);
  protected readonly selectedMany = signal<MediaAsset[]>([]);
  protected readonly permissions = signal<readonly string[]>([]);
  protected readonly defaultLocale = DEFAULT_LOCALE;
  private readonly sessions = inject(SessionApi);

  constructor() {
    // Never request administrative data during public SSR or put it in transfer state.
    afterNextRender(() => {
      void this.loadAccess();
    });
  }
  private async loadAccess(): Promise<void> {
    try {
      const session = await firstValueFrom(this.sessions.get());
      if (session.authenticated) {
        const me = await firstValueFrom(this.sessions.me());
        this.permissions.set(me.permissions);
      }
    } catch {
      this.permissions.set([]);
    }
  }
}
