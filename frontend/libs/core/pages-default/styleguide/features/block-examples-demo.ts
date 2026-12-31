import { ChangeDetectionStrategy, Component } from '@angular/core';
import { injectLocale } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { BlockExamples } from '@basic/contexts/content/blocks';
import { AdminHints } from '@basic/features/admin-layout';

/** A visit-only disclosure; the style guide never restores an editor's account preference. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BlockExamples],
  providers: [AdminHints, { provide: AdminSession, useValue: { me: () => null } }],
  selector: 'bx-block-examples-demo',
  template: '<bx-block-examples [locale]="locale()" />',
})
export class BlockExamplesDemo {
  protected readonly locale = injectLocale();
}
