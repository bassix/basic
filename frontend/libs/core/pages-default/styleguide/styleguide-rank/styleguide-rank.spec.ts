import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideTranslocoScope } from '@jsverse/transloco';

import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';

import { StyleguideRank } from './styleguide-rank';

@Component({
  imports: [StyleguideRank],
  providers: [provideTranslocoScope(STYLEGUIDE_SCOPE)],
  template: '<bx-styleguide-rank />',
})
class Host {}

it('shows the first five lines and all ten with their share', async () => {
  TestBed.configureTestingModule({ providers: provideCoreTexts() });
  await useLanguage();
  const fixture = TestBed.createComponent(Host);
  const root = fixture.nativeElement as HTMLElement;

  for (let round = 0; round < 2; round++) {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  const lists = Array.from(root.querySelectorAll('#display-rank bx-rank-list'));

  expect(lists.map(list => list.querySelectorAll('li').length)).toEqual([5, 10]);
  expect(root.textContent).toContain('29.0%');
  expect(root.textContent).not.toMatch(/styleguide\.[a-z]/);
});
