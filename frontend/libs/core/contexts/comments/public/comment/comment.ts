import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { Badge, injectLocale } from '@basic/components';
import { type PublicComment } from '@basic/contexts/comments/api';
import { formatTimestamp } from '@basic/i18n';
import { TranslocoPipe } from '@jsverse/transloco';

/** An approved comment. Names never grant a team badge; plain text never becomes a link. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-comment',
  imports: [Badge, TranslocoPipe],
  templateUrl: './comment.html',
  styleUrl: './comment.scss',
})
export class Comment {
  public readonly comment = input.required<PublicComment>();
  private readonly locale = injectLocale();

  protected date(value: string): string {
    return formatTimestamp(value, this.locale(), 'date');
  }
}
