import { ChangeDetectionStrategy, Component } from '@angular/core';
import { FileDrop } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import { StyleguideSection } from '../section/styleguide-section';

/** The upload example follows the existing forms so their positions stay unchanged. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FileDrop, StyleguideSection, TranslocoPipe],
  selector: 'bx-styleguide-upload',
  styleUrl: './styleguide-upload.scss',
  templateUrl: './styleguide-upload.html',
})
export class StyleguideUpload {
  protected readonly uploadCode = `<bx-file-drop
  size="lg"
  [chooseLabel]="'contact.attachments.choose' | transloco"
  [dropLabel]="'contact.attachments.drop' | transloco"
  [dropActiveLabel]="'contact.attachments.dropActive' | transloco"
  [accept]="accept" [disabled]="busy()" (filesChosen)="attach($event)">
  {{ hint() }}
</bx-file-drop>`;
}
