import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
  type OnInit,
} from '@angular/core';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminHint, AdminHints } from '@basic/features/admin-layout';
import { TranslocoPipe } from '@jsverse/transloco';

/** Each specimen has its own visit, without an account or persistent preferences. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AdminHint, TranslocoPipe],
  providers: [AdminHints, { provide: AdminSession, useValue: { me: () => null } }],
  selector: 'bx-admin-hint-demo',
  styles: `@reference "#basic.css";
    :host { @apply block w-full min-w-0;
      .summary-line { @apply flex min-w-0 flex-wrap items-center gap-2; }
    }`,
  template: `@if (compact()) {
    <div class="summary-line">
      <p>{{ 'styleguide.actions.bar.matches' | transloco }}</p>
      <bx-admin-hint compact hintId="settings.cookies" [label]="'styleguide.admin.hint.title' | transloco">
        {{ 'styleguide.admin.hint.text' | transloco }}
      </bx-admin-hint>
    </div>
  } @else { <bx-admin-hint hintId="settings.cookies" [label]="'styleguide.admin.hint.title' | transloco">
    {{ 'styleguide.admin.hint.text' | transloco }}
  </bx-admin-hint> }`,
})
export class AdminHintDemo implements OnInit {
  public readonly opened = input(false, { transform: booleanAttribute });
  public readonly compact = input(false, { transform: booleanAttribute });
  private readonly hints = inject(AdminHints);

  public ngOnInit(): void {
    if (this.opened()) this.hints.open('settings.cookies');
  }
}
