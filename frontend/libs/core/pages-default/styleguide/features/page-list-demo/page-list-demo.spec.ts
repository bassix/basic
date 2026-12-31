import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { frame } from '../../../../testing/dom';
import { settle } from '../../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../../testing/texts';

import { PageListDemo } from './page-list-demo';

it('separates four labelled list parts and shows the real trash result without inline usage code', async () => {
  TestBed.configureTestingModule({
    errorOnUnknownElements: true,
    errorOnUnknownProperties: true,
    providers: [provideCoreTexts(), provideRouter([])],
  });
  await useLanguage();
  const fixture = TestBed.createComponent(PageListDemo);
  await settle(fixture);
  await frame();
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const parts = Array.from(root.querySelectorAll('.part'));

  expect(parts.map(part => part.querySelector('.part-label')?.textContent?.trim())).toEqual([
    'Status per language',
    'New page',
    'Selection and bulk action',
    'Bulk action result',
  ]);
  expect(
    parts.map(part =>
      Array.from(part.children)
        .filter(child => child.tagName.startsWith('BX-'))
        .map(child => child.tagName.toLowerCase()),
    ),
  ).toEqual([
    ['bx-list-language-states'],
    ['bx-button'],
    ['bx-list-toolbar', 'bx-list-select-all'],
    ['bx-list-toolbar'],
  ]);
  expect(parts.flatMap(part => Array.from(part.querySelectorAll('code')))).toEqual([]);
  expect(root.querySelector('bx-list-report .summary')?.textContent).toBe(
    '1 moved to the trash, 1 skipped.',
  );
  expect(root.querySelector('bx-list-report li')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
    'Example: Version or state conflict. Reload and check this item.',
  );
});
