import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  booleanAttribute,
  computed,
  inject,
  input,
  viewChild,
} from '@angular/core';
import { Button, Icon } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import { UniqueId } from '../../components/form-field/unique-id';

import { type AdminHintId, AdminHints } from './admin-hints';

/** Optional context starts folded; current states stay in permanent notes. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.compact]': 'compact()' },
  imports: [Button, Icon, TranslocoPipe],
  selector: 'bx-admin-hint',
  templateUrl: './admin-hint.html',
  styleUrl: './admin-hint.scss',
})
export class AdminHint {
  public readonly hintId = input.required<AdminHintId>();
  public readonly label = input.required<string>();
  public readonly compact = input(false, { transform: booleanAttribute });

  private readonly hints = inject(AdminHints);
  protected readonly open = computed(() => this.hints.opened(this.hintId()));
  protected readonly panelId = inject(UniqueId).next('bx-admin-hint');
  private readonly toggle = viewChild.required<ElementRef<HTMLButtonElement>>('toggle');

  protected toggleOpen(): void {
    if (this.open()) this.hints.close(this.hintId());
    else this.hints.open(this.hintId());
  }

  protected close(): void {
    this.hints.close(this.hintId());
    this.toggle().nativeElement.focus();
  }
}
