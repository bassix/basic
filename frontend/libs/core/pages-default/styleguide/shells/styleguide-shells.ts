import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Button, FormFieldWrapper, Input, Link, PageAnchor } from '@basic/components';
import { AuthShell } from '@basic/shells';
import { TranslocoPipe } from '@jsverse/transloco';

import { StyleguideNotes } from '../notes/styleguide-notes';
import { StyleguideSection } from '../section/styleguide-section';

/** The slots of the auth shell. */
export const AUTH_SLOTS = [
  { id: 'brand', selector: '[brand]' },
  { id: 'heading', selector: '[heading]' },
  { id: 'body', selector: null },
  { id: 'links', selector: '[links]' },
] as const;

const notes = (part: string, keys: readonly string[]): string[] =>
  keys.map(key => `styleguide.shells.notes.${part}.${key}`);

/** Templates: the auth shell as a static example (R-93-22), without routes, login or data. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AuthShell,
    Button,
    FormFieldWrapper,
    Input,
    Link,
    StyleguideNotes,
    StyleguideSection,
    TranslocoPipe,
  ],
  selector: 'bx-styleguide-shells',
  styleUrls: ['../styleguide-table.scss', './styleguide-shells.scss'],
  templateUrl: './styleguide-shells.html',
})
export class StyleguideShells {
  protected readonly anchors = inject(PageAnchor);
  protected readonly authSlots = AUTH_SLOTS;
  protected readonly authNotes = notes('auth', ['landmarks', 'labels', 'order']);
  protected readonly authCode = `<bx-auth-shell>
  <a brand href="/">basic</a>
  <h1 heading>Sign in</h1>
  <form method="post" action="#">...</form>
  <a links href="/help">Help</a>
</bx-auth-shell>`;
}
