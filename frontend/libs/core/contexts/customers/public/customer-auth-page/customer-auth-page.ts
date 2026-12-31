import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterRenderEffect,
  afterNextRender,
  inject,
  input,
} from '@angular/core';
import { Router } from '@angular/router';
import { AuthShell } from '@basic/shells';
import { TranslocoPipe } from '@jsverse/transloco';

/** The accepted auth card inside the public frame; state headings receive focus after rendering. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AuthShell, TranslocoPipe],
  selector: 'bx-customer-auth-page',
  template: `<bx-auth-shell>
    <h1 heading tabindex="-1">{{ heading() | transloco }}</h1>
    <ng-content />
    <ng-container links><ng-content select="[links]" /></ng-container>
  </bx-auth-shell>`,
  styleUrl: './customer-auth-page.scss',
})
export class CustomerAuthPage {
  public readonly heading = input.required<string>();
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  constructor() {
    const router = inject(Router);
    afterNextRender(() => {
      const previous = router.lastSuccessfulNavigation()?.previousNavigation;
      if (previous !== null && previous !== undefined) this.host.querySelector('h1')?.focus();
    });
    let previous: string | undefined;
    afterRenderEffect(() => {
      const heading = this.heading();
      if (previous !== undefined && previous !== heading) this.host.querySelector('h1')?.focus();
      previous = heading;
    });
  }
}
