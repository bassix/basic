import { ChangeDetectionStrategy, Component } from '@angular/core';
import { VisibilityPeriod } from '@basic/contexts/content/publication';
import { provideTranslocoScope } from '@jsverse/transloco';

import { ADMIN } from '../../../features/admin-language/admin-translation-loader';

/** The three states of the visibility period; the admin texts load only here, the other sections keep their scope. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [VisibilityPeriod],
  providers: [provideTranslocoScope({ scope: 'admin', loader: ADMIN })],
  selector: 'bx-visibility-period-demo',
  styles: ':host { display: grid; gap: 1.25rem; }',
  template: `
    <bx-visibility-period />
    <bx-visibility-period from="2099-11-18T09:00:00Z" until="2099-11-19T09:00:00Z" />
    <bx-visibility-period
      from="2099-11-18T09:00:00Z"
      until="2099-11-17T09:00:00Z"
      untilError="not_after_from"
    />
  `,
})
export class VisibilityPeriodDemo {}
