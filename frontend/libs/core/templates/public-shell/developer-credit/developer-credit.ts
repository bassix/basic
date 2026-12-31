import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { type OperatorDeveloper } from '@basic/api';
import { TranslocoPipe } from '@jsverse/transloco';

/** The same agency credit in the footer bar and the draft preview. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  selector: 'bx-developer-credit',
  host: { '[attr.data-bar]': 'bar()' },
  styleUrl: './developer-credit.scss',
  templateUrl: './developer-credit.html',
})
export class DeveloperCredit {
  public readonly developer = input.required<OperatorDeveloper>();
  public readonly bar = input<string>('default');
}
