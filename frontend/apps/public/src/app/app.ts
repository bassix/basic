import { isPlatformBrowser } from '@angular/common';
import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  PLATFORM_ID,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, NavigationError, Router, RouterOutlet } from '@angular/router';
import { LoadFailure } from '@basic/features/load-failure';
import { isMissingChunk, StaleBuild } from '@basic/features/stale-build';
import { TranslocoPipe } from '@jsverse/transloco';
import { takeWhile } from 'rxjs';

import { injectHydratedSubmit } from '../../../../libs/core/components/form-field/hydrated-submit';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [LoadFailure, RouterOutlet, TranslocoPipe],
  selector: 'bx-root',
  // Angular 22 enables the runtime from hydrate templates; activate it before replay (issue 1982).
  template: `
    @defer (hydrate never) {}
    @if (stale.failed()) {
      <section role="region" [attr.aria-label]="'loadFailure.message' | transloco">
        <bx-load-failure [inline]="true" />
      </section>
    }
    <router-outlet />
  `,
})
export class App {
  protected readonly stale = inject(StaleBuild);

  constructor() {
    injectHydratedSubmit();
    if (!isPlatformBrowser(inject(PLATFORM_ID))) return;

    const root = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    // A failed link can leave the visitor far below the notice, for example in the footer.
    afterRenderEffect(() => {
      if (this.stale.failed())
        root.querySelector<HTMLButtonElement>('bx-load-failure button')?.focus();
    });

    // Before the first successful navigation the outlet has no live view. Angular discards
    // the unclaimed layout at stability. Move its original main out before cleanup (issue 2639).
    let retained: HTMLElement | null = null;
    inject(Router)
      .events.pipe(
        takeWhile(event => !(event instanceof NavigationEnd), true),
        takeUntilDestroyed(),
      )
      .subscribe(event => {
        if (event instanceof NavigationEnd) {
          retained?.remove();
        } else if (
          retained === null &&
          event instanceof NavigationError &&
          isMissingChunk(event.error)
        ) {
          retained = root.querySelector(':scope > bx-public-layout main#main');
          if (retained === null) return;
          // The form handlers never attached. Do not send an unhandled form to the current URL.
          retained.addEventListener('submit', submit => submit.preventDefault(), true);
          for (const control of retained.querySelectorAll('button, input, select, textarea')) {
            control.setAttribute('disabled', '');
          }
          root.append(retained);
        }
      });
  }
}
