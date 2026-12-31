import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';

import { find } from '../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { SectionNav } from './section-nav';

it('reflects unsaved changes in the section controls', async () => {
  TestBed.configureTestingModule({ providers: [...provideCoreTexts(), provideRouter([])] });
  await useLanguage();
  const fixture = TestBed.createComponent(SectionNav);
  const root = fixture.nativeElement as HTMLElement;
  fixture.componentRef.setInput('label', 'Sections');
  const show = (changes: number) => {
    fixture.componentRef.setInput('sections', [{ id: 'one', title: 'One', changes }]);
    fixture.detectChanges();
  };
  show(2);
  expect(root.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe('2 unsaved changes');
  show(0);
  expect(root.querySelector('[role="img"]')).toBeNull();
});

it('names each group once, opens every asked section and keeps the marked entry in view', async () => {
  TestBed.configureTestingModule({ providers: [...provideCoreTexts(), provideRouter([])] });
  await useLanguage();
  const page = document.body.appendChild(document.createElement('div'));
  page.innerHTML = ['one', 'two', 'three'].map(id => `<h2 id="${id}" tabindex="-1"></h2>`).join('');
  const fixture = TestBed.createComponent(SectionNav);
  fixture.componentRef.setInput('label', 'Sections');
  const show = (changes: number): void =>
    fixture.componentRef.setInput(
      'sections',
      ['one', 'two', 'three'].map((id, index) => ({
        id,
        title: id,
        changes,
        group: index < 2 ? 'Sender' : 'Limit',
      })),
    );
  show(0);
  document.body.appendChild(fixture.nativeElement as HTMLElement);
  fixture.detectChanges();
  const list = find(fixture.nativeElement as HTMLElement, 'nav');
  const groups = Array.from(list.querySelectorAll('[role="group"]'));
  expect(
    groups.map(group => [
      document.getElementById(group.getAttribute('aria-labelledby') ?? '')?.textContent,
      ...Array.from(group.querySelectorAll('a')).map(link => link.textContent?.trim()),
    ]),
  ).toEqual([
    ['Sender', 'one', 'two'],
    ['Limit', 'three'],
  ]);
  // The list is lower than its entries: 100 px for three entries of 80 px.
  list.getBoundingClientRect = () => new DOMRect(0, 0, 200, 100);
  list.querySelectorAll('a').forEach((link, index) => {
    link.getBoundingClientRect = () => new DOMRect(0, index * 80 - list.scrollTop, 200, 80);
  });
  try {
    // The same address twice (the router skips the second), then without an anchor and back to the same section.
    for (const id of ['three', 'two', 'two', '', 'two']) {
      (document.activeElement as HTMLElement | null)?.blur();
      await TestBed.inject(Router).navigateByUrl(id ? '/#' + id : '/');
      await fixture.whenStable();
      expect(document.activeElement?.id).toBe(id);
      if (id === 'three') expect(list.scrollTop).toBe(148);
    }
    expect(list.scrollTop).toBe(72);

    // The list is drawn again while the keyboard is on the last entry: that entry stays visible, not the marked one.
    const links = Array.from(list.querySelectorAll('a'));
    links[2]?.focus();
    list.scrollTop = 148;
    show(1);
    await fixture.whenStable();
    expect(list.scrollTop).toBe(148);
  } finally {
    page.remove();
  }
});
