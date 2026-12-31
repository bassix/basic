import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { settle } from '../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { AccountLayout } from './account-layout';

it('marks the active route and folds section navigation without fetching', async () => {
  TestBed.configureTestingModule({ providers: [provideCoreTexts(), provideRouter([])] });
  await useLanguage('en');
  const fixture = TestBed.createComponent(AccountLayout);
  fixture.componentRef.setInput('heading', 'Profile');
  fixture.componentRef.setInput('navigation', [
    { href: '/profile', label: 'Profile', current: true },
  ]);
  await settle(fixture);
  const root = fixture.nativeElement as HTMLElement;
  expect(root.querySelector('.aside a')?.getAttribute('aria-current')).toBe('page');
  expect(root.querySelector('.disclosure details')?.hasAttribute('open')).toBe(false);
  expect(root.querySelectorAll('h1')).toHaveLength(1);
});
