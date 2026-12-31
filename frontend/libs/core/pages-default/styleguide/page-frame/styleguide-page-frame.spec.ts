import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { type Locale } from '@basic/i18n';
import { provideTranslocoScope } from '@jsverse/transloco';

import { find, frame } from '../../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';

import { FRAME_COLUMNS, StyleguidePageFrame } from './styleguide-page-frame';

@Component({
  imports: [StyleguidePageFrame],
  providers: [provideTranslocoScope(STYLEGUIDE_SCOPE)],
  template: '<bx-styleguide-page-frame />',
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

const section = (root: HTMLElement, anchor: string): HTMLElement =>
  find(root, `bx-styleguide-section > section#${anchor}`);

describe('StyleguidePageFrame', () => {
  it('shows the real page frame with one band per column, full, content and reading', async () => {
    const root = await render();
    const frame = find(section(root, 'templates-frame'), 'bx-page-frame');
    const bands = Array.from(frame.querySelectorAll<HTMLElement>('.column'));

    expect(bands.map(band => band.dataset['column'])).toEqual([...FRAME_COLUMNS]);
    expect(bands.map(band => band.querySelector('code')?.textContent)).toEqual([...FRAME_COLUMNS]);
    expect(bands[0]?.textContent).toContain('Edge to edge');
    expect(
      section(root, 'templates-frame').querySelectorAll('bx-styleguide-notes li'),
    ).toHaveLength(3);
  });

  it.each<Locale>(['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'])(
    'shows no raw key in %s',
    async locale => {
      const root = await render(locale);

      expect(root.textContent).not.toMatch(/styleguide\.[a-z]/);
    },
  );
});
