import { PlatformLocation } from '@angular/common';
import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
} from '@angular/core';
import { Router } from '@angular/router';
import { OriginRefusal } from '@basic/api';
import { TranslocoPipe } from '@jsverse/transloco';

import { Alert } from '../alert/alert';
import { Link } from '../link/link';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { tabindex: '-1' },
  imports: [Alert, Link, TranslocoPipe],
  selector: 'bx-origin-refusal-notice',
  styleUrl: './origin-refusal-notice.scss',
  templateUrl: './origin-refusal-notice.html',
})
export class OriginRefusalNotice {
  private readonly location = inject(PlatformLocation);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly refusal = inject(OriginRefusal);
  public readonly example = input<'linked' | 'plain'>();
  protected readonly address = computed(() => {
    switch (this.example()) {
      case 'linked':
        return 'https://example.test';
      case 'plain':
        return null;
      default:
        return this.refusal.origin();
    }
  });

  protected readonly path = computed(() => {
    if (this.example()) return '';
    // Refresh the browser path, including the admin base, when the shell survives navigation.
    this.router.lastSuccessfulNavigation();
    // Queries and fragments can contain confirmation or reset tokens.
    return this.location.pathname;
  });

  constructor() {
    afterRenderEffect(() => {
      if (!this.example() && this.refusal.announced() > 0) this.host.nativeElement.focus();
    });
  }
}
