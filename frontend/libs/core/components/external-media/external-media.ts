import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { Button } from '../button/button';

/** Neutral frame content without a provider image or address. The text link remains owned by the embed block. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-external-media',
  imports: [Button, TranslocoPipe],
  templateUrl: './external-media.html',
  styleUrl: './external-media.scss',
})
export class ExternalMedia {
  public readonly provider = input.required<string>();
  public readonly interactive = input(false);
  public readonly loadVideo = output<void>();
  public readonly always = output<void>();
}
