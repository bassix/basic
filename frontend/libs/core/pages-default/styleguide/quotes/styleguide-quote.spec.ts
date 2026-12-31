import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTranslocoScope } from '@jsverse/transloco';

import { find, frame } from '../../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';

import { StyleguideQuote } from './styleguide-quote';

@Component({
  imports: [StyleguideQuote],
  providers: [provideTranslocoScope(STYLEGUIDE_SCOPE)],
  template: '<bx-styleguide-quote />',
})
class Host {}

@Component({ template: '' })
class MailTarget {}

describe('StyleguideQuote', () => {
  it.each(SUPPORTED_LOCALES)('opens the real quoted reply in the same %s locale', async locale => {
    TestBed.configureTestingModule({
      providers: [
        provideCoreTexts(),
        provideRouter([
          { path: ':lang/styleguide/basics', component: Host },
          { path: ':lang/styleguide/email', component: MailTarget },
        ]),
      ],
    });
    await useLanguage(locale);
    const harness = await RouterTestingHarness.create(`/${locale}/styleguide/basics`);
    await harness.fixture.whenStable();
    await frame();
    harness.detectChanges();
    const root = harness.routeNativeElement;

    if (root === null) throw new Error('The Quotes section did not render.');

    expect(find(root, '#basics-quotes blockquote').textContent?.trim()).not.toBe('');
    find<HTMLAnchorElement>(root, 'a[href*="template=contact-reply"]').click();
    await harness.fixture.whenStable();

    expect(TestBed.inject(Router).url).toBe(
      `/${locale}/styleguide/email?template=contact-reply&locale=${locale}#shells-email`,
    );
  });
});
