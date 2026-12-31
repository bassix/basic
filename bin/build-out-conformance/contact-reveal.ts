import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

/**
 * A project contact component: the address is stored encoded and decoded only after a
 * click in the browser, never during server-side rendering. The core noscript note of the page covers the no-JS case.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  selector: 'bx-project-reveal',
  template: `
    <section class="reveal">
      <h2>{{ 'projectReveal.heading' | transloco }}</h2>
      @if (value(); as address) {
        <p>{{ address }}</p>
      } @else {
        <button type="button" (click)="reveal()">{{ 'projectReveal.button' | transloco }}</button>
        <p>{{ 'projectReveal.hint' | transloco }}</p>
      }
    </section>
  `,
})
export class ProjectReveal {
  private readonly encoded = 'aW5mb0BhY21lLmV4YW1wbGU=';
  protected readonly value = signal('');

  protected reveal(): void {
    this.value.set(atob(this.encoded));
  }
}
