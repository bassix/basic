import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  afterRenderEffect,
  inject,
  input,
  model,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { Dialog, Navigation, type NavigationItem } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';
import { filter } from 'rxjs';

/**
 * The public mobile navigation, independently composable by a replacement header. The native modal dialog owns
 * focus containment, Escape, its close button and opener focus restoration. Navigation and projected links close
 * it even on the current URL; router navigation closes it too. Scroll locking lasts only while it is open.
 * Use show(opener) from a project trigger, or focus that trigger before setting the two-way open model.
 * Project optional language, appearance or action controls after the navigation.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(click)': 'closeOnLink($event)' },
  imports: [Dialog, Navigation, TranslocoPipe],
  selector: 'bx-navigation-overlay',
  styleUrl: './navigation-overlay.scss',
  templateUrl: './navigation-overlay.html',
})
export class NavigationOverlay {
  public readonly items = input.required<readonly NavigationItem[]>();
  public readonly open = model(false);
  public readonly heading = input<string>();
  public readonly label = input<string>();
  public readonly submenuLabel = input<string>();

  constructor() {
    const root = inject(DOCUMENT).documentElement;
    afterRenderEffect(cleanup => {
      if (!this.open()) return;
      const previous = root.style.getPropertyValue('overflow');
      const priority = root.style.getPropertyPriority('overflow');
      root.style.setProperty('overflow', 'hidden');
      cleanup(() => {
        if (previous) root.style.setProperty('overflow', previous, priority);
        else root.style.removeProperty('overflow');
      });
    });
    inject(Router)
      .events.pipe(
        filter(event => event instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.open.set(false));
  }

  /** Focus explicitly: Safari and Firefox on macOS do not focus a button when it is clicked. */
  public show(opener: HTMLElement): void {
    opener.focus();
    this.open.set(true);
  }

  protected closeOnLink(event: Event): void {
    if (event.target instanceof Element && event.target.closest('a') !== null) {
      this.open.set(false);
    }
  }
}
