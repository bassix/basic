import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { PublicModuleState } from '@basic/api';
import { injectLocale } from '@basic/components';
import { pageSegments } from '@basic/i18n';
import { TranslocoPipe } from '@jsverse/transloco';

/**
 * The note for visitors without JavaScript: the contact values need it (R-95-04), the contact form does not, so the
 * note links to it with a plain address, since it is only ever followed without scripting (`link` false leaves the link
 * out on the contact page itself). A browser with scripting parses the
 * content of `noscript` as text, which differs from the elements the server rendered and fails hydration (NG0500);
 * so this one small component is excluded from hydration and rendered again in the browser, where it stays hidden.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { ngSkipHydration: 'true' },
  imports: [TranslocoPipe],
  selector: 'bx-contact-noscript',
  template: `<noscript
    ><p>
      {{ 'contact.noscript' | transloco }}
      @if (link() && active()) {
      <a [attr.href]="contact()">{{ 'contact.noscriptLink' | transloco }}</a>
      }
    </p></noscript
  >`,
})
export class ContactNoscript {
  protected readonly active = toSignal(inject(PublicModuleState).publicActive('contact'), {
    initialValue: false,
  });
  public readonly link = input(true);

  protected readonly locale = injectLocale();
  protected readonly contact = computed(() =>
    ['', this.locale(), ...pageSegments('contact', this.locale())].join('/'),
  );
}
