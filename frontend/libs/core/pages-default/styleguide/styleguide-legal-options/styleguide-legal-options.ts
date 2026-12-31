import { ChangeDetectionStrategy, Component } from '@angular/core';
import { PAGE_FRAME_OPTIONS, RichText } from '@basic/components';
import { LegalLayout } from '@basic/templates';
import { TranslocoPipe } from '@jsverse/transloco';

/** A scoped legal frame example; its project options never affect the surrounding style guide. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-styleguide-legal-options',
  imports: [LegalLayout, RichText, TranslocoPipe],
  providers: [
    {
      provide: PAGE_FRAME_OPTIONS,
      useValue: { bodyAlign: 'content', bodySize: 'small' },
    },
  ],
  templateUrl: './styleguide-legal-options.html',
  styleUrl: './styleguide-legal-options.scss',
})
export class StyleguideLegalOptions {}
