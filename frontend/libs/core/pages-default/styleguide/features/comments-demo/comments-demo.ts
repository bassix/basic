import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { PublicModuleState } from '@basic/api';
import { Comments } from '@basic/contexts/comments';
import { CommentsApi, type PublicComment } from '@basic/contexts/comments/api';
import { EMPTY, of, throwError } from 'rxjs';

import { AccountState } from '../../../../templates/public-shell/account-state';

export const COMMENT_SAMPLE: PublicComment = {
  id: 'public-thread',
  name: 'Alexandra'.repeat(11) + '李',
  kind: 'customer',
  createdAt: '2026-12-01T10:00:00+00:00',
  edited: false,
  message: 'A thoughtful article.\nThank you for sharing it.',
  replies: [
    {
      id: 'public-reply',
      name: 'basic',
      kind: 'team',
      createdAt: '2026-12-01T11:00:00+00:00',
      edited: false,
      message: 'Thank you for reading.',
      replies: [],
    },
  ],
};

/** Local synthetic answers document the component without enabling the live module or sending data. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-comments-demo',
  imports: [Comments],
  providers: [
    { provide: PublicModuleState, useValue: { publicActive: () => of(true) } },
    {
      provide: AccountState,
      useFactory: () => {
        const demo = inject(CommentsDemo);
        return {
          ready: () => true,
          customers: () => true,
          customer: () => ['customer', 'unnamed'].includes(demo.variant()),
          name: () => (demo.variant() === 'customer' ? 'Anna' : null),
          permissions: () => [],
        };
      },
    },
    {
      provide: CommentsApi,
      useFactory: () => {
        const demo = inject(CommentsDemo);
        return {
          list: () =>
            demo.variant() === 'error'
              ? throwError(() => new Error('Synthetic example'))
              : of({
                  state:
                    demo.variant() === 'closed' || demo.variant() === 'customers'
                      ? demo.variant()
                      : 'open',
                  count: demo.variant() === 'empty' ? 0 : 2,
                  page: demo.variant() === 'beyond' ? 2 : 1,
                  pages: 1,
                  items:
                    demo.variant() === 'empty' || demo.variant() === 'beyond'
                      ? []
                      : [COMMENT_SAMPLE],
                }),
          token: () => EMPTY,
          send: () => EMPTY,
        };
      },
    },
  ],
  template: '<bx-comments post="synthetic-post" />',
})
export class CommentsDemo {
  public readonly variant = input<
    'open' | 'empty' | 'closed' | 'customers' | 'customer' | 'unnamed' | 'error' | 'beyond'
  >('open');
}
