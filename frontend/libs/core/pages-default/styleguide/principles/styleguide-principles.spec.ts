import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { type Locale } from '@basic/i18n';
import { provideTranslocoScope } from '@jsverse/transloco';

import { find, frame } from '../../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';

import { CHECKLIST, PRINCIPLES, StyleguidePrinciples } from './styleguide-principles';

@Component({
  imports: [StyleguidePrinciples],
  providers: [provideTranslocoScope(STYLEGUIDE_SCOPE)],
  template: '<bx-styleguide-principles />',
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

describe('StyleguidePrinciples', () => {
  const design = (name: string): string =>
    readFileSync(join(__dirname, '..', '..', '..', '..', '..', '..', 'design', name), 'utf8');

  it('names every principle of design/principles.md and every item of design/ui-checklist.md', () => {
    // a principle or an item added to or removed from the files has to come to the style guide as well
    expect(design('principles.md').match(/^### \d+\. /gm)).toHaveLength(PRINCIPLES.length);
    expect(design('ui-checklist.md').match(/^\d+\. /gm)).toHaveLength(CHECKLIST.length);
  });

  it('shows the principles with a heading and the rule, and the checklist in its order', async () => {
    const root = await render();
    const rules = section(root, 'principles').querySelectorAll('ol.rules li');
    const items = section(root, 'principles-checklist').querySelectorAll('ol.checklist li');

    expect(rules).toHaveLength(PRINCIPLES.length);
    expect(find(rules[0] as HTMLElement, 'strong').textContent).toBe('Hierarchy through scale');
    expect(items).toHaveLength(CHECKLIST.length);
    expect(items[11]?.textContent).toContain('render at the width they demonstrate');
    expect(items[12]?.textContent).toContain(
      'A one-time hint starts folded behind its info button and opens on click',
    );
    expect(
      section(root, 'principles-checklist').querySelector('details pre code')?.textContent,
    ).toContain('design/ui-checklist.md');
  });

  it.each<Locale>(['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'])(
    'shows no raw key in %s',
    async locale => {
      const root = await render(locale);

      expect(root.textContent).not.toMatch(/styleguide\.[a-z]/);
      const rules = section(root, 'principles').querySelectorAll('ol.rules li');
      const items = section(root, 'principles-checklist').querySelectorAll('ol.checklist li');

      expect(rules[PRINCIPLES.indexOf('motion')]?.textContent).toContain('bx-motion');
      expect(items[CHECKLIST.indexOf('motion')]?.textContent).toContain(
        'expectMotionContract(page)',
      );
    },
  );
});
