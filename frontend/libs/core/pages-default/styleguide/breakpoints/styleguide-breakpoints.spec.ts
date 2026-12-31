import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { type Locale } from '@basic/i18n';
import { provideTranslocoScope } from '@jsverse/transloco';

import tokens from '../../../../../../design/tokens.json';
import { frame } from '../../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { STYLEGUIDE_DATA } from '../styleguide-data';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';

import { StyleguideBreakpoints } from './styleguide-breakpoints';

@Component({
  imports: [StyleguideBreakpoints],
  providers: [provideTranslocoScope(STYLEGUIDE_SCOPE)],
  template: '<bx-styleguide-breakpoints />',
})
class Host {}

async function render(locale: Locale = 'en'): Promise<HTMLElement> {
  TestBed.configureTestingModule({ providers: [provideCoreTexts(), provideRouter([])] });
  await useLanguage(locale);
  const fixture = TestBed.createComponent(Host);

  for (let round = 0; round < 2; round++) {
    fixture.detectChanges();
    await fixture.whenStable();
    await frame();
    fixture.detectChanges();
  }

  return fixture.nativeElement as HTMLElement;
}

describe('StyleguideBreakpoints', () => {
  it('lists every breakpoint of the tokens with its width and what changes', async () => {
    const root = await render();
    const rows = Array.from(root.querySelectorAll('[data-testid="breakpoints"] tbody tr'));

    expect(rows.map(row => row.querySelector('code')?.textContent)).toEqual(
      Object.keys(STYLEGUIDE_DATA.breakpoints),
    );
    expect(rows.map(row => row.querySelector('td')?.textContent?.trim())).toEqual(
      Object.values(tokens.breakpoints).map(px => `${new Intl.NumberFormat('en').format(px)} px`),
    );
    expect(rows.every(row => (row.querySelectorAll('td')[1]?.textContent?.length ?? 0) > 20)).toBe(
      true,
    );
  });

  it('lists the frame measures with their values in the language', async () => {
    const root = await render('de');
    const rows = Array.from(root.querySelectorAll('[data-testid="frame-measures"] tbody tr'));
    const cells = rows.map(row =>
      Array.from(row.querySelectorAll('th, td'), cell => cell.textContent?.trim()),
    );

    expect(cells.map(cell => cell[0])).toEqual([
      'layout.headerHeight',
      'layout.logoHeight',
      'layout.gutter',
      'layout.contentMaxWidth',
      'layout.contentMaxWidthLarge',
      'layout.readingMeasure',
      'layout.scale',
    ]);
    const n = (value: number): string =>
      new Intl.NumberFormat('de', { maximumFractionDigits: 4 }).format(value);
    const { layout } = tokens;

    expect(cells.map(cell => cell[1])).toEqual([
      `${n(layout.headerHeight)} px`,
      `${n(layout.logoHeight)} px`,
      `${n(layout.gutter.min)}–${n(layout.gutter.max)} px`,
      `${n(layout.contentMaxWidth)} px`,
      `${n(layout.contentMaxWidthLarge)} px`,
      `${n(layout.readingMeasure)} ch`,
      `${n(layout.scale.from)}–${n(layout.scale.to)} px, ${n(layout.scale.max)} %`,
    ]);
  });

  it.each<Locale>(['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'])(
    'shows no raw key in %s',
    async locale => {
      const root = await render(locale);

      expect(root.textContent).not.toMatch(/styleguide\.[a-z]/);
    },
  );
});
