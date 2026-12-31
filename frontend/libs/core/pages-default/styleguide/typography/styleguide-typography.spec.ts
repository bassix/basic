import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideTranslocoScope } from '@jsverse/transloco';

import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { STYLEGUIDE_DATA } from '../styleguide-data';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';

import { StyleguideTypography } from './styleguide-typography';

const original = STYLEGUIDE_DATA.typography;

afterEach(() => {
  if (original === undefined) delete STYLEGUIDE_DATA.typography;
  else STYLEGUIDE_DATA.typography = original;
});

it.each([undefined, 'auto', 'antialiased'] as const)(
  'shows the effective document smoothing for %s',
  async smoothing => {
    if (smoothing === undefined) delete STYLEGUIDE_DATA.typography;
    else STYLEGUIDE_DATA.typography = { smoothing };
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideCoreTexts(), provideTranslocoScope(STYLEGUIDE_SCOPE)],
    });
    await useLanguage('en');
    const fixture = TestBed.createComponent(StyleguideTypography);
    fixture.detectChanges();
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.specimen code')?.textContent).toBe(
      `typography.smoothing: '${smoothing ?? 'auto'}'`,
    );
  },
);
