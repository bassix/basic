import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { Alert } from '../alert/alert';
import { Badge } from '../badge/badge';
import { Button } from '../button/button';

@Component({
  selector: 'bx-section-footer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Alert, Button, Badge, TranslocoPipe],
  templateUrl: './section-footer.html',
  styleUrl: './section-footer.scss',
})
export class SectionFooter {
  public readonly changes = input.required<number>();
  public readonly error = input<string>();
  public readonly saving = input(false);
  public readonly busy = input(false);
  public readonly save = output<Event>();
  public readonly discard = output<void>();
}
