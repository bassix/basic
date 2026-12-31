import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideTranslocoScope } from '@jsverse/transloco';

import { find } from '../../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';

import { StyleguideTrend } from './styleguide-trend';

@Component({
  imports: [StyleguideTrend],
  providers: [provideTranslocoScope(STYLEGUIDE_SCOPE)],
  template: '<bx-styleguide-trend />',
})
class Host {}

it('shows a month and the first days, and the month as a table on request', async () => {
  TestBed.configureTestingModule({ providers: provideCoreTexts() });
  await useLanguage();
  const fixture = TestBed.createComponent(Host);
  const root = fixture.nativeElement as HTMLElement;
  const update = async (): Promise<void> => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };

  await update();
  await update();
  expect(root.querySelectorAll('#display-trend bx-trend-chart')).toHaveLength(2);
  expect(root.textContent).not.toMatch(/styleguide\.[a-z]|trend\.[a-z]/);

  find<HTMLButtonElement>(root, '.head bx-button:last-child button').click();
  await update();
  expect(root.querySelectorAll('bx-trend-chart tbody tr')).toHaveLength(30);
});
