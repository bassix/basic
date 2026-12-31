import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { find } from '../../testing/dom';
import { settle } from '../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { PageCard } from './page-card';

@Component({
  imports: [PageCard],
  template: `
    <bx-page-card
      heading="Account details"
      href="/details"
      teaser="Your name and language."
      [compact]="compact()"
      [level]="2"
    >
      <img image src="/example.svg" alt="Example" />
    </bx-page-card>
  `,
})
class Host {
  public readonly compact = signal(false);
}

it('keeps the page form by default and switches to compact navigation with the same link name', async () => {
  TestBed.configureTestingModule({ providers: [provideRouter([]), provideCoreTexts()] });
  await useLanguage();
  const fixture = TestBed.createComponent(Host);
  await settle(fixture);
  const root = fixture.nativeElement as HTMLElement;
  const link = find(root, 'a');
  expect(find(root, '.image img').getAttribute('alt')).toBe('Example');
  expect(find(root, '.more').getAttribute('aria-hidden')).toBe('true');
  expect(find(root, '.more').textContent).toContain('Read more');
  expect(link.textContent).toBe('Account details');

  fixture.componentInstance.compact.set(true);
  await settle(fixture);
  expect(root.querySelector('.image, .more')).toBeNull();
  expect(root.querySelectorAll('a')).toHaveLength(1);
  expect(find(root, 'a')).toBe(link);
  expect(link.getAttribute('href')).toBe('/details');
  expect(link.textContent).toBe('Account details');
  expect(find(root, '.heading').getAttribute('aria-level')).toBe('2');
  expect(find(root, '.heading bx-icon').getAttribute('name')).toBe('chevron_right');
  expect(find(root, '.heading bx-icon svg').getAttribute('aria-hidden')).toBe('true');
  expect(find(root, 'p').textContent).toBe('Your name and language.');
});
